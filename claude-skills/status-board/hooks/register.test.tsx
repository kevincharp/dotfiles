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

// El reloj del último panel abierto, para los tests que avanzan el brillo.
let boardClock: ReturnType<typeof mock.clock>
// Si el panel tiene el teclado.
let isPaneFocused = false

// El panel abierto hace que el sondeo lea los archivos; se les da dos segundos.
async function openBoard($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], files: Record<string, string>) {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'status-board' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [{ id: 'status-board', isFocused: isPaneFocused }] as never }))
  on('ui.toast', () => ({ value: undefined as never }))
  on('fs.read', (_, e) => {
    const text = files[e.path.slice(e.path.lastIndexOf('/') + 1)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.advance(2000)
  boardClock = clock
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
  expect(await ui.find({ type: 'Text', text: /has no STATUS\.local\.md/ })).toBeTruthy()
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
  expect(sent[0]).toContain('Prioridad High')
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

const PRIORITIES = `# Backlog

- [!] Alta: primera
- Sin marca: segunda
  sigue segunda
- [-] Baja: tercera
`

// `files` se puede cambiar a mitad del test para simular a un agente que edita el archivo.
async function openBacklog(
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  writes: string[],
  files: Record<string, string> = { 'BACKLOG.local.md': PRIORITIES },
  isSet = true,
) {
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version: 4 } }))
  on('fs.write', (_, e) => {
    const { text } = e as unknown as { text: string }
    writes.push(text)
    if (isSet) files['BACKLOG.local.md'] = text
    return { value: { isSet, version: 5 } as never }
  })
  const ui = await openBoard($, on, files)
  await ui.press({ key: 'toggle:backlog' })
  return ui
}

test('un clic en el punto rota la prioridad del ítem del backlog', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes)
  await ui.press({ key: 'prio:backlog:Sin marca' })
  await ui.press({ key: 'prio:backlog:Alta' })
  await ui.press({ key: 'prio:backlog:Baja' })

  expect(writes).toHaveLength(3)
  // Sin prioridad pasa a alta; solo cambia la marca y la línea de continuación queda igual.
  expect(writes[0]).toContain('- [!] Sin marca: segunda\n  sigue segunda\n')
  expect(writes[0]).toContain('- [!] Alta: primera\n')
  expect(writes[1]).toContain('- [~] Alta: primera\n')
  // Baja vuelve a sin prioridad.
  expect(writes[2]).toContain('- Baja: tercera\n')
  await ui.unmount()
})

test('editar abre el texto del archivo y guarda conservando la prioridad', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes)
  await ui.press({ key: 'edit:backlog:Alta' })
  const field = (await ui.find({ type: 'Input', key: 'edit-item:0' })) as unknown as { props: { value: string } } | undefined
  expect(field?.props.value).toBe('Alta: primera')

  await ui.input({ key: 'edit-item:0', text: 'Alta: primera, reescrita' })
  expect(writes).toHaveLength(1)
  expect(writes[0]).toContain('- [!] Alta: primera, reescrita\n')
  expect(writes[0]).toContain('- Sin marca: segunda\n  sigue segunda\n')
  expect(await ui.find({ type: 'Input', key: 'edit-item:0' })).toBeUndefined()
  await ui.unmount()
})

// El título que brilla va como hijos del botón (un Text por letra); el normal, como `label`.
const isShimmering = async (ui: Awaited<ReturnType<typeof openBacklog>>, key: string) =>
  (((await ui.find({ type: 'Button', key })) as unknown as { children?: unknown[] } | undefined)?.children?.length ?? 0) > 0

test('el último ítem cambiado brilla hasta cambiar otro o plegar el backlog', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes)
  // En la primera lectura no hay con qué comparar: nada brilla.
  for (const key of ['Alta', 'Sin marca', 'Baja']) expect(await isShimmering(ui, `item:backlog:${key}`)).toBe(false)

  await ui.press({ key: 'prio:backlog:Sin marca' })
  expect(await isShimmering(ui, 'item:backlog:Sin marca')).toBe(true)

  // Tras editar, brilla con la clave del título nuevo.
  await ui.press({ key: 'edit:backlog:Alta' })
  await ui.input({ key: 'edit-item:0', text: 'Muy alta: primera' })
  expect(await isShimmering(ui, 'item:backlog:Muy alta')).toBe(true)
  expect(await isShimmering(ui, 'item:backlog:Sin marca')).toBe(false)

  await ui.press({ key: 'toggle:backlog' })
  await ui.press({ key: 'toggle:backlog' })
  expect(await isShimmering(ui, 'item:backlog:Muy alta')).toBe(false)
  await ui.unmount()
})

test('si la escritura falla, nada brilla', async ($, on) => {
  const ui = await openBacklog($, on, [], { 'BACKLOG.local.md': PRIORITIES }, false)
  await ui.press({ key: 'prio:backlog:Sin marca' })
  expect(await isShimmering(ui, 'item:backlog:Sin marca')).toBe(false)
  await ui.unmount()
})

