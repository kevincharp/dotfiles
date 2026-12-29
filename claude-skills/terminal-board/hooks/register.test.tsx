import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { duration, readOutput, requestOf, shortPath } from './command'

const PANE = {
  plugin: 'terminal-board',
  component: 'Pane',
  requestId: 'terminal-board',
  surface: 'terminal',
  props: { title: 'Terminal', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('la salida queda sin colores, sin la marca de la carpeta y con lo último de cada línea', () => {
  expect(readOutput('\x1b[32mok\x1b[0m\r\n10%\r90%\rlisto\n\x1em1:/srv/app\x1eaviso\n', 'm1')).toEqual({ output: 'ok\nlisto\naviso', cwd: '/srv/app' })
  // La marca llegó por la mitad.
  expect(readOutput('hola\n\x1em1:/srv/a', 'm1')).toEqual({ output: 'hola', cwd: undefined })
  expect(readOutput('x\x1b]0;título\x07y\x07\x1b(B\u202e', 'm1').output).toBe('xy')
  expect(readOutput(Array.from({ length: 500 }, (_, i) => `l${i}`).join('\n'), 'm1').output.split('\n')).toHaveLength(200)
  // Muchos `\r` seguidos no lo frenan.
  const startedAt = Date.now()
  readOutput('\r'.repeat(200_000) + 'x', 'm1')
  expect(Date.now() - startedAt < 500).toBe(true)
})

test('la salida del comando no puede elegir la carpeta', () => {
  expect(readOutput('\x1e/evil\x1e x\x1e\x1em1:/srv/app\x1e', 'm1').cwd).toBe('/srv/app')
  expect(readOutput('\x1e/evil\x1e', 'm1').cwd).toBe(undefined)
  expect(readOutput('\x1em1:~/relativa\x1e', 'm1').cwd).toBe(undefined)
  expect(readOutput('\x1em1:/srv/a\nb\x1e', 'm1').cwd).toBe(undefined)
  expect(readOutput('\x1em1:C:\\Users\\u\x1e', 'm1').cwd).toBe('C:\\Users\\u')
})

test('el comando va como un solo argumento, sin rearmar un texto de shell', () => {
  const linux = requestOf(`echo "a'b" $(ls)`, '/p', 'm1', false)
  expect(linux.cwd).toBe('/p')
  expect(linux.argv.at(-1)).toContain(`\necho "a'b" $(ls)`)
  const windows = requestOf('ls', 'D:\\p', 'm1', true)
  expect(windows.argv[0]).toBe('pwsh')
  // La carpeta del proyecto no es la de arranque: ahí podría haber un pwsh.exe ajeno.
  expect(windows.cwd).toBe('C:\\Windows')
  // Si no puede entrar a la carpeta, corta antes del comando.
  expect(windows.argv.at(-1)).toContain('-ErrorAction Stop')
  expect(windows.env).toMatchObject({ TERMINAL_BOARD_CWD: 'D:\\p' })
  expect(requestOf('ls', 'D:\\p', 'm1', true, 'powershell').argv[0]).toBe('powershell')
})

test('la carpeta y la duración se muestran cortas', () => {
  expect(shortPath('/home/u/p')).toBe('~/p')
  expect(shortPath('C:\\Users\\u\\p')).toBe('~\\p')
  expect(shortPath('/srv/home/u')).toBe('/srv/home/u')
  expect([duration(1234), duration(12_000), duration(125_000)]).toEqual(['1.2s', '12s', '2m05s'])
})

type On = Parameters<Register>[0]
type Piece = { stream: 'stdout' | 'stderr'; text: string } | { exit: { code: number | null; signal: string | null } }

// Un hijo simulado: entrega las piezas y, sin más piezas, queda esperando. `MARK` se cambia por la marca del comando.
function setup(on: On, pieces: Piece[], platform: 'linux' | 'windows' = 'linux') {
  const world = { clock: mock.clock(on), root: '/home/u/p', gone: '', opened: [] as { command: string; cwd?: string }[], sent: [] as string[], closed: 0, toasts: [] as string[], opening: undefined as Promise<void> | undefined }
  let mark = ''
  let fail: ((err: Error) => void) | undefined
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: world.root }))
  on('session.info', () => ({ value: { platform } as never }))
  on('command.register', () => ({ value: { command: 'terminal-board' } }))
  on('fs.exists', (_, e) => {
    // Lo que hace Claude Code con una carpeta de red.
    if (e.path === '/red') throw new Error('network location')
    return { value: e.path !== world.gone }
  })
  on('ui.scroll', () => ({}))
  on('ui.toast', (_, e) => {
    world.toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('process.open', async (_, e) => {
    await world.opening
    const script = e.argv.at(-1) ?? ''
    mark = script.match(/036(\w+):/)?.[1] ?? ''
    world.opened.push({ command: script.split('\n').slice(1).join('\n'), cwd: e.cwd })
    return { value: { token: 'hijo' } as never }
  })
  on('process.read', async () => {
    const piece = pieces.shift()
    if (piece) return { value: ('text' in piece ? { ...piece, text: piece.text.replace('MARK', mark) } : piece) as never }
    return new Promise((_, reject) => {
      fail = reject
    })
  })
  on('process.send', (_, e) => {
    world.sent.push(e.text)
    return { value: undefined }
  })
  on('process.close', () => {
    world.closed++
    fail?.(new Error('closed'))
    return { value: undefined }
  })
  return world
}

const EXIT_OK: Piece = { exit: { code: 0, signal: null } }
const start = { cwd: '/home/u/p', surface: 'terminal', isInteractive: true } as const

test('corre el comando, muestra la salida y sigue en la carpeta donde quedó', async ($, on) => {
  const world = setup(on, [{ stream: 'stdout', text: 'hola\n' }, { stream: 'stdout', text: '\x1eMARK:/home/u/p/src\x1e' }, EXIT_OK, EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'cd src && echo hola', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened).toEqual([{ command: 'cd src && echo hola', cwd: '/home/u/p' }])
  expect((await ui.find({ type: 'Text', text: /^hola$/ }))?.text).toBe('hola')
  expect(JSON.stringify(await ui.find({ key: 'command' }))).toContain('~/p/src')
  // Si un botón queda antes que el campo, le saca el foco y el comando siguiente se le escribe a Claude.
  const [first] = (await ui.findAll({})).filter(x => x.type === 'Input' || x.type === 'Button')
  expect(first?.type).toBe('Input')
  // ↻ corre en la carpeta que muestra su fila, no en la del campo.
  await ui.press({ key: 'again-1' })
  await world.clock.advance(1)
  expect(world.opened[1]?.cwd).toBe('/home/u/p')
  await ui.unmount()
})

test('si cambió el proyecto o se borró la carpeta, no corre y lo dice', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  world.root = '/home/u/otro'
  await ui.input({ key: 'command', text: 'rm -rf dist', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened).toEqual([])
  expect(await ui.find({ type: 'Text', text: /project folder changed/ })).toBeDefined()
  expect(JSON.stringify(await ui.find({ key: 'command' }))).toContain('~/otro')
  world.root = '/home/u/p'
  await ui.press({ key: 'shell' })
  await world.clock.advance(1)
  expect(world.toasts[0]).toContain('project folder changed')
  await ui.unmount()
})

test('una carpeta borrada no deja trabado el panel', async ($, on) => {
  const world = setup(on, [{ stream: 'stdout', text: '\x1eMARK:/home/u/p/build\x1e' }, EXIT_OK, EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  for (const text of ['cd build', 'ls', 'ls']) {
    await ui.input({ key: 'command', text, kind: 'submit' })
    await world.clock.advance(1)
    world.gone = '/home/u/p/build'
  }
  expect(world.opened.map(x => x.cwd)).toEqual(['/home/u/p', '/home/u/p'])
  await ui.unmount()
})

test('con un comando en curso lo escrito va a su entrada, y Stop lo termina', async ($, on) => {
  const world = setup(on, [{ stream: 'stdout', text: 'seguir? ' }])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'npm init', kind: 'submit' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'y', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.sent).toEqual(['y\n'])
  expect(world.opened).toHaveLength(1)
  // Una respuesta que quedó a medio escribir no se ejecuta si el comando terminó antes.
  await ui.input({ key: 'command', text: 'clave', kind: 'change' })
  await ui.press({ key: 'stop' })
  await world.clock.advance(1)
  expect(world.closed).toBe(1)
  expect(await ui.find({ type: 'Text', text: /⏹/ })).toBeDefined()
  await ui.input({ key: 'command', text: 'clave', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened).toHaveLength(1)
  expect(world.toasts).toHaveLength(1)
  await ui.unmount()
})

test('en Windows no ofrece la terminal completa', async ($, on) => {
  setup(on, [], 'windows')
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ key: 'shell' })).toBe(undefined)
  await ui.unmount()
})

test('↻ no corre en una carpeta borrada, y una de red no traba el panel', async ($, on) => {
  const world = setup(on, [{ stream: 'stdout', text: '\x1eMARK:/red\x1e' }, EXIT_OK, EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'cd red', kind: 'submit' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'ls', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened.map(x => x.cwd)).toEqual(['/home/u/p', '/red'])
  world.gone = '/home/u/p'
  await ui.press({ key: 'again-1' })
  await world.clock.advance(1)
  expect(world.opened).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: /no longer exists/ })).toBeDefined()
  await ui.unmount()
})

test('un borrador viejo no deja pasar una respuesta tardía como comando', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'login', kind: 'submit' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'git sta', kind: 'change' })
  await ui.press({ key: 'again-1' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'clave', kind: 'change' })
  await ui.press({ key: 'stop' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'clave', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened.map(x => x.command)).toEqual(['login', 'login'])
  await ui.unmount()
})

test('lo escrito y Stop valen aunque el comando todavía no haya arrancado', async ($, on) => {
  const world = setup(on, [])
  let arrive = () => {}
  world.opening = new Promise(resolve => {
    arrive = resolve
  })
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'npm init', kind: 'submit' })
  await world.clock.advance(1)
  await ui.input({ key: 'command', text: 'y', kind: 'submit' })
  arrive()
  await world.clock.advance(1)
  expect(world.sent).toEqual(['y\n'])
  await ui.press({ key: 'stop' })
  await world.clock.advance(1)
  world.opening = new Promise(resolve => {
    arrive = resolve
  })
  await ui.press({ key: 'again-1' })
  await world.clock.advance(1)
  await ui.press({ key: 'stop' })
  arrive()
  await world.clock.advance(1)
  expect(world.closed).toBe(2)
  await ui.unmount()
})
