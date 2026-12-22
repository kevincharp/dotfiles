// Lógica del panel de archivos, común a Claude Code y opencode: qué lee o edita el agente, el árbol
// del proyecto y sus acciones. La E/S va por `Host`, que implementa cada adaptador.
import type { Activity, Entry, Files, Touch } from '../types'
import { loadAllFiles, loadGitLog, refreshGit, resetGitPolls, resetGitPrompts } from './git'
import { isDirtyIn, reasonOf, toPosix, withErrors } from './shared'
import type { Host } from './shared'

// El brillo recorre el nombre mientras el agente usa el archivo y unos segundos después.
export const SHIMMER_MS = 4000
export const TICK_MS = 100
// Si la carga falla (git no responde), se reintenta espaciado.
const LOAD_RETRY_MS = 30_000

export const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
export const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')
export const baseOf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)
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
export const isDirty = (f: Files, rel: string) => isDirtyIn(f.dirty, rel)

async function loadDir(host: Host, root: string, rel: string): Promise<Entry[]> {
  const list = await host.list(rel ? `${root}/${rel}` : root).catch(() => [])
  return list.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
}

// Tipos que el sistema ejecuta en vez de mostrar: un repo ajeno podría traer uno.
export const LAUNCHABLE = /\.(exe|bat|cmd|com|scr|lnk|msi|ps1|psm1|vbs|vbe|vb|ws|wsf|wsh|js|jse|hta|reg|jar|py|pyw|msc|cpl|pif|scf|chm|msp|mst|application|appref-ms|settingcontent-ms|desktop|sh|run|appimage|command|app|url)$/i

