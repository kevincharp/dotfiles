import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'file-board',
  component: 'Pane',
  requestId: 'file-board',
  surface: 'terminal',
  props: { title: 'Archivos', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

// Lo que tarda una persona en leer una confirmación: antes de eso, un clic se ignora.
const READ_MS = 600

const entry = (name: string, kind: 'file' | 'dir') => ({ name, kind, size: 120, mtimeMs: 0, isLink: false })

test('sigue lo que Claude lee, edita y commitea', async ($, on) => {
  const clock = mock.clock(on)
  let status = '## main...origin/main\0'
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', (_, e) => ({
    value: e.path === '/repo' ? [entry('src', 'dir'), entry('README.md', 'file')] : [entry('app.ts', 'file')],
  }))
  on('process.run', (_, e) => {
    const stdout = e.argv.includes('status') ? status : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', { tool: 'Read' }, () => ({ result: {} }) as never)
  on('tool.call', { tool: 'Edit' }, () => ({ result: {} }) as never)
  on('tool.call', { tool: 'Bash' }, () => ({ result: {} }) as never)
  // Cast: el tipo completo de tool.call hace que tsc se pierda en la inferencia.
  const callTool = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<unknown>

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  let ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /has not touched any files/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /FILES/ }))?.text).toContain('🌿')
  await ui.unmount()

  await callTool({ tool: 'Read', file_path: '/repo/src/app.ts' })
  await clock.advance(5000)
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Claude read app\.ts/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /TOUCHED BY CLAUDE/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /read/ }))?.text).toBeTruthy()
  // La carpeta del archivo quedó abierta en el árbol.
  expect(await ui.find({ type: 'Button', key: 'dir:src' })).toBeTruthy()
  await ui.unmount()

  status = '## main...origin/main\0 M src/app.ts\0'
  await callTool({ tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  await clock.advance(5000)
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /uncommitted/ }))?.text).toBeTruthy()
  await ui.unmount()

  status = '## main...origin/main [ahead 1]\0'
  await callTool({ tool: 'Bash', command: 'git commit -m x' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /committed/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /↑1/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('un archivo fuera del proyecto se muestra en la tarjeta pero no en la lista', async ($, on) => {
  mock.clock(on)
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', { tool: 'Read' }, () => ({ result: {} }) as never)
  const callTool = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<unknown>

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: false })
  await callTool({ tool: 'Read', file_path: '/etc/hosts' })
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Claude read hosts/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /TOUCHED BY CLAUDE/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /FILES/ }))?.text).not.toContain('🌿')
  await ui.unmount()
})

test('un archivo nuevo en una carpeta nueva pasa a commiteado tras el commit', async ($, on) => {
  mock.clock(on)
  let status = '## main\0?? nuevo/\0'
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('process.run', (_, e) => {
    const stdout = e.argv.includes('status') ? status : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', { tool: 'Write' }, () => ({ result: {} }) as never)
  on('tool.call', { tool: 'Bash' }, () => ({ result: {} }) as never)
  const callTool = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<unknown>

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: false })
  // git informa la carpeta nueva entera (`?? nuevo/`), sin listar sus archivos.
  await callTool({ tool: 'Write', file_path: '/repo/nuevo/mod.ts', content: 'x' })
  let ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /uncommitted/ }))?.text).toBeTruthy()
  await ui.unmount()

  status = '## main\0'
  await callTool({ tool: 'Bash', command: 'git commit -m x' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /committed/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('la sección GIT separa stage y cambios, y push pide confirmación', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    // Con upstream, el push va a su remoto y su rama (for-each-ref).
    const stdout = e.argv.includes('status') ? '## main...origin/main [ahead 1]\0M  a.ts\0 M b.ts\0?? c.ts\0' : e.argv.includes('for-each-ref') ? 'origin\trefs/heads/main\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /1 staged · 2 changes/ }))?.text).toBeTruthy()

  await ui.press({ key: 'git-toggle' })
  expect((await ui.find({ type: 'Text', text: /STAGED · 1/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /CHANGES · 2/ }))?.text).toBeTruthy()

  await ui.press({ key: 'stage:b.ts' })
  expect(runs.some(a => a.includes('add') && a.includes('b.ts'))).toBe(true)

  runs.length = 0
  await ui.press({ key: 'git-push-btn' })
  expect(runs.some(a => a.includes('push'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /Push main\?/ }))?.text).toBeTruthy()
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(runs.some(a => a.includes('push') && a.includes('-u'))).toBe(false)
  expect(runs.some(a => a.includes('push'))).toBe(true)
  await ui.unmount()
})

