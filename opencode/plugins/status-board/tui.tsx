// El panel de pendientes de Claude Code en opencode (alt+s o /status-board): la lógica y el dibujo
// son los del mod (claude-skills/status-board/core); acá van la E/S y el dibujo del árbol con OpenTUI.
import { Plugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import { createMemo, createSignal, Index, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { execFile } from "node:child_process"
import { readFile, stat, writeFile } from "node:fs/promises"

import { INITIAL_BOARD, boardActions, load, shimmerStep } from "../../../claude-skills/status-board/core/board"
import type { Host } from "../../../claude-skills/status-board/core/board"
import type { ViewNode } from "../../../claude-skills/status-board/core/tree"
import { view } from "../../../claude-skills/status-board/core/view"

const PANEL = "dotfiles.status-board"
const POLL_MS = 2000
const SHIMMER_TICK_MS = 100

type Span = { text: string; color?: string; bold?: boolean; dimColor?: boolean }
type NodeOf<T extends ViewNode["type"]> = Extract<ViewNode, { type: T }>

// OpenTUI pinta un texto como spans planos: los textos anidados heredan el estilo de afuera.
function spansOf(children: (ViewNode | string)[], style: Omit<Span, "text">): Span[] {
  return children.flatMap((child) => {
    if (typeof child === "string") return [{ text: child, ...style }]
    if (child.type !== "text") return []
    const own = child.props
    return spansOf(child.children, {
      color: own.color ?? style.color,
      bold: own.bold || style.bold,
      dimColor: own.dimColor || style.dimColor,
    })
  })
}

export default Plugin.define({
  id: "dotfiles.status-board",
  setup(context) {
    // El estado vive mientras corre opencode: cerrar el panel no pierde lo plegado ni el borrador.
    const [board, setBoard] = createSignal(INITIAL_BOARD)
    const [now, setNow] = createSignal(Date.now())
    let panel: PanelInput | undefined

    const host: Host = {
      root: async () => (context.location ?? context.data.location.default()).directory,
      read: (path) => readFile(path, "utf8"),
      stat: async (path) => ({ version: (await stat(path)).mtimeMs }),
      // La versión es el mtime: si cambió desde que se leyó, un agente tocó el archivo.
      write: async (path, text, ifVersion) => {
        if ((await stat(path)).mtimeMs !== ifVersion) return false
        await writeFile(path, text)
        return true
      },
      run: (argv) =>
        new Promise((resolve) =>
          execFile(argv[0]!, argv.slice(1), (error, stdout) =>
            resolve({ exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
          ),
        ),
      now: async () => Date.now(),
      toast: async (message) => context.ui.toast.show({ message }),
      // Lo leído de archivos que editan agentes va como mensaje sintético, no del usuario (como sin asUser en
      // Claude Code). "queue" espera a que la sesión quede libre; el valor por defecto ("steer") corta la tarea.
      submit: async (text, asUser) => {
        const sessionID = panel?.sessionID ?? ""
        if (asUser) await context.client.session.prompt({ sessionID, text, delivery: "queue" })
        else await context.client.session.synthetic({ sessionID, text, description: "status-board", delivery: "queue" })
      },
      board: async () => board(),
      update: async (change) => {
        setBoard(change(board()))
      },
    }
    const actions = boardActions(host)

    function Text(props: { node: NodeOf<"text"> }) {
      const spans = createMemo(() => spansOf(props.node.children, props.node.props))
      return (
        <text fg={context.theme.text.base} wrapMode={props.node.props.wrap ? "none" : "word"}>
          <Index each={spans()}>
            {(span) => <span style={{ fg: span().color ?? context.theme.text.base, bold: span().bold, dim: span().dimColor }}>{span().text}</span>}
          </Index>
        </text>
      )
    }

    // Claude Code dibuja `[ label ]`, o la etiqueta sola si es `plain`.
    function Button(props: { node: NodeOf<"button"> }) {
      const label = () => props.node.props.label
      return (
        <box flexDirection="row" flexShrink={1} onMouseUp={() => void props.node.props.onPress()}>
          <Show when={label() !== undefined} fallback={<Index each={props.node.children}>{(child) => <Node node={child()} />}</Index>}>
            <text fg={context.theme.text.base}>{props.node.props.plain ? label() : `[ ${label()} ]`}</text>
          </Show>
        </box>
      )
    }

    function Input(props: { node: NodeOf<"input"> }) {
      const p = () => props.node.props
      let field: { focus(): void; plainText: string } | undefined
      // El campo clickeado (o el que pide `autoFocus`) toma el teclado después de que el host se lo
      // da al panel: si fuera antes, el panel se lo quitaría.
      const focus = () => {
        panel?.focus()
        setTimeout(() => field?.focus())
      }
      onMount(() => p().autoFocus && focus())
      const common = {
        ref: (r: typeof field) => (field = r),
        flexGrow: 1,
        textColor: context.theme.text.base,
        focusedTextColor: context.theme.text.base,
        placeholderColor: context.theme.text.muted,
        onMouseDown: focus,
      }
      return (
        <Show
          when={(p().rows ?? 1) > 1}
          fallback={
            <input
              {...common}
              placeholder={p().placeholder ?? ""}
              value={p().value}
              onInput={(value: string) => void p().onInput(value)}
              onSubmit={(value: unknown) => void p().onSubmit(typeof value === "string" ? value : p().value)}
            />
          }
        >
          {/* El textarea no se controla desde afuera: arranca con el texto y avisa cada cambio. */}
          <textarea
            {...common}
            height={p().rows}
            initialValue={p().value}
            placeholder={p().placeholder ?? null}
            keyBindings={[{ name: "return", action: "submit" }]}
            onContentChange={() => void p().onInput(field?.plainText ?? "")}
            onSubmit={() => void p().onSubmit(field?.plainText ?? "")}
          />
        </Show>
      )
    }

    // OpenTUI enciende el borde con solo recibir estilo o color: van solo si el nodo tiene borde.
    function Box(props: { node: NodeOf<"box"> }) {
      const p = () => props.node.props
      return (
        <box
          flexDirection={p().flexDirection ?? "row"}
          justifyContent={p().justifyContent}
          flexShrink={p().flexShrink ?? 1}
          marginBottom={p().marginBottom}
          marginLeft={p().marginLeft}
          marginRight={p().marginRight}
          paddingLeft={p().paddingLeft ?? p().paddingX}
          paddingRight={p().paddingRight ?? p().paddingX}
          border={!!p().borderStyle}
          borderStyle={p().borderStyle ? "rounded" : undefined}
          borderColor={p().borderStyle ? (p().borderColor ?? context.theme.border.base) : undefined}
          width={p().width}
        >
          <Index each={props.node.children}>{(child) => <Node node={child()} />}</Index>
        </box>
      )
    }

    // `Index` y los `Match` sin clave conservan cada elemento entre redibujos (el campo no pierde el foco).
    function Node(props: { node: ViewNode }) {
      return (
        <Switch>
          <Match when={props.node.type === "box" && props.node}>{(node) => <Box node={node() as NodeOf<"box">} />}</Match>
          <Match when={props.node.type === "text" && props.node}>{(node) => <Text node={node() as NodeOf<"text">} />}</Match>
          <Match when={props.node.type === "button" && props.node}>{(node) => <Button node={node() as NodeOf<"button">} />}</Match>
          <Match when={props.node.type === "input" && props.node}>{(node) => <Input node={node() as NodeOf<"input">} />}</Match>
        </Switch>
      )
    }

    // Montado solo con el panel abierto: el sondeo y el brillo se cortan al cerrarlo.
    function Panel(props: { panel: PanelInput }) {
      panel = props.panel
      void load(host)
      let isLoading = false
      const poll = setInterval(() => {
        if (isLoading) return
        isLoading = true
        void load(host).finally(() => (isLoading = false))
      }, POLL_MS)
      let isTicking = false
      const shimmer = setInterval(() => {
        if (isTicking) return
        isTicking = true
        const at = Date.now()
        void shimmerStep(host, at)
          .then((isShimmering) => isShimmering && setNow(at))
          .finally(() => (isTicking = false))
      }, SHIMMER_TICK_MS)
      onCleanup(() => {
        clearInterval(poll)
        clearInterval(shimmer)
      })
      // Una columna menos: la ocupa la barra del scrollbox.
      const tree = createMemo(() => view(board(), actions, { now: now(), columns: props.panel.width - 1 }))
      return (
        <scrollbox flexGrow={1}>
          <Node node={tree()} />
        </scrollbox>
      )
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
          id: "dotfiles.status-board.toggle",
          title: "Open or close the pending-items panel",
          bind: "alt+s",
          palette: true,
          slash: { name: "status-board" },
          run: toggle,
        },
      ],
    }))
  },
})
