import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Activity, Entry, Files, GitView, Tick, Touch } from '../types'

const PANE = 'file-board'
const MAX_TREE_ROWS = 300
const MAX_TOUCHED = 8
const MAX_RESULTS = 30
// El brillo recorre el nombre mientras Claude usa el archivo y unos segundos después.
const SHIMMER_MS = 4000
const TICK_MS = 100

// Leído, editado y sin commitear van en la leyenda; commiteado, solo en su etiqueta.
const READ = '#bc8cff'
const ACTIVITY = '#a371f7'
const ACTIONS = '#f85149'
const EDIT = '#f0883e'
const DIRTY = '#e3b341'
const CLEAN = '#3fb950'

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const files = atom(
  { plugin: 'file-board', key: 'files' } as const,
  {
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
  } as Files,
  { shape: 'files-5' },
)
const git = atom(
  { plugin: 'file-board', key: 'git' } as const,
  { isOpen: false, staged: [], unstaged: [], log: [], branches: [], isBranchesOpen: false, folded: ['log'], busy: '', message: '', newBranch: '', isCreatingBranch: false, confirm: '', diffFor: '', diff: '' } as GitView,
  { shape: 'git-6' },
)
const GIT = '#f0883e'
// Sin pedir nada por la terminal: si falta una clave o una contraseña, falla en vez de colgarse.
const GIT_NET_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }
const MAX_DIFF_LINES = 40
// Texto que viene de git (diff, asuntos, errores) puede traer ESC u otros controles: se quitan antes de dibujarlo.
const plain = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
const tick = atom({ plugin: 'file-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })
// Sin brillo, el reloj avanza cada medio minuto: alcanza para "hace 3m" y la antigüedad.
const AGE_TICK_MS = 30_000
// Con el panel abierto, trae las ramas remotas cada tanto para que ↓N vea lo que se pushea desde otra PC.
const AUTO_FETCH_MS = 60_000
// Con el panel abierto relee `git status` seguido, para ver también lo que se edita fuera de Claude.
const STATUS_POLL_MS = 3_000
const LOG_POLL_MS = 15_000

// Emoji por extensión.
const FILE_ICONS: Record<string, string> = {
  js: '📜', mjs: '📜', ts: '🔷', tsx: '⚛️', jsx: '⚛️', json: '🧾', md: '📝', sh: '🐚', ps1: '🐚',
  py: '🐍', lua: '🌙', toml: '⚙️', yml: '⚙️', yaml: '⚙️', css: '🎨', html: '🌐', lock: '🔒',
  png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', svg: '🖼️', webp: '🖼️', pdf: '📕', txt: '📄',
  env: '🔑', gitignore: '🙈', rs: '🦀', go: '🐹', sql: '🗄️', zip: '📦', tar: '📦', gz: '📦',
}
const iconOf = (name: string) => FILE_ICONS[name.split('.').pop()?.toLowerCase() ?? ''] ?? '📄'

const toPosix = (p: string) => p.replace(/\\/g, '/')
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')
const baseOf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)
// En Windows la letra de unidad puede llegar como c: o C:; se compara sin distinguir mayúsculas.
const lowerDrive = (p: string) => (/^[A-Za-z]:/.test(p) ? p.charAt(0).toLowerCase() + p.slice(1) : p)
const relTo = (root: string, abs: string) => {
  const p = lowerDrive(toPosix(abs))
  const base = lowerDrive(root)
  if (p === base) return ''
  return p.startsWith(`${base}/`) ? toPosix(abs).slice(root.length + 1) : undefined
}
const ancestors = (rel: string) => {
  const parts = rel.split('/').slice(0, -1)
  return ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]
}
// Una carpeta nueva llega de git como `carpeta/`, sin sus archivos.
const isDirtyIn = (dirty: readonly string[], rel: string) =>
  dirty.some(d => d === rel || (d.endsWith('/') && rel.startsWith(d)) || d.startsWith(`${rel}/`))
const isDirty = (f: Files, rel: string) => isDirtyIn(f.dirty, rel)

