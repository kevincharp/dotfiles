// La banda y el panel de subagentes de Claude Code en opencode (alt+a o /subagents-board): la lógica
// y el dibujo son los del mod (claude-skills/agent-board/core); acá van los datos de opencode, y el
// árbol lo dibuja opencode/lib/board-ui.tsx.
import { Plugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import type { SessionInfo, SessionMessageInfo } from "@opencode/client"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"

import { ACTIVE, INITIAL_BOARD, boardActions, poll, replaceTasks } from "../../../claude-skills/agent-board/core/board"
import type { AgentSnapshot, Host } from "../../../claude-skills/agent-board/core/board"
import { band, view } from "../../../claude-skills/agent-board/core/view"
import type { TaskRow } from "../../../claude-skills/agent-board/types"
import { boardUI } from "../../lib/board-ui"

const PANEL = "dotfiles.agent-board"
const POLL_MS = 1000
const SHIMMER_TICK_MS = 100
// Lo que pone opencode en el título de una sesión hija: "… (@explore subagent)".
const AGENT_IN_TITLE = /\s*\(?@(\w[\w-]*) subagent\)?/
// Las hijas que terminaron hace menos que esto todavía pueden cambiar sus datos.
const RECENT_MS = 60_000
// Con menos columnas opencode muestra el panel a pantalla completa (SESSION_PANEL_SPLIT_MIN_WIDTH).
const SPLIT_MIN_WIDTH = 108

// La lista vigente es la entrada del último todowrite terminado; las canceladas no cuentan.
// Se recorre desde el final: es lo primero que aparece.
function todosOf(messages: readonly SessionMessageInfo[]): TaskRow[] {
  for (let m = messages.length - 1; m >= 0; m--) {
    const message = messages[m]!
    if (message.type !== "assistant") continue
    for (let p = message.content.length - 1; p >= 0; p--) {
      const part = message.content[p]!
      if (part.type !== "tool" || part.name !== "todowrite" || part.state.status !== "completed") continue
      const todos = part.state.input.todos
      if (!Array.isArray(todos)) return []
      return todos.flatMap((todo, i) =>
        ["pending", "in_progress", "completed"].includes(todo?.status)
          ? [{ id: `todo-${i}`, subject: String(todo.content), status: todo.status as TaskRow["status"] }]
          : [],
      )
    }
  }
  return []
}

export default Plugin.define({
  id: "dotfiles.agent-board",
  setup(context) {
    const [board, setBoard] = createSignal(INITIAL_BOARD)
    const [now, setNow] = createSignal(Date.now())
    // Sesiones cuyos mensajes ya se trajeron (opencode solo trae los de la sesión que se mira) y el
    // contexto de cada hija, que se recalcula solo mientras corre o terminó hace poco.
    const synced = new Map<string, "pending" | "done">()
    const contextPcts = new Map<string, number | undefined>()
    let root = ""
    // Recién llegada a una sesión: lo que ya corre no cuenta como tanda nueva.
    let isSeeding = false
    // El panel que muestra opencode, sea de este plugin o de otro.
    let shownPanel: PanelInput | undefined
    let panel: PanelInput | undefined

    // Si falla, queda para el sondeo siguiente.
    const syncMessages = (sessionID: string) => {
      if (synced.has(sessionID)) return
      synced.set(sessionID, "pending")
      context.data.session.message
        .sync(sessionID)
        .then(() => synced.set(sessionID, "done"))
        .catch(() => synced.delete(sessionID))
    }
    const routeSession = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }
    const modelOf = (providerID: string, id: string) =>
      context.data.location.model.list()?.find((m) => m.providerID === providerID && m.id === id)
    // El contexto usado por el último turno, sobre el límite del modelo.
    const contextPct = (sessionID: string) => {
      const last = context.data.session.message.list(sessionID).findLast((m) => m.type === "assistant" && m.tokens)
      if (last?.type !== "assistant" || !last.tokens) return undefined
      const t = last.tokens
      const limit = modelOf(last.model.providerID, last.model.id)?.limit.context
      return limit ? Math.round((100 * (t.input + t.output + t.reasoning + t.cache.read + t.cache.write)) / limit) : undefined
    }
    // Una sesión hija es un subagente y corre mientras corre su sesión. Su trabajo en segundo plano no
    // cuenta: si opencode se cierra en medio de la tanda, ese trabajo queda "running" para siempre.
    const toSnapshot = (session: SessionInfo, at: number): AgentSnapshot => {
      const isRunning = context.data.session.status(session.id) === "running"
      const title = session.title ?? ""
      // Sin resultado pero ya arrancada (opencode se cerró en medio de la tanda): quedó cortada.
      const status = isRunning
        ? "running"
        : session.outcome === "succeeded"
          ? "completed"
          : session.outcome === "failed"
            ? "failed"
            : session.outcome === "interrupted" || session.time.idle || session.time.busy
              ? "killed"
              : "pending"
      const endedAt = ACTIVE.has(status) ? undefined : (session.time.idle ?? session.time.updated)
      if (endedAt === undefined || at - endedAt < RECENT_MS) {
        syncMessages(session.id)
        contextPcts.set(session.id, contextPct(session.id))
      }
      const ref = session.model
      const t = session.tokens
      return {
        id: session.id,
        type: session.agent ?? title.match(AGENT_IN_TITLE)?.[1] ?? "subagent",
        description: title.replace(AGENT_IN_TITLE, "").trim() || title,
        status,
        startedAt: session.time.created,
        endedAt,
        model: ref && (modelOf(ref.providerID, ref.id)?.name ?? ref.id),
        effort: ref?.variant,
        contextPct: contextPcts.get(session.id),
        tokens: t.input + t.output + t.reasoning + t.cache.read + t.cache.write,
        costUsd: session.cost,
      }
    }

    const host: Host = {
      agents: async () => {
        if (!root) return []
        const at = Date.now()
        return context.data.session
          .family(root)
          .filter((id) => id !== root)
          .flatMap((id) => {
            const session = context.data.session.get(id)
            if (!session) return []
            return [toSnapshot(session, at)]
          })
      },
      now: async () => Date.now(),
      board: async () => board(),
      update: async (change) => {
        setBoard(change(board()))
      },
      // Solo sin otro panel abierto (el teclado puede estar en él) y si entra al costado del prompt.
      // Abierto, el teclado vuelve al prompt: el panel recién montado se lo lleva.
      openPane: async () => {
        if (isSeeding || shownPanel || context.renderer.width < SPLIT_MIN_WIDTH) return
        context.ui.panel.open(PANEL)
        setTimeout(() => {
          if (shownPanel?.presentation === "fullscreen") context.ui.panel.close()
          else context.keymap.dispatch("pane.focus.left")
        })
      },
      togglePane: async () => toggle(),
    }
    const actions = boardActions(host)
    const Node = boardUI(context, () => panel)

    // Antes de cada sondeo, aparte de él para no pisar las tareas: la sesión que se mira y su lista.
    async function refresh() {
      const sessionID = routeSession()
      const top = sessionID ? context.data.session.root(sessionID) : ""
      if (top) syncMessages(top)
      const tasks = top ? todosOf(context.data.session.message.list(top)) : []
      // Otra sesión, o sus mensajes todavía llegando: la lista se toma sin contarla como cambio, para
      // que la banda no aparezca por eso.
      if (top !== root || synced.get(top) !== "done") {
        if (top !== root) isSeeding = true
        root = top
        setBoard((b) => (b === INITIAL_BOARD || isSeeding ? { ...INITIAL_BOARD, tasks } : { ...b, tasks }))
        return
      }
      if (JSON.stringify(tasks) !== JSON.stringify(board().tasks)) await replaceTasks(host, tasks)
    }

    // Montado solo con el panel abierto: el brillo se corta al cerrarlo.
    function Panel(props: { panel: PanelInput }) {
      panel = props.panel
      const shimmer = setInterval(() => {
        if (board().rows.some((r) => ACTIVE.has(r.status))) setNow(Date.now())
      }, SHIMMER_TICK_MS)
      onCleanup(() => clearInterval(shimmer))
      const where = createMemo(() => ({
        root: (context.location ?? context.data.location.default()).directory,
        branch: context.data.location.vcs.info()?.branch.current ?? "",
      }))
      // Una columna menos: la ocupa la barra del scrollbox.
      const tree = createMemo(() => view(board(), where(), actions, { now: now(), columns: props.panel.width - 1 }))
      return (
        <scrollbox flexGrow={1}>
          <Node node={tree()} />
        </scrollbox>
      )
    }

    // Anota qué panel muestra opencode mientras haya uno.
    function Watch(props: { panel: PanelInput }) {
      shownPanel = props.panel
      onCleanup(() => (shownPanel = undefined))
      return null
    }

    // La banda necesita los datos con el panel cerrado: el sondeo corre siempre, y lee sobre todo lo
    // que opencode ya tiene en memoria.
    let isPolling = false
    const timer = setInterval(() => {
      if (isPolling) return
      isPolling = true
      void refresh()
        .then(() => poll(host))
        .finally(() => {
          isSeeding = false
          isPolling = false
        })
    }, POLL_MS)

    context.ui.slot({
      append: "session.composer.top",
      render: () => (
        <Show when={board().isVisible}>
          <Node node={band(board(), actions)} />
        </Show>
      ),
    })

    context.ui.slot({
      append: "session.panel",
      render: (input) => (
        <>
          <Watch panel={input} />
          <Show when={input.name === PANEL}>
            <Panel panel={input} />
          </Show>
        </>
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
          id: "dotfiles.agent-board.toggle",
          title: "Open or close the subagents panel",
          bind: "alt+a",
          palette: true,
          slash: { name: "subagents-board" },
          run: toggle,
        },
      ],
    }))

    return () => clearInterval(timer)
  },
})
