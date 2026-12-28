// El panel de archivos de Claude Code en opencode (alt+e o /files-board): la lógica y el dibujo son
// los del mod (claude-skills/file-board/core); acá va la E/S, y el árbol lo dibuja opencode/lib/board-ui.tsx.
import { Plugin } from "@opencode/plugin/tui"
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { execFile } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join } from "node:path"

import {
  TICK_MS,
  afterFileTool,
  beforeFileTool,
  fileActions,
  finish,
  isShimmering,
  loadIfMoved,
  loadRoot,
  trackSearch,
} from "../../../claude-skills/file-board/core/board"
import { gitActions, pollGitOnTick, refreshGit, resetGitPrompts } from "../../../claude-skills/file-board/core/git"
import { FILES_INITIAL, GIT_INITIAL, NotInstalledError, toPosix } from "../../../claude-skills/file-board/core/shared"
import type { Host, RunResult } from "../../../claude-skills/file-board/core/shared"
import type { Files } from "../../../claude-skills/file-board/types"
import { view } from "../../../claude-skills/file-board/core/view"
import { boardUI } from "../../lib/board-ui"
import { findProgram } from "../../lib/program"

const PANEL = "dotfiles.file-board"
// Sin brillo, el reloj avanza cada medio minuto: alcanza para "hace 3m" y la antigüedad.
const AGE_TICK_MS = 30_000
// Cada cuánto mira lo que hizo el agente con el panel cerrado (abierto, cada TICK_MS).
const CLOSED_TICK_MS = 1_000
// Espera antes de reintentar los mensajes de una sesión: se duplica con cada falla, hasta el tope.
const SYNC_RETRY_MS = 1_000
const MAX_SYNC_RETRY_MS = 60_000
// Las herramientas de opencode que sigue el panel, con lo que hace cada una.
const TOOLS: Record<string, "read" | "edit" | "search" | "shell"> = {
  read: "read",
  edit: "edit",
  write: "edit",
  patch: "edit",
  grep: "search",
  glob: "search",
  shell: "shell",
}

// Los hooks definidos en la config (`hook.<nombre>.command`, git nuevo) no miran core.hooksPath: se
// apagan por evento (githooks(7)). Un git anterior ignora estas claves.
const HOOK_EVENTS = [
  "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg",
  "commit-msg", "post-commit", "pre-rebase", "post-checkout", "post-merge", "pre-push", "pre-receive", "update",
  "proc-receive", "post-receive", "post-update", "reference-transaction", "push-to-checkout", "pre-auto-gc",
  "post-rewrite", "sendemail-validate", "fsmonitor-watchman", "post-index-change",
]

type ToolPart = {
  id: string
  name: string
  state: { status: string; input: unknown; metadata?: unknown }
  time: { created: number; completed?: number }
}

// Lo leído de una sesión: hasta qué mensaje no queda nada pendiente, y la carga de sus mensajes.
type SessionRead = { settledID?: string; sync: "todo" | "pending" | "done"; failures: number; retryAt: number }

type SessionMessage = ReturnType<Context["data"]["session"]["message"]["list"]>[number]