const fmtAge = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}
const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`

async function loadDir($: EngineInterface, root: string, rel: string): Promise<Entry[]> {
  const list = await $.fs.list(rel ? `${root}/${rel}` : root).catch(() => [])
  return list
    .map(e => ({ name: e.name, isDir: e.kind === 'dir', size: e.size, mtimeMs: e.mtimeMs }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
}

async function refreshGit($: EngineInterface) {
  const f = await read($, files)
  if (!f.root) return
  // quotePath=false: sin eso git escapa las tildes (`t\303\251cnicas.md`).
  const st = await $.process.run(['git', '--no-optional-locks', '-C', f.root, '-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-b'])
  if (st.exitCode !== 0) {
    await update($, files, prev => ({ ...prev, isRepo: false, branch: '', dirty: [] }))
    return
  }
  const [head = '', ...lines] = st.stdout.split('\n')
  const branch = (head.replace(/^## /, '').split('...')[0] ?? '').replace(/^No commits yet on /, '')
  const ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0)
  const behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0)
  const dirty = lines
    .filter(Boolean)
    .map(l => l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, ''))
    .filter(p => p.startsWith(f.repoPrefix))
    .map(p => p.slice(f.repoPrefix.length))
  // XY de `status --porcelain`: X es el stage, Y el árbol de trabajo; `??` es archivo nuevo.
  const entries = lines
    .filter(Boolean)
    .map(l => ({ x: l[0] ?? ' ', y: l[1] ?? ' ', path: l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, '') }))
    .filter(e => e.path.startsWith(f.repoPrefix))
    .map(e => ({ ...e, path: e.path.slice(f.repoPrefix.length) }))
  const staged = entries.filter(e => e.x !== ' ' && e.x !== '?').map(e => e.path)
  const unstaged = entries.filter(e => e.y !== ' ' || e.x === '?').map(e => e.path)
  await update($, git, prev => ({ ...prev, staged, unstaged }))
  await update($, files, prev => ({
    ...prev,
    isRepo: true,
    branch,
    ahead,
    behind,
    dirty,
    seenDirty: [...new Set([...prev.seenDirty, ...prev.touched.map(t => t.path).filter(p => isDirtyIn(dirty, p))])],
  }))
}

const gitIn = async ($: EngineInterface, args: string[], isNetwork = false) => {
  const f = await read($, files)
  return $.process.run(['git', '-C', f.root, '-c', 'core.quotePath=false', ...args], {
    timeoutMs: isNetwork ? 90_000 : 30_000,
    ...(isNetwork ? { env: GIT_NET_ENV } : {}),
  })
}

async function loadGitLog($: EngineInterface) {
  const r = await gitIn($, ['log', '-n', '8', '--pretty=format:%h%x09%s%x09%cr']).catch(() => undefined)
  const log = r?.exitCode === 0 ? r.stdout.split('\n').filter(Boolean).map(l => {
    const [hash = '', subject = '', when = ''] = plain(l).split('\t')
    return { hash, subject, when }
  }) : []
  const rb = await gitIn($, ['branch', '--format=%(refname:short)']).catch(() => undefined)
  const branches = rb?.exitCode === 0 ? plain(rb.stdout).split('\n').filter(Boolean) : []
  await update($, git, prev => ({ ...prev, log, branches }))
}

// Corre una operación de git sin trabar el panel: marca `busy`, avisa el resultado y relee el estado.
async function runGitAction($: EngineInterface, name: string, args: string[], isNetwork = false) {
  if ((await read($, git)).busy) {
    await $.ui.toast('Git is busy with another action; try again in a moment.')
    return
  }
  await update($, git, prev => ({ ...prev, busy: name, confirm: '' as const }))
  try {
    const r = await gitIn($, args, isNetwork)
    const detail = plain((r.stderr || r.stdout).trim()).split('\n')[0] ?? ''
    await $.ui.toast(r.exitCode === 0 ? `git ${name}: done${detail ? ` · ${detail}` : ''}` : `git ${name} failed: ${detail}`)
  } catch (err) {
    await $.ui.toast(`git ${name} did not finish: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, git, prev => ({ ...prev, busy: '' }))
  }
  await refreshGit($)
  await loadGitLog($)
  await loadAllFiles($)
}

// Commitea lo que está en stage con el mensaje escrito; sin mensaje no hace nada.
async function commitStaged($: EngineInterface) {
  const message = (await read($, git)).message.trim().replace(/\s+/g, ' ')
  if (!message) {
    await $.ui.toast('Write a commit message first.')
    return
  }
  // $.process.run corre git sin los hooks del repo: el sensor de secretos va a mano.
  const { root } = await read($, files)
  const scan = await $.process
    .run(['gitleaks', 'git', '--pre-commit', '--staged', '--redact', '--no-banner', '--log-level', 'warn'], { cwd: root, timeoutMs: 60_000 })
    .catch(() => undefined)
  if (!scan) await $.ui.toast('gitleaks is not installed: this commit was not scanned for secrets.')
  else if (scan.exitCode !== 0) {
    await $.ui.toast('Commit blocked: gitleaks found a possible secret in the staged changes.')
    return
  }
  await runGitAction($, 'commit', ['commit', '-m', message], true)
  if (!(await read($, git)).busy) await update($, git, prev => (prev.staged.length === 0 ? { ...prev, message: '' } : prev))
}

// Crea la rama desde donde está parado y se pasa a ella; git valida el nombre.
async function createBranch($: EngineInterface) {
  const name = (await read($, git)).newBranch.trim()
  // Enter con el campo vacío cancela y vuelve al botón.
  if (!name) {
    await update($, git, prev => ({ ...prev, isCreatingBranch: false }))
    return
  }
  if (name.startsWith('-')) {
    await $.ui.toast('Write a valid branch name first.')
    return
  }
  await runGitAction($, 'switch -c', ['switch', '-c', name])
  await update($, git, prev => (prev.branches.includes(name) ? { ...prev, newBranch: '', isCreatingBranch: false } : prev))
}

async function pushBranch($: EngineInterface) {
  const f = await read($, files)
  const upstream = await gitIn($, ['rev-parse', '--abbrev-ref', '@{u}']).catch(() => undefined)
  await runGitAction($, 'push', upstream?.exitCode === 0 ? ['-c', 'push.default=simple', 'push'] : ['push', '-u', 'origin', f.branch], true)
}

