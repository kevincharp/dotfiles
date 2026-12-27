// Dibujo de la banda y del panel de subagentes como árbol neutro: un cambio visual se hace acá
// y se ve en Claude Code y en opencode.
import type { AgentRow, Board, Place } from '../types'
import { ACTIVE, isRecent, isTaskOpen } from './board'
import type { BoardActions } from './board'
import { box, button, input, text } from './tree'
import type { ViewNode } from './tree'

const STATUS_LABEL: Record<string, string> = {
  pending: 'queued',
  running: 'running',
  waiting: 'waiting',
  idle: 'idle',
  completed: 'finished',
  failed: 'failed',
  killed: 'killed',
}

const fmtElapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}
const fmtTokens = (n: number) => (n < 1000 ? `${n}` : n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(2)}M`)
const fmtCost = (usd: number) => `≈US$${usd.toFixed(2)}`
// claude-opus-5-5 → Opus 5.5 (sin el sufijo de fecha de algunos ids).
const prettyModel = (id?: string) => {
  if (!id) return '?'
  const [family = '', ...version] = id.replace(/^claude-/, '').split('-').filter(p => !/^\d{8}$/.test(p))
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version.join('.')}`.trim()
}
const elapsedOf = (r: AgentRow, now: number) => (r.endedAt ?? now) - r.startedAt

// Color por posición en la lista: los que corren juntos no se repiten, aunque
// un agente puede cambiar de color cuando se reordena la lista.
const AGENT_COLORS = ['#3fb950', '#58a6ff', '#d29922', '#bc8cff', '#f778ba', '#ff7b72']

// El muñequito de la pantalla de inicio de Claude Code, en el color de cada agente,
// con una pose por estado: camina, festeja con los brazos arriba o queda aplastado.
const CLAWD_WALK = [
  [' ▐▛███▜▌', '▝▜█████▛▘', '  ▘▘ ▝▝'],
  [' ▐▛███▜▌', '▝▜█████▛▘', '  ▝▝ ▘▘'],
]
const CLAWD_DONE = ['▗▐▛███▜▌▖', ' ▜█████▛', '  ▘▘ ▝▝']
const CLAWD_FAILED = [' ', ' ▐▛███▜▌', '▝▀▀▀▀▀▀▀▘']

// Un emoji de un solo carácter por tipo: los compuestos se desalinean en la terminal.
const TYPE_EMOJI: Record<string, string> = {
  explorer: '🔍',
  Explore: '🔍',
  builder: '🔨',
  verifier: '🧪',
  reviewer: '👀',
  security: '🔒',
  devops: '🚀',
  Plan: '📐',
  'web-fetch': '🌐',
}

const RUNNING_COLOR = '#a371f7'
const baseOf = (p: string) => p.slice(p.replace(/\\/g, '/').lastIndexOf('/') + 1)

