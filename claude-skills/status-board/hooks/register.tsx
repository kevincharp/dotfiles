import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderNode } from 'claude-code'

import type { Tick } from '../types'
import { INITIAL_BOARD, boardActions, load, shimmerStep, toPosix } from '../core/board'
import type { Host } from '../core/board'
import type { ViewNode } from '../core/tree'
import { view } from '../core/view'

// Adaptador de Claude Code: la lógica y el dibujo están en ../core; acá van los eventos, los
// atoms y la conversión del árbol neutro a los elementos del panel.

const PANE = 'status-board'
const POLL_MS = 2000
const SHIMMER_TICK_MS = 100

const tick = atom({ plugin: 'status-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })
// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const board = atom({ plugin: 'status-board', key: 'board' } as const, INITIAL_BOARD, { shape: 'board-11' })

// Último campo o botón del panel que tomó el foco.
let focusedKey = ''

function hostOf($: EngineInterface): Host {
  return {
    root: () => $.session.root(),
    read: path => $.fs.read(path),
    stat: async path => ({ version: (await $.fs.stat(path)).version ?? 0 }),
    write: async (path, text, ifVersion) => (await $.fs.write(path, text, { ifVersion }))?.isSet !== false,
    run: argv => $.process.run(argv),
    now: () => $.clock.now(),
    toast: async message => {
      await $.ui.toast(message)
    },
    submit: async (text, asUser) => {
      await $.prompt.submit(asUser ? { text, asUser: true } : { text })
    },
    focus: async key => {
      // Un clic en un botón no le da el teclado al panel, y sin eso el foco no se mueve.
      await $.ui.open({ id: PANE, title: 'Status', focus: true })
      focusedKey = key
      await $.ui.focus({ requestId: PANE, key })
    },
    isFocused: async key => focusedKey === key && (await $.ui.panes()).some(p => p.id === PANE && p.isFocused),
    board: () => read($, board),
    update: async change => {
      await update($, board, change)
    },
  }
}

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  // Sin leer nada antes: el atajo tiene poco margen; los datos ya vienen de session.start y el sondeo.
  await $.ui.open({ id: PANE, title: 'Status' })
  return true
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'status-board', description: 'Open or close the pending-items panel (shortcut: alt+s)' })
    await update($, board, prev => ({ ...prev, root: toPosix(e.cwd) }))
    if (e.isInteractive) {
      const host = hostOf($)
      await load(host)
      // Con el panel cerrado no lee nada: el archivo se vuelve a leer solo mientras se mira.
      // El brillo solo escribe con el panel abierto; el del ítem cambiado se apaga solo a los 10 s.
      let isTicking = false
      $.clock.every(SHIMMER_TICK_MS, () => {
        if (isTicking) return
        isTicking = true
        void (async () => {
          const now = await $.clock.now()
          if ((await shimmerStep(host, now)) && (await isPaneOpen($))) await update($, tick, () => ({ now }))
        })().finally(() => {
          isTicking = false
        })
      })
      let isLoading = false
      $.clock.every(POLL_MS, () => {
        if (isLoading) return
        isLoading = true
        void (async () => {
          if (await isPaneOpen($)) await load(host)
        })().finally(() => {
          isLoading = false
        })
      })
    }
    return next(e)
  })

  on('ui.focus', { requestId: PANE }, (_, e, next) => {
    focusedKey = e.element ?? ''
    return next(e)
  })

  on('ui.key', { key: 's', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'status-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Pending-items panel opened.' : 'Pending-items panel closed.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const tag = { box: Box, text: Text, button: Button } as const
    // Cada nodo del árbol pasa con sus props tal cual: el vocabulario del núcleo es el de estos elementos.
    const draw = (node: ViewNode | string): RenderNode | null | undefined =>
      typeof node === 'string' ? node : node.type === 'input' ? h(Input, node.props) : h(tag[node.type], node.props, ...node.children.map(draw))
    const [b, t] = await Promise.all([read($, board), read($, tick)])
    // La raíz de la vista es siempre un box.
    return draw(view(b, boardActions(hostOf($)), { now: t.now, columns: e.props.bodyColumns || 60 })) as RenderElement
  })
}