test('el commit usa el mensaje escrito y sin mensaje no corre', async ($, on) => {
  mock.clock(on)
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const stdout = e.argv.includes('status') ? '## main...origin/main\0M  a.ts\0' : e.argv.includes('--show-toplevel') ? '/repo\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })

  await ui.press({ key: 'git-commit-btn' })
  expect(runs.some(a => a.includes('commit'))).toBe(false)

  await ui.input({ key: 'commit-message', text: 'feat(x): algo', kind: 'change' })
  await ui.press({ key: 'git-commit-btn' })
  const commit = runs.find(a => a.includes('commit'))
  expect(commit).toContain('feat(x): algo')
  expect(commit?.some(a => a.includes('--amend') || a.includes('--no-verify'))).toBe(false)
  await ui.unmount()
})

test('fetch, pull, push sin upstream y cambio de rama corren el git correcto', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const runs: string[][] = []
  let fails = false
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    let stdout = ''
    if (e.argv.includes('status')) stdout = '## main\0'
    if (e.argv.includes('branch')) stdout = 'main\nfeat/x\n'
    const exitCode = e.argv.includes('@{u}') || (fails && e.argv.includes('fetch')) ? 128 : 0
    return { value: { exitCode, stdout, stderr: exitCode ? 'fatal: boom' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  const ran = (word: string) => runs.some(a => a.includes(word))

  await ui.press({ key: 'git-pull-btn' })
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(runs.find(a => a.includes('pull'))).toContain('--ff-only')

  await ui.press({ key: 'git-push-btn' })
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  const push = runs.find(a => a.includes('push'))
  expect(push).toEqual(expect.arrayContaining(['-u', 'origin', 'refs/heads/main:refs/heads/main']))
  expect(push?.includes('--force')).toBe(false)

  await ui.press({ key: 'git-branch-btn' })
  await ui.press({ key: 'switch:feat/x' })
  expect(runs.find(a => a.includes('switch'))).toContain('feat/x')

  fails = true
  await ui.press({ key: 'git-fetch-btn' })
  expect(ran('fetch')).toBe(true)
  // Tras un error el botón no queda trabado: la siguiente acción corre.
  runs.length = 0
  fails = false
  await ui.press({ key: 'git-fetch-btn' })
  expect(ran('fetch')).toBe(true)
  await ui.unmount()
})

test('tocar un archivo muestra Open y Ask agent, y Open usa el programa por defecto', async ($, on) => {
  mock.clock(on)
  const runs: string[][] = []
  const prompts: string[] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [entry('README.md', 'file')] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'file:README.md' })
  await ui.press({ key: 'open:README.md' })
  expect(runs.find(a => a[0] === 'xdg-open')).toEqual(['xdg-open', '/repo/README.md'])
  await ui.press({ key: 'ask:README.md' })
  expect(prompts.some(t => t.includes('@README.md'))).toBe(true)
  await ui.unmount()
})

