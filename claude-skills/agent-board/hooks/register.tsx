import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register, RenderElement, RenderNode, ClientElements, ToolResultOf } from 'claude-code'

import type { Place, Tick } from '../types'
import { ACTIVE, INITIAL_BOARD, boardActions, changeTasks, poll, replaceTasks } from '../core/board'
import type { AgentSnapshot, Host } from '../core/board'
import type { ViewNode } from '../core/tree'
import { band, view } from '../core/view'

// Adaptador de Claude Code: la lógica y el dibujo están en ../core; acá van los eventos, los
// atoms y la conversión del árbol neutro a los elementos de la banda y el panel.

const PANE = 'agent-board'
const POLL_MS = 1000
const SHIMMER_TICK_MS = 100

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const board = atom({ plugin: 'agent-board', key: 'board' } as const, INITIAL_BOARD, { shape: 'board-4' })
// Aparte de board: se escribe cada 100 ms mientras dura el brillo.
const tick = atom({ plugin: 'agent-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })
const place = atom({ plugin: 'agent-board', key: 'place' } as const, { root: '', branch: '' } as Place, { shape: 'place-1' })

const toSnapshot = (a: AgentInfo): AgentSnapshot => ({
  id: a.id,
  type: a.type,
  description: a.description,
  status: a.status,
  startedAt: a.startTime,
  model: a.model,
  effort: typeof a.effort === 'string' ? a.effort : undefined,
  contextPct: a.contextWindowSize ? Math.round((100 * a.tokenCount) / a.contextWindowSize) : undefined,
  tokens: (a.usage ?? []).reduce(
    (n, u) => n + u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens,
    0,
  ),
  costUsd: a.cost?.usd,
})

function hostOf($: EngineInterface): Host {
  return {
    agents: async () => (await $.agent.list()).map(toSnapshot),
    now: () => $.clock.now(),
    board: () => read($, board),
    update: async change => {
      await update($, board, change)
    },
    openPane: () => openPane($),
    togglePane: () => togglePane($),
  }
}

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

// Proyecto y rama para el encabezado; se leen al abrir el panel.
async function loadPlace($: EngineInterface) {
  const root = await $.session.root().catch(() => '')
  const head = root ? await $.process.run(['git', '-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => undefined) : undefined
  const branch = head?.exitCode === 0 ? head.stdout.trim() : ''
  await update($, place, () => ({ root, branch }))
}

async function openPane($: EngineInterface) {
  if (!(await isPaneOpen($))) {
    await $.ui.open({ id: PANE, title: 'Subagents' })
  }
}

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  await openPane($)
  return true
}

// Cada nodo del árbol pasa con sus props tal cual: el vocabulario del núcleo es el de estos elementos.
function draw({ Box, Button, Input, Text }: ClientElements, node: ViewNode): RenderElement {
  const tag = { box: Box, text: Text, button: Button } as const
  const walk = (n: ViewNode | string): RenderNode => (typeof n === 'string' ? n : n.type === 'input' ? h(Input, n.props) : h(tag[n.type], n.props, ...n.children.map(walk)))
  // La raíz es siempre un box.
  return walk(node) as RenderElement
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'subagents-board', description: 'Open or close the subagents panel (shortcut: alt+a)' })
    // Sin pantalla (claude -p, SDK) no hay banda ni panel que dibujar.
    if (!e.isInteractive) return next(e)
    await loadPlace($)
    const host = hostOf($)
    // El brillo de los nombres: solo escribe con el panel abierto y algo corriendo.
    let isTicking = false
    $.clock.every(SHIMMER_TICK_MS, () => {
      if (isTicking) return
      isTicking = true
      void (async () => {
        const [b, now] = await Promise.all([read($, board), $.clock.now()])
        if (b.rows.some(r => ACTIVE.has(r.status)) && (await isPaneOpen($))) await update($, tick, () => ({ now }))
      })().finally(() => {
        isTicking = false
      })
    })
    // Un sondeo por vez: si uno tarda, el siguiente tick se saltea.
    let isPolling = false
    $.clock.every(POLL_MS, () => {
      if (isPolling) return
      isPolling = true
      void poll(host).finally(() => {
        isPolling = false
      })
    })
    return next(e)
  })

  // La lista de tareas de Claude Code: se sigue por sus herramientas, de la sesión
  // principal o de un subagente.
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    const task = (ran.result as ToolResultOf<'TaskCreate'> | undefined)?.task
    if (task) {
      await changeTasks(hostOf($), tasks => [...tasks, { id: task.id, subject: task.subject, activeForm: e.activeForm, status: 'pending' }])
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if ((ran.result as ToolResultOf<'TaskUpdate'> | undefined)?.success) {
      await changeTasks(hostOf($), tasks =>
        e.status === 'deleted'
          ? tasks.filter(t => t.id !== e.taskId)
          : tasks.map(t =>
              t.id === e.taskId
                ? {
                    ...t,
                    status: e.status && e.status !== 'deleted' ? e.status : t.status,
                    subject: e.subject ?? t.subject,
                    activeForm: e.activeForm ?? t.activeForm,
                  }
                : t,
            ),
      )
    }
    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (!ran.deny && !ran.isError) {
      await replaceTasks(
        hostOf($),
        e.todos.map((t, i) => ({ id: `todo-${i}`, subject: t.content, activeForm: t.activeForm, status: t.status })),
      )
    }
    return ran
  })

  // Atajo: alt+a abre o cierra el panel, desde el prompt o con el panel enfocado.
  // ctrl+x no sirve: el motor se queda con todo lo que empieza así.
  on('ui.key', { key: 'a', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'subagents-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Subagents panel opened.' : 'Subagents panel closed.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, board)
    if (!b.isVisible || e.props.hasSurvey) return next(e)
    return draw($.ui.resolve(e), band(b, boardActions(hostOf($))))
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [b, t, where] = await Promise.all([read($, board), read($, tick), read($, place)])
    return draw($.ui.resolve(e), view(b, where, boardActions(hostOf($)), { now: t.now, columns: e.props.bodyColumns || 40 }))
  })
}
