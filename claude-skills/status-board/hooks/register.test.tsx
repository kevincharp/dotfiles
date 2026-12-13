import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'status-board',
  component: 'Pane',
  requestId: 'status-board',
  surface: 'terminal',
  props: { title: 'Pendientes', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const STATUS = `# Estado de los dotfiles

Actualizado el 10/12. Este repo no tiene tablero.

## Ahora

- **Reglas de verificación (validadas 12/12 con \`env-load\`):** orquestador
  directo; falta decidir los casos adversariales.

## Te toca a vos

- Windows, tras \`git pull\` y una PowerShell nueva: ver que \`env:\` no tenga
  tokens.
- Atlassian: \`/mcp\` → atlassian → Authenticate.
- Reiniciar Claude Code.

## Próximo

0. Mods (12/12): pusheados \`agent-board\` y \`file-board\`.
1. Orquestación entre sesiones: una sesión por proyecto.

## Decisiones vigentes

- Dotfiles sigue público.

BACKLOG.local.md: 2 ítems.
`

const BACKLOG = `# Backlog de los dotfiles

Revisado el 2026-12-11. Ideas sin prioridad.

- Skill \`/alinear-proyecto\` (10/12): lista versionada de convenciones.
- terminal-browser (zenbu-labs, MIT): navegador real en la terminal.
`

// El panel abierto hace que el sondeo lea los archivos; se les da dos segundos.
async function openBoard($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], files: Record<string, string>) {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'status-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [{ id: 'status-board' }] as never }))
  on('ui.toast', () => ({ value: undefined as never }))
  on('fs.read', (_, e) => {
    const text = files[e.path.slice(e.path.lastIndexOf('/') + 1)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.advance(2000)
  return $.ui.mount(PANE)
}

test('muestra cada pendiente con su título', async ($, on) => {
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  const has = async (text: RegExp) => !!(await ui.find({ type: 'Text', text }))
  expect(await has(/🚧 1/)).toBe(true)
  // El título es lo que va antes de los dos puntos, sin el markdown.
  // En curso: título animado letra por letra, sin botón, con el detalle siempre abierto.
  expect(await ui.find({ type: 'Button', key: 'item:now:Reglas de verificación (validadas 12/12 con env-load)' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'item:you:Windows, tras git pull y una PowerShell nueva' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'item:you:Atlassian' })).toBeTruthy()
  // Sin dos puntos y corto, todo el texto es el título y no hay botón.
  expect(await has(/^Reiniciar Claude Code$/)).toBe(true)
  // Próximo conserva la numeración del archivo.
  expect(await has(/^0\.$/)).toBe(true)
  // Lo de "Decisiones vigentes" no es un pendiente.
  expect(await has(/Dotfiles sigue público/)).toBe(false)
  expect(await has(/STATUS 10\/12 · backlog 2026-12-11/)).toBe(true)
  await ui.unmount()
})

test('el backlog arranca plegado', async ($, on) => {
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  expect(await ui.find({ type: 'Button', key: 'toggle:backlog' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'item:backlog:terminal-browser (zenbu-labs, MIT)' })).toBeUndefined()
  await ui.unmount()
})

test('avisa si el proyecto no tiene STATUS ni BACKLOG', async ($, on) => {
  const ui = await openBoard($, on, {})
  expect(await ui.find({ type: 'Text', text: /no tiene STATUS\.local\.md/ })).toBeTruthy()
  await ui.unmount()
})

test('Start manda el pendiente a la sesión, salvo los que te tocan a vos', async ($, on) => {
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  expect(await ui.find({ type: 'Button', key: 'go:you:Atlassian' })).toBeUndefined()

  await ui.press({ key: 'go:next:Orquestación entre sesiones' })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Encaremos este pendiente (sección Próximo del STATUS.local.md): «Orquestación entre sesiones»')
  expect(sent[0]).toContain('una sesión por proyecto')
  await ui.unmount()
})

test('anota una idea al final del backlog sin pisar lo que había', async ($, on) => {
  const writes: string[] = []
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 3 } }))
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: undefined as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  await ui.input({ key: 'new-backlog', text: 'Probar los mods en Windows Terminal' })

  expect(writes).toHaveLength(1)
  const written = JSON.parse(writes[0] ?? '{}') as Record<string, unknown>
  expect(JSON.stringify(written)).toContain('BACKLOG.local.md')
  expect(JSON.stringify(written)).toContain('terminal-browser (zenbu-labs, MIT)')
  expect(JSON.stringify(written)).toMatch(/- Probar los mods en Windows Terminal \(\d\d\/\d\d\)/)
  expect(JSON.stringify(written)).toContain('"ifVersion":3')
  await ui.unmount()
})