test('crear rama usa switch -c con el nombre escrito y rechaza nombres vacíos o con guion', async ($, on) => {
  mock.clock(on)
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: e.argv.includes('status') ? '## main\0' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true } })
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-branch-btn' })
  await ui.press({ key: 'branch-create-toggle' })

  // Enter vacío cancela: vuelve el botón.
  await ui.input({ key: 'new-branch', text: '', kind: 'submit' })
  expect(await ui.find({ type: 'Button', key: 'branch-create-toggle' })).toBeTruthy()
  await ui.press({ key: 'branch-create-toggle' })
  await ui.input({ key: 'new-branch', text: '--force', kind: 'change' })
  await ui.input({ key: 'new-branch', text: '--force', kind: 'submit' })
  expect(runs.some(a => a.includes('-c') && a.includes('switch'))).toBe(false)

  await ui.input({ key: 'new-branch', text: 'feat/probando', kind: 'change' })
  await ui.input({ key: 'new-branch', text: 'feat/probando', kind: 'submit' })
  expect(runs.find(a => a.includes('switch'))).toEqual(expect.arrayContaining(['switch', '-c', 'feat/probando']))
  await ui.unmount()
})

test('el commit no corre si gitleaks encuentra un secreto', async ($, on) => {
  mock.clock(on)
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const exitCode = e.argv[0] === 'gitleaks' ? 3 : 0
    const stdout = e.argv.includes('status') ? '## main\0M  a.ts\0' : e.argv.includes('--show-toplevel') ? '/repo\n' : ''
    return { value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.input({ key: 'commit-message', text: 'feat(x): algo', kind: 'change' })
  await ui.press({ key: 'git-commit-btn' })
  expect(runs.some(a => a[0] === 'gitleaks')).toBe(true)
  expect(runs.some(a => a.includes('commit') && a[0] === 'git')).toBe(false)
  await ui.unmount()
})

test('borrar ramas: pide confirmar lo que no está en la rama por defecto, usa ref completa con lease y protege las principales', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const runs: string[][] = []
  const unmerged = new Set<string>()
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    const a = [...e.argv]
    runs.push(a)
    let stdout = ''
    let exitCode = 0
    if (a.includes('status')) stdout = '## dev\0'
    else if (a.includes('symbolic-ref')) stdout = 'origin/trunk\n'
    else if (a.includes('-r')) stdout = 'origin/HEAD\norigin/trunk\norigin/feat/x\norigin/old\n'
    else if (a.includes('--format=%(refname:short)')) stdout = 'Main\ntrunk\ndev\nfeat/x\nsolo-local\n'
    else if (a.includes('rev-parse') && a.includes('--verify')) stdout = 'abc123\n'
    else if (a.includes('--is-ancestor') && a.some(x => unmerged.has(x))) exitCode = 1
    return { value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const ran = (pred: (a: string[]) => boolean) => runs.some(pred)
  const deletes = (a: string[]) => a.includes('-D') || a.includes('push')

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  // Las ramas se leen tras una acción (o al abrir el panel).
  await ui.press({ key: 'git-fetch-btn' })
  await ui.press({ key: 'git-branch-btn' })
  expect(await ui.find({ type: 'Button', key: 'delete:feat/x' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'delete:old' })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /☁️ old/ }))?.text).toBeTruthy()
  // Protegidas: la actual, la por defecto de origin y main/master en cualquier caja.
  for (const name of ['dev', 'trunk', 'Main']) expect(await ui.find({ type: 'Button', key: `delete:${name}` })).toBeFalsy()

  // Sin rama en origin no se ofrece borrar la remota; No cierra el recuadro.
  await ui.press({ key: 'delete:solo-local' })
  expect(await ui.find({ type: 'Button', key: 'git-delete-both' })).toBeFalsy()
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-no' })
  expect(await ui.find({ type: 'Button', key: 'git-delete-local' })).toBeFalsy()

  // Mergeada en trunk: local y remota, con ref completa y lease.
  runs.length = 0
  await ui.press({ key: 'delete:feat/x' })
  expect(ran(deletes)).toBe(false)
  expect((await ui.find({ type: 'Text', text: /Delete branch feat\/x\?/ }))?.text).toBeTruthy()
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-delete-both' })
  expect(ran(a => a.includes('--is-ancestor') && a.includes('refs/remotes/origin/trunk'))).toBe(true)
  expect(runs.find(a => a.includes('-D'))).toEqual(expect.arrayContaining(['branch', '-D', 'feat/x']))
  expect(runs.find(a => a.includes('push'))).toEqual(
    expect.arrayContaining(['--force-with-lease=refs/heads/feat/x:abc123', 'origin', ':refs/heads/feat/x']),
  )

  // La copia remota tiene commits fuera de trunk: no borra nada hasta el segundo sí.
  unmerged.add('refs/remotes/origin/feat/x')
  runs.length = 0
  await ui.press({ key: 'delete:feat/x' })
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-delete-both' })
  expect(ran(deletes)).toBe(false)
  expect((await ui.find({ type: 'Text', text: /not in trunk/ }))?.text).toBeTruthy()
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(ran(a => a.includes('-D'))).toBe(true)
  expect(ran(a => a.includes('push'))).toBe(true)

  // Solo local: no toca origin.
  runs.length = 0
  await ui.press({ key: 'delete:feat/x' })
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-delete-local' })
  expect(ran(a => a.includes('-D'))).toBe(true)
  expect(ran(a => a.includes('push'))).toBe(false)

  // Solo remota: no toca ramas locales.
  runs.length = 0
  await ui.press({ key: 'delete:old' })
  expect((await ui.find({ type: 'Text', text: /Delete old from origin\?/ }))?.text).toBeTruthy()
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(runs.find(a => a.includes('push'))).toContain(':refs/heads/old')
  expect(ran(a => a.includes('-D'))).toBe(false)
  await ui.unmount()
})

