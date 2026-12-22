import { expect, mock, test } from 'claude-code/testing'

import { INITIAL_BOARD, boardActions, poll } from '../core/board'
import type { AgentSnapshot, Host } from '../core/board'
import { band } from '../core/view'
import type { Board } from '../types'

const BAND = {
  plugin: 'agent-board',
  component: 'AbovePrompt',
  props: {
    bodyColumns: 120,
    hasSurvey: false,
    isCollapsed: false,
    isWorking: true,
    maxRows: 4,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const

const agent = (over: Record<string, unknown>) => ({
  id: 'a1',
  description: 'implementar env-load',
  type: 'builder',
  status: 'running' as const,
  kind: 'local_agent' as const,
  taskStatus: 'running' as const,
  label: 'implementar env-load',
  startTime: 0,
  cwd: '/',
  model: 'claude-sonnet-5-5',
  contextWindowSize: 200_000,
  tokenCount: 50_000,
  tokenSamples: [],
  usage: [{ model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }],
  cost: { usd: 0.42 },
  hasRow: true,
  ...over,
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`la banda muestra al subagente que corre (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    let agents = [agent({})]
    on('agent.list', () => ({ value: agents }))
    on('ui.panes', () => ({ value: [] }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('command.register', () => ({ value: { command: 'subagents-board' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))

    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await clock.advance(192_000)

    let ui = await $.ui.mount({ ...BAND, surface })
    const line = await ui.find({ type: 'Text', text: /Subagents/ })
    expect(line?.text).toContain('1 running')
    expect(line?.text).toContain('builder 3m12s')
    expect(line?.text).toContain('≈US$0.42')
    await ui.unmount()

    // Terminado, sigue un minuto y después la banda se va.
    agents = [agent({ status: 'completed' as const })]
    await clock.advance(1000)
    ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Subagents/ }))?.text).toContain('1 finished')
    await ui.unmount()

    await clock.advance(61_000)
    await clock.advance(1000)
    ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /Subagents/ })).toBeUndefined()
    await ui.unmount()
  })
}

test('la barra de tareas sigue TaskCreate y TaskUpdate', async ($, on) => {
  const clock = mock.clock(on)
  let n = 0
  on('agent.list', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'subagents-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'TaskCreate' }, (_, e) => ({ result: { task: { id: String(++n), subject: e.subject } } }))
  on('tool.call', { tool: 'TaskUpdate' }, (_, e) => ({ result: { success: true, taskId: e.taskId, updatedFields: ['status'] } }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // Cast: el tipo completo de tool.call hace que tsc se pierda en la inferencia.
  const callTool = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<unknown>
  for (const subject of ['tests', 'código', 'docs', 'commit']) {
    await callTool({ tool: 'TaskCreate', subject, description: subject, activeForm: `Haciendo ${subject}` })
  }
  await callTool({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  await callTool({ tool: 'TaskUpdate', taskId: '2', status: 'in_progress' })
  await clock.advance(1000)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const bar = await ui.find({ type: 'Text', text: /Tasks/ })
  expect(bar?.text).toContain('Tasks 1/4')
  expect(bar?.text).toContain('25%')
  expect(bar?.text).toContain('Haciendo código')
  await ui.unmount()
})

test('el panel se abre solo al arrancar un subagente, una vez por tanda', async ($, on) => {
  const clock = mock.clock(on)
  let agents: ReturnType<typeof agent>[] = []
  const opened: string[] = []
  const panes: never[] = []
  on('agent.list', () => ({ value: agents }))
  on('ui.panes', () => ({ value: panes }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('command.register', () => ({ value: { command: 'subagents-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  expect(opened).toEqual([])

  agents = [agent({})]
  await clock.advance(1000)
  expect(opened).toEqual(['agent-board'])

  // El usuario lo cerró: sigue corriendo la misma tanda y no se reabre.
  await clock.advance(3000)
  expect(opened).toEqual(['agent-board'])
})

test('el panel agrupa corriendo y terminados con el resumen arriba', async ($, on) => {
  const clock = mock.clock(on)
  const agents = [agent({}), agent({ id: 'a2', description: 'revisar docs', type: 'explorer', status: 'completed' as const })]
  on('agent.list', () => ({ value: agents }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'subagents-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(36_000)

  const ui = await $.ui.mount({
    plugin: 'agent-board',
    component: 'Pane',
    requestId: 'agent-board',
    surface: 'terminal',
    props: { title: 'Subagents', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })
  expect((await ui.find({ type: 'Text', text: /RUNNING · 1/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'toggle-finished' })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /≈US\$0\.84/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /revisar docs/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('un terminado que el motor suelta queda en el panel hasta limpiarlo', async ($, on) => {
  const clock = mock.clock(on)
  let agents = [agent({ status: 'completed' as const, contextWindowSize: undefined })]
  on('agent.list', () => ({ value: agents }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'subagents-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  agents = []
  await clock.advance(120_000)

  const ui = await $.ui.mount({
    plugin: 'agent-board',
    component: 'Pane',
    requestId: 'agent-board',
    surface: 'terminal',
    props: { title: 'Subagents', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })
  expect(await ui.find({ type: 'Text', text: /implementar env-load/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /≈US\$0\.42/ })).toBeTruthy()
  // Sin el dato del contexto, no se muestra.
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()

  await ui.press({ key: 'clear-finished' })
  expect(await ui.find({ type: 'Text', text: /implementar env-load/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /≈US/ })).toBeUndefined()
  await ui.unmount()
})

test('limpiar, reanudar y el tope de filas (núcleo)', async () => {
  let b: Board = INITIAL_BOARD
  let now = 0
  let agents: AgentSnapshot[] = []
  const host: Host = {
    agents: async () => agents,
    now: async () => now,
    board: async () => b,
    update: async change => {
      b = change(b)
    },
    openPane: async () => undefined,
    togglePane: async () => undefined,
  }
  const at = async (time: number, list: AgentSnapshot[]) => {
    now = time
    agents = list
    await poll(host)
  }
  const row = (id: string, status: string, costUsd: number): AgentSnapshot => ({ id, type: 'builder', description: id, status, startedAt: 0, tokens: 0, costUsd })
  const actions = boardActions(host)

  // La banda resume lo reciente, no toda la sesión.
  await at(1000, [row('viejo', 'completed', 5)])
  await at(200_000, [row('nuevo', 'running', 0.1)])
  expect(b.rows.map(r => r.id)).toEqual(['viejo', 'nuevo'])
  expect(JSON.stringify(band(b, actions))).toContain('≈US$0.10')

  // Uno limpiado que se reanuda con el mismo id vuelve a verse.
  await at(201_000, [row('nuevo', 'completed', 0.1)])
  await actions.clearFinished()
  expect(b.hiddenIds).toEqual(['viejo', 'nuevo'])
  await at(202_000, [row('nuevo', 'running', 0.1)])
  expect(b.hiddenIds).toEqual(['viejo'])

  // Uno que desaparece sin verse terminar se va al minuto.
  await at(203_000, [])
  await at(264_000, [])
  expect(b.rows.map(r => r.id)).toEqual(['viejo'])
  expect(b.isVisible).toBe(false)

  // El tope saca a los terminados soltados, no a los que corren.
  await at(300_000, Array.from({ length: 50 }, (_, i) => row(`t${i}`, 'completed', 0)))
  await at(301_000, [row('corre', 'running', 0)])
  expect(b.rows.length).toBe(50)
  expect(b.rows.at(-1)?.id).toBe('corre')
})