export default Plugin.define({
  id: "dotfiles.file-board",
  setup(context) {
    // El estado vive mientras corre opencode: cerrar el panel no pierde lo plegado ni lo tocado.
    const [files, setFiles] = createSignal(FILES_INITIAL)
    const [git, setGit] = createSignal(GIT_INITIAL)
    const [now, setNow] = createSignal(Date.now())
    let panel: PanelInput | undefined
    const directory = () => toPosix((context.location ?? context.data.location.default()).directory)
    // Como en Claude Code, git corre sin los hooks del repo (los busca en una carpeta vacía y propia:
    // mkdtemp, otro usuario no puede plantar hooks ahí) ni otros programas que diga su config: fsmonitor
    // en cada `git status`, gpg en `git log`, un remoto `ext::`. Va por el entorno para que valga también
    // en el git que lanza gitleaks. Los filtros `clean` y `textconv` no se pueden apagar así.
    const noHooks = mkdtempSync(join(tmpdir(), "file-board-no-hooks-"))
    const safeConfig = [
      ["core.hooksPath", noHooks],
      ["core.fsmonitor", "false"],
      ["log.showSignature", "false"],
      ["protocol.ext.allow", "never"],
      ["safe.bareRepository", "explicit"],
      ...HOOK_EVENTS.map((event) => [`hook.${event}.enabled`, "false"]),
    ]
    // Después de lo que ya traiga el entorno: con la misma clave, git usa la última.
    const inheritedCount = Number(process.env.GIT_CONFIG_COUNT) || 0
    const safeEnv = Object.fromEntries([
      ["GIT_CONFIG_COUNT", String(inheritedCount + safeConfig.length)],
      ...safeConfig.flatMap(([key, value], i) => [
        [`GIT_CONFIG_KEY_${inheritedCount + i}`, key],
        [`GIT_CONFIG_VALUE_${inheritedCount + i}`, value],
      ]),
    ])

    const host: Host = {
      agent: "Agent",
      root: async () => directory(),
      // stat sigue los symlinks: un enlace a una carpeta se abre como carpeta.
      list: async (dir) =>
        Promise.all(
          (await readdir(dir, { withFileTypes: true })).map(async (entry) => {
            const info = await stat(join(dir, entry.name)).catch(() => undefined)
            return { name: entry.name, isDir: info ? info.isDirectory() : entry.isDirectory(), size: info?.size ?? 0, mtimeMs: info?.mtimeMs ?? 0 }
          }),
        ),
      // Como en Claude Code: cualquier código de salida resuelve; si no arranca o se pasa del tiempo, falla.
      run: (argv, opts) =>
        new Promise<RunResult>((resolve, reject) => {
          const program = findProgram(argv[0]!)
          if (!program) return reject(new NotInstalledError(`${argv[0]} is not on the PATH`))
          execFile(
            program,
            argv.slice(1),
            {
              cwd: opts?.cwd,
              timeout: opts?.timeoutMs ?? 30_000,
              // Solo a git y gitleaks: el programa que abre un archivo puede correr git por su cuenta.
              env: { ...process.env, ...(argv[0] === "git" || argv[0] === "gitleaks" ? safeEnv : {}), ...opts?.env },
              maxBuffer: 64 * 1024 * 1024,
            },
            (error, stdout, stderr) => {
              // ENOENT también es una carpeta que no existe.
              if (error?.code === "ENOENT" && (!opts?.cwd || existsSync(opts.cwd))) return reject(new NotInstalledError(error.message))
              if (error && typeof error.code !== "number") return reject(error)
              resolve({ exitCode: error ? (error.code as number) : 0, stdout, stderr })
            },
          )
        }),
      now: async () => Date.now(),
      toast: async (message) => context.ui.toast.show({ message }),
      // Lo manda el panel, no la persona: mensaje sintético. "queue" espera a que la sesión quede libre.
      submit: async (text) => {
        const sessionID = panel?.sessionID ?? routeSession() ?? ""
        await context.client.session.synthetic({ sessionID, text, description: "file-board", delivery: "queue" })
      },
      // El campo nuevo pide el teclado solo (`autoFocus` en board-ui).
      focus: async () => {},
      files: async () => files(),
      updateFiles: async (change) => {
        setFiles(change(files()))
      },
      git: async () => git(),
      updateGit: async (change) => {
        setGit(change(git()))
      },
    }
    const actions = fileActions(host)
    const gitActs = gitActions(host)
    const { BoardPanel } = boardUI(context, () => panel)

    const routeSession = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }

    // Lo que hace el agente sale de las partes `tool` de los mensajes de la sesión que se mira (y de
    // sus subagentes): cada parte se sigue al empezar y al terminar, como los eventos de Claude Code.
    const handled = new Map<string, "running" | "done">()
    // Por parte, la ruta relativa de cada archivo que tocó (undefined si está fuera del proyecto).
    const rels = new Map<string, Map<string, string | undefined>>()
    const reads = new Map<string, SessionRead>()
    let tracked = ""
    let arrivedAt = 0

    const isDone = (part: ToolPart) => part.state.status === "completed" || part.state.status === "error"
    const endOf = (part: ToolPart) => part.time.completed ?? part.time.created

    const partsOf = (message: SessionMessage) =>
      message.type === "assistant"
        ? message.content.filter((part): part is ToolPart => part.type === "tool" && part.name in TOOLS && part.state.status !== "streaming")
        : []

    function syncMessages(id: string, read: SessionRead) {
      if (read.sync !== "todo" || Date.now() < read.retryAt) return
      read.sync = "pending"
      context.data.session.message.sync(id).then(
        () => (read.sync = "done"),
        () => {
          read.sync = "todo"
          read.retryAt = Date.now() + Math.min(MAX_SYNC_RETRY_MS, SYNC_RETRY_MS * 2 ** read.failures++)
        },
      )
    }

    // Los mensajes que siguen al último cerrado: en una sesión larga, no se recorre todo en cada vuelta.
    function openMessages(id: string, read: SessionRead) {
      const messages = context.data.session.message.list(id)
      let first = messages.length
      while (first > 0 && messages[first - 1]!.id !== read.settledID) first--
      return messages.slice(first)
    }

    // Avanza hasta el primer mensaje que todavía puede traer algo.
    function settle(read: SessionRead, messages: SessionMessage[]) {
      // Un turno cortado puede dejar un mensaje sin hora de fin: lo cierra el "idle" que le sigue.
      const lastIdle = messages.findLastIndex((message) => message.type === "idle")
      for (const [i, message] of messages.entries()) {
        const isOpen =
          message.type === "assistant" &&
          ((!message.time.completed && i > lastIdle) || message.content.some((part) => part.type === "tool" && part.name in TOOLS && handled.get(part.id) !== "done"))
        if (isOpen) return
        read.settledID = message.id
      }
    }

    const argOf = (part: ToolPart, key: string) => {
      const value = (part.state.input as Record<string, unknown>)[key]
      return typeof value === "string" ? value : ""
    }

    // Los archivos de una parte. `patch` toca varios: terminado, salen de sus metadatos (agregados,
    // borrados y modificados; el movido figura con su destino) y el origen de cada movido, del texto del
    // parche; mientras corre, todos del texto.
    const pathsOf = (part: ToolPart) => {
      if (part.name !== "patch") return [argOf(part, "path")]
      const headers = [...argOf(part, "patchText").matchAll(/^\*\*\* (Add File|Delete File|Update File|Move to): (.+)$/gm)]
      const files = (part.state.metadata as { files?: { file?: unknown }[] } | undefined)?.files
      if (!Array.isArray(files)) return headers.map((h) => h[2]!.trim())
      const moved = headers.flatMap((h, i) => (h[1] === "Update File" && headers[i + 1]?.[1] === "Move to" ? [h[2]!.trim()] : []))
      return [...files.flatMap((f) => (typeof f.file === "string" ? [f.file] : [])), ...moved]
    }
    const absOf = (path: string) => (isAbsolute(path) ? path : join(directory(), path))

    async function startFile(host: Host, part: ToolPart, kind: "read" | "edit", path: string) {
      const touched = rels.get(part.id) ?? new Map<string, string | undefined>()
      rels.set(part.id, touched)
      touched.set(path, await beforeFileTool(host, kind, absOf(path)))
    }

    async function start(host: Host, part: ToolPart) {
      const kind = TOOLS[part.name]!
      if (kind === "search") await trackSearch(host, argOf(part, "pattern"))
      else if (kind !== "shell") for (const path of pathsOf(part)) await startFile(host, part, kind, path)
    }

    async function end(host: Host, part: ToolPart, isReplay = false) {
      const kind = TOOLS[part.name]!
      if (kind === "shell") {
        if (!isReplay) await refreshGit(host)
      } else if (kind === "search") await finish(host)
      else {
        // Un archivo que no estaba al empezar (el destino de un movido) arranca ahora.
        for (const path of pathsOf(part)) if (!rels.get(part.id)?.has(path)) await startFile(host, part, kind, path)
        if (isReplay) await finish(host)
        else for (const rel of rels.get(part.id)?.values() ?? []) await afterFileTool(host, kind, rel)
      }
      rels.delete(part.id)
    }

    // Lo que ya había pasado al llegar a la sesión: se arma aparte, con sus horas, y se suma sin brillo y
    // con una sola lectura de git.
    async function replay(parts: ToolPart[]) {
      let past: Files = { ...files(), now: undefined, touched: [] }
      let at = 0
      const pastHost: Host = {
        ...host,
        now: async () => at,
        files: async () => past,
        updateFiles: async (change) => {
          past = change(past)
        },
      }
      for (const part of parts) {
        at = endOf(part)
        await start(pastHost, part)
        await end(pastHost, part, true)
        handled.set(part.id, "done")
      }
      setFiles((f) => {
        if (f.root !== past.root) return f
        const isNewer = !f.now || (f.now.isDone && f.now.at < (past.now?.at ?? 0))
        const live = new Map(f.touched.map((t) => [t.path, t]))
        const older = past.touched.filter((t) => !live.has(t.path))
        const edited = new Set(past.touched.flatMap((t) => (t.kind === "edit" ? [t.path] : [])))
        return {
          ...f,
          now: isNewer ? past.now : f.now,
          touched: [...f.touched.map((t) => (edited.has(t.path) ? { ...t, kind: "edit" as const } : t)), ...older].sort((a, b) => b.at - a.at).slice(0, 50),
          expanded: [...new Set([...f.expanded, ...past.expanded])],
          listings: { ...past.listings, ...f.listings },
        }
      })
      await refreshGit(host)
    }

    async function syncTools() {
      const sessionID = routeSession()
      // Sin la raíz cargada no se sabe qué archivos son del proyecto.
      if (!sessionID || !files().root) return
      const top = context.data.session.root(sessionID)
      if (top !== tracked) {
        tracked = top
        arrivedAt = Date.now()
        handled.clear()
        reads.clear()
        setFiles((f) => ({ ...f, now: undefined, touched: [], seenDirty: [] }))
      }
      const open = context.data.session.family(top).map((id) => {
        const read = reads.get(id) ?? { sync: "todo", failures: 0, retryAt: 0 }
        reads.set(id, read)
        syncMessages(id, read)
        // Hasta que llegan los mensajes anteriores no se cierra ninguno: quedarían sin leer.
        return { read, isLoaded: read.sync === "done", messages: openMessages(id, read) }
      })
      const parts = open
        .flatMap(({ messages }) => messages.flatMap(partsOf))
        .filter((part) => handled.get(part.id) !== "done" && (isDone(part) || !handled.has(part.id)))
        .sort((a, b) => a.time.created - b.time.created)
      const past = parts.filter((part) => isDone(part) && endOf(part) < arrivedAt && !handled.has(part.id))
      if (past.length > 0) await replay(past)
      for (const part of parts) {
        if (handled.get(part.id) === "done") continue
        if (!handled.has(part.id)) await start(host, part)
        const hasEnded = isDone(part)
        handled.set(part.id, hasEnded ? "done" : "running")
        if (hasEnded) await end(host, part)
      }
      for (const { read, isLoaded, messages } of open) if (isLoaded) settle(read, messages)
    }

    // Como session.start en Claude Code: la raíz y el estado de git, con el panel cerrado. Si falla, lo
    // avisa el panel al abrirse.
    void (async () => {
      await loadRoot(host, directory())
      await resetGitPrompts(host)
      await refreshGit(host)
    })().catch(() => undefined)

    // El seguimiento corre siempre, como los eventos de Claude Code: lee lo que opencode ya tiene en memoria.
    let isDisposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function follow() {
      await syncTools().catch(() => undefined)
      if (!isDisposed) timer = setTimeout(follow, context.ui.panel.current()?.name === PANEL ? TICK_MS : CLOSED_TICK_MS)
    }
    void follow()

    // Montado solo con el panel abierto: la carga, el sondeo de git y el brillo se cortan al cerrarlo.
    function Panel(props: { panel: PanelInput }) {
      panel = props.panel
      let isOpening = true
      let isTicking = false
      const tick = async () => {
        if (isTicking) return
        isTicking = true
        const wasOpening = isOpening
        isOpening = false
        if (await loadIfMoved(host, wasOpening)) setNow(Date.now())
        const at = Date.now()
        pollGitOnTick(host, at)
        if (isShimmering(files(), at) || at - now() >= AGE_TICK_MS) setNow(at)
        isTicking = false
      }
      void tick()
      const clock = setInterval(() => void tick(), TICK_MS)
      onCleanup(() => clearInterval(clock))
      const tree = createMemo(() => view(files(), git(), actions, gitActs, { now: now(), agent: host.agent }))
      return <BoardPanel panel={props.panel} node={tree()} />
    }

    context.ui.slot({
      append: "session.panel",
      render: (input) => (
        <Show when={input.name === PANEL}>
          <Panel panel={input} />
        </Show>
      ),
    })

    const toggle = () => {
      if (context.ui.panel.current()?.name === PANEL) context.ui.panel.close()
      else context.ui.panel.open(PANEL)
    }
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "dotfiles.file-board.toggle",
          title: "Open or close the files panel",
          bind: "alt+e",
          palette: true,
          slash: { name: "files-board" },
          run: toggle,
        },
      ],
    }))

    return () => {
      isDisposed = true
      clearTimeout(timer)
      rmSync(noHooks, { recursive: true, force: true })
    }
  },
})
