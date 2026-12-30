import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { decodeHistory, isDrawable, paintCommand, readHistory, readOutput, readPrompt, requestOf, rowsOf, suggestionFor } from './command'

const PANE = {
  plugin: 'terminal-board',
  component: 'Pane',
  requestId: 'terminal-board',
  surface: 'terminal',
  props: { title: 'Terminal', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

// Como el campo: avisa lo escrito y después lo envía.
async function send(ui: { input: (e: { key: string; text: string; kind: 'change' | 'submit' }) => Promise<unknown> }, text: string) {
  await ui.input({ key: 'command', text, kind: 'change' })
  await ui.input({ key: 'command', text, kind: 'submit' })
}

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
  // Interactivo: si no, faltan las funciones y los alias del zshrc.
  expect(linux.argv[2]).toContain('exec "$SHELL" -ic')
  // Y que cortar `a; b` no siga con `b`.
  expect(linux.argv[2]).toContain('trap "exit 143" TERM')
  const windows = requestOf('ls', 'D:\\p', 'm1', true)
  expect(windows.argv[0]).toBe('pwsh')
  // La carpeta del proyecto no es la de arranque: ahí podría haber un pwsh.exe ajeno.
  expect(windows.cwd).toBe('C:\\Windows')
  // Si no puede entrar a la carpeta, corta antes del comando.
  expect(windows.argv.at(-1)).toContain('-ErrorAction Stop')
  expect(windows.env).toMatchObject({ TERMINAL_BOARD_CWD: 'D:\\p' })
  expect(requestOf('ls', 'D:\\p', 'm1', true, 'powershell').argv[0]).toBe('powershell')
})

test('el prompt de oh-my-posh conserva sus líneas y colores', () => {
  expect(readPrompt('\x1b[38;2;212;135;78mu \x1b[0m\x1b[38;2;232;224;212min\x1b[49m p\x1b[0m\n\x1b[38;2;255;122;122m❯\x1b[0m ')).toEqual([
    [{ text: 'u ', color: '#d4874e' }, { text: 'in', color: '#e8e0d4' }, { text: ' p', color: '#e8e0d4' }],
    [{ text: '❯', color: '#ff7a7a' }, { text: ' ', color: undefined }],
  ])
})

test('el comando se pinta como en la terminal', () => {
  const kinds = (command: string) => paintCommand(command).map(line => line.filter(x => x.text.trim()).map(x => `${x.text} ${x.color}`))
  expect(kinds(`A=1 sudo rsync -a ~/x "a b" | cat # fin\n./run $HOME`)).toEqual([
    ['A=1 #FFDF61', 'sudo #C79BFF', 'rsync #C79BFF', '-a #7AB8FF', '~/x #D4874E', '"a b" #86E89A', '| #56B6C2', 'cat #C79BFF', '# fin #6B5448'],
    ['./run #C79BFF', '$HOME #FFDF61'],
  ])
  // Nada se pierde ni se repite, aunque esté a medio escribir.
  for (const command of ['echo "sin cerrar', "a'b\\", 'x\\\ny', 'echo a#b', 'C:\\x\\', '2>&1 >f', '  \n\n']) {
    expect(paintCommand(command).map(line => line.map(x => x.text).join('')).join('\n')).toBe(command)
  }
})

test('cuenta las filas como el campo, y no dibuja encima de lo que no puede medir', () => {
  const word = 'a'.repeat(26)
  expect(rowsOf(`echo ${word} ${word} ${word} ${word}`, 45)).toBe(4)
  expect([rowsOf('', 10), rowsOf('a'.repeat(9), 10), rowsOf('a'.repeat(10), 10), rowsOf('a'.repeat(25), 10), rowsOf('a\n\nb', 10)]).toEqual([1, 1, 2, 3, 3])
  expect([isDrawable('echo ñandú “x”'), isDrawable('echo ✅'), isDrawable('echo 日本'), isDrawable('a\u202eb')]).toEqual([true, false, false, false])
  // Un pegado enorme no pasa el tope de nodos del panel.
  expect(paintCommand('a b\n'.repeat(10_000))).toHaveLength(1)
})