test('un ítem que agrega un agente brilla y se apaga a los 10 s', async ($, on) => {
  const files = { 'BACKLOG.local.md': PRIORITIES }
  const ui = await openBacklog($, on, [], files)
  files['BACKLOG.local.md'] = `${PRIORITIES}- Nueva: la anotó un agente\n`
  await boardClock.advance(2000)
  expect(await isShimmering(ui, 'item:backlog:Nueva')).toBe(true)

  await boardClock.advance(9000)
  expect(await isShimmering(ui, 'item:backlog:Nueva')).toBe(true)
  await boardClock.advance(1200)
  expect(await isShimmering(ui, 'item:backlog:Nueva')).toBe(false)
  await ui.unmount()
})

test('lo que cambia con el backlog plegado sigue brillando al desplegarlo', async ($, on) => {
  const files = { 'BACKLOG.local.md': PRIORITIES }
  const ui = await openBacklog($, on, [], files)
  await ui.press({ key: 'toggle:backlog' })
  files['BACKLOG.local.md'] = `${PRIORITIES}- Nueva: la anotó un agente\n`
  await boardClock.advance(2000)
  await ui.press({ key: 'toggle:backlog' })
  expect(await isShimmering(ui, 'item:backlog:Nueva')).toBe(true)
  await ui.unmount()
})

test('renumerar una lista numerada no hace brillar a los ítems que solo cambiaron de número', async ($, on) => {
  const files = { 'BACKLOG.local.md': '# Backlog\n\n1. Uno: a\n2. Dos: b\n3. Tres: c\n' }
  const ui = await openBacklog($, on, [], files)
  files['BACKLOG.local.md'] = '# Backlog\n\n1. Uno: a\n2. Tres: c\n'
  await boardClock.advance(2000)
  expect(await isShimmering(ui, 'item:backlog:Tres')).toBe(false)
  await ui.unmount()
})

test('el brillo del ítem cambiado avanza con el reloj, también si lo muestra el buscador', async ($, on) => {
  const ui = await openBacklog($, on, [])
  // Con el backlog plegado, el buscador lo muestra igual.
  await ui.press({ key: 'toggle:backlog' })
  await ui.input({ key: 'search', text: 'segunda', kind: 'change' })
  await ui.press({ key: 'prio:backlog:Sin marca' })
  const frame = async () => JSON.stringify(await ui.find({ type: 'Button', key: 'item:backlog:Sin marca' }))
  const before = await frame()
  await boardClock.advance(300)
  expect(await frame()).not.toBe(before)
  await ui.unmount()
})

test('cancelar la edición no escribe nada', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes)
  await ui.press({ key: 'edit:backlog:Baja' })
  await ui.press({ key: 'edit-cancel' })
  expect(writes).toHaveLength(0)
  expect(await ui.find({ type: 'Input', key: 'edit-item:1' })).toBeUndefined()
  await ui.unmount()
})

test('las secciones del STATUS no tienen editar ni punto clickeable', async ($, on) => {
  const status = '# Estado\n\n## Ahora\n\n- [~] Uno: a\n\n## Te toca a vos\n\n- [~] Dos: b\n\n## Próximo\n\n1. [!] Tres: c\n'
  const ui = await openBoard($, on, { 'STATUS.local.md': status })
  for (const key of ['now:Uno', 'you:Dos', 'next:Tres']) {
    expect(await ui.find({ type: 'Button', key: `edit:${key}` })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: `prio:${key}` })).toBeUndefined()
  }
  await ui.unmount()
})

test('la rotación sigue la prioridad del archivo: media pasa a baja', async ($, on) => {
  const writes: string[] = []
  const files = { 'BACKLOG.local.md': '# Backlog\n\n- [!] Media: x\n' }
  const ui = await openBacklog($, on, writes, files)
  // Un agente la bajó a media después del último sondeo: el clic parte de lo que dice el archivo.
  files['BACKLOG.local.md'] = '# Backlog\n\n- [~] Media: x\n'
  await ui.press({ key: 'prio:backlog:Media' })
  expect(writes[0]).toContain('- [-] Media: x\n')
  await ui.unmount()
})

test('rotar la prioridad conserva los fines de línea \\r\\n', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes, { 'BACKLOG.local.md': '# Backlog\r\n\r\n- Uno: a\r\n  sigue\r\n- Dos: b\r\n' })
  await ui.press({ key: 'prio:backlog:Uno' })
  expect(writes[0]).toBe('# Backlog\r\n\r\n- [!] Uno: a\r\n  sigue\r\n- Dos: b\r\n')
  await ui.unmount()
})

test('si un agente cambió el ítem mientras se editaba, no lo pisa y el campo sigue abierto', async ($, on) => {
  const writes: string[] = []
  const files = { 'BACKLOG.local.md': PRIORITIES }
  const ui = await openBacklog($, on, writes, files)
  await ui.press({ key: 'edit:backlog:Alta' })
  files['BACKLOG.local.md'] = PRIORITIES.replace('Alta: primera', 'Alta: primera, con detalle del agente')
  await ui.input({ key: 'edit-item:0', text: 'Alta: mi versión' })
  expect(writes).toHaveLength(0)
  expect(await ui.find({ type: 'Input', key: 'edit-item:0' })).toBeTruthy()
  await ui.unmount()
})

