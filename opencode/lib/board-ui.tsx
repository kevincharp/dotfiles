// Las pestañas de los paneles y el dibujo con OpenTUI de su árbol neutro (claude-skills/<mod>/core/tree.ts), común a
// los plugins de opencode: un cambio acá se ve en todos. Vive fuera de plugins/ para que opencode no
// lo cargue como plugin.
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { createContext, createMemo, For, Index, Match, onCleanup, onMount, Show, Switch, useContext } from "solid-js"

// Las copias de tree.ts son iguales (lo comprueba test-bootstrap.sh): da lo mismo de cuál sale el tipo.
import type { ViewNode } from "../../claude-skills/status-board/core/tree"
import { createEmojiFit } from "./emoji-fit"

// Las pestañas, en el orden de Claude Code. Cada plugin registra su comando como `<panel>.toggle`.
const TABS = [
  { panel: "dotfiles.agent-board", title: "Subagents" },
  { panel: "dotfiles.status-board", title: "Status" },
  { panel: "dotfiles.file-board", title: "Files" },
]

const EmojiFit = createContext((text: string) => text)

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

// `panel` es el panel abierto: un campo clickeado le pide el teclado.
export function boardUI(context: Context, panel: () => PanelInput | undefined) {
  // Los colores con nombre de Claude Code pasan a los del tema.
  const colorOf = (color: string | undefined) =>
    color === "success" || color === "warning" || color === "error"
      ? context.theme.text.feedback[color].base
      : (color ?? context.theme.text.base)

  function Text(props: { node: NodeOf<"text"> }) {
    const fit = useContext(EmojiFit)
    const spans = createMemo(() => spansOf(props.node.children, props.node.props))
    // Sin `truncate-start` ni `truncate-middle`: OpenTUI solo recorta al final.
    return (
      <text fg={context.theme.text.base} wrapMode={props.node.props.wrap ? "none" : "word"}>
        <Index each={spans()}>
          {(span) => <span style={{ fg: colorOf(span().color), bold: span().bold, dim: span().dimColor }}>{fit(span().text)}</span>}
        </Index>
      </text>
    )
  }

  // Claude Code dibuja `[ label ]`, o la etiqueta sola si es `plain`.
  function Button(props: { node: NodeOf<"button"> }) {
    const fit = useContext(EmojiFit)
    const label = () => {
      const text = props.node.props.label
      return text === undefined ? undefined : fit(text)
    }
    return (
      <box flexDirection="row" flexShrink={1} onMouseUp={() => void props.node.props.onPress()}>
        <Show when={label() !== undefined} fallback={<Index each={props.node.children}>{(child) => <Node node={child()} />}</Index>}>
          <text fg={context.theme.text.base}>{props.node.props.plain ? label() : `[ ${label()} ]`}</text>
        </Show>
      </box>
    )
  }

  type Field = { focus(): void; focused: boolean; plainText: string; gotoBufferEnd(): unknown }
  // La clave se lee al buscar: un campo puede cambiarla sin volver a montarse.
  const fields = new Set<{ key: () => string; field: Field }>()
  const fieldOf = (key: string) => [...fields].find((entry) => entry.key() === key)?.field
  const isFocused = (key: string) => fieldOf(key)?.focused ?? false
  // Lleva el teclado al campo con esa clave, con el cursor al final de su texto.
  const focusField = (key: string) => {
    panel()?.focus()
    setTimeout(() => {
      const field = fieldOf(key)
      field?.gotoBufferEnd()
      field?.focus()
    })
  }

  function Input(props: { node: NodeOf<"input"> }) {
    const fit = useContext(EmojiFit)
    const p = () => props.node.props
    let field: Field | undefined
    // El campo clickeado (o el que pide `autoFocus`) toma el teclado después de que el host se lo
    // da al panel: si fuera antes, el panel se lo quitaría.
    const focus = () => {
      panel()?.focus()
      setTimeout(() => field?.focus())
    }
    onMount(() => {
      if (field) {
        const entry = { key: () => p().key, field }
        fields.add(entry)
        onCleanup(() => fields.delete(entry))
      }
      if (p().autoFocus) focus()
    })
    const common = {
      ref: (r: typeof field) => (field = r),
      flexGrow: 1,
      textColor: context.theme.text.base,
      focusedTextColor: context.theme.text.base,
      placeholderColor: context.theme.text.muted,
      onMouseDown: focus,
    }
    return (
      <>
        <Show when={p().label}>
          <text fg={context.theme.text.base}>{fit(p().label ?? "")}</text>
        </Show>
        <Show
          when={(p().rows ?? 1) > 1}
          fallback={
            <input
              {...common}
              placeholder={fit(p().placeholder ?? "")}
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
            placeholder={fit(p().placeholder ?? "")}
            keyBindings={[{ name: "return", action: "submit" }]}
            onContentChange={() => void p().onInput(field?.plainText ?? "")}
            onSubmit={() => void p().onSubmit(field?.plainText ?? "")}
          />
        </Show>
      </>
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
        flexGrow={p().flexGrow}
        flexWrap={p().flexWrap}
        columnGap={p().columnGap}
        marginTop={p().marginTop}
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

  function Board(props: { node: ViewNode }) {
    const fit = createEmojiFit(context)
    return (
      <EmojiFit.Provider value={fit}>
        <Node node={props.node} />
      </EmojiFit.Provider>
    )
  }

  // Claude Code dibuja esta fila por su cuenta. `ui.panel` solo abre el panel del propio plugin: el de otro
  // se abre con su comando, y si ese plugin está apagado no hay comando ni pestaña.
  function Tabs(props: { panel: PanelInput }) {
    const tabs = createMemo(() => {
      const commands = new Set(context.keymap.commands().map((command) => command.id))
      return TABS.filter((tab) => tab.panel === props.panel.name || commands.has(`${tab.panel}.toggle`))
    })
    return (
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} paddingLeft={1}>
        <box flexDirection="row" columnGap={1}>
          <For each={tabs()}>
            {(tab) => {
              const isActive = () => tab.panel === props.panel.name
              return (
                <box
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={isActive() ? context.theme.text.muted : undefined}
                  onMouseUp={() => !isActive() && context.keymap.dispatch(`${tab.panel}.toggle`)}
                >
                  <text wrapMode="none" fg={isActive() ? context.theme.background.base : context.theme.text.base}>
                    <span style={{ bold: isActive() }}>{tab.title}</span>
                  </text>
                </box>
              )
            }}
          </For>
        </box>
        <box flexShrink={0} paddingLeft={1} paddingRight={1} onMouseUp={() => props.panel.close()}>
          <text fg={context.theme.text.base}>×</text>
        </box>
      </box>
    )
  }

  function BoardPanel(props: { panel: PanelInput; node: ViewNode }) {
    return (
      <>
        <Tabs panel={props.panel} />
        <scrollbox flexGrow={1}>
          <Board node={props.node} />
        </scrollbox>
      </>
    )
  }

  return { Board, BoardPanel, focusField, isFocused }
}
