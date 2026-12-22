// Árbol de vista neutro: cada herramienta (Claude Code, opencode) lo dibuja con sus propios elementos.
// Solo lleva lo que usan los paneles; algo nuevo acá se suma también a los dos adaptadores.
// status-board, agent-board y file-board llevan una copia idéntica (cada plugin se instala solo): lo comprueba test-bootstrap.sh.

export type BoxProps = {
  key?: string
  flexDirection?: 'row' | 'column'
  justifyContent?: 'space-between'
  flexShrink?: number
  flexGrow?: number
  flexWrap?: 'wrap'
  columnGap?: number
  marginTop?: number
  marginBottom?: number
  marginLeft?: number
  marginRight?: number
  paddingLeft?: number
  paddingRight?: number
  paddingX?: number
  borderStyle?: 'round'
  borderColor?: string
  borderDimColor?: boolean
  width?: number
}

export type TextProps = { key?: string; color?: string; bold?: boolean; dimColor?: boolean; wrap?: 'truncate-end' | 'truncate-start' | 'truncate-middle' }

export type ButtonProps = { key: string; label?: string; plain?: boolean; onPress: () => unknown }

export type InputProps = {
  key: string
  value: string
  placeholder?: string
  // Va delante del campo; sin ella, un campo vacío y sin foco no se ve.
  label?: string
  rows?: number
  autoFocus?: boolean
  submitLabel?: string
  onInput: (value: string) => unknown
  onSubmit: (value: string) => unknown
}

export type ViewNode =
  | { type: 'box'; props: BoxProps; children: ViewNode[] }
  | { type: 'text'; props: TextProps; children: (ViewNode | string)[] }
  | { type: 'button'; props: ButtonProps; children: ViewNode[] }
  | { type: 'input'; props: InputProps }

// `false`, `null`, `undefined` y `''` no se dibujan, como en JSX.
type Child<T> = T | false | null | undefined | ''

const keep = <T>(children: Child<T>[]) => children.filter((c): c is T => c !== false && c !== null && c !== undefined && c !== '')

export const box = (props: BoxProps, ...children: Child<ViewNode>[]): ViewNode => ({ type: 'box', props, children: keep(children) })
export const text = (props: TextProps, ...children: Child<ViewNode | string>[]): ViewNode => ({ type: 'text', props, children: keep(children) })
export const button = (props: ButtonProps, ...children: Child<ViewNode>[]): ViewNode => ({ type: 'button', props, children: keep(children) })
export const input = (props: InputProps): ViewNode => ({ type: 'input', props })
