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

declare module 'claude-code' {
  interface PluginState {
    'agent-board': { board: Shaped<Board> }
  }
}