async function showDiff($: EngineInterface, path: string, isStaged: boolean) {
  const g = await read($, git)
  const id = `${isStaged ? 's' : 'u'}:${path}`
  if (g.diffFor === id) {
    await update($, git, prev => ({ ...prev, diffFor: '', diff: '' }))
    return
  }
  const r = await gitIn($, isStaged ? ['diff', '--no-color', '--cached', '--', path] : ['diff', '--no-color', '--', path]).catch(() => undefined)
  const lines = plain(r?.stdout ?? '').split('\n')
  const diff = lines.length > 1 ? lines.slice(0, MAX_DIFF_LINES).join('\n') + (lines.length > MAX_DIFF_LINES ? '\n…' : '') : '(new file or no changes to show)'
  await update($, git, prev => ({ ...prev, diffFor: id, diff }))
}

// Tipos que el sistema ejecuta en vez de mostrar: un repo ajeno podría traer uno.
const LAUNCHABLE = /\.(exe|bat|cmd|com|scr|lnk|msi|ps1|psm1|vbs|vbe|vb|ws|wsf|wsh|js|jse|hta|reg|jar|py|pyw|msc|cpl|pif|scf|chm|msp|mst|application|appref-ms|settingcontent-ms|desktop|sh|run|appimage|command|app|url)$/i

