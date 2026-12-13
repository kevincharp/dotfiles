export type SectionKey = 'now' | 'you' | 'next' | 'backlog'

export type Item = {
  // Estable entre lecturas: recuerda qué ítems están abiertos aunque el archivo cambie.
  key: string
  title: string
  detail: string
  // El número del ítem en una lista numerada (Próximo).
  num?: string
}

export type Tick = { now: number }

export type Board = {
  root: string
  hasStatus: boolean
  hasBacklog: boolean
  statusDate: string
  backlogDate: string
  items: Record<SectionKey, Item[]>
  opened: string[]
  collapsed: SectionKey[]
  // Lo que se está tipeando para anotar en el backlog.
  draft: string
  confirming: string
  branch: string
}

declare module 'claude-code' {
  interface PluginState {
    'status-board': { board: Shaped<Board>; tick: Shaped<Tick> }
  }
}
