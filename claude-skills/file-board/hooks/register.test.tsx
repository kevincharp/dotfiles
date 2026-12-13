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
  expect(await ui.find({ type: 'Text', text: /todavía no tocó/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /FILES/ }))?.text).toContain('🌿')
  await ui.unmount()

  await callTool({ tool: 'Read', file_path: '/repo/src/app.ts' })
  await clock.advance(5000)
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Claude leyó app\.ts/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /TOCADOS POR CLAUDE/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /leído/ }))?.text).toBeTruthy()
  // La carpeta del archivo quedó abierta en el árbol.
  expect(await ui.find({ type: 'Button', key: 'dir:src' })).toBeTruthy()
  await ui.unmount()

  status = '## main...origin/main\n M src/app.ts\n'
  await callTool({ tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  await clock.advance(5000)
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /sin commitear/ }))?.text).toBeTruthy()
  await ui.unmount()

  status = '## main...origin/main [ahead 1]\n'
  await callTool({ tool: 'Bash', command: 'git commit -m x' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /commiteado/ }))?.text).toBeTruthy()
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
  expect((await ui.find({ type: 'Text', text: /Claude leyó hosts/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /TOCADOS POR CLAUDE/ })).toBeUndefined()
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
  expect((await ui.find({ type: 'Text', text: /sin commitear/ }))?.text).toBeTruthy()
  await ui.unmount()

  status = '## main\n'
  await callTool({ tool: 'Bash', command: 'git commit -m x' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /commiteado/ }))?.text).toBeTruthy()
  await ui.unmount()
})
