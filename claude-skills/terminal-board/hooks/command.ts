import type { Span } from '../types'

// Cómo se arma el comando y cómo se limpia lo que escribe. Sin `$`.

const MAX_LINES = 200
const MAX_CHARS = 8_000
export const MAX_RAW = 200_000

// Controles, y los caracteres invisibles o que invierten el sentido del texto: no se dibujan.
const HIDDEN = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu

// Sin terminal real: que los programas no pinten colores, no abran un paginador ni pidan claves de git.
const ENV = { TERM: 'dumb', NO_COLOR: '1', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }

// Interactivo, para que estén las funciones y los alias de la persona. Sin terminal, al arrancar escribe
// avisos: stderr se abre recién para el comando. Con `eval` se ve también un error de sintaxis.
// Un shell interactivo ignora SIGTERM: sin el `trap`, al cortar `a; b` seguiría con `b`.
const LAUNCH = `case "\${SHELL##*/}" in
zsh | bash) exec "$SHELL" -ic 'exec 2>&3 3>&-; trap "exit 143" TERM; eval "$1"' "$SHELL" "$1" 3>&2 2>/dev/null ;;
*) exec "\${SHELL:-sh}" -c "$1" ;;
esac`

// Cada comando corre en su propio shell; al salir dice en qué carpeta quedó, y así un `cd` vale para
// el siguiente. `mark` cambia en cada comando: con una fija, la salida podría elegir esa carpeta.
// En Windows no se carga el perfil: no están sus funciones.
export function requestOf(command: string, cwd: string, mark: string, isWindows: boolean, program = 'pwsh') {
  if (!isWindows) {
    const script = `trap 'printf "\\036${mark}:%s\\036" "$PWD"' EXIT\n${command}`
    return { argv: ['sh', '-c', LAUNCH, 'sh', script], cwd, env: ENV }
  }
  const script = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    // Sin `Stop`, si no puede entrar sigue de largo y el comando corre en C:\Windows.
    'Set-Location -LiteralPath $env:TERMINAL_BOARD_CWD -ErrorAction Stop',
    'try {',
    command,
    '$tbOk = $?',
    `} finally { if ($PWD.Provider.Name -eq 'FileSystem') { [Console]::Out.Write([char]30 + '${mark}:' + $PWD.ProviderPath + [char]30) } }`,
    // $LASTEXITCODE solo habla de programas: un cmdlet que falla se ve en `$?`.
    'if ($tbOk) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }',
  ].join('\n')
  // Windows busca el programa primero en la carpeta de trabajo: un pwsh.exe dentro de un repo ajeno correría.
  return { argv: [program, '-NoLogo', '-NoProfile', '-Command', script], cwd: 'C:\\Windows', env: { ...ENV, TERMINAL_BOARD_CWD: cwd } }
}

