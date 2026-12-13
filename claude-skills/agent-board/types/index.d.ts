export type AgentRow = {
  id: string
  type: string
  description: string
  status: string
  startedAt: number
  endedAt?: number
  model?: string
  effort?: string
  contextPct?: number
  tokens: number
  costUsd?: number
}

export type TaskRow = {
  id: string
  subject: string
  activeForm?: string
  status: 'pending' | 'in_progress' | 'completed'
}

export type Board = {
  rows: AgentRow[]
  tasks: TaskRow[]
  tasksChangedAt: number
  now: number
  isVisible: boolean
  isFinishedCollapsed: boolean
  // Buscador de agentes por nombre o tarea.
  query: string
  // Terminados que el usuario limpió de la lista; el motor puede seguir listándolos.
  hiddenIds: string[]
}

// Aparte de Board: el reloj del brillo se escribe seguido.
export type Tick = { now: number }

// Proyecto y rama del encabezado del panel.
export type Place = { root: string; branch: string }

declare module 'claude-code' {
  interface PluginState {
    'agent-board': { board: Shaped<Board>; tick: Shaped<Tick>; place: Shaped<Place> }
  }
}
