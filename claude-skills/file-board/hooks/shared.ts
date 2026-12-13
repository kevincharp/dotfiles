import type { Files } from '../types'

export const PANE = 'file-board'
export const CLEAN = '#3fb950'

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
export const FILES_SHAPE = 'files-5'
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

// Texto que viene de git (diff, asuntos, errores) puede traer ESC u otros controles: se quitan antes de dibujarlo.
export const plain = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')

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