test('descartar pide confirmación y borra el ítem con sus líneas de continuación', async ($, on) => {
  const writes: string[] = []
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 5 } }))
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: undefined as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  await ui.press({ key: 'del:you:Atlassian' })
  expect(writes).toHaveLength(0)
  await ui.press({ key: 'del-yes:you:Atlassian' })

  expect(writes).toHaveLength(1)
  const written = writes[0] ?? ''
  expect(written).toContain('STATUS.local.md')
  expect(written).not.toContain('Atlassian')
  expect(written).not.toContain('Authenticate')
  expect(written).toContain('Reiniciar Claude Code')
  expect(written).toContain('"ifVersion":5')
  await ui.unmount()
})

test('"Enviar al agente" manda la idea cruda a la sesión sin escribir el archivo', async ($, on) => {
  const sent: string[] = []
  const writes: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: undefined as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  await ui.input({ key: 'new-backlog', text: 'idea suelta sobre mods', kind: 'change' })
  await ui.press({ key: 'send-agent' })

  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('«idea suelta sobre mods»')
  expect(writes).toHaveLength(0)
  await ui.unmount()
})

test('la prioridad elegida al cargar queda como [!] en el backlog', async ($, on) => {
  const writes: string[] = []
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: undefined as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  await ui.press({ key: 'priority:high' })
  await ui.input({ key: 'new-backlog', text: 'Rotar el token expuesto' })

  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatch(/- \[!\] Rotar el token expuesto \(\d\d\/\d\d\)/)
  await ui.unmount()
})

test('"Enviar a tablero" le pide a la sesión crear el ticket y no escribe el archivo', async ($, on) => {
  const sent: string[] = []
  const writes: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: undefined as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS })
  await ui.press({ key: 'priority:high' })
  await ui.input({ key: 'new-backlog', text: 'idea para el tablero', kind: 'change' })
  await ui.press({ key: 'send-board' })

  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Creá el ticket en el tablero')
  expect(sent[0]).toContain('Prioridad alta')
  expect(writes).toHaveLength(0)
  await ui.unmount()
})

test('descartar un ítem con título repetido borra exactamente el elegido', async ($, on) => {
  const writes: string[] = []
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.write', (_, e) => {
    writes.push((e as unknown as { text: string }).text)
    return { value: { isSet: true, version: 2 } as never }
  })
  const repeated = '# Estado\n\n## Te toca a vos\n\n- [!] Igual: uno\n- Igual: dos\n  sigue dos\n'
  const ui = await openBoard($, on, { 'STATUS.local.md': repeated })
  await ui.press({ key: 'del:you:Igual#2' })
  await ui.press({ key: 'del-yes:you:Igual#2' })

  expect(writes).toHaveLength(1)
  expect(writes[0]).toContain('[!] Igual: uno')
  expect(writes[0]).not.toContain('dos')
  await ui.unmount()
})

test('si ifVersion no se cumple el borrado no confirma y no pierde nada', async ($, on) => {
  const writes: string[] = []
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.write', (_, e) => {
    writes.push(JSON.stringify(e))
    return { value: { isSet: false, version: 9 } as never }
  })
  const ui = await openBoard($, on, { 'STATUS.local.md': STATUS, 'BACKLOG.local.md': BACKLOG })
  await ui.press({ key: 'del:you:Atlassian' })
  await ui.press({ key: 'del-yes:you:Atlassian' })

  expect(writes).toHaveLength(1)
  await ui.unmount()
})