// Mezcla dos colores #rrggbb; k=0 da el primero, k=1 el segundo.
function mixHex(from: string, to: string, k: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2]
    .map(i => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * k).toString(16).padStart(2, '0'))
    .join('')}`
}

// Banda: bloques gruesos. Panel: una línea fina.
function progressBar(done: number, total: number, width: number, [full, empty] = ['█', '░']) {
  const filled = total ? Math.round((width * done) / total) : 0
  return full.repeat(filled) + empty.repeat(width - filled)
}
const thinBar = (done: number, total: number, width: number) => progressBar(done, total, width, ['━', '╌'])

// Una franja que pasa del color del agente a blanco y vuelve, cruzando el nombre.
function shimmer(label: string, color: string, now: number) {
  const pos = (Math.floor(now / 50) % (label.length + 12)) - 6
  return [...label].map((ch, i) => text({ key: String(i), color: mixHex(color, '#ffffff', Math.max(0, 1 - Math.abs(i - pos) / 4)) }, ch))
}

// La banda sobre el prompt: barra de tareas y resumen de los subagentes.
export function band(b: Board, act: BoardActions): ViewNode {
  const rows = b.rows.filter(r => !b.hiddenIds.includes(r.id) && isRecent(r, b.now))
  const active = rows.filter(r => ACTIVE.has(r.status))
  const done = rows.length - active.length
  const cost = rows.reduce((n, r) => n + (r.costUsd ?? 0), 0)
  const parts = active.slice(0, 3).map(r => `${r.type} ${fmtElapsed(elapsedOf(r, b.now))}`)
  if (active.length > 3) parts.push(`+${active.length - 3}`)
  const head = active.length > 0 ? `Subagents: ${active.length} running` : done > 0 ? `Subagents: ${done} finished` : undefined
  const doneTasks = b.tasks.filter(t => !isTaskOpen(t)).length
  const current = b.tasks.find(t => t.status === 'in_progress')

  return box(
    { flexDirection: 'column' },
    b.tasks.length > 0 &&
      text(
        { wrap: 'truncate-end' },
        'Tasks ',
        String(doneTasks),
        '/',
        String(b.tasks.length),
        ' ',
        text({ color: 'success' }, progressBar(doneTasks, b.tasks.length, 20)),
        ' ',
        String(Math.round((100 * doneTasks) / b.tasks.length)),
        '%',
        text({ color: 'warning' }, current ? ` · ${current.activeForm ?? current.subject}` : ''),
      ),
    box(
      {},
      text({ dimColor: true, wrap: 'truncate-end' }, [head, ...parts].filter(Boolean).join(' · ') || 'No subagents', ' · ', fmtCost(cost), ' estimated', ' '),
      button({ key: 'detalle', label: 'details', onPress: act.togglePane }),
    ),
  )
}

// El panel: `now` es el reloj del brillo; `b.now`, el del último sondeo.
export function view(b: Board, where: Place, act: BoardActions, { now, columns }: { now: number; columns: number }): ViewNode {
  if (b.rows.length === 0 && b.tasks.length === 0) return box({}, text({ dimColor: true }, 'No subagents in this session.'))
  const needle = b.query.trim().toLowerCase()
  const matches = (r: AgentRow) => !needle || `${r.type} ${r.description}`.toLowerCase().includes(needle)
  // Lo limpiado con "Clear finished" tampoco cuenta en los totales.
  const rows = b.rows.filter(r => !b.hiddenIds.includes(r.id))
  const running = rows.filter(r => ACTIVE.has(r.status))
  const finished = rows.filter(r => !ACTIVE.has(r.status))
  const shownRunning = running.filter(matches)
  const shownFinished = finished.filter(matches)
  const planned = b.tasks.filter(t => t.status === 'pending')
  const costs = rows.flatMap(r => (r.costUsd === undefined ? [] : [r.costUsd]))
  const tokens = rows.reduce((n, r) => n + r.tokens, 0)
  const firstStart = Math.min(...rows.map(r => r.startedAt))
  const lastEnd = running.length > 0 ? b.now : Math.max(...rows.map(r => r.endedAt ?? b.now))
  const doneTasks = b.tasks.filter(t => !isTaskOpen(t)).length
  const failed = finished.filter(r => r.status !== 'completed').length
  // La barra ocupa el ancho de la tarjeta: el panel menos sus márgenes (1 + 3),
  // el muñequito (9) y su separación (1).
  const barWidth = Math.max(10, columns - 14)

  // Título de sección como en status-board: emoji, nombre, contador y una línea del color.
  const heading = (emoji: string, label: string, n: number, color: string) =>
    box(
      { key: label, flexDirection: 'column' },
      text({ color, bold: true }, emoji, ' ', label, ' · ', String(n)),
      text({ color, wrap: 'truncate-end' }, '─'.repeat(200)),
    )
  const kpi = (emoji: string, label: string, n: number, color: string) =>
    box(
      { key: label, flexDirection: 'column', flexShrink: 0, borderStyle: 'round', borderColor: color, paddingX: 1, marginRight: 1 },
      text({ color, bold: true }, emoji, ' ', String(n)),
      text({ color, dimColor: true }, label),
    )
  const stat = (label: string, value: string) =>
    box(
      { key: label, flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, flexGrow: 1 },
      text({ dimColor: true }, label),
      text({ bold: true }, value),
    )
  const agentCard = (r: AgentRow) => {
    const isActive = ACTIVE.has(r.status)
    const color = AGENT_COLORS[b.rows.indexOf(r) % AGENT_COLORS.length]!
    // Mientras corre, las patitas alternan cada segundo.
    const sprite = isActive ? CLAWD_WALK[Math.floor(b.now / 1000) % 2]! : r.status === 'completed' ? CLAWD_DONE : CLAWD_FAILED
    const glyph = isActive ? '●' : r.status === 'completed' ? '✓' : '✗'
    return box(
      { key: r.id, marginBottom: 1 },
      // Sin ancho fijo: Claude Code mide algunos bloques más anchos de lo que la terminal los
      // dibuja. La tarjeta tiene 4 filas y el muñequito 3: una fila abajo queda más centrado.
      box(
        { flexDirection: 'column', flexShrink: 0, marginRight: 1, marginTop: 1 },
        ...sprite.map((line, i) => text({ key: String(i), color, dimColor: !isActive }, line)),
      ),
      box(
        { flexDirection: 'column', width: barWidth },
        box(
          { justifyContent: 'space-between' },
          text({ bold: true, wrap: 'truncate-end' }, ...(isActive ? shimmer(r.description, color, now) : [r.description])),
          text({ color: r.status === 'completed' || isActive ? 'success' : 'error' }, ' ', glyph),
        ),
        text(
          { wrap: 'truncate-end' },
          text({}, TYPE_EMOJI[r.type] ?? '🤖', ' '),
          text({ color }, r.type),
          text({ dimColor: true }, ' ', prettyModel(r.model), r.effort ? ` · ${r.effort}` : ''),
        ),
        box(
          { justifyContent: 'space-between' },
          text({ dimColor: true }, STATUS_LABEL[r.status] ?? r.status),
          text(
            { dimColor: true, wrap: 'truncate-start' },
            r.contextPct === undefined ? '' : `ctx ${r.contextPct}% · `,
            fmtTokens(r.tokens),
            ' ',
            r.costUsd === undefined ? '' : `${fmtCost(r.costUsd)} `,
            fmtElapsed(elapsedOf(r, b.now)),
          ),
        ),
        // Terminado: barra llena. Corriendo: el contexto usado, atenuado.
        text(
          {},
          isActive
            ? text({ dimColor: true }, thinBar(r.contextPct ?? 0, 100, barWidth))
            : text({ color: r.status === 'completed' ? color : 'error' }, thinBar(1, 1, barWidth)),
        ),
      ),
    )
  }

  return box(
    { flexDirection: 'column', paddingLeft: 1, paddingRight: 3 },
    box(
      { flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, marginBottom: 1 },
      text(
        { bold: true },
        'SUBAGENTS',
        where.root && text({}, text({ dimColor: true }, ' | '), '📁 ', baseOf(where.root)),
        where.branch && text({ color: '#8b949e' }, text({ dimColor: true }, ' | '), '🌿 ', where.branch),
      ),
      box(
        { flexWrap: 'wrap' },
        kpi('🏃', 'running', running.length, RUNNING_COLOR),
        kpi('✅', 'finished', finished.length - failed, '#3fb950'),
        kpi('❌', 'failed', failed, '#f85149'),
      ),
      text({ dimColor: true }, 'Estimated costs, not the bill.'),
    ),
    box(
      { flexDirection: 'column', borderStyle: 'round', borderColor: '#f85149', paddingX: 1, marginBottom: 1 },
      text({ color: '#f85149', bold: true }, '🔧 ACTIONS'),
      box(
        { borderStyle: 'round', borderDimColor: true, paddingX: 1 },
        input({ key: 'search', placeholder: '🔎 Search subagents', value: b.query, onInput: act.search, onSubmit: () => undefined }),
      ),
      finished.length > 0 && box({}, button({ key: 'clear-finished', label: 'Clear finished', onPress: act.clearFinished })),
    ),
    rows.length > 0 &&
      box(
        { marginBottom: 1 },
        stat('💰 Cost', costs.length > 0 ? fmtCost(costs.reduce((n, c) => n + c, 0)) : 'n/a'),
        stat('🔢 Tokens', fmtTokens(tokens)),
        stat('⏱ Time', fmtElapsed(lastEnd - firstStart)),
      ),
    b.tasks.length > 0 &&
      box(
        { flexDirection: 'column', marginBottom: 1 },
        heading('📋', 'AGENT TASKS', b.tasks.length, '#7c8cf8'),
        text({ dimColor: true }, String(doneTasks), '/', String(b.tasks.length), ' done'),
        text({ color: 'success' }, thinBar(doneTasks, b.tasks.length, barWidth + 10)),
        ...b.tasks
          .filter(t => t.status !== 'pending')
          .map(t =>
            text(
              { key: t.id, wrap: 'truncate-end' },
              text({ color: t.status === 'completed' ? 'success' : 'warning' }, t.status === 'completed' ? '✓' : '▶'),
              text({ dimColor: t.status === 'completed' }, ' ', t.subject),
            ),
          ),
      ),
    shownRunning.length > 0 && heading('🏃', 'RUNNING', shownRunning.length, RUNNING_COLOR),
    ...shownRunning.map(agentCard),
    shownFinished.length > 0 &&
      button({ key: 'toggle-finished', plain: true, label: `${b.isFinishedCollapsed ? '▸' : '▾'} ✅ FINISHED · ${shownFinished.length}`, onPress: act.toggleFinished }),
    ...(b.isFinishedCollapsed ? [] : shownFinished.map(agentCard)),
    planned.length > 0 && heading('◷', 'PLANNED', planned.length, '#8b949e'),
    ...planned.map(t => text({ key: t.id, dimColor: true, wrap: 'truncate-end' }, '◷ ', t.subject)),
  )
}