test('lee el historial de cada shell y sugiere el último que empieza igual', () => {
  expect(readHistory(': 1700000000:0;npm test\n: 1700000001:0;echo a\\\necho b\n: 1700000002:0;npm run dev\n', 'zsh')).toEqual(['npm test', 'echo a\necho b', 'npm run dev'])
  expect(readHistory('#1700000000\nls\n\n', 'bash')).toEqual(['ls'])
  expect(readHistory('ls\r\necho a`\r\necho b\r\n', 'powershell')).toEqual(['ls', 'echo a\necho b'])
  // Sin fecha, y una `á` como la guarda zsh.
  expect(readHistory(decodeHistory(btoa('ls\necho est\xc3\x83\x81\n'), 'zsh'), 'zsh')).toEqual(['ls', 'echo está'])
  const shell = ['npm test', 'npm run dev', 'npm run build']
  expect(suggestionFor('npm ru', ['npm run lint'], shell)).toBe('n lint')
  expect(suggestionFor('npm te', ['npm run lint'], shell)).toBe('st')
  expect([suggestionFor('', shell), suggestionFor('npm run build', shell), suggestionFor('npm\n', shell)]).toEqual(['', '', ''])
})

test('sugiere lo que ya se usó en la terminal de siempre', async ($, on) => {
  const world = setup(on, [])
  await $.session.start(start)
  await $.command.run({ command: 'terminal-board', args: '' } as never)
  await world.clock.advance(1)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'npm r', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /^un dev$/ })).toBeDefined()
  await ui.input({ key: 'command', text: 'otro', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /^un dev$/ })).toBe(undefined)
  await ui.unmount()
})

type On = Parameters<Register>[0]
type Piece = { stream: 'stdout' | 'stderr'; text: string } | { exit: { code: number | null; signal: string | null } }

// Un hijo simulado: entrega las piezas y, sin más piezas, queda esperando. `MARK` se cambia por la marca del comando.
function setup(on: On, pieces: Piece[], platform: 'linux' | 'windows' = 'linux') {
  const world = { clock: mock.clock(on), root: '/home/u/p', gone: '', opened: [] as { command: string; cwd?: string }[], sent: [] as string[], closed: 0, toasts: [] as string[], prompts: [] as string[], opening: undefined as Promise<void> | undefined }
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
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('fs.read', () => ({ value: { base64: btoa(': 1700000000:0;npm run dev\n') } }) as never)
  on('env.get', () => ({ value: '/cfg' }))
  on('ui.panes', () => ({ value: [] }))
  // oh-my-posh: el prompt lleva la carpeta y el código del último comando.
  on('process.run', (_, e) => {
    const at = (flag: string) => e.argv[e.argv.indexOf(flag) + 1]
    world.prompts.push(`${at('--pwd')} ${at('--status')}`)
    return { value: { exitCode: 0, stdout: `en ${at('--pwd')}\n❯ `, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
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
  await send(ui, 'cd src && echo hola')
  await world.clock.advance(1)
  expect(world.opened).toEqual([{ command: 'cd src && echo hola', cwd: '/home/u/p' }])
  expect((await ui.find({ type: 'Text', text: /^hola$/ }))?.text).toBe('hola')
  // El prompt siguiente ya es el de la carpeta nueva.
  expect(world.prompts.at(-1)).toBe('/home/u/p/src 0')
  expect(await ui.find({ type: 'Text', text: /^en \/home\/u\/p\/src$/ })).toBeDefined()
  // Si un botón queda antes que el campo, le saca el foco y el comando siguiente se le escribe a Claude.
  const [first] = (await ui.findAll({})).filter(x => x.type === 'Input' || x.type === 'Button')
  expect(first?.type).toBe('Input')
  await ui.unmount()
})

test('varias líneas pegadas corren como líneas separadas', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  // De una fila reserva menos lugar para su ayuda; lo pegado llega ahí con `\r` entre las líneas.
  expect((await ui.find({ key: 'command' }))?.props).toMatchObject({ rows: 1 })
  await ui.input({ key: 'command', text: 'echo a\recho b\recho c\r', kind: 'change' })
  expect((await ui.find({ key: 'command' }))?.props).toMatchObject({ rows: 4, value: 'echo a\necho b\necho c\n' })
  await send(ui, 'echo a\recho b\necho c\n')
  await world.clock.advance(1)
  expect(world.opened).toEqual([{ command: 'echo a\necho b\necho c', cwd: '/home/u/p' }])
  await ui.unmount()
})

test('al escribir no se le devuelve el texto al campo: con teclas rápidas se perderían letras', async ($, on) => {
  setup(on, [])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'npm r', kind: 'change' })
  expect((await ui.find({ key: 'command' }))?.props).toMatchObject({ value: '' })
  await ui.unmount()
})

