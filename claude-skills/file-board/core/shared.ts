// Lo común al núcleo del panel de archivos: la interfaz de E/S que implementa cada herramienta
// (Claude Code, opencode), el estado inicial y utilidades.
import type { Entry, Files, GitView } from '../types'

export type RunResult = { exitCode: number; stdout: string; stderr: string }
export type RunOptions = { cwd?: string; timeoutMs?: number; env?: Record<string, string> }

// Con esto falla `Host.run` si el programa no está instalado; cualquier otra falla es de otro tipo.
export class NotInstalledError extends Error {}

export interface Host {
  // Quién usa las herramientas, como lo nombran los textos del panel ("Claude", "Agent").
  agent: string
  // La carpeta de la sesión; sigue a un /cd.
  root(): Promise<string>
  // Falla si la carpeta no se puede leer.
  list(dir: string): Promise<Entry[]>
  // Falla si el comando no arranca o no termina a tiempo; cualquier código de salida resuelve.
  run(argv: string[], opts?: RunOptions): Promise<RunResult>
  now(): Promise<number>
  toast(message: string): Promise<void>
  // Lo manda el panel, no la persona.
  submit(text: string): Promise<void>
  // Lleva el teclado al campo del panel con esa clave.
  focus(key: string): Promise<void>
  files(): Promise<Files>
  updateFiles(change: (prev: Files) => Files): Promise<void>
  git(): Promise<GitView>
  updateGit(change: (prev: GitView) => GitView): Promise<void>
}

export const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Las acciones de los botones, que nadie espera: si una falla, avisa.
export const withErrors = <T extends Record<string, (...args: never[]) => unknown>>(host: Host, actions: T): T =>
  Object.fromEntries(
    Object.entries(actions).map(([name, act]) => [
      name,
      async (...args: never[]) => {
        try {
          await act(...args)
        } catch (err) {
          await host.toast(`This action did not finish: ${reasonOf(err)}`)
        }
      },
    ]),
  ) as T

export const CLEAN = '#3fb950'

export const FILES_INITIAL: Files = {
  root: '',
  repoPrefix: '',
  isRepo: false,
  branch: '',
  ahead: 0,
  behind: 0,
  dirty: [],
  seenDirty: [],
  touched: [],
  expanded: [],
  listings: {},
  query: '',
  allFiles: [],
  showSizes: false,
  showHidden: true,
  isTreeOpen: true,
  selected: '',
}

export const GIT_INITIAL: GitView = {
  isOpen: false,
  staged: [],
  renames: [],
  unstaged: [],
  log: [],
  branches: [],
  remoteBranches: [],
  defaultBranch: 'main',
  isBranchesOpen: false,
  folded: ['log'],
  busy: '',
  message: '',
  newBranch: '',
  isCreatingBranch: false,
  confirm: '',
  confirmAt: 0,
  confirmRoot: '',
  confirmBranch: '',
  deleteTarget: '',
  deleteScope: '',
  diffFor: '',
  diff: '',
}

export const toPosix = (p: string) => p.replace(/\\/g, '/')

// Texto que viene de git (diff, asuntos, errores) puede traer ESC u otros controles: se quitan antes de dibujarlo.
export const plain = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')

// Un nombre de archivo en una sola línea: puede traer saltos, tabs o ESC, y se dibujan como `?`.
export const shownName = (path: string) => path.replace(/[\x00-\x1f\x7f-\x9f]/g, '?')

// Emoji por extensión.
const FILE_ICONS: Record<string, string> = {
  js: '📜', mjs: '📜', ts: '🔷', tsx: '⚛️', jsx: '⚛️', json: '🧾', md: '📝', sh: '🐚', ps1: '🐚',
  py: '🐍', lua: '🌙', toml: '⚙️', yml: '⚙️', yaml: '⚙️', css: '🎨', html: '🌐', lock: '🔒',
  png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', svg: '🖼️', webp: '🖼️', pdf: '📕', txt: '📄',
  env: '🔑', gitignore: '🙈', rs: '🦀', go: '🐹', sql: '🗄️', zip: '📦', tar: '📦', gz: '📦',
}
export const iconOf = (name: string) => FILE_ICONS[name.split('.').pop()?.toLowerCase() ?? ''] ?? '📄'

// Una carpeta nueva llega de git como `carpeta/`, sin sus archivos.
export const isDirtyIn = (dirty: readonly string[], rel: string) =>
  dirty.some(d => d === rel || (d.endsWith('/') && rel.startsWith(d)) || d.startsWith(`${rel}/`))