test('push y pull no corren si la rama cambió desde la pregunta, y el sondeo cierra la confirmación', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const runs: string[][] = []
  const toasts: string[] = []
  let status = '## main...origin/main [ahead 1]\0'
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const stdout = e.argv.includes('status') ? status : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: {} }) as never)
  const callTool = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<unknown>
  const pushed = () => runs.some(a => a.includes('push'))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })

  // Otra terminal cambia de rama entre la pregunta y el sí: no pushea nada.
  await ui.press({ key: 'git-push-btn' })
  status = '## feat/x...origin/feat/x [ahead 1]\0'
  runs.length = 0
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(pushed()).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'git-yes' })).toBeFalsy()
  expect(toasts.some(t => /changed/.test(t))).toBe(true)

  await ui.press({ key: 'git-pull-btn' })
  status = '## main...origin/main\0'
  runs.length = 0
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(runs.some(a => a.includes('pull'))).toBe(false)

  // Si el estado se relee antes del sí, la confirmación se cierra sola.
  await ui.press({ key: 'git-push-btn' })
  expect((await ui.find({ type: 'Text', text: /Push main\?/ }))?.text).toBeTruthy()
  status = '## feat/x\0'
  await callTool({ tool: 'Bash', command: 'git switch feat/x' })
  expect(await ui.find({ type: 'Button', key: 'git-yes' })).toBeFalsy()
  await ui.unmount()
})

// `deny`: el comando no arranca o no termina, con ese motivo.
type Answer = string | { exitCode?: number; stdout?: string; stderr?: string } | { deny: string }