// Abre el archivo con el programa que el sistema tiene asociado a su tipo (el que elegiste vos).
async function openWithDefault(host: Host, rel: string) {
  if (LAUNCHABLE.test(rel)) {
    await host.toast(`Open is disabled for ${rel}: the system would run it.`)
    return
  }
  const { root } = await host.files()
  const path = `${root}/${rel}`
  const argv = /^[A-Za-z]:/.test(root) ? ['explorer.exe', path.replace(/\//g, '\\')] : ['xdg-open', path]
  const r = await host.run(argv, { timeoutMs: 10_000 }).catch(() => undefined)
  // explorer.exe devuelve 1 aunque abra bien.
  if (!r || (r.exitCode !== 0 && argv[0] === 'xdg-open')) await host.toast(`Could not open ${rel} with the default app.`)
}

async function askAboutFile(host: Host, rel: string) {
  try {
    await host.submit(`Leé @${rel} y resumime de qué trata.`)
  } catch {
    await host.toast(`Could not send ${rel} to the session.`)
  }
}

// Abre las carpetas que llevan al archivo y carga las que falten.
async function reveal(host: Host, rel: string, reload = false) {
  const f = await host.files()
  const dirs = ancestors(rel)
  const missing = dirs.filter(d => reload || !f.listings[d])
  const loaded = await Promise.all(missing.map(async d => [d, await loadDir(host, f.root, d)] as const))
  await host.updateFiles(prev => ({
    ...prev,
    expanded: [...new Set([...prev.expanded, ...dirs.filter(Boolean)])],
    listings: { ...prev.listings, ...Object.fromEntries(loaded) },
  }))
}

async function track(host: Host, activity: Activity, touched?: Touch) {
  await host.updateFiles(prev => {
    const others = prev.touched.filter(t => t.path !== touched?.path)
    const old = prev.touched.find(t => t.path === touched?.path)
    // Un archivo editado no vuelve a "leído" porque el agente lo relea.
    const merged = touched && { ...touched, kind: old?.kind === 'edit' ? ('edit' as const) : touched.kind }
    return {
      ...prev,
      now: activity,
      touched: merged ? [merged, ...others].slice(0, 50) : prev.touched,
    }
  })
}

export async function finish(host: Host) {
  const clock = await host.now()
  await host.updateFiles(prev => (prev.now ? { ...prev, now: { ...prev.now, isDone: true, at: clock } } : prev))
}

export async function trackSearch(host: Host, pattern: string) {
  await track(host, { verb: 'search', target: pattern, at: await host.now(), isDone: false })
}

export async function beforeFileTool(host: Host, verb: 'read' | 'edit', abs: string) {
  const f = await host.files()
  const rel = relTo(f.root, abs)
  const at = await host.now()
  await track(host, { verb, target: rel ?? toPosix(abs), at, isDone: false }, rel === undefined ? undefined : { path: rel, kind: verb, at })
  if (rel !== undefined) await reveal(host, rel)
  return rel
}

export async function afterFileTool(host: Host, verb: 'read' | 'edit', rel: string | undefined) {
  await finish(host)
  if (verb !== 'edit') return
  // Un archivo nuevo aparece en el árbol y cambia el estado de git.
  if (rel !== undefined) await reveal(host, rel, true)
  await refreshGit(host)
}

// Carga la raíz de la sesión desde cero. En otra carpeta (un /cd) se pierde lo que estaba a medias en
// git: una confirmación, el campo de rama nueva, el mensaje de commit y el diff eran del repo anterior.
export async function loadRoot(host: Host, root: string) {
  if (root !== (await host.files()).root) {
    await resetGitPrompts(host)
    await host.updateGit(prev => ({ ...prev, message: '', diffFor: '', diff: '' }))
  }
  const prefix = await host.run(['git', '-C', root, 'rev-parse', '--show-prefix'])
  const listing = await loadDir(host, root, '')
  await host.updateFiles(prev => ({
    ...prev,
    root,
    repoPrefix: prefix.exitCode === 0 ? prefix.stdout.trim() : '',
    expanded: prev.root === root ? prev.expanded : [],
    listings: { ...(prev.root === root ? prev.listings : {}), '': listing },
    allFiles: prev.root === root ? prev.allFiles : [],
  }))
}

// Carga la raíz y el estado de git la primera vez tras abrir el panel.
async function loadOnOpen(host: Host) {
  const root = toPosix(await host.root())
  if (root !== (await host.files()).root) await loadRoot(host, root)
  await resetGitPrompts(host)
  await refreshGit(host)
  await loadGitLog(host)
}

let loadRetryAt = 0

// Carga el panel al abrirlo y, ya abierto, tras un /cd. Dice si cargó.
export async function loadIfMoved(host: Host, isOpening: boolean) {
  const now = await host.now()
  if (!isOpening && now < loadRetryAt) return false
  try {
    if (!isOpening && toPosix(await host.root()) === (await host.files()).root) return false
    await loadOnOpen(host)
  } catch (err) {
    loadRetryAt = now + LOAD_RETRY_MS
    await host.toast(`The files panel could not load this folder: ${reasonOf(err)}`)
    return false
  }
  loadRetryAt = 0
  resetGitPolls(now)
  return true
}

// Mientras brilla, el reloj avanza cada 100 ms.
export const isShimmering = (f: Files, now: number) =>
  !!f.now && f.now.verb !== 'search' && (!f.now.isDone || now - f.now.at < SHIMMER_MS + TICK_MS)

// Lo que hacen los botones y campos del panel, fuera de la sección GIT.
export function fileActions(host: Host) {
  const set = (change: Parameters<Host['updateFiles']>[0]) => host.updateFiles(change)
  return withErrors(host, {
    refresh: async () => {
      const f = await host.files()
      const reloaded = await Promise.all(Object.keys(f.listings).map(async d => [d, await loadDir(host, f.root, d)] as const))
      await set(prev => ({ ...prev, listings: Object.fromEntries(reloaded), allFiles: [] }))
      await refreshGit(host)
    },
    collapseAll: () => set(prev => ({ ...prev, expanded: [] })),
    toggleSizes: () => set(prev => ({ ...prev, showSizes: !prev.showSizes })),
    toggleHidden: () => set(prev => ({ ...prev, showHidden: !prev.showHidden })),
    toggleTree: () => set(prev => ({ ...prev, isTreeOpen: !prev.isTreeOpen })),
    toggleDir: async (rel: string, isOpen: boolean) => {
      if (isOpen) {
        await set(prev => ({ ...prev, expanded: prev.expanded.filter(d => d !== rel && !d.startsWith(`${rel}/`)) }))
        return
      }
      const prev = await host.files()
      const listing = await loadDir(host, prev.root, rel)
      await set(p => ({ ...p, expanded: [...p.expanded, rel], listings: { ...p.listings, [rel]: listing } }))
    },
    select: (rel: string) => set(prev => ({ ...prev, selected: prev.selected === rel ? '' : rel })),
    open: (rel: string) => openWithDefault(host, rel),
    ask: (rel: string) => askAboutFile(host, rel),
    search: async (value: string) => {
      await set(prev => ({ ...prev, query: value }))
      const cur = await host.files()
      if (cur.isRepo && cur.allFiles.length === 0) await loadAllFiles(host)
    },
  })
}

export type FileActions = ReturnType<typeof fileActions>
