export type Span = { text: string; color?: string }

export type Entry = {
  id: number
  // El prompt que se veía al enviarlo, por líneas.
  prompt: Span[][]
  command: string
  output: string
  isRunning: boolean
}

export type Terminal = {
  // Carpeta de la sesión; si cambia (/cd), la terminal arranca de nuevo ahí.
  root: string
  cwd: string
  // Vacío mientras se calcula: el campo no muestra una carpeta que ya no es.
  prompt: Span[][]
  entries: Entry[]
  history: string[]
  draft: string
  // Lo último que el panel puso en el campo; lo que se escribe queda solo en `draft`.
  sent: string
  isWindows: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'terminal-board': { terminal: Shaped<Terminal> }
  }
}
