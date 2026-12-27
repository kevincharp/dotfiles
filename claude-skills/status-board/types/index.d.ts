export type SectionKey = 'now' | 'you' | 'next' | 'backlog'

export type Item = {
  // Estable entre lecturas: recuerda qué ítems están abiertos aunque el archivo cambie.
  key: string
  title: string
  detail: string
  // El número del ítem en una lista numerada (Próximo).
  num?: string
  priority?: 'high' | 'mid' | 'low'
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
  // Prioridad elegida para la idea que se está tipeando.
  draftPriority: '' | 'high' | 'mid' | 'low'
  // Texto del buscador de tareas e ideas.
  query: string
  // Clave del ítem del backlog que se está editando, el texto de su campo y el que tenía el
  // archivo al abrirlo (si cambió al guardar, un agente lo tocó y no se pisa).
  editing: string
  editDraft: string
  editOriginal: string
  // Proyecto donde se abrió la edición: tras un /cd, no se muestra ni se guarda en otro.
  editRoot: string
  // Último ítem del backlog nuevo o cambiado y cuándo (ms del reloj): brilla un rato para
  // encontrarlo tras reordenarse.
  touched: string
  touchedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'status-board': { board: Shaped<Board>; tick: Shaped<Tick> }
  }
}