// Un repo de mentira en `/repo`: `answer` responde cada comando (sin respuesta, salida vacía) y `cd`
// cambia la carpeta de la sesión.
function fakeRepo(on: Parameters<Parameters<typeof test>[1]>[1], answer: (argv: string[]) => Answer | undefined | Promise<Answer | undefined>) {
  const clock = mock.clock(on)
  const runs: { argv: string[]; cwd?: string }[] = []
  const toasts: string[] = []
  let root = '/repo'
  let isOpen = false
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('command.run', () => ({ text: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: root }) as never)
  on('fs.list', () => ({ value: [] }))
  on('ui.panes', () => ({ value: isOpen ? [{ id: 'file-board' }] : [] }) as never)
  on('ui.open', () => {
    isOpen = true
    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('process.run', async (_, e) => {
    const argv = [...e.argv]
    runs.push({ argv, cwd: e.init?.cwd })
    const said = await answer(argv)
    if (typeof said === 'object' && 'deny' in said) return said as never
    const { exitCode = 0, stdout = '', stderr = '' } = typeof said === 'string' ? { stdout: said } : (said ?? {})
    return { value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return {
    clock,
    toasts,
    ran: (...words: string[]) => runs.filter(r => words.every(w => r.argv.includes(w))),
    cd: async (to: string) => {
      root = to
      await clock.advance(200)
    },
  }
}
const START = { cwd: '/repo', surface: 'terminal', isInteractive: true } as const
const rootOf = (run: { argv: string[] }) => run.argv[run.argv.indexOf('-C') + 1]

const refusedPushes: { name: string; upstream: Answer; remote?: string; says: string }[] = [
  { name: 'upstream con otro nombre', upstream: 'origin\trefs/heads/otra\torigin\n', says: 'origin/otra' },
  { name: 'upstream local', upstream: '.\trefs/heads/main\t.\n', says: './main' },
  { name: 'pushRemote a otro remoto', upstream: 'origin\trefs/heads/main\tfork\n', says: 'fork' },
  { name: 'sin upstream y pushDefault a otro remoto', upstream: '\t\tfork\n', says: 'fork' },
  { name: 'upstream en una URL, que for-each-ref no resuelve', upstream: '\t\t\n', remote: 'https://example.com/x.git\n', says: 'example.com' },
  { name: 'upstream ilegible', upstream: { exitCode: 128, stderr: 'fatal: boom' }, says: 'boom' },
]
for (const { name, upstream, remote = '', says } of refusedPushes) {
  test(`no pushea y avisa: ${name}`, async ($, on) => {
    const repo = fakeRepo(on, a => (a.includes('status') ? '## main\0' : a.includes('for-each-ref') ? upstream : a.includes('config') ? remote : undefined))
    await $.session.start(START)
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'git-toggle' })
    await ui.press({ key: 'git-push-btn' })
    await repo.clock.advance(READ_MS)
    await ui.press({ key: 'git-yes' })
    expect(repo.ran('push')).toEqual([])
    expect(repo.toasts.some(t => t.includes(says))).toBe(true)
    await ui.unmount()
  })
}

const allowedPushes = [
  { branch: 'main', upstream: 'fork\trefs/heads/main\tfork\n', args: ['push', 'fork', 'refs/heads/main:refs/heads/main'] },
  // Sin refs completas, `+main` sería un push forzado a main.
  { branch: '+main', upstream: '\t\t\n', args: ['push', '-u', 'origin', 'refs/heads/+main:refs/heads/+main'] },
]
for (const { branch, upstream, args } of allowedPushes) {
  test(`el push nombra con refs completas la rama confirmada: ${args.join(' ')}`, async ($, on) => {
    const repo = fakeRepo(on, a => (a.includes('status') ? `## ${branch}\0` : a.includes('for-each-ref') ? upstream : undefined))
    await $.session.start(START)
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'git-toggle' })
    await ui.press({ key: 'git-push-btn' })
    await repo.clock.advance(READ_MS)
    await ui.press({ key: 'git-yes' })
    const push = repo.ran('push')[0]?.argv ?? []
    expect(push.slice(push.indexOf('push'))).toEqual(args)
    await ui.unmount()
  })
}

// Las respuestas de un commit que sale bien, con el panel en `/repo`.
const committing = (a: string[]): Answer | undefined =>
  a.includes('status') ? '## main\0M  a.ts\0' : a.includes('--show-toplevel') ? '/repo\n' : a.includes('write-tree') ? 'tree1\n' : undefined

test('un /cd durante el análisis no cambia el repo del commit', async ($, on) => {
  const repo = fakeRepo(on, async a => {
    if (a[0] === 'gitleaks') await repo.cd('/otro')
    return committing(a)
  })
  await $.session.start(START)
  await $.command.run({ command: 'files-board' } as never)
  await repo.clock.advance(200)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.input({ key: 'commit-message', text: 'feat: x', kind: 'change' })
  await ui.press({ key: 'git-commit-btn' })
  expect(repo.ran('commit').map(rootOf)).toEqual(['/repo'])
  await ui.unmount()
})

test('un /cd en medio de un borrado no cambia el repo del borrado remoto', async ($, on) => {
  const repo = fakeRepo(on, async a => {
    if (a.includes('-D')) await repo.cd('/otro')
    if (a.includes('status')) return '## main\0'
    if (a.includes('-r')) return 'origin/main\norigin/old\n'
    if (a.includes('--format=%(refname:short)')) return 'main\nold\n'
    return a.includes('--verify') ? 'abc123\n' : undefined
  })
  await $.session.start(START)
  await $.command.run({ command: 'files-board' } as never)
  await repo.clock.advance(200)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-branch-btn' })
  await ui.press({ key: 'delete:old' })
  await repo.clock.advance(READ_MS)
  await ui.press({ key: 'git-delete-both' })
  expect(repo.ran(':refs/heads/old').map(rootOf)).toEqual(['/repo'])
  await ui.unmount()
})

const blockedCommits: { name: string; answer: (a: string[], isScanned: boolean) => Answer | undefined; says: RegExp }[] = [
  { name: 'la rama cambió durante el análisis', answer: (a, isScanned) => (a.includes('status') && isScanned ? '## otra\0M  a.ts\0' : undefined), says: /otra/ },
  { name: 'el stage cambió durante el análisis', answer: (a, isScanned) => (a.includes('write-tree') && isScanned ? 'tree2\n' : undefined), says: /changed during the scan/ },
  { name: 'hay archivos en stage fuera de la carpeta', answer: a => (a.includes('--show-prefix') ? 'sub/\n' : a.includes('status') ? '## main\0M  sub/a.ts\0M  b.ts\0' : a.includes('--name-only') ? 'sub/a.ts\0b.ts\0' : undefined), says: /outside this folder/ },
  { name: 'no se encuentra la raíz del repo', answer: a => (a.includes('--show-toplevel') ? { exitCode: 128, stderr: 'fatal: boom' } : undefined), says: /boom/ },
]
for (const { name, answer, says } of blockedCommits) {
  test(`el commit no corre si ${name}`, async ($, on) => {
    let isScanned = false
    const repo = fakeRepo(on, a => {
      const said = answer(a, isScanned) ?? committing(a)
      if (a[0] === 'gitleaks') isScanned = true
      return said
    })
    await $.session.start(START)
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'git-toggle' })
    await ui.input({ key: 'commit-message', text: 'feat: x', kind: 'change' })
    await ui.press({ key: 'git-commit-btn' })
    expect(repo.ran('commit')).toEqual([])
    expect(repo.toasts.some(t => says.test(t))).toBe(true)
    await ui.unmount()
  })
}