// Abre el archivo con el programa que el sistema tiene asociado a su tipo (el que elegiste vos).
async function openWithDefault($: EngineInterface, rel: string) {
  if (LAUNCHABLE.test(rel)) {
    await $.ui.toast(`Open is disabled for ${rel}: the system would run it.`)
    return
  }
  const { root } = await read($, files)
  const path = `${root}/${rel}`
  const argv = /^[A-Za-z]:/.test(root) ? ['explorer.exe', path.replace(/\//g, '\\')] : ['xdg-open', path]
  const r = await $.process.run(argv, { timeoutMs: 10_000 }).catch(() => undefined)
  // explorer.exe devuelve 1 aunque abra bien.
  if (!r || (r.exitCode !== 0 && argv[0] === 'xdg-open')) await $.ui.toast(`Could not open ${rel} with the default app.`)
}

// Sin `asUser`: lo escribe el panel, no la persona.
async function askAboutFile($: EngineInterface, rel: string) {
  try {
    await $.prompt.submit({ text: `Leé @${rel} y resumime de qué trata.` })
  } catch {
    await $.ui.toast(`Could not send ${rel} to the session.`)
  }
}

async function loadAllFiles($: EngineInterface) {
  const f = await read($, files)
  const ls = await $.process.run(['git', '-C', f.root, '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard'])
  const allFiles = ls.exitCode === 0 ? ls.stdout.split('\n').filter(Boolean).slice(0, 20_000) : []
  await update($, files, prev => ({ ...prev, allFiles }))
}

// Abre las carpetas que llevan al archivo y carga las que falten.
async function reveal($: EngineInterface, rel: string, reload = false) {
  const f = await read($, files)
  const dirs = ancestors(rel)
  const missing = dirs.filter(d => reload || !f.listings[d])
  const loaded = await Promise.all(missing.map(async d => [d, await loadDir($, f.root, d)] as const))
  await update($, files, prev => ({
    ...prev,
    expanded: [...new Set([...prev.expanded, ...dirs.filter(Boolean)])],
    listings: { ...prev.listings, ...Object.fromEntries(loaded) },
  }))
}

async function track($: EngineInterface, activity: Activity, touched?: Touch) {
  await update($, files, prev => {
    const others = prev.touched.filter(t => t.path !== touched?.path)
    const old = prev.touched.find(t => t.path === touched?.path)
    // Un archivo editado no vuelve a "leído" porque Claude lo relea.
    const merged = touched && { ...touched, kind: old?.kind === 'edit' ? ('edit' as const) : touched.kind }
    return {
      ...prev,
      now: activity,
      touched: merged ? [merged, ...others].slice(0, 50) : prev.touched,
    }
  })
}

async function finish($: EngineInterface) {
  const clock = await $.clock.now()
  await update($, files, prev => (prev.now ? { ...prev, now: { ...prev.now, isDone: true, at: clock } } : prev))
}

async function beforeFileTool($: EngineInterface, verb: 'read' | 'edit', abs: string) {
  const f = await read($, files)
  const rel = relTo(f.root, abs)
  const at = await $.clock.now()
  await track($, { verb, target: rel ?? toPosix(abs), at, isDone: false }, rel === undefined ? undefined : { path: rel, kind: verb, at })
  if (rel !== undefined) await reveal($, rel)
  return rel
}

async function afterFileTool($: EngineInterface, verb: 'read' | 'edit', rel: string | undefined) {
  await finish($)
  if (verb !== 'edit') return
  // Un archivo nuevo aparece en el árbol y cambia el estado de git.
  if (rel !== undefined) await reveal($, rel, true)
  await refreshGit($)
}

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

// Carga la raíz de la sesión desde cero; `$.session.root()` sigue a un /cd.
async function loadRoot($: EngineInterface, root: string) {
  const prefix = await $.process.run(['git', '-C', root, 'rev-parse', '--show-prefix'])
  const listing = await loadDir($, root, '')
  await update($, files, prev => ({
    ...prev,
    root,
    repoPrefix: prefix.exitCode === 0 ? prefix.stdout.trim() : '',
    expanded: prev.root === root ? prev.expanded : [],
    listings: { ...(prev.root === root ? prev.listings : {}), '': listing },
    allFiles: prev.root === root ? prev.allFiles : [],
  }))
}

// El atajo tiene poco margen por pulsación (en Windows, lanzar git ya lo supera): abre el panel
// sin esperar nada y deja la carga para el primer tick del reloj.
let needsLoad = false

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  needsLoad = true
  await $.ui.open({ id: PANE, title: 'Files' })
  return true
}

// Carga la raíz y el estado de git la primera vez tras abrir el panel.
async function loadOnOpen($: EngineInterface) {
  const root = toPosix(await $.session.root())
  if (root !== (await read($, files)).root) await loadRoot($, root)
  await refreshGit($)
  await loadGitLog($)
  const now = await $.clock.now()
  await update($, tick, () => ({ now }))
}

// Espejo de `git.isCreatingBranch` que escribe el dibujo, para leerlo en `ui.key` sin llamar a `$`.
let isCreatingBranchNow = false
let lastFetchAt = 0
let isFetching = false
let lastStatusAt = 0
let lastLogAt = 0
let isPolling = false

// Lectura de solo lectura, en segundo plano; sin solaparse con la anterior.
async function pollGit($: EngineInterface, withLog: boolean) {
  isPolling = true
  try {
    if (!(await read($, files)).isRepo) return
    await refreshGit($)
    if (withLog) await loadGitLog($)
  } catch {
    // Un fallo suelto de git se reintenta en la próxima vuelta.
  } finally {
    isPolling = false
  }
}

// Fetch en segundo plano y en silencio: no avisa si falla (sin red, sin clave).
async function autoFetch($: EngineInterface) {
  isFetching = true
  try {
    const f = await read($, files)
    if (!f.isRepo || (await read($, git)).busy) return
    const r = await gitIn($, ['fetch', '--quiet'], true).catch(() => undefined)
    if (r?.exitCode === 0) await refreshGit($)
  } finally {
    isFetching = false
  }
}

// Con el panel cerrado no escribe nada; abierto, cada 100 ms mientras hay brillo.
async function advanceClock($: EngineInterface) {
  if (!(await isPaneOpen($))) return
  if (needsLoad) {
    needsLoad = false
    const now0 = await $.clock.now()
    await loadOnOpen($)
    lastFetchAt = 0
    lastStatusAt = now0
    lastLogAt = now0
  }
  const [f, t, now] = await Promise.all([read($, files), read($, tick), $.clock.now()])
  const isShimmering = !!f.now && f.now.verb !== 'search' && (!f.now.isDone || now - f.now.at < SHIMMER_MS + TICK_MS)
  if (!isPolling && now - lastStatusAt >= STATUS_POLL_MS) {
    const withLog = now - lastLogAt >= LOG_POLL_MS
    lastStatusAt = now
    if (withLog) lastLogAt = now
    void pollGit($, withLog)
  }
  if (!isFetching && now - lastFetchAt >= AUTO_FETCH_MS) {
    lastFetchAt = now
    void autoFetch($)
  }
  if (isShimmering || now - t.now >= AGE_TICK_MS) await update($, tick, () => ({ now }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'files-board', description: 'Open or close the files panel (shortcut: alt+e)' })
    // La raíz de la sesión, no `e.cwd`: ese puede ser donde quedó la terminal de Bash.
    await loadRoot($, toPosix(await $.session.root().catch(() => e.cwd)))
    await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
    const now = await $.clock.now()
    await update($, tick, () => ({ now }))
    if (e.isInteractive) {
      await refreshGit($)
      let isTicking = false
      $.clock.every(TICK_MS, () => {
        if (isTicking) return
        isTicking = true
        void advanceClock($).finally(() => {
          isTicking = false
        })
      })
    }
    return next(e)
  })

  // try/finally: si la herramienta falla, la tarjeta no queda en "AHORA".
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const rel = await beforeFileTool($, 'read', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool($, 'read', rel)
    }
  })
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const rel = await beforeFileTool($, 'edit', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool($, 'edit', rel)
    }
  })
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const rel = await beforeFileTool($, 'edit', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool($, 'edit', rel)
    }
  })
  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const rel = await beforeFileTool($, 'edit', e.notebook_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool($, 'edit', rel)
    }
  })

  on('tool.call', { tool: 'Grep' }, async ($, e, next) => {
    await track($, { verb: 'search', target: e.pattern, at: await $.clock.now(), isDone: false })
    try {
      return await next(e)
    } finally {
      await finish($)
    }
  })
  on('tool.call', { tool: 'Glob' }, async ($, e, next) => {
    await track($, { verb: 'search', target: e.pattern, at: await $.clock.now(), isDone: false })
    try {
      return await next(e)
    } finally {
      await finish($)
    }
  })

  // Un comando puede commitear, cambiar de rama o crear archivos.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    await refreshGit($)
    return ran
  })

  // Al salir del campo de nueva rama (otro elemento o fuera del panel) vuelve el botón.
  on('ui.focus', async ($, e, next) => {
    // Solo cuando la persona mueve el foco a otro elemento: al tocar el botón, el motor también lo mueve.
    const isElsewhere = e.origin.kind === 'person' && !!e.element && e.element !== 'new-branch' && e.element !== 'branch-create-toggle'
    if (e.requestId === PANE && isElsewhere && (await read($, git)).isCreatingBranch) {
      await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
    }
    return next(e)
  })

  // Esc, o cualquier tecla fuera del panel (click en el prompt y seguir escribiendo), cierra el campo de nueva rama.
  on('ui.key', async ($, e, next) => {
    // Corre en cada tecla: sin el campo abierto no toca `$`, por el límite de 50 ms.
    if (!isCreatingBranchNow || (e.key !== 'escape' && e.requestId === PANE)) return next(e)
    isCreatingBranchNow = false
    await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
    // El Esc que cerró el campo no sigue: no debe cerrar ni plegar el panel.
    return e.key === 'escape' ? {} : next(e)
  })

  on('ui.key', { key: 'e', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'files-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Files panel opened.' : 'Files panel closed.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const f = await read($, files)
    const g = await read($, git)
    isCreatingBranchNow = g.isCreatingBranch
    const clock = (await read($, tick)).now
    const width = Math.max(30, (e.props.bodyColumns || 50) - 2)

    const extBadge = (name: string) => <Text>{iconOf(name)} </Text>
    const pill = (label: string, color: string) => (
      <Text color={color} bold>
        {' '}
        {label}{' '}
      </Text>
    )
    const touchState = (t: Touch) => {
      if (f.now && !f.now.isDone && f.now.target === t.path)
        return f.now.verb === 'edit' ? pill('editing', EDIT) : pill('reading', READ)
      if (t.kind === 'read') return pill('read', READ)
      if (isDirty(f, t.path)) return pill('uncommitted', DIRTY)
      return f.seenDirty.includes(t.path) ? pill('committed', CLEAN) : pill('edited', EDIT)
    }
    const nameColor = (rel: string) => {
      const t = f.touched.find(x => x.path === rel)
      if (t) return t.kind === 'edit' ? EDIT : READ
      return isDirty(f, rel) ? DIRTY : undefined
    }
    const isHot = (rel: string) =>
      !!f.now && f.now.verb !== 'search' && f.now.target === rel && (!f.now.isDone || clock - f.now.at < SHIMMER_MS)
    // Una franja clara de tres letras que cruza el nombre en el color de lo que hace.
    const fileName = (rel: string, name: string, bold = false) => {
      if (!isHot(rel)) return (
        <Text color={nameColor(rel)} bold={bold}>
          {name}
        </Text>
      )
      const color = f.now?.verb === 'edit' ? EDIT : READ
      const pos = (Math.floor(clock / 60) % (name.length + 8)) - 4
      return (
        <Text bold>
          {[...name].map((ch, i) => (
            <Text key={String(i)} color={Math.abs(i - pos) <= 1 ? '#ffffff' : color}>
              {ch}
            </Text>
          ))}
        </Text>
      )
    }

    // Tarjeta de arriba: qué hace Claude ahora y el estado de la rama.
    const verbs = { read: 'reading', edit: 'editing', search: 'searching' } as const
    const doneVerbs = { read: 'read', edit: 'edited', search: 'searched' } as const
    const nowColor = f.now?.verb === 'edit' ? EDIT : READ
    const gitButton = (key: string, emoji: string, label: string, color: string, onPress: () => void) => (
      <Box key={key} flexDirection="column" borderStyle="round" borderColor={color} paddingX={2} marginRight={1}>
        <Button key={`${key}-btn`} plain onPress={g.busy ? () => undefined : onPress}>
          <Text color={color} bold>
            {g.busy ? '⏳' : emoji} {label}
          </Text>
        </Button>
      </Box>
    )
    const isFolded = (name: string) => g.folded.includes(name)
    const gitHeading = (name: string, text: string) => (
      <Box key={`fold:${name}`} marginTop={1}>
        <Button
          key={`fold-btn:${name}`}
          plain
          onPress={() => update($, git, prev => ({ ...prev, folded: isFolded(name) ? prev.folded.filter(n => n !== name) : [...prev.folded, name] }))}
        >
          <Text color={GIT} bold>
            {isFolded(name) ? '▸' : '▾'} {text}
          </Text>
        </Button>
      </Box>
    )
    const gitRow = (path: string, isStaged: boolean) => (
      <Box key={`${isStaged ? 's' : 'u'}:${path}`} justifyContent="space-between" marginLeft={1}>
        <Button key={`diff:${isStaged ? 's' : 'u'}:${path}`} plain label={`${iconOf(path)} ${path}`} onPress={() => showDiff($, path, isStaged)} />
        <Button
          key={`${isStaged ? 'unstage' : 'stage'}:${path}`}
          plain
          label={isStaged ? '➖' : '➕'}
          onPress={() => runGitAction($, isStaged ? 'unstage' : 'stage', isStaged ? ['restore', '--staged', '--', path] : ['add', '--', path])}
        />
      </Box>
    )
    const gitSection = f.isRepo && (
      <Box flexDirection="column" borderStyle="round" borderColor={GIT} paddingX={1} marginBottom={1}>
        <Button key="git-toggle" plain onPress={() => update($, git, prev => ({ ...prev, isOpen: !prev.isOpen }))}>
          <Text color={GIT} bold>
            {`${g.isOpen ? '▾' : '▸'} 🔀 GIT · 🌿 ${f.branch}${f.ahead ? ` ↑${f.ahead}` : ''}${f.behind ? ` ↓${f.behind}` : ''}${g.staged.length + g.unstaged.length ? ` · ${g.staged.length} staged · ${g.unstaged.length} changes` : ''}`}
          </Text>
        </Button>
        {g.isOpen && (
          <Box flexDirection="column" marginTop={1}>
            <Box flexDirection="column" borderStyle="round" borderColor={GIT} paddingX={1}>
              <Box>
                <Box marginRight={1}>
                  <Button key="git-branch-btn" plain onPress={() => update($, git, prev => ({ ...prev, isBranchesOpen: !prev.isBranchesOpen }))}>
                    <Text color={GIT} bold>
                      {g.isBranchesOpen ? '▾' : '▸'} 🌿 {f.branch}
                    </Text>
                  </Button>
                </Box>
                <Text dimColor>| </Text>
                {g.isCreatingBranch ? (
                  <Box width={30}>
                    <Input
                      key="new-branch"
                      autoFocus
                      // Sin etiqueta, un campo vacío y sin foco no se ve.
                      label="🌿 "
                      submitLabel="create"
                      value={g.newBranch}
                      onInput={value => update($, git, prev => ({ ...prev, newBranch: value }))}
                      onSubmit={() => createBranch($)}
                    />
                  </Box>
                ) : (
                  <Button
                    key="branch-create-toggle"
                    plain
                    onPress={async () => {
                      await update($, git, prev => ({ ...prev, isCreatingBranch: true }))
                      await $.ui.focus({ requestId: PANE, key: 'new-branch' }).catch(() => undefined)
                    }}
                  >
                    <Text color={CLEAN} bold>
                      ➕ New branch
                    </Text>
                  </Button>
                )}
              </Box>
              {g.isBranchesOpen && (
                <Box flexDirection="column" marginLeft={3}>
                  {g.branches
                    .filter(name => name !== f.branch)
                    .map(name => (
                      <Button key={`switch:${name}`} plain label={`▸ 🌿 ${name}`} onPress={() => runGitAction($, 'switch', ['switch', name])} />
                    ))}
                </Box>
              )}
            </Box>
            <Box marginTop={1}>
              {gitButton('git-fetch', '🔄', 'Fetch', '#58a6ff', () => runGitAction($, 'fetch', ['fetch', '--prune'], true))}
              {gitButton('git-pull', '⬇️', 'Pull', '#3fb950', () => update($, git, prev => ({ ...prev, confirm: 'pull' as const })))}
              {gitButton('git-push', '⬆️', 'Push', '#a371f7', () => update($, git, prev => ({ ...prev, confirm: 'push' as const })))}
            </Box>
            {g.confirm && (
              <Box flexDirection="column" borderStyle="round" borderColor="#e3b341" paddingX={1} marginTop={1}>
                <Text color="#e3b341" bold>
                  ⚠️ {g.confirm === 'pull' ? `Pull (fast-forward only) ${f.branch}?` : `Push ${f.branch}?`}
                </Text>
                <Box>
                  <Box borderStyle="round" borderColor={CLEAN} paddingX={2} marginRight={1}>
                    <Button
                      key="git-yes"
                      plain
                      onPress={() => (g.confirm === 'pull' ? runGitAction($, 'pull', ['pull', '--ff-only'], true) : pushBranch($))}
                    >
                      <Text color={CLEAN} bold>
                        ✅ Yes
                      </Text>
                    </Button>
                  </Box>
                  <Box borderStyle="round" borderColor="#f85149" paddingX={2}>
                    <Button key="git-no" plain onPress={() => update($, git, prev => ({ ...prev, confirm: '' as const }))}>
                      <Text color="#f85149" bold>
                        ⛔ No
                      </Text>
                    </Button>
                  </Box>
                </Box>
              </Box>
            )}
            {gitHeading('stage', `✅ STAGED · ${g.staged.length}`)}
            {!isFolded('stage') &&
              (g.staged.length === 0 ? <Text dimColor>Nothing staged to commit.</Text> : g.staged.map(p => gitRow(p, true)))}
            {g.staged.length > 0 && (
              <Box flexDirection="column" marginTop={1}>
                <Box borderStyle="round" borderDimColor paddingX={1}>
                  <Input
                    key="commit-message"
                    placeholder="✍️ Commit message (type(scope): description)"
                    value={g.message}
                    onInput={value => update($, git, prev => ({ ...prev, message: value }))}
                    onSubmit={() => commitStaged($)}
                  />
                </Box>
                <Box>{gitButton('git-commit', '✅', 'Commit', CLEAN, () => commitStaged($))}</Box>
              </Box>
            )}
            {gitHeading('changes', `✏️ CHANGES · ${g.unstaged.length}`)}
            {!isFolded('changes') &&
              (g.unstaged.length === 0 ? <Text dimColor>No changes.</Text> : g.unstaged.map(p => gitRow(p, false)))}
            {g.diffFor && (
              <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginTop={1}>
                {g.diff.split('\n').map((l, i) => (
                  <Text key={String(i)} wrap="truncate-end" color={l.startsWith('+') ? CLEAN : l.startsWith('-') ? '#f85149' : undefined} dimColor={l.startsWith('@@')}>
                    {l}
                  </Text>
                ))}
              </Box>
            )}
            {gitHeading('log', `🕘 LATEST COMMITS · ${g.log.length}`)}
            {!isFolded('log') &&
              g.log.map(c => (
              <Text key={c.hash} wrap="truncate-end">
                <Text dimColor>{c.hash} </Text>
                {c.subject}
                <Text dimColor> · {c.when}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
    const edits = f.touched.filter(t => t.kind === 'edit')
    const committed = edits.filter(t => !isDirty(f, t.path) && f.seenDirty.includes(t.path)).length
    const kpi = (emoji: string, label: string, n: number, color: string) => (
      <Box key={label} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} marginRight={1}>
        <Text color={color} bold>
          {emoji} {n}
        </Text>
        <Text color={color} dimColor>
          {label}
        </Text>
      </Box>
    )
    const header = (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginBottom={1}>
        <Text bold>
          FILES
          <Text dimColor> | </Text>📁 {baseOf(f.root)}
          {f.isRepo && (
            <Text color="#8b949e">
              <Text dimColor> | </Text>🌿 {f.branch}
              {f.ahead ? ` ↑${f.ahead}` : ''}
              {f.behind ? ` ↓${f.behind}` : ''}
            </Text>
          )}
        </Text>
        <Box>
          {kpi('✏️', 'edited', edits.length - committed, EDIT)}
          {kpi('👀', 'read', f.touched.length - edits.length, READ)}
          {kpi('✅', 'committed', committed, CLEAN)}
          {kpi('🟡', 'uncommitted', f.dirty.length, DIRTY)}
        </Box>
        <Text dimColor>Tap a folder to open it.</Text>
      </Box>
    )
    const nowCard = (
      <Box flexDirection="column" borderStyle="round" borderColor={ACTIVITY} paddingX={1} marginBottom={1}>
        <Text color={ACTIVITY} bold>
          ⚡ ACTIVITY
        </Text>
        {f.now ? (
          <Box>
            <Box flexShrink={0} marginRight={1}>
              <Text color={nowColor}>{f.now.isDone ? '○' : '◉'}</Text>
            </Box>
            <Box flexDirection="column" flexGrow={1}>
              <Text color={nowColor} bold dimColor={f.now.isDone}>
                {!f.now.isDone ? "NOW" : clock - f.now.at < 60_000 ? "JUST NOW" : `${fmtAge(clock - f.now.at).toUpperCase()} AGO`}
              </Text>
              <Text bold wrap="truncate-middle">
                Claude {f.now.isDone ? doneVerbs[f.now.verb] : `is ${verbs[f.now.verb]}`}{' '}
                {f.now.verb === 'search' ? `«${f.now.target}»` : baseOf(f.now.target)}
              </Text>
              {f.now.verb !== 'search' && <Text dimColor wrap="truncate-start">in {dirOf(f.now.target) || '.'}</Text>}
            </Box>
          </Box>
        ) : (
          <Text dimColor>Claude has not touched any files in this session yet.</Text>
        )}
      </Box>
    )

    const legend = (
      <Text>
        <Text color={READ}>● </Text>
        <Text dimColor>read </Text>
        <Text color={EDIT}> ● </Text>
        <Text dimColor>edited </Text>
        <Text color={DIRTY}> ● </Text>
        <Text dimColor>uncommitted</Text>
      </Text>
    )

    const toolbar = (
      <Box flexWrap="wrap" columnGap={1}>
        <Button
          key="refresh"
          label="Refresh"
          onPress={async () => {
            const f2 = await read($, files)
            const reloaded = await Promise.all(Object.keys(f2.listings).map(async d => [d, await loadDir($, f2.root, d)] as const))
            await update($, files, prev => ({ ...prev, listings: Object.fromEntries(reloaded), allFiles: [] }))
            await refreshGit($)
          }}
        />
        {f.expanded.length > 0 && (
          <Button key="collapse" label="Collapse all" onPress={() => update($, files, prev => ({ ...prev, expanded: [] }))} />
        )}
        <Button
          key="sizes"
          label={f.showSizes ? 'Show age' : 'Show sizes'}
          onPress={() => update($, files, prev => ({ ...prev, showSizes: !prev.showSizes }))}
        />
        <Button
          key="hidden"
          label={f.showHidden ? 'Hide hidden' : 'Show hidden'}
          onPress={() => update($, files, prev => ({ ...prev, showHidden: !prev.showHidden }))}
        />
      </Box>
    )

    const recent = f.touched.slice(0, MAX_TOUCHED)
    const touchedCard = f.touched.length > 0 && (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginBottom={1}>
        <Box justifyContent="space-between">
          <Text dimColor bold>
            🛠 TOUCHED BY CLAUDE
          </Text>
          <Text dimColor bold>
            {f.touched.length} {f.touched.length === 1 ? 'FILE' : 'FILES'}
          </Text>
        </Box>
        {recent.map(t => (
          <Box key={t.path} justifyContent="space-between">
            <Text wrap="truncate-end">
              {extBadge(t.path)}
              {fileName(t.path, baseOf(t.path), true)}
              <Text dimColor> {dirOf(t.path)}</Text>
            </Text>
            {touchState(t)}
          </Box>
        ))}
      </Box>
    )

    const right = (entry: Entry, rel: string) => {
      const t = f.touched.find(x => x.path === rel)
      if (t && !entry.isDir) return touchState(t)
      if (entry.isDir) return <Text> </Text>
      return <Text dimColor>{f.showSizes ? fmtSize(entry.size) : fmtAge(clock - entry.mtimeMs)}</Text>
    }

    const fileLine = (rel: string, name: string, indent: string, isResult: boolean) => (
      <Box key={`file-line:${rel}`} flexDirection="column">
        <Button key={`file:${rel}`} plain onPress={() => update($, files, prev => ({ ...prev, selected: prev.selected === rel ? '' : rel }))}>
          <Text wrap={isResult ? 'truncate-start' : 'truncate-end'}>
            {indent}
            {extBadge(name)}
            {fileName(rel, name)}
            {isResult && <Text dimColor> {dirOf(rel)}</Text>}
          </Text>
        </Button>
        {f.selected === rel && (
          <Box marginLeft={4}>
            {LAUNCHABLE.test(rel) ? (
              <Text dimColor>📂 Open disabled: executable type</Text>
            ) : (
              <Button key={`open:${rel}`} label="📂 Open" onPress={() => openWithDefault($, rel)} />
            )}
            <Button key={`ask:${rel}`} label="🤖 Ask agent" onPress={() => askAboutFile($, rel)} />
          </Box>
        )}
      </Box>
    )

    // Árbol: solo las carpetas abiertas, con tope de filas para no trabar el panel.
    const rows: JSX.Element[] = []
    const walk = (dir: string, depth: number) => {
      for (const entry of f.listings[dir] ?? []) {
        if (rows.length >= MAX_TREE_ROWS) return
        if (entry.name === '.git' || (!f.showHidden && entry.name.startsWith('.'))) continue
        const rel = join(dir, entry.name)
        const indent = '  '.repeat(depth)
        const isOpen = f.expanded.includes(rel)
        rows.push(
          <Box key={rel} justifyContent="space-between">
            {entry.isDir ? (
              <Button
                key={`dir:${rel}`}
                plain
                label={`${indent}${isOpen ? '▾ 📂' : '▸ 📁'} ${entry.name}`}
                onPress={async () => {
                  if (isOpen) {
                    await update($, files, prev => ({
                      ...prev,
                      expanded: prev.expanded.filter(d => d !== rel && !d.startsWith(`${rel}/`)),
                    }))
                    return
                  }
                  const prev = await read($, files)
                  const listing = await loadDir($, prev.root, rel)
                  await update($, files, p => ({
                    ...p,
                    expanded: [...p.expanded, rel],
                    listings: { ...p.listings, [rel]: listing },
                  }))
                }}
              />
            ) : (
              fileLine(rel, entry.name, `${indent}  `, false)
            )}
            {right(entry, rel)}
          </Box>,
        )
        if (entry.isDir && isOpen) walk(rel, depth + 1)
      }
    }
    walk('', 0)

    const query = f.query.trim().toLowerCase()
    const results = query ? f.allFiles.filter(p => p.toLowerCase().includes(query)).slice(0, MAX_RESULTS) : []

    return (
      <Box flexDirection="column" paddingLeft={1} paddingRight={1}>
        {header}
        {nowCard}
        {touchedCard}
        {gitSection}
        <Box flexDirection="column" borderStyle="round" borderColor={ACTIONS} paddingX={1} marginBottom={1}>
          <Text color={ACTIONS} bold>
            🔧 ACTIONS
          </Text>
          <Box borderStyle="round" borderDimColor paddingX={1}>
          <Input
            key="search"
            placeholder="🔎 Search file"
            value={f.query}
            onInput={async value => {
              await update($, files, prev => ({ ...prev, query: value }))
              const cur = await read($, files)
              if (cur.isRepo && cur.allFiles.length === 0) await loadAllFiles($)
            }}
            onSubmit={() => undefined}
          />
          </Box>
          {toolbar}
        </Box>
        {query ? (
          <Box flexDirection="column">
            <Text dimColor bold>
              🔎 RESULTS · {results.length}
            </Text>
            {!f.isRepo && <Text dimColor>Search uses git: outside a repo it finds nothing.</Text>}
            {results.map(p => fileLine(p, baseOf(p), '', true))}
          </Box>
        ) : (
          <Box flexDirection="column">
            <Box justifyContent="space-between">
              <Button
                key="tree-toggle"
                plain
                label={`${f.isTreeOpen ? '▾' : '▸'} 🌳 ALL FILES`}
                onPress={() => update($, files, prev => ({ ...prev, isTreeOpen: !prev.isTreeOpen }))}
              />
              <Text dimColor bold>
                {baseOf(f.root).toUpperCase()}
              </Text>
            </Box>
            {f.isTreeOpen && rows}
            {f.isTreeOpen && rows.length >= MAX_TREE_ROWS && <Text dimColor>… more rows: collapse folders to see them.</Text>}
            {f.isTreeOpen && legend}
          </Box>
        )}
      </Box>
    )
  })
}
