export type Entry = {
  name: string
  isDir: boolean
  size: number
  mtimeMs: number
}

export type Touch = {
  path: string
  kind: 'read' | 'edit'
  at: number
}

export type Activity = {
  verb: 'read' | 'edit' | 'search'
  target: string
  at: number
  isDone: boolean
}

export type Files = {
  root: string
  // Prefijo del root dentro del repo: git status da rutas desde la raíz del repo.
  repoPrefix: string
  isRepo: boolean
  branch: string
  ahead: number
  behind: number
  dirty: string[]
  // Archivos tocados que git vio con cambios: solo esos pasan a "commiteado".
  seenDirty: string[]
  now?: Activity
  touched: Touch[]
  expanded: string[]
  listings: Record<string, Entry[]>
  query: string
  allFiles: string[]
  showSizes: boolean
  showHidden: boolean
  isTreeOpen: boolean
  // Archivo tocado en el árbol o en los resultados, con sus acciones a la vista.
  selected: string
}

export type GitCommit = { hash: string; subject: string; when: string }

// Lo que muestra y hace la sección GIT; se lee de git al abrir el panel y tras cada acción.
export type GitView = {
  isOpen: boolean
  staged: string[]
  unstaged: string[]
  log: GitCommit[]
  branches: string[]
  isBranchesOpen: boolean
  // Subsecciones plegadas, por nombre (`stage`, `changes`, `log`).
  folded: string[]
  // Acción en curso (`fetch`, `pull`, `push`, `stage`, `unstage`, `switch`, `switch -c`, `commit`); vacío si no hay.
  busy: string
  // Mensaje del commit que se está escribiendo.
  message: string
  // Nombre de la rama que se está escribiendo para crear.
  newBranch: string
  isCreatingBranch: boolean
  // Operación que espera un sí o un no.
  confirm: '' | 'pull' | 'push'
  diffFor: string
  diff: string
}

// Aparte de Files: el reloj se escribe seguido mientras dura un brillo.
export type Tick = { now: number }

declare module 'claude-code' {
  interface PluginState {
    'file-board': { files: Shaped<Files>; tick: Shaped<Tick>; git: Shaped<GitView> }
  }
}
