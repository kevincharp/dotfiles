// Lógica del panel de subagentes, común a Claude Code y opencode: sin `$` ni Solid, la E/S
// pasa por `Host`.
import type { AgentRow, Board, TaskRow } from '../types'

// La banda sigue un minuto después de que termina el último, para ver el cierre.
const LINGER_MS = 60_000
// idle: un teammate entre turnos; no terminó.
export const ACTIVE = new Set(['pending', 'running', 'waiting', 'idle'])

export const INITIAL_BOARD: Board = {
  rows: [],
  tasks: [],
  tasksChangedAt: 0,
  now: 0,
  isVisible: false,
  isFinishedCollapsed: false,
  query: '',
  hiddenIds: [],
}

// Un subagente tal como lo da la herramienta; `endedAt` solo si ella sabe la hora de fin.
export type AgentSnapshot = Omit<AgentRow, 'endedAt'> & { endedAt?: number }

export type Host = {
  agents: () => Promise<AgentSnapshot[]>
  now: () => Promise<number>
  board: () => Promise<Board>
  update: (change: (b: Board) => Board) => Promise<void>
  openPane: () => Promise<void>
  togglePane: () => Promise<unknown>
}

// Lo que resume la banda: lo que corre y lo que terminó en el último minuto.
export const isRecent = (r: AgentRow, now: number) => ACTIVE.has(r.status) || now - (r.endedAt ?? now) < LINGER_MS
export const isTaskOpen = (t: TaskRow) => t.status !== 'completed'

export async function poll(host: Host) {
  const [agents, now, prev] = await Promise.all([host.agents(), host.now(), host.board()])
  const byId = new Map(prev.rows.map(r => [r.id, r]))
  const seen = new Set<string>()
  const listed = agents.map(a => {
    seen.add(a.id)
    // Sin hora de fin de la herramienta, se toma la primera vez que se lo ve terminado.
    return { ...a, endedAt: ACTIVE.has(a.status) ? undefined : (a.endedAt ?? byId.get(a.id)?.endedAt ?? now) }
  })
  // Los terminados que la herramienta ya soltó quedan en el panel (Claude Code los suelta, opencode
  // no). Uno que desapareció sin verse terminar se va al minuto: no se sabe cómo acabó.
  const released = prev.rows
    .filter(r => !seen.has(r.id))
    .map(r => ({ ...r, endedAt: r.endedAt ?? now }))
    .filter(r => !ACTIVE.has(r.status) || now - r.endedAt < LINGER_MS)
  // Primero los soltados: el tope de 50 saca los más viejos, no los que corren.
  const rows = [...released, ...listed].slice(-50)

  const activeIds = new Set(rows.filter(r => ACTIVE.has(r.status)).map(r => r.id))
  // Uno limpiado que se reanuda (conserva el id) vuelve a mostrarse.
  const stillHidden = (ids: string[]) => ids.filter(id => !activeIds.has(id))
  const isAgentRunning = activeIds.size > 0
  const hasActive = isAgentRunning || prev.tasks.some(isTaskOpen)
  const lastEnd = Math.max(0, prev.tasksChangedAt, ...rows.map(r => r.endedAt ?? 0))
  const hasAny = rows.length > 0 || prev.tasks.length > 0
  const isVisible = hasActive || (hasAny && now - lastEnd < LINGER_MS)
  // Las filas se guardan aunque la banda esté oculta: así un terminado que la
  // herramienta sigue listando conserva su hora de fin y no vuelve a aparecer.
  const next: Board = {
    rows,
    tasks: prev.tasks,
    tasksChangedAt: prev.tasksChangedAt,
    now: isVisible ? now : prev.now,
    isVisible,
    isFinishedCollapsed: prev.isFinishedCollapsed,
    query: prev.query,
    hiddenIds: stillHidden(prev.hiddenIds),
  }
  // Sin cambios no se escribe, para no redibujar de balde.
  // Lo que la persona toca mientras se leen los agentes (buscador, limpiar, plegar) gana sobre `prev`.
  if (JSON.stringify(next) !== JSON.stringify(prev))
    await host.update(p => ({ ...next, query: p.query, hiddenIds: stillHidden(p.hiddenIds), isFinishedCollapsed: p.isFinishedCollapsed }))
  // El panel se abre solo cuando arranca una tanda de subagentes; si el usuario
  // lo cierra, no se reabre hasta la tanda siguiente.
  if (isAgentRunning && !prev.rows.some(r => ACTIVE.has(r.status))) await host.openPane()
}

// Cambios sueltos en la lista (TaskCreate, TaskUpdate).
export async function changeTasks(host: Host, change: (tasks: TaskRow[]) => TaskRow[]) {
  const now = await host.now()
  await host.update(b => {
    // Una lista nueva arranca de cero si la anterior ya estaba toda terminada.
    const base = b.tasks.length > 0 && !b.tasks.some(isTaskOpen) ? [] : b.tasks
    return { ...b, tasks: change(base), tasksChangedAt: now }
  })
}

// La lista entera de una vez (TodoWrite de Claude Code, todowrite de opencode).
export async function replaceTasks(host: Host, tasks: TaskRow[]) {
  const now = await host.now()
  await host.update(b => ({ ...b, tasks, tasksChangedAt: now }))
}

export type BoardActions = ReturnType<typeof boardActions>

export function boardActions(host: Host) {
  return {
    togglePane: () => host.togglePane(),
    search: (query: string) => host.update(b => ({ ...b, query })),
    clearFinished: () =>
      host.update(b => ({ ...b, hiddenIds: [...new Set([...b.hiddenIds, ...b.rows.filter(r => !ACTIVE.has(r.status)).map(r => r.id)])] })),
    toggleFinished: () => host.update(b => ({ ...b, isFinishedCollapsed: !b.isFinishedCollapsed })),
  }
}
