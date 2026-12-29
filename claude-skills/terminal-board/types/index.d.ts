export type Entry = {
  id: number
  command: string
  cwd: string
  output: string
  state: 'running' | 'done' | 'stopped' | 'failed'
  exit?: number
  startedAt: number
  endedAt?: number
}

export type Terminal = {
  // Carpeta de la sesión; si cambia (/cd), la terminal arranca de nuevo ahí.
  root: string
  cwd: string
  entries: Entry[]
  draft: string
  isWindows: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'terminal-board': { terminal: Shaped<Terminal> }
  }
}
