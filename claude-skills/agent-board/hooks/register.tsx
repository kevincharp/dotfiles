import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register, ToolResultOf } from 'claude-code'

import type { AgentRow, Board, Place, TaskRow, Tick } from '../types'

const PANE = 'agent-board'
const POLL_MS = 1000
// La banda sigue un minuto después de que termina el último, para ver el cierre.
const LINGER_MS = 60_000
// idle: un teammate entre turnos; no terminó.
const ACTIVE = new Set(['pending', 'running', 'waiting', 'idle'])

const STATUS_LABEL: Record<string, string> = {
  pending: 'queued',
  running: 'running',
  waiting: 'waiting',
  idle: 'idle',
  completed: 'finished',
  failed: 'failed',
  killed: 'killed',
}

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const board = atom(
  { plugin: 'agent-board', key: 'board' } as const,
  { rows: [], tasks: [], tasksChangedAt: 0, now: 0, isVisible: false, isFinishedCollapsed: false, query: '', hiddenIds: [] } as Board,
  { shape: 'board-4' },
)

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
const isTaskOpen = (t: TaskRow) => t.status !== 'completed'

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

// Aparte de board: se escribe cada 100 ms mientras dura el brillo.
const tick = atom({ plugin: 'agent-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })
const SHIMMER_TICK_MS = 100
const place = atom({ plugin: 'agent-board', key: 'place' } as const, { root: '', branch: '' } as Place, { shape: 'place-1' })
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

const toRow = (a: AgentInfo, prev: AgentRow | undefined, now: number): AgentRow => {
  const isActive = ACTIVE.has(a.status)
  const usage = a.usage ?? []
  return {
    id: a.id,
    type: a.type,
    description: a.description,
    status: a.status,
    startedAt: a.startTime,
    // El motor no da hora de fin: se toma la primera vez que se lo ve terminado.
    endedAt: isActive ? undefined : (prev?.endedAt ?? now),
    model: a.model,
    effort: typeof a.effort === 'string' ? a.effort : undefined,
    contextPct: a.contextWindowSize ? Math.round((100 * a.tokenCount) / a.contextWindowSize) : undefined,
    tokens: usage.reduce(
      (n, u) => n + u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens,
      0,
    ),
    costUsd: a.cost?.usd,
  }
}

async function poll($: EngineInterface) {
  const [agents, now, prev] = await Promise.all([$.agent.list(), $.clock.now(), read($, board)])
  const byId = new Map(prev.rows.map(r => [r.id, r]))
  const seen = new Set<string>()
  const rows = agents.map(a => {
    seen.add(a.id)
    return toRow(a, byId.get(a.id), now)
  })
  // Los que el motor ya soltó se muestran hasta un minuto después de terminar.
  for (const r of prev.rows) {
    const endedAt = r.endedAt ?? now
    if (!seen.has(r.id) && now - endedAt < LINGER_MS) rows.push({ ...r, endedAt })
  }

  const isAgentRunning = rows.some(r => ACTIVE.has(r.status))
  const hasActive = isAgentRunning || prev.tasks.some(isTaskOpen)
  const lastEnd = Math.max(0, prev.tasksChangedAt, ...rows.map(r => r.endedAt ?? 0))
  const hasAny = rows.length > 0 || prev.tasks.length > 0
  const isVisible = hasActive || (hasAny && now - lastEnd < LINGER_MS)
  // Las filas se guardan aunque la banda esté oculta: así un terminado que el
  // motor sigue listando conserva su hora de fin y no vuelve a aparecer.
  const next: Board = {
    rows: rows.slice(-50),
    tasks: prev.tasks,
    tasksChangedAt: prev.tasksChangedAt,
    now: isVisible ? now : prev.now,
    isVisible,
    isFinishedCollapsed: prev.isFinishedCollapsed,
    query: prev.query,
    hiddenIds: prev.hiddenIds,
  }
  // Sin cambios no se escribe, para no redibujar de balde.
  // Lo que la persona toca mientras `agent.list` responde (buscador, limpiar, plegar) gana sobre `prev`.
  if (JSON.stringify(next) !== JSON.stringify(prev))
    await update($, board, p => ({ ...next, query: p.query, hiddenIds: p.hiddenIds, isFinishedCollapsed: p.isFinishedCollapsed }))
  // El panel se abre solo cuando arranca una tanda de subagentes; si el usuario
  // lo cierra, no se reabre hasta la tanda siguiente.
  if (isAgentRunning && !prev.rows.some(r => ACTIVE.has(r.status))) await openPane($)
}

async function setTasks($: EngineInterface, change: (tasks: TaskRow[]) => TaskRow[]) {
  const now = await $.clock.now()
  await update($, board, b => {
    // Una lista nueva arranca de cero si la anterior ya estaba toda terminada.
    const base = b.tasks.length > 0 && !b.tasks.some(isTaskOpen) ? [] : b.tasks
    return { ...b, tasks: change(base), tasksChangedAt: now }
  })
}

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

// Proyecto y rama para el encabezado; se leen al abrir el panel.
async function loadPlace($: EngineInterface) {
  const root = await $.session.root().catch(() => '')
  const head = root ? await $.process.run(['git', '-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => undefined) : undefined
  const branch = head?.exitCode === 0 ? head.stdout.trim() : ''
  await update($, place, () => ({ root, branch }))
}

async function openPane($: EngineInterface) {
  if (!(await isPaneOpen($))) {
    await $.ui.open({ id: PANE, title: 'Subagents' })
  }
}

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  await openPane($)
  return true
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'subagents-board', description: 'Open or close the subagents panel (shortcut: alt+a)' })
    // Sin pantalla (claude -p, SDK) no hay banda ni panel que dibujar.
    if (!e.isInteractive) return next(e)
    await loadPlace($)
    // El brillo de los nombres: solo escribe con el panel abierto y algo corriendo.
    let isTicking = false
    $.clock.every(SHIMMER_TICK_MS, () => {
      if (isTicking) return
      isTicking = true
      void (async () => {
        const [b, now] = await Promise.all([read($, board), $.clock.now()])
        if (b.rows.some(r => ACTIVE.has(r.status)) && (await isPaneOpen($))) await update($, tick, () => ({ now }))
      })().finally(() => {
        isTicking = false
      })
    })
    // Un sondeo por vez: si uno tarda, el siguiente tick se saltea.
    let isPolling = false
    $.clock.every(POLL_MS, () => {
      if (isPolling) return
      isPolling = true
      void poll($).finally(() => {
        isPolling = false
      })
    })
    return next(e)
  })

  // La lista de tareas de Claude Code: se sigue por sus herramientas, de la sesión
  // principal o de un subagente.
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    const task = (ran.result as ToolResultOf<'TaskCreate'> | undefined)?.task
    if (task) {
      await setTasks($, tasks => [
        ...tasks,
        { id: task.id, subject: task.subject, activeForm: e.activeForm, status: 'pending' },
      ])
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if ((ran.result as ToolResultOf<'TaskUpdate'> | undefined)?.success) {
      await setTasks($, tasks =>
        e.status === 'deleted'
          ? tasks.filter(t => t.id !== e.taskId)
          : tasks.map(t =>
              t.id === e.taskId
                ? {
                    ...t,
                    status: e.status && e.status !== 'deleted' ? e.status : t.status,
                    subject: e.subject ?? t.subject,
                    activeForm: e.activeForm ?? t.activeForm,
                  }
                : t,
            ),
      )
    }
    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (!ran.deny && !ran.isError) {
      const tasks = e.todos.map((t, i) => ({
        id: `todo-${i}`,
        subject: t.content,
        activeForm: t.activeForm,
        status: t.status,
      }))
      const now = await $.clock.now()
      await update($, board, b => ({ ...b, tasks, tasksChangedAt: now }))
    }
    return ran
  })

  // Atajo: alt+a abre o cierra el panel, desde el prompt o con el panel enfocado.
  // ctrl+x no sirve: el motor se queda con todo lo que empieza así.
  on('ui.key', { key: 'a', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'subagents-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Subagents panel opened.' : 'Subagents panel closed.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, board)
    if (!b.isVisible || e.props.hasSurvey) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const active = b.rows.filter(r => ACTIVE.has(r.status))
    const done = b.rows.length - active.length
    const cost = b.rows.reduce((n, r) => n + (r.costUsd ?? 0), 0)
    const parts = active.slice(0, 3).map(r => `${r.type} ${fmtElapsed(elapsedOf(r, b.now))}`)
    if (active.length > 3) parts.push(`+${active.length - 3}`)
    const head =
      active.length > 0
        ? `Subagents: ${active.length} running`
        : done > 0
          ? `Subagents: ${done} finished`
          : undefined
    const doneTasks = b.tasks.filter(t => !isTaskOpen(t)).length
    const current = b.tasks.find(t => t.status === 'in_progress')

    return (
      <Box flexDirection="column">
        {b.tasks.length > 0 && (
          <Text wrap="truncate-end">
            Tasks {doneTasks}/{b.tasks.length} <Text color="success">{progressBar(doneTasks, b.tasks.length, 20)}</Text>{' '}
            {Math.round((100 * doneTasks) / b.tasks.length)}%
            <Text color="warning">{current ? ` · ${current.activeForm ?? current.subject}` : ''}</Text>
          </Text>
        )}
        <Box>
          <Text dimColor wrap="truncate-end">
            {[head, ...parts].filter(Boolean).join(' · ') || 'No subagents'} · {fmtCost(cost)} estimated{' '}
          </Text>
          <Button key="detalle" label="details" onPress={() => togglePane($)} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const b = await read($, board)
    const t = await read($, tick)
    const where = await read($, place)
    // Una franja que pasa del color del agente a blanco y vuelve, cruzando el nombre.
    const shimmer = (text: string, color: string, now: number) => {
      const pos = (Math.floor(now / 50) % (text.length + 12)) - 6
      return [...text].map((ch, i) => (
        <Text key={String(i)} color={mixHex(color, '#ffffff', Math.max(0, 1 - Math.abs(i - pos) / 4))}>
          {ch}
        </Text>
      ))
    }
    if (b.rows.length === 0 && b.tasks.length === 0) {
      return (
        <Box>
          <Text dimColor>No subagents in the last minute.</Text>
        </Box>
      )
    }
    const needle = b.query.trim().toLowerCase()
    const matches = (r: AgentRow) => !needle || `${r.type} ${r.description}`.toLowerCase().includes(needle)
    const running = b.rows.filter(r => ACTIVE.has(r.status))
    const finished = b.rows.filter(r => !ACTIVE.has(r.status))
    const shownRunning = running.filter(matches)
    const shownFinished = finished.filter(r => !b.hiddenIds.includes(r.id) && matches(r))
    const planned = b.tasks.filter(t => t.status === 'pending')
    const costs = b.rows.flatMap(r => (r.costUsd === undefined ? [] : [r.costUsd]))
    const tokens = b.rows.reduce((n, r) => n + r.tokens, 0)
    const firstStart = Math.min(...b.rows.map(r => r.startedAt))
    const lastEnd = running.length > 0 ? b.now : Math.max(...b.rows.map(r => r.endedAt ?? b.now))
    const doneTasks = b.tasks.filter(t => !isTaskOpen(t)).length
    // La barra ocupa el ancho de la tarjeta: el panel menos sus márgenes (1 + 3),
    // el muñequito (9) y su separación (1).
    const barWidth = Math.max(10, (e.props.bodyColumns || 40) - 14)

    // Título de sección como en status-board: emoji, nombre, contador y una línea del color.
    const heading = (emoji: string, label: string, n: number, color: string) => (
      <Box key={label} flexDirection="column">
        <Text color={color} bold>
          {emoji} {label} · {n}
        </Text>
        <Text color={color} wrap="truncate-end">
          {'─'.repeat(200)}
        </Text>
      </Box>
    )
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
    const failed = finished.filter(r => r.status !== 'completed').length
    const stat = (label: string, value: string) => (
      <Box key={label} flexDirection="column" borderStyle="round" borderDimColor paddingX={1} flexGrow={1}>
        <Text dimColor>{label}</Text>
        <Text bold>{value}</Text>
      </Box>
    )
    const agentCard = (r: AgentRow) => {
      const isActive = ACTIVE.has(r.status)
      const color = AGENT_COLORS[b.rows.indexOf(r) % AGENT_COLORS.length]!
      // Mientras corre, las patitas alternan cada segundo.
      const sprite = isActive
        ? CLAWD_WALK[Math.floor(b.now / 1000) % 2]!
        : r.status === 'completed'
          ? CLAWD_DONE
          : CLAWD_FAILED
      const glyph = isActive ? '●' : r.status === 'completed' ? '✓' : '✗'
      return (
        <Box key={r.id} marginBottom={1}>
          {/* Sin ancho fijo: el motor mide algunos bloques más anchos de lo que la
              terminal los dibuja. La tarjeta tiene 4 filas y el muñequito 3: una
              fila abajo queda más centrado. */}
          <Box flexDirection="column" flexShrink={0} marginRight={1} marginTop={1}>
            {sprite.map((line, i) => (
              <Text key={String(i)} color={color} dimColor={!isActive}>
                {line}
              </Text>
            ))}
          </Box>
          <Box flexDirection="column" width={barWidth}>
            <Box justifyContent="space-between">
              <Text bold wrap="truncate-end">
                {isActive ? shimmer(r.description, color, t.now) : r.description}
              </Text>
              <Text color={r.status === 'completed' || isActive ? 'success' : 'error'}> {glyph}</Text>
            </Box>
            <Text wrap="truncate-end">
              <Text>{TYPE_EMOJI[r.type] ?? '🤖'} </Text>
              <Text color={color}>{r.type}</Text>
              <Text dimColor>
                {' '}
                {prettyModel(r.model)}
                {r.effort ? ` · ${r.effort}` : ''}
              </Text>
            </Text>
            <Box justifyContent="space-between">
              <Text dimColor>{STATUS_LABEL[r.status] ?? r.status}</Text>
              <Text dimColor wrap="truncate-start">
                ctx {r.contextPct ?? '?'}% · {fmtTokens(r.tokens)}{' '}
                {r.costUsd === undefined ? '' : `${fmtCost(r.costUsd)} `}
                {fmtElapsed(elapsedOf(r, b.now))}
              </Text>
            </Box>
            {/* Terminado: barra llena. Corriendo: el contexto usado, atenuado. */}
            <Text>
              {isActive ? (
                <Text dimColor>{thinBar(r.contextPct ?? 0, 100, barWidth)}</Text>
              ) : (
                <Text color={r.status === 'completed' ? color : 'error'}>{thinBar(1, 1, barWidth)}</Text>
              )}
            </Text>
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingLeft={1} paddingRight={3}>
        <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginBottom={1}>
          <Text bold>
            SUBAGENTS
            {where.root && (
              <Text>
                <Text dimColor> | </Text>📁 {baseOf(where.root)}
              </Text>
            )}
            {where.branch && (
              <Text color="#8b949e">
                <Text dimColor> | </Text>🌿 {where.branch}
              </Text>
            )}
          </Text>
          <Box>
            {kpi('🏃', 'running', running.length, RUNNING_COLOR)}
            {kpi('✅', 'finished', finished.length - failed, '#3fb950')}
            {kpi('❌', 'failed', failed, '#f85149')}
          </Box>
          <Text dimColor>Estimated costs, not the bill.</Text>
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor="#f85149" paddingX={1} marginBottom={1}>
          <Text color="#f85149" bold>
            🔧 ACTIONS
          </Text>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <Input
              key="search"
              placeholder="🔎 Search subagents"
              value={b.query}
              onInput={value => update($, board, prev => ({ ...prev, query: value }))}
              onSubmit={() => undefined}
            />
          </Box>
          {finished.some(r => !b.hiddenIds.includes(r.id)) && (
            <Box>
              <Button
                key="clear-finished"
                label="Clear finished"
                onPress={() => update($, board, prev => ({ ...prev, hiddenIds: [...new Set([...prev.hiddenIds, ...prev.rows.filter(r => !ACTIVE.has(r.status)).map(r => r.id)])] }))}
              />
            </Box>
          )}
        </Box>
        {b.rows.length > 0 && (
          <Box marginBottom={1}>
            {stat('💰 Cost', costs.length > 0 ? fmtCost(costs.reduce((n, c) => n + c, 0)) : 'n/a')}
            {stat('🔢 Tokens', fmtTokens(tokens))}
            {stat('⏱ Time', fmtElapsed(lastEnd - firstStart))}
          </Box>
        )}
        {b.tasks.length > 0 && (
          <Box flexDirection="column" marginBottom={1}>
            {heading('📋', 'TASKS', b.tasks.length, '#7c8cf8')}
            <Text dimColor>
              {doneTasks}/{b.tasks.length} done
            </Text>
            <Text color="success">{thinBar(doneTasks, b.tasks.length, barWidth + 10)}</Text>
            {b.tasks
              .filter(t => t.status !== 'pending')
              .map(t => (
                <Text key={t.id} wrap="truncate-end">
                  <Text color={t.status === 'completed' ? 'success' : 'warning'}>
                    {t.status === 'completed' ? '✓' : '▶'}
                  </Text>
                  <Text dimColor={t.status === 'completed'}> {t.subject}</Text>
                </Text>
              ))}
          </Box>
        )}
        {shownRunning.length > 0 && heading('🏃', 'RUNNING', shownRunning.length, RUNNING_COLOR)}
        {shownRunning.map(agentCard)}
        {shownFinished.length > 0 && (
          <Button
            key="toggle-finished"
            plain
            label={`${b.isFinishedCollapsed ? '▸' : '▾'} ✅ FINISHED · ${shownFinished.length}`}
            onPress={() => update($, board, prev => ({ ...prev, isFinishedCollapsed: !prev.isFinishedCollapsed }))}
          />
        )}
        {!b.isFinishedCollapsed && shownFinished.map(agentCard)}
        {planned.length > 0 && heading('◷', 'PLANNED', planned.length, '#8b949e')}
        {planned.map(t => (
          <Text key={t.id} dimColor wrap="truncate-end">
            ◷ {t.subject}
          </Text>
        ))}
      </Box>
    )
  })
}