export function readOutput(raw: string, mark: string): { output: string; cwd?: string } {
  const found = raw.match(new RegExp(`\\x1e${mark}:([^\\x1e]*)\\x1e`))?.[1]
  const cwd = found && /^(\/|[A-Za-z]:\\|\\\\)/.test(found) && found.search(HIDDEN) < 0 ? found : undefined
  const lines = raw
    // También la marca que llegó por la mitad.
    .replace(new RegExp(`\\x1e${mark}:[^\\x1e]*(?:\\x1e|$)`), '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[ -/]*[0-~]/g, '')
    .replace(/\t/g, '    ')
    .split('\n')
    // Una barra de progreso reescribe su línea con `\r`: queda lo último.
    .map(line => (line.split('\r').filter(Boolean).pop() ?? '').replace(HIDDEN, ''))
  while (lines.length && !lines.at(-1)) lines.pop()
  return { output: lines.slice(-MAX_LINES).join('\n').slice(-MAX_CHARS), cwd }
}

// El prompt de oh-my-posh en líneas y colores. Su tema usa colores RGB; el resto de los códigos se ignora.
export function readPrompt(raw: string): Span[][] {
  let color: string | undefined
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map(line => {
      const spans: Span[] = []
      for (const [, codes, text] of `\x1b[m${line}`.matchAll(/\x1b\[([\d;]*)m([^\x1b]*)/g)) {
        const rgb = codes!.match(/^38;2;(\d+);(\d+);(\d+)$/)
        if (rgb) color = `#${rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('')}`
        else if (codes === '0' || codes === '39') color = undefined
        const shown = text!.replace(HIDDEN, '')
        if (shown) spans.push({ text: shown, color })
      }
      return spans
    })
}

// La misma paleta que zshrc y profile.ps1.
const COLOR = { command: '#C79BFF', option: '#7AB8FF', string: '#86E89A', variable: '#FFDF61', operator: '#56B6C2', comment: '#6B5448', path: '#D4874E', text: '#E8E0D4' }
const TOKEN = /(\s+)|(#[^\n]*)|('[^']*'?|"(?:\\[\s\S]|[^"\\])*"?)|([|&;<>()]+)|((?:\\[\s\S]|[^\s'"|&;<>()\\])+|\\)/g
// Lo que sigue a estas palabras también es un comando.
const BEFORE_COMMAND = /^(sudo|env|exec|time|nohup|command|if|then|else|elif|while|until|do|!|\{)$/

// Cada color es un nodo del panel, que tiene un tope: un pegado enorme va sin colores.
const MAX_TOKENS = 120

// El comando en líneas y colores. Sin consultar si existe: no hay rojo para uno mal escrito.
export function paintCommand(command: string): Span[][] {
  const lines: Span[][] = [[]]
  let isCommand = true
  let before = ''
  let tokens = 0
  for (const [token, space, comment, string, operator, word] of command.matchAll(TOKEN)) {
    if (++tokens > MAX_TOKENS) return [[{ text: command }]]
    let color: string | undefined
    if (space) isCommand ||= space.includes('\n')
    else if (comment && !/\S$/.test(before)) color = COLOR.comment
    else if (string) color = COLOR.string
    else if (operator) {
      color = COLOR.operator
      isCommand = !/[<>]/.test(operator)
    } else if (word && isCommand && /^\w+=/.test(word)) color = COLOR.variable
    else if (word && isCommand) {
      color = COLOR.command
      isCommand = BEFORE_COMMAND.test(word)
    } else if (word?.startsWith('-')) color = COLOR.option
    else if (word?.startsWith('$')) color = COLOR.variable
    else if (word && /^(~|\.{1,2}($|[\\/])|[\\/]|[A-Za-z]:\\)/.test(word)) color = COLOR.path
    else color = COLOR.text
    before = token
    token.split('\n').forEach((text, i) => {
      if (i) lines.push([])
      if (text) lines.at(-1)!.push({ text, color })
    })
  }
  return lines
}

// Solo letras de una columna: con otras, lo dibujado no caería sobre lo escrito.
export const isDrawable = (text: string) => !hasHidden(text) && /^[\n -~\u00a1-\u024f\u2010-\u2027]*$/.test(text)

// Cuántas filas ocupa en el campo, que corta por palabras y deja lugar para el cursor.
export function rowsOf(text: string, width: number): number {
  let rows = 0
  for (const line of text.split('\n')) {
    rows++
    let column = 0
    line.split(' ').forEach((word, i) => {
      if (i) {
        if (column >= width) {
          rows++
          column = 0
        }
        column++
      }
      const isLong = word.length > width
      const isCut = isLong ? Math.floor((word.length - 1) / width) <= Math.floor((word.length - (width - column) - 1) / width) : column + word.length > width
      if (isCut && column) {
        rows++
        column = 0
      }
      const end = column + word.length
      if (isLong) rows += Math.ceil(end / width) - 1
      column = isLong ? ((end - 1) % width) + 1 : end
    })
    if (column >= width) rows++
  }
  return rows
}

const hasHidden = (text: string) => text.replace(/\n/g, '').search(HIDDEN) >= 0

export type Shell = 'zsh' | 'bash' | 'powershell'

// zsh guarda algunos bytes como 0x83 y el byte con el bit 5 cambiado (una `á`, por ejemplo).
export function decodeHistory(base64: string, shell: Shell): string {
  const bytes = Uint8Array.from(atob(base64), x => x.charCodeAt(0))
  if (shell !== 'zsh') return new TextDecoder().decode(bytes)
  const plain: number[] = []
  for (let i = 0; i < bytes.length; i++) plain.push(bytes[i] === 0x83 && i + 1 < bytes.length ? bytes[++i]! ^ 32 : bytes[i]!)
  return new TextDecoder().decode(new Uint8Array(plain))
}

// El historial del shell, del más viejo al más nuevo. Lo que no se podría dibujar tal cual queda afuera.
export function readHistory(raw: string, shell: Shell): string[] {
  // Una línea que termina en `\` (en PowerShell, en `) sigue en la otra.
  const commands = raw
    .replace(/\r/g, '')
    .replace(shell === 'powershell' ? /`\n/g : shell === 'zsh' ? /\\\n/g : /$^/g, '\0')
    .split('\n')
    .filter(x => shell !== 'bash' || !/^#\d+$/.test(x))
    .map(x => (shell === 'zsh' ? x.replace(/^: \d+:\d+;/, '') : x).replace(/\0/g, '\n'))
  return commands.map(x => x.trim()).filter(x => x && !hasHidden(x) && !x.includes('\ufffd'))
}

// Lo que falta para completar el último comando que empieza igual.
export function suggestionFor(draft: string, ...histories: string[][]): string {
  if (!draft.trim() || draft.includes('\n')) return ''
  for (const history of histories) {
    const found = history.findLast(x => x.length > draft.length && x.startsWith(draft) && !x.includes('\n'))
    if (found) return found.slice(draft.length)
  }
  return ''
}