test('en una subcarpeta, gitleaks analiza desde la raíz del repo y otro commit espera', async ($, on) => {
  let duringScan = async () => {}
  const repo = fakeRepo(on, async a => {
    if (a[0] === 'gitleaks') await duringScan()
    if (a.includes('--show-prefix')) return 'sub/\n'
    if (a.includes('--name-only')) return 'sub/a.ts\0'
    return a.includes('--show-toplevel') ? '/top\n' : a.includes('status') ? '## main\0M  sub/a.ts\0' : committing(a)
  })
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.input({ key: 'commit-message', text: 'feat: x', kind: 'change' })
  // Enter en el campo del mensaje: el botón ya muestra que hay algo en curso.
  duringScan = async () => {
    duringScan = async () => {}
    await ui.input({ key: 'commit-message', text: 'feat: x', kind: 'submit' })
  }
  await ui.press({ key: 'git-commit-btn' })
  expect(repo.ran('gitleaks').map(r => r.cwd)).toEqual(['/top'])
  expect(repo.ran('commit').length).toBe(1)
  await ui.unmount()
})

const NOT_FOUND = 'failed to start: ENOENT: Executable not found in $PATH: "gitleaks"'
const scans: { name: string; scan: Answer; isOnPath?: boolean; commits: number; says: RegExp }[] = [
  { name: 'sin gitleaks instalado, avisa y commitea', scan: { deny: NOT_FOUND }, commits: 1, says: /not installed/ },
  // Sin permiso de ejecución, el motor también dice que no lo encuentra.
  { name: 'si gitleaks está en el PATH sin permiso, no commitea', scan: { deny: NOT_FOUND }, isOnPath: true, commits: 0, says: /could not scan.*not executable/ },
  { name: 'si gitleaks no termina, no commitea', scan: { deny: 'aborted: still running after 60000ms' }, commits: 0, says: /Commit blocked: gitleaks could not scan/ },
  { name: 'si gitleaks no se puede ejecutar, no commitea', scan: { deny: "failed to start: EACCES: permission denied, posix_spawn 'gitleaks'" }, commits: 0, says: /Commit blocked: gitleaks could not scan/ },
  // gitleaks sale con 0 aunque falle el git que corre adentro: solo lo dice por stderr.
  { name: 'si gitleaks no pudo leer el repo, no commitea', scan: { exitCode: 0, stderr: 'ERR [git] fatal: boom' }, commits: 0, says: /could not scan.*boom/ },
  { name: 'si la config de gitleaks está rota, no commitea', scan: { exitCode: 1, stderr: 'FTL unable to load gitleaks config' }, commits: 0, says: /could not scan.*unable to load/ },
  { name: 'un secreto se nombra como secreto', scan: { exitCode: 3 }, commits: 0, says: /possible secret/ },
]
for (const { name, scan, isOnPath = false, commits, says } of scans) {
  test(name, async ($, on) => {
    const repo = fakeRepo(on, a => (a[0] === 'gitleaks' ? scan : a[0] === 'sh' ? { exitCode: isOnPath ? 0 : 1 } : committing(a)))
    await $.session.start(START)
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'git-toggle' })
    await ui.input({ key: 'commit-message', text: 'feat: x', kind: 'change' })
    await ui.press({ key: 'git-commit-btn' })
    expect(repo.toasts.join()).toMatch(says)
    expect(repo.ran('commit').length).toBe(commits)
    await ui.unmount()
  })
}

