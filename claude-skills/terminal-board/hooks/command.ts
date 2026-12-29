// Cómo se arma el comando y cómo se limpia lo que escribe. Sin `$`.

const MAX_LINES = 200
const MAX_CHARS = 8_000
export const MAX_RAW = 200_000

// Controles, y los caracteres invisibles o que invierten el sentido del texto: no se dibujan.
const HIDDEN = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu

// Sin terminal real: que los programas no pinten colores, no abran un paginador ni pidan claves de git.
const ENV = { TERM: 'dumb', NO_COLOR: '1', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }

// Cada comando corre en su propio shell; al salir dice en qué carpeta quedó, y así un `cd` vale para
// el siguiente. `mark` cambia en cada comando: con una fija, la salida podría elegir esa carpeta.
// No se leen los alias: un shell interactivo sin terminal es lento y escribe avisos.
export function requestOf(command: string, cwd: string, mark: string, isWindows: boolean, program = 'pwsh') {
  if (!isWindows) {
    const script = `trap 'printf "\\036${mark}:%s\\036" "$PWD"' EXIT\n${command}`
    return { argv: ['sh', '-c', 'exec "${SHELL:-sh}" -c "$1"', 'sh', script], cwd, env: ENV }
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

export const shortPath = (path: string) => path.replace(/^(\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[\\/]|$)/, '~')

export function duration(ms: number) {
  const s = Math.max(0, ms) / 1000
  return s < 10 ? `${s.toFixed(1)}s` : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}s`
}