test('Enter no ejecuta algo distinto de lo que se ve: lo repone en el campo', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: 'git status', kind: 'change' })
  await ui.input({ key: 'command', text: 'git push', kind: 'submit' })
  await world.clock.advance(100)
  expect(world.opened).toEqual([])
  expect((await ui.find({ key: 'command' }))?.props).toMatchObject({ value: 'git status' })
  await ui.input({ key: 'command', text: 'git status', kind: 'submit' })
  await world.clock.advance(1)
  expect(world.opened).toHaveLength(1)
  await ui.unmount()
})

test('con varias líneas y letras anchas, el campo toma todo el alto', async ($, on) => {
  setup(on, [])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'command', text: `echo ${'日'.repeat(80)}\nls`, kind: 'change' })
  expect((await ui.find({ key: 'command' }))?.props).toMatchObject({ rows: 8 })
  await ui.unmount()
})

test('si cambió el proyecto o se borró la carpeta, no corre y lo dice', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  world.root = '/home/u/otro'
  await send(ui, 'rm -rf dist')
  await world.clock.advance(1)
  expect(world.opened).toEqual([])
  expect(await ui.find({ type: 'Text', text: /project folder changed.*in \/home\/u\/otro$/ })).toBeDefined()
  // Queda en el campo, para correrlo a propósito en la carpeta nueva.
  expect(world.prompts.at(-1)).toContain('/home/u/otro')
  await send(ui, 'rm -rf dist')
  await world.clock.advance(1)
  expect(world.opened).toEqual([{ command: 'rm -rf dist', cwd: '/home/u/otro' }])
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
    await send(ui, text)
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
  await send(ui, 'npm init')
  await world.clock.advance(1)
  await send(ui, 'y')
  await world.clock.advance(1)
  expect(world.sent).toEqual(['y\n'])
  expect(world.opened).toHaveLength(1)
  // Una respuesta que quedó a medio escribir no se ejecuta si el comando terminó antes.
  await ui.input({ key: 'command', text: 'clave', kind: 'change' })
  await ui.press({ key: 'stop' })
  await world.clock.advance(1)
  expect(world.closed).toBe(1)
  expect(await ui.find({ type: 'Text', text: /\^C/ })).toBeDefined()
  expect(world.prompts.at(-1)).toBe('/home/u/p 130')
  await send(ui, 'clave')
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

test('una carpeta de red no traba el panel', async ($, on) => {
  const world = setup(on, [{ stream: 'stdout', text: '\x1eMARK:/red\x1e' }, EXIT_OK, EXIT_OK])
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  for (const text of ['cd red', 'ls']) {
    await send(ui, text)
    await world.clock.advance(1)
  }
  expect(world.opened.map(x => x.cwd)).toEqual(['/home/u/p', '/red'])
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
  await send(ui, 'npm init')
  await world.clock.advance(1)
  await send(ui, 'y')
  arrive()
  await world.clock.advance(1)
  expect(world.sent).toEqual(['y\n'])
  await ui.press({ key: 'stop' })
  await world.clock.advance(1)
  world.opening = new Promise(resolve => {
    arrive = resolve
  })
  await send(ui, 'npm init')
  await world.clock.advance(1)
  await ui.press({ key: 'stop' })
  arrive()
  await world.clock.advance(1)
  expect(world.closed).toBe(2)
  await ui.unmount()
})

test('sin el tema, el prompt simple dice la carpeta entera', async ($, on) => {
  const world = setup(on, [EXIT_OK])
  world.gone = '/cfg/oh-my-posh/themes/claude-code.omp.json'
  await $.session.start(start)
  const ui = await $.ui.mount(PANE)
  await send(ui, 'ls')
  await world.clock.advance(1)
  expect(world.prompts).toEqual([])
  // El de la fila y el siguiente; cada línea es un texto dentro de otro.
  expect(await ui.findAll({ type: 'Text', text: /^\/home\/u\/p$/ })).toHaveLength(4)
  await ui.unmount()
})
