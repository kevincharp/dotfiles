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
}

// Aparte de Board: el reloj del brillo se escribe seguido.
export type Tick = { now: number }

declare module 'claude-code' {
  interface PluginState {
    'agent-board': { board: Shaped<Board>; tick: Shaped<Tick> }
  }
}