test('si un agente renombra o borra el ítem que se edita, el texto queda a la vista y se guarda como nuevo', async ($, on) => {
  const writes: string[] = []
  const files = { 'BACKLOG.local.md': PRIORITIES }
  const ui = await openBacklog($, on, writes, files)
  await ui.press({ key: 'edit:backlog:Alta' })
  files['BACKLOG.local.md'] = PRIORITIES.replace('Alta: primera', 'Otro título: primera')
  // El ítem ya no está: no se escribe nada y el campo pasa a su propia tarjeta.
  await ui.input({ key: 'edit-item:0', text: 'Alta: mi versión' })
  expect(writes).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /YOUR EDIT/ })).toBeTruthy()

  await ui.input({ key: 'edit-item:-1', text: 'Alta: mi versión' })
  expect(writes).toHaveLength(1)
  expect(writes[0]).toContain('Otro título: primera\n')
  expect(writes[0]).toMatch(/- Alta: mi versión\n$/)
  expect(await ui.find({ type: 'Input', key: 'edit-item:-1' })).toBeUndefined()
  await ui.unmount()
})

test('el teclado va al campo de edición y lo sigue si un agente renombra el ítem mientras se escribe', async ($, on) => {
  const files = { 'BACKLOG.local.md': PRIORITIES }
  // El motor de prueba no entrega `ui.focus`: se cuentan las veces que el panel pide el teclado.
  let asked = 0
  isPaneFocused = false
  on('ui.open', (_, e) => {
    if (e.focus) asked++
    isPaneFocused = e.focus === true
    return { value: { isPlaced: true } }
  })
  const ui = await openBacklog($, on, [], files)
  await ui.press({ key: 'edit:backlog:Alta' })
  expect(asked).toBe(1)

  files['BACKLOG.local.md'] = PRIORITIES.replace('- [!] Alta', '- [!] Agregado: arriba\n- [!] Alta')
  await boardClock.advance(3_000)
  expect(asked).toBe(2)

  files['BACKLOG.local.md'] = PRIORITIES.replace('Alta: primera', 'Otro título: primera')
  await boardClock.advance(3_000)
  expect(asked).toBe(3)

  // Con el teclado en el prompt, el panel no lo saca de ahí.
  await ui.press({ key: 'edit-cancel' })
  await ui.press({ key: 'edit:backlog:Baja' })
  expect(asked).toBe(4)
  isPaneFocused = false
  files['BACKLOG.local.md'] = PRIORITIES.replace('Baja: tercera', 'Otra: tercera')
  await boardClock.advance(3_000)
  expect(await ui.find({ type: 'Text', text: /YOUR EDIT/ })).toBeTruthy()
  expect(asked).toBe(4)
  await ui.unmount()
})

test('tras un /cd, la edición no aparece en otro proyecto con un ítem igual', async ($, on) => {
  let root = '/repo'
  on('session.root', () => ({ value: root }) as never)
  const ui = await openBacklog($, on, [])
  await ui.press({ key: 'edit:backlog:Alta' })
  root = '/otro'
  await boardClock.advance(3_000)
  expect(await ui.find({ type: 'Input', key: 'edit-item:0' })).toBeUndefined()
  root = '/repo'
  await boardClock.advance(3_000)
  expect(await ui.find({ type: 'Input', key: 'edit-item:0' })).toBeTruthy()
  await ui.unmount()
})

test('descartar el ítem que se está editando cierra el campo', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes)
  await ui.press({ key: 'edit:backlog:Alta' })
  await ui.press({ key: 'del:backlog:Alta' })
  await ui.press({ key: 'del-yes:backlog:Alta' })
  expect(writes).toHaveLength(1)
  expect(await ui.find({ type: 'Input', key: 'edit-item:0' })).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'edit-item:-1' })).toBeUndefined()
  await ui.unmount()
})

test('si ifVersion no se cumple al guardar la edición, el campo sigue abierto', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes, undefined, false)
  await ui.press({ key: 'edit:backlog:Baja' })
  await ui.input({ key: 'edit-item:1', text: 'Baja: otra' })
  expect(writes).toHaveLength(1)
  expect(await ui.find({ type: 'Input', key: 'edit-item:1' })).toBeTruthy()
  await ui.unmount()
})

test('editar abre el markdown y las líneas de continuación del archivo', async ($, on) => {
  const writes: string[] = []
  const ui = await openBacklog($, on, writes, { 'BACKLOG.local.md': '# Backlog\n\n- [-] **Idea** con `código`:\n  sigue acá\n' })
  await ui.press({ key: 'edit:backlog:Idea' })
  const field = (await ui.find({ type: 'Input', key: 'edit-item:0' })) as unknown as { props: { value: string } } | undefined
  expect(field?.props.value).toBe('**Idea** con `código`: sigue acá')
  await ui.unmount()
})