test('un doble clic no contesta la confirmación que acaba de aparecer', async ($, on) => {
  const repo = fakeRepo(on, a => {
    if (a.includes('status')) return '## main\0'
    if (a.includes('-r')) return 'origin/main\n'
    if (a.includes('--format=%(refname:short)')) return 'main\nold\n'
    return a.includes('--is-ancestor') ? { exitCode: 1 } : undefined
  })
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-fetch-btn' })
  await ui.press({ key: 'git-branch-btn' })
  await ui.press({ key: 'delete:old' })
  await repo.clock.advance(READ_MS)
  await ui.press({ key: 'git-delete-local' })
  // El segundo clic cae en el Yes de "Delete anyway?": no borra ni la cierra.
  await repo.clock.advance(300)
  await ui.press({ key: 'git-yes' })
  expect(repo.ran('-D')).toEqual([])
  await ui.press({ key: 'git-no' })
  expect((await ui.find({ type: 'Text', text: /Delete anyway\?/ }))?.text).toBeTruthy()
  await repo.clock.advance(300)
  await ui.press({ key: 'git-yes' })
  expect(repo.ran('-D').length).toBe(1)
  await ui.unmount()
})

test('un doble clic en Yes pushea una vez y no avisa nada más', async ($, on) => {
  const repo = fakeRepo(on, a => (a.includes('status') ? '## main\0' : undefined))
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-push-btn' })
  await repo.clock.advance(READ_MS)
  await Promise.all([ui.press({ key: 'git-yes' }), ui.press({ key: 'git-yes' })])
  expect(repo.ran('push').length).toBe(1)
  expect(repo.toasts.length).toBe(1)
  expect(repo.toasts[0]).toContain('git push: done')
  await ui.unmount()
})

