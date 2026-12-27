import type { Register } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// El `$` del test no abre paneles: los abre este plugin, como lo hace Claude Code.
const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.ui.open({ id: 'btw-1', title: 'hace mucho que no', focus: true })
    await $.ui.open({ id: 'btw-2', title: 'otra pregunta' })
    await $.ui.open({ id: 'file-board', title: 'Files' })
    return next(e)
  })
}
const opener = { name: 'opener', tier: 'builtin', register } as const

test('titula las pestañas de /btw con un nombre fijo y no toca las demás', { plugins: [opener] }, async ($, on) => {
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push([e.id, e.title, e.focus])
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  expect(opened).toEqual([
    ['btw-1', 'BTW', true],
    ['btw-2', 'BTW 2', undefined],
    ['file-board', 'Files', undefined],
  ])
})
