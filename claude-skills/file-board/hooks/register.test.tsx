import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'file-board',
  component: 'Pane',
  requestId: 'file-board',
  surface: 'terminal',
  props: { title: 'Archivos', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const entry = (name: string, kind: 'file' | 'dir') => ({ name, kind, size: 120, mtimeMs: 0, isLink: false })

test('sigue lo que Claude lee, edita y commitea', async ($, on) => {
  const clock = mock.clock(on)
  let status = '## main...origin/main\n'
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

  status = '## main...origin/main\n M src/app.ts\n'
  await callTool({ tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  await clock.advance(5000)
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /uncommitted/ }))?.text).toBeTruthy()
  await ui.unmount()

  status = '## main...origin/main [ahead 1]\n'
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
  let status = '## main\n?? nuevo/\n'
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

  status = '## main\n'
  await callTool({ tool: 'Bash', command: 'git commit -m x' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /committed/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('la sección GIT separa stage y cambios, y push pide confirmación', async ($, on) => {
  mock.clock(on)
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const stdout = e.argv.includes('status') ? '## main...origin/main [ahead 1]\nM  a.ts\n M b.ts\n?? c.ts\n' : ''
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
    const stdout = e.argv.includes('status') ? '## main...origin/main\nM  a.ts\n' : ''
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
  mock.clock(on)
  const runs: string[][] = []
  let fails = false
  on('command.register', () => ({ value: { command: 'files-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    let stdout = ''
    if (e.argv.includes('status')) stdout = '## main\n'
    if (e.argv.includes('branch')) stdout = 'main\nfeat/x\n'
    const exitCode = e.argv.includes('@{u}') || (fails && e.argv.includes('fetch')) ? 128 : 0
    return { value: { exitCode, stdout, stderr: exitCode ? 'fatal: boom' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'git-toggle' })
  const ran = (word: string) => runs.some(a => a.includes(word))

  await ui.press({ key: 'git-pull-btn' })
  await ui.press({ key: 'git-yes' })
  expect(runs.find(a => a.includes('pull'))).toContain('--ff-only')

  await ui.press({ key: 'git-push-btn' })
  await ui.press({ key: 'git-yes' })
  const push = runs.find(a => a.includes('push'))
  expect(push).toEqual(expect.arrayContaining(['-u', 'origin', 'main']))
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
    return { value: { exitCode: 0, stdout: e.argv.includes('status') ? '## main\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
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
    const exitCode = e.argv[0] === 'gitleaks' ? 1 : 0
    const stdout = e.argv.includes('status') ? '## main\nM  a.ts\n' : ''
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
  mock.clock(on)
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
    if (a.includes('status')) stdout = '## dev\n'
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
  await ui.press({ key: 'git-no' })
  expect(await ui.find({ type: 'Button', key: 'git-delete-local' })).toBeFalsy()

  // Mergeada en trunk: local y remota, con ref completa y lease.
  runs.length = 0
  await ui.press({ key: 'delete:feat/x' })
  expect(ran(deletes)).toBe(false)
  expect((await ui.find({ type: 'Text', text: /Delete branch feat\/x\?/ }))?.text).toBeTruthy()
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
  await ui.press({ key: 'git-delete-both' })
  expect(ran(deletes)).toBe(false)
  expect((await ui.find({ type: 'Text', text: /not in trunk/ }))?.text).toBeTruthy()
  await ui.press({ key: 'git-yes' })
  expect(ran(a => a.includes('-D'))).toBe(true)
  expect(ran(a => a.includes('push'))).toBe(true)

  // Solo local: no toca origin.
  runs.length = 0
  await ui.press({ key: 'delete:feat/x' })
  await ui.press({ key: 'git-delete-local' })
  expect(ran(a => a.includes('-D'))).toBe(true)
  expect(ran(a => a.includes('push'))).toBe(false)

  // Solo remota: no toca ramas locales.
  runs.length = 0
  await ui.press({ key: 'delete:old' })
  expect((await ui.find({ type: 'Text', text: /Delete old from origin\?/ }))?.text).toBeTruthy()
  await ui.press({ key: 'git-yes' })
  expect(runs.find(a => a.includes('push'))).toContain(':refs/heads/old')
  expect(ran(a => a.includes('-D'))).toBe(false)
  await ui.unmount()
})