test('tras un /cd con el panel abierto se carga la carpeta nueva y el push vuelve a andar', async ($, on) => {
  const repo = fakeRepo(on, a => (a.includes('status') ? '## main\0' : undefined))
  await $.session.start(START)
  await $.command.run({ command: 'files-board' } as never)
  await repo.clock.advance(200)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await repo.cd('/otro')
  await ui.press({ key: 'git-push-btn' })
  await repo.clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(repo.ran('push').map(rootOf)).toEqual(['/otro'])
  await ui.unmount()
})

test('un botón avisa si git no responde', async ($, on) => {
  let isHung = false
  const repo = fakeRepo(on, a => {
    if (isHung) return { deny: 'aborted: still running after 30000ms' }
    return a.includes('status') ? '## main\0' : undefined
  })
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-push-btn' })
  await repo.clock.advance(READ_MS)
  isHung = true
  await ui.press({ key: 'git-yes' })
  expect(repo.ran('push')).toEqual([])
  expect(repo.toasts.join()).toMatch(/still running/)
  await ui.unmount()
})

test('el diff no corre programas que defina el repo', async ($, on) => {
  const repo = fakeRepo(on, a => (a.includes('status') ? '## main\0 M b.ts\0' : undefined))
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'diff:u:b.ts' })
  expect(repo.ran('diff', '--no-ext-diff', '--no-textconv').length).toBe(1)
  await ui.unmount()
})

test('un renombre en stage se saca con sus dos rutas, y los nombres raros van literales', async ($, on) => {
  const status = '## main\0R  sub/nuevo.ts\0viejo.ts\0 M sub/a -> b.ts\0?? sub/con\ttab*.ts\0'
  const repo = fakeRepo(on, a => (a.includes('status') ? status : a.includes('--show-prefix') ? 'sub/\n' : undefined))
  await $.session.start(START)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'unstage:nuevo.ts' })
  await ui.press({ key: 'stage:a -> b.ts' })
  await ui.press({ key: 'stage:con\ttab*.ts' })
  // La ruta anterior quedó fuera de la carpeta del panel.
  expect(repo.ran('restore').map(r => r.argv.slice(-3))).toEqual([['--', 'nuevo.ts', '../viejo.ts']])
  expect(repo.ran('add', '--literal-pathspecs').map(r => r.argv.at(-1))).toEqual(['a -> b.ts', 'con\ttab*.ts'])
  expect((await ui.find({ type: 'Button', key: 'diff:u:con\ttab*.ts' })) as unknown as { props: { label: string } }).toMatchObject({ props: { label: '🔷 con?tab*.ts' } })
  await ui.unmount()
})

test('borrar una rama no corre si la rama actual cambió desde la pregunta', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const runs: string[][] = []
  let status = '## main\0'
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    const a = [...e.argv]
    runs.push(a)
    let stdout = ''
    if (a.includes('status')) stdout = status
    else if (a.includes('-r')) stdout = 'origin/HEAD\norigin/main\norigin/old\n'
    else if (a.includes('--format=%(refname:short)')) stdout = 'main\ndev\n'
    else if (a.includes('rev-parse') && a.includes('--verify')) stdout = 'abc123\n'
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  await ui.press({ key: 'git-fetch-btn' })
  await ui.press({ key: 'git-branch-btn' })
  await ui.press({ key: 'delete:old' })
  status = '## dev\0'
  runs.length = 0
  await clock.advance(READ_MS)
  await ui.press({ key: 'git-yes' })
  expect(runs.some(a => a.includes('push') || a.includes('-D') || a.includes('--is-ancestor'))).toBe(false)
  await ui.unmount()
})
