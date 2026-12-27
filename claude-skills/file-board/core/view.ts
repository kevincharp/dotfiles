// Dibujo del panel de archivos como árbol neutro: un cambio visual se hace acá (o en git-view.ts)
// y se ve en Claude Code y en opencode.
import type { Entry, Files, GitView, Touch } from '../types'
import { LAUNCHABLE, SHIMMER_MS, baseOf, dirOf, isDirty, join } from './board'
import type { FileActions } from './board'
import type { GitActions } from './git'
import { gitSection } from './git-view'
import { CLEAN, iconOf, shownName } from './shared'
import { box, button, input, text } from './tree'
import type { ViewNode } from './tree'

const MAX_TREE_ROWS = 300
const MAX_TOUCHED = 8
const MAX_RESULTS = 30

// Leído, editado y sin commitear van en la leyenda; commiteado, solo en su etiqueta.
const READ = '#bc8cff'
const ACTIVITY = '#a371f7'
const ACTIONS = '#f85149'
const EDIT = '#f0883e'
const DIRTY = '#e3b341'
const REPO = '#58a6ff'

const fmtAge = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}
const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`

export function view(f: Files, g: GitView, act: FileActions, git: GitActions, { now: clock, agent }: { now: number; agent: string }): ViewNode {
  const extBadge = (name: string) => text({}, iconOf(name), ' ')
  const pill = (label: string, color: string) => text({ color, bold: true }, ' ', label, ' ')
  const touchState = (t: Touch) => {
    if (f.now && !f.now.isDone && f.now.target === t.path) return f.now.verb === 'edit' ? pill('editing', EDIT) : pill('reading', READ)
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
  const fileName = (rel: string, rawName: string, bold = false) => {
    const name = shownName(rawName)
    if (!isHot(rel)) return text({ color: nameColor(rel), bold }, name)
    const color = f.now?.verb === 'edit' ? EDIT : READ
    const pos = (Math.floor(clock / 60) % (name.length + 8)) - 4
    return text({ bold: true }, ...[...name].map((ch, i) => text({ key: String(i), color: Math.abs(i - pos) <= 1 ? '#ffffff' : color }, ch)))
  }

  // Tarjeta de arriba: qué hace el agente ahora y el estado de la rama.
  const verbs = { read: 'reading', edit: 'editing', search: 'searching' } as const
  const doneVerbs = { read: 'read', edit: 'edited', search: 'searched' } as const
  const nowColor = f.now?.verb === 'edit' ? EDIT : READ
  const edits = f.touched.filter(t => t.kind === 'edit')
  const committed = edits.filter(t => !isDirty(f, t.path) && f.seenDirty.includes(t.path)).length
  const kpi = (emoji: string, label: string, n: number, color: string) =>
    box(
      { key: label, flexDirection: 'column', flexShrink: 0, borderStyle: 'round', borderColor: color, paddingX: 1, marginRight: 1 },
      text({ color, bold: true }, emoji, ' ', String(n)),
      text({ color, dimColor: true }, label),
    )
  const header = box(
    { flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, marginBottom: 1 },
    text(
      { bold: true },
      'FILES',
      text({ dimColor: true }, ' | '),
      text({ color: REPO }, '📁 ', baseOf(f.root)),
      f.isRepo &&
        text(
          { color: '#8b949e' },
          text({ dimColor: true }, ' | '),
          '🌿 ',
          f.branch,
          f.ahead ? ` ↑${f.ahead}` : '',
          f.behind ? ` ↓${f.behind}` : '',
        ),
    ),
    box(
      { flexWrap: 'wrap' },
      kpi('✏️', 'edited', edits.length - committed, EDIT),
      kpi('👀', 'read', f.touched.length - edits.length, READ),
      kpi('✅', 'committed', committed, CLEAN),
      kpi('🟡', 'uncommitted', f.dirty.length, DIRTY),
    ),
    text({ dimColor: true }, 'Tap a folder to open it.'),
  )
  const nowCard = box(
    { flexDirection: 'column', borderStyle: 'round', borderColor: ACTIVITY, paddingX: 1, marginBottom: 1 },
    text({ color: ACTIVITY, bold: true }, '⚡ ACTIVITY'),
    f.now
      ? box(
          {},
          box({ flexShrink: 0, marginRight: 1 }, text({ color: nowColor }, f.now.isDone ? '○' : '◉')),
          box(
            { flexDirection: 'column', flexGrow: 1 },
            text(
              { color: nowColor, bold: true, dimColor: f.now.isDone },
              !f.now.isDone ? 'NOW' : clock - f.now.at < 60_000 ? 'JUST NOW' : `${fmtAge(clock - f.now.at).toUpperCase()} AGO`,
            ),
            text(
              { bold: true, wrap: 'truncate-middle' },
              `${agent} `,
              f.now.isDone ? doneVerbs[f.now.verb] : `is ${verbs[f.now.verb]}`,
              ' ',
              f.now.verb === 'search' ? `«${f.now.target}»` : shownName(baseOf(f.now.target)),
            ),
            f.now.verb !== 'search' && text({ dimColor: true, wrap: 'truncate-start' }, 'in ', shownName(dirOf(f.now.target)) || '.'),
          ),
        )
      : text({ dimColor: true }, `${agent} has not touched any files in this session yet.`),
  )

  const legend = text(
    {},
    text({ color: READ }, '● '),
    text({ dimColor: true }, 'read '),
    text({ color: EDIT }, ' ● '),
    text({ dimColor: true }, 'edited '),
    text({ color: DIRTY }, ' ● '),
    text({ dimColor: true }, 'uncommitted'),
  )

  const toolbar = box(
    { flexWrap: 'wrap', columnGap: 1 },
    button({ key: 'refresh', label: 'Refresh', onPress: act.refresh }),
    f.expanded.length > 0 && button({ key: 'collapse', label: 'Collapse all', onPress: act.collapseAll }),
    button({ key: 'sizes', label: f.showSizes ? 'Show age' : 'Show sizes', onPress: act.toggleSizes }),
    button({ key: 'hidden', label: f.showHidden ? 'Hide hidden' : 'Show hidden', onPress: act.toggleHidden }),
  )

  const recent = f.touched.slice(0, MAX_TOUCHED)
  const touchedCard =
    f.touched.length > 0 &&
    box(
      { flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, marginBottom: 1 },
      box(
        { justifyContent: 'space-between' },
        text({ dimColor: true, bold: true }, `🛠 TOUCHED BY ${agent.toUpperCase()}`),
        text({ dimColor: true, bold: true }, String(f.touched.length), ' ', f.touched.length === 1 ? 'FILE' : 'FILES'),
      ),
      ...recent.map(t =>
        box(
          { key: t.path, justifyContent: 'space-between' },
          text({ wrap: 'truncate-end' }, extBadge(t.path), fileName(t.path, baseOf(t.path), true), text({ dimColor: true }, ' ', shownName(dirOf(t.path)))),
          touchState(t),
        ),
      ),
    )

  const right = (entry: Entry, rel: string) => {
    const t = f.touched.find(x => x.path === rel)
    if (t && !entry.isDir) return touchState(t)
    if (entry.isDir) return text({}, ' ')
    return text({ dimColor: true }, f.showSizes ? fmtSize(entry.size) : fmtAge(clock - entry.mtimeMs))
  }

  const fileLine = (rel: string, name: string, indent: string, isResult: boolean) =>
    box(
      { key: `file-line:${rel}`, flexDirection: 'column' },
      button(
        { key: `file:${rel}`, plain: true, onPress: () => act.select(rel) },
        text({ wrap: isResult ? 'truncate-start' : 'truncate-end' }, indent, extBadge(name), fileName(rel, name), isResult && text({ dimColor: true }, ' ', shownName(dirOf(rel)))),
      ),
      f.selected === rel &&
        box(
          { marginLeft: 4 },
          LAUNCHABLE.test(rel)
            ? text({ dimColor: true }, '📂 Open disabled: executable type')
            : button({ key: `open:${rel}`, label: '📂 Open', onPress: () => act.open(rel) }),
          button({ key: `ask:${rel}`, label: '🤖 Ask agent', onPress: () => act.ask(rel) }),
        ),
    )

  // Árbol: solo las carpetas abiertas, con tope de filas para no trabar el panel.
  const rows: ViewNode[] = []
  const walk = (dir: string, depth: number) => {
    for (const entry of f.listings[dir] ?? []) {
      if (rows.length >= MAX_TREE_ROWS) return
      if (entry.name === '.git' || (!f.showHidden && entry.name.startsWith('.'))) continue
      const rel = join(dir, entry.name)
      const indent = '  '.repeat(depth)
      const isOpen = f.expanded.includes(rel)
      rows.push(
        box(
          { key: rel, justifyContent: 'space-between' },
          entry.isDir
            ? button({ key: `dir:${rel}`, plain: true, label: `${indent}${isOpen ? '▾ 📂' : '▸ 📁'} ${shownName(entry.name)}`, onPress: () => act.toggleDir(rel, isOpen) })
            : fileLine(rel, entry.name, `${indent}  `, false),
          right(entry, rel),
        ),
      )
      if (entry.isDir && isOpen) walk(rel, depth + 1)
    }
  }
  walk('', 0)

  const query = f.query.trim().toLowerCase()
  const results = query ? f.allFiles.filter(p => p.toLowerCase().includes(query)).slice(0, MAX_RESULTS) : []

  return box(
    { flexDirection: 'column', paddingLeft: 1, paddingRight: 1 },
    header,
    nowCard,
    touchedCard,
    gitSection(f, g, git),
    box(
      { flexDirection: 'column', borderStyle: 'round', borderColor: ACTIONS, paddingX: 1, marginBottom: 1 },
      text({ color: ACTIONS, bold: true }, '🔧 ACTIONS'),
      box(
        { borderStyle: 'round', borderDimColor: true, paddingX: 1 },
        input({ key: 'search', placeholder: '🔎 Search file', value: f.query, onInput: act.search, onSubmit: () => undefined }),
      ),
      toolbar,
    ),
    query
      ? box(
          { flexDirection: 'column' },
          text({ dimColor: true, bold: true }, '🔎 RESULTS · ', String(results.length)),
          !f.isRepo && text({ dimColor: true }, 'Search uses git: outside a repo it finds nothing.'),
          ...results.map(p => fileLine(p, baseOf(p), '', true)),
        )
      : box(
          { flexDirection: 'column' },
          box(
            { justifyContent: 'space-between' },
            button({ key: 'tree-toggle', plain: true, label: `${f.isTreeOpen ? '▾' : '▸'} 🌳 ALL FILES`, onPress: act.toggleTree }),
            text({ dimColor: true, bold: true }, baseOf(f.root).toUpperCase()),
          ),
          ...(f.isTreeOpen ? rows : []),
          f.isTreeOpen && rows.length >= MAX_TREE_ROWS && text({ dimColor: true }, '… more rows: collapse folders to see them.'),
          f.isTreeOpen && legend,
        ),
  )
}
