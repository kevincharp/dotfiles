// La statusline de Claude Code en opencode: corre el mismo .claude/statusline.sh con un JSON armado desde
// opencode y pinta su salida ANSI. Un cambio en el script se ve en las dos herramientas.
import { Plugin } from "@opencode/plugin/tui"
import type { BoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { spawn } from "node:child_process"
import { realpathSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { createEmojiFit } from "../../lib/emoji-fit"
import { findBash } from "../harness-guard/bash"

const here = path.dirname(realpathSync(fileURLToPath(import.meta.url)))
const script = path.resolve(here, "../../../.claude/statusline.sh")

type Span = { text: string; fg?: string }

// El script colorea con la paleta de 256 colores (38;5;N) y la cuenta con truecolor (38;2;R;G;B).
function xterm256(n: number) {
  const base = ["000000", "800000", "008000", "808000", "000080", "800080", "008080", "c0c0c0",
    "808080", "ff0000", "00ff00", "ffff00", "0000ff", "ff00ff", "00ffff", "ffffff"]
  if (n < 16) return `#${base[n]}`
  const hex = (v: number) => v.toString(16).padStart(2, "0")
  if (n >= 232) return `#${hex(8 + (n - 232) * 10).repeat(3)}`
  const steps = [0, 95, 135, 175, 215, 255]
  const i = n - 16
  return `#${hex(steps[Math.floor(i / 36)])}${hex(steps[Math.floor(i / 6) % 6])}${hex(steps[i % 6])}`
}

function parseAnsi(line: string): Span[] {
  const spans: Span[] = []
  let fg: string | undefined
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    const sgr = part.match(/^\x1b\[([0-9;]*)m$/)
    if (!sgr) {
      if (part) spans.push({ text: part, fg })
      continue
    }
    const codes = sgr[1] === "" ? [0] : sgr[1].split(";").map(Number)
    if (codes[0] === 0) fg = undefined
    else if (codes[0] === 38 && codes[1] === 5) fg = xterm256(codes[2])
    else if (codes[0] === 38 && codes[1] === 2)
      fg = `#${codes.slice(2, 5).map((v) => v.toString(16).padStart(2, "0")).join("")}`
  }
  return spans
}

// Las herramientas de edición dejan {file, additions, deletions} en su metadata.
function linesChanged(value: unknown, total: { added: number; removed: number }) {
  if (typeof value !== "object" || value === null) return
  const diff = value as { file?: unknown; additions?: unknown; deletions?: unknown }
  if (typeof diff.file === "string" && typeof diff.additions === "number" && typeof diff.deletions === "number") {
    total.added += diff.additions
    total.removed += diff.deletions
    return
  }
  for (const child of Object.values(value)) linesChanged(child, total)
}

function render(payload: string, columns: number) {
  return new Promise<Span[][]>((resolve) => {
    const failed = [[{ text: "statusline: could not run .claude/statusline.sh", fg: "#808080" }]]
    const bash = findBash()
    if (!bash) return resolve(failed)
    // El script deja libre la última columna, que acá se puede usar.
    const child = spawn(bash, [script], { env: { ...process.env, COLUMNS: String(columns + 1) }, timeout: 10_000 })
    let out = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.on("error", () => resolve(failed))
    child.on("close", (code) => resolve(code === 0 ? out.split("\n").map(parseAnsi) : failed))
    child.stdin.end(payload)
  })
}

// opencode no tiene estilos de salida: el equivalente es la verbosidad del modelo (docs/harness-portable.md).
// En "low" lleva el nombre que usa Claude Code.
function outputStyle(model: unknown) {
  const { body } = (model ?? {}) as { body?: { additionalModelRequestFields?: { text?: { verbosity?: unknown } } } }
  return body?.additionalModelRequestFields?.text?.verbosity === "low" ? { name: "Concise" } : undefined
}

type Tokens = { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
const sum = (t: Tokens) => t.input + t.output + t.reasoning + t.cache.read + t.cache.write

export default Plugin.define({
  id: "dotfiles.statusline",
  setup(context) {
    function payload(sessionID?: string) {
      const location = context.location ?? context.data.location.default()
      const selected = context.ui.model.current()
      const session = sessionID ? context.data.session.get(sessionID) : undefined
      const all = sessionID ? (context.data.session.message.list(sessionID) ?? []) : []
      // Lo deshecho con /undo no cuenta: desde el mensaje de revert en adelante queda afuera.
      const cut = session?.revert ? all.findIndex((message) => message.id === session.revert?.messageID) : -1
      const assistants = (cut >= 0 ? all.slice(0, cut) : all).filter((message) => message.type === "assistant")

      // Contexto: el último paso con tokens, contra el límite del modelo que lo corrió (como el pie nativo).
      const last = assistants.findLast((message) => message.tokens && sum(message.tokens) > 0)
      const tokens = last?.tokens ? sum(last.tokens) : 0
      const models = context.data.location.model.list(session?.location ?? location) ?? []
      const usedModel = models.find((item) => item.providerID === last?.model.providerID && item.id === last?.model.id)
      const selectedModel = models.find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
      const provider = (context.data.location.provider.list(location) ?? []).find((item) => item.id === selected?.providerID)

      const total = sessionID ? context.data.session.cost(sessionID) : 0

      const lines = { added: 0, removed: 0 }
      for (const message of assistants)
        for (const part of message.content)
          if (part.type === "tool" && "metadata" in part.state) linesChanged(part.state.metadata, lines)

      return JSON.stringify({
        model: { display_name: selectedModel?.name ?? selected?.modelID, id: selected?.modelID },
        workspace: { current_dir: location.directory, project_dir: location.directory },
        effort: selected?.variant ? { level: selected.variant } : undefined,
        provider: selected ? { id: selected.providerID, name: provider?.name ?? selected.providerID } : undefined,
        output_style: outputStyle(selectedModel),
        context_window: tokens > 0
          ? {
              used_percentage: usedModel?.limit.context ? (tokens / usedModel.limit.context) * 100 : undefined,
              total_input_tokens: tokens,
              current_usage: {
                input_tokens: last?.tokens?.input,
                cache_creation_input_tokens: last?.tokens?.cache.write,
                cache_read_input_tokens: last?.tokens?.cache.read,
              },
            }
          : undefined,
        cost: sessionID
          ? { total_cost_usd: total, total_lines_added: lines.added, total_lines_removed: lines.removed }
          : undefined,
        // Los ids empiezan con prefijo y hora (ses_<hex>…), iguales entre sesiones cercanas: va el final.
        session_id: sessionID?.slice(-8),
      })
    }

    function Statusline(props: { sessionID?: string }) {
      const fit = createEmojiFit(context)
      const [width, setWidth] = createSignal(0)
      let box: BoxRenderable | undefined
      // Al arrastrar el borde del panel el ancho cambia en cada columna: el script corre al soltar o frenar.
      let settling: ReturnType<typeof setTimeout> | undefined
      const onSizeChange = () => {
        clearTimeout(settling)
        settling = setTimeout(() => setWidth(box?.width ?? 0), 50)
      }
      onCleanup(() => clearTimeout(settling))
      // La carpeta y la rama nativas repiten las de la statusline. opencode crea ese texto de nuevo cada vez que
      // queda libre: se oculta antes de cada dibujo. En la misma fila siguen el indicador de trabajo y los avisos.
      const hideLocation = () => {
        const location = box?.parent?.findDescendantById("prompt.footer.location")
        if (location) location.visible = false
      }
      const [lines, setLines] = createSignal<Span[][]>([])
      const input = createMemo(() => payload(props.sessionID))
      let latest = 0
      createEffect(() => {
        const json = input()
        const columns = width()
        if (columns === 0) return
        const run = ++latest
        void render(json, columns).then((result) => run === latest && setLines(result))
      })
      return (
        // Toma todo lo que deja libre el estado nativo, que crece con peso 1.
        <box
          ref={(node: BoxRenderable) => (box = node)}
          flexGrow={1000}
          flexBasis={0}
          minWidth={0}
          flexDirection="column"
          onSizeChange={onSizeChange}
          onLifecyclePass={hideLocation}
        >
          <For each={lines()}>
            {(spans) => (
              <text wrapMode="none" truncate>
                <For each={spans}>
                  {(span) => <span style={{ fg: span.fg ?? context.theme.text.base }}>{fit(span.text)}</span>}
                </For>
              </text>
            )}
          </For>
        </box>
      )
    }

    // En la fila del pie, a la derecha del indicador de trabajo y el aviso de esc, que son nativos. El resto
    // del pie nativo (opencode.prompt.footer) se apaga en cli.json.
    context.ui.slot({
      after: "prompt.footer",
      render: (input) => (
        <Show when={input.mode === "normal"}>
          <Statusline sessionID={input.sessionID} />
        </Show>
      ),
    })
  },
})
