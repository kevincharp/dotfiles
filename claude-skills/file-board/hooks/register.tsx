import { atom, read, update } from 'claude-code'
import type { ClientElements, EngineInterface, Register, RenderElement, RenderNode } from 'claude-code'

import type { Tick } from '../types'
import { TICK_MS, afterFileTool, beforeFileTool, fileActions, finish, isShimmering, loadIfMoved, loadRoot, trackSearch } from '../core/board'
import { gitActions, pollGitOnTick, refreshGit, resetGitPrompts } from '../core/git'
import { FILES_INITIAL, GIT_INITIAL, NotInstalledError, reasonOf, toPosix } from '../core/shared'
import type { Host } from '../core/shared'
import type { ViewNode } from '../core/tree'
import { view } from '../core/view'
import { GIT_SHAPE, PANE, noteCreatingBranch, registerGit } from './git'

// Adaptador de Claude Code: la lógica y el dibujo están en ../core; acá van los eventos, los
// atoms y la conversión del árbol neutro a los elementos del panel.

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const files = atom({ plugin: 'file-board', key: 'files' } as const, FILES_INITIAL, { shape: 'files-5' })
const git = atom({ plugin: 'file-board', key: 'git' } as const, GIT_INITIAL, { shape: GIT_SHAPE })
const tick = atom({ plugin: 'file-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })
// Sin brillo, el reloj avanza cada medio minuto: alcanza para "hace 3m" y la antigüedad.
const AGE_TICK_MS = 30_000

function hostOf($: EngineInterface): Host {
  return {
    agent: 'Claude',
    root: () => $.session.root(),
    list: async dir => (await $.fs.list(dir)).map(e => ({ name: e.name, isDir: e.kind === 'dir', size: e.size, mtimeMs: e.mtimeMs })),
    run: (argv, opts) =>
      $.process.run(argv, opts).catch(err => {
        // El motor solo lo dice en el texto. Sin esa frase (p. ej. una carpeta que no existe) es otra falla.
        throw /ENOENT: Executable not found in \$PATH/.test(reasonOf(err)) ? new NotInstalledError(reasonOf(err)) : err
      }),
    now: () => $.clock.now(),
    toast: async message => {
      await $.ui.toast(message)
    },
    // Sin `asUser`: lo escribe el panel, no la persona.
    submit: async text => {
      await $.prompt.submit({ text })
    },
    focus: async key => {
      // Un clic en un botón no le da el teclado al panel, y sin eso el foco no se mueve.
      await $.ui.open({ id: PANE, title: 'Files', focus: true })
      await $.ui.focus({ requestId: PANE, key })
    },
    files: () => read($, files),
    updateFiles: async change => {
      await update($, files, change)
    },
    git: () => read($, git),
    updateGit: async change => {
      await update($, git, change)
    },
  }
}

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

// El atajo tiene poco margen por pulsación (en Windows, lanzar git ya lo supera): abre el panel
// sin esperar nada y deja la carga para el primer tick del reloj.
let needsLoad = false

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  needsLoad = true
  await $.ui.open({ id: PANE, title: 'Files' })
  return true
}

// Con el panel cerrado no escribe nada; abierto, cada 100 ms mientras hay brillo.
async function advanceClock($: EngineInterface) {
  if (!(await isPaneOpen($))) return
  const host = hostOf($)
  const isOpening = needsLoad
  needsLoad = false
  if (await loadIfMoved(host, isOpening)) {
    const now = await $.clock.now()
    await update($, tick, () => ({ now }))
  }
  const [f, t, now] = await Promise.all([read($, files), read($, tick), $.clock.now()])
  pollGitOnTick(host, now)
  if (isShimmering(f, now) || now - t.now >= AGE_TICK_MS) await update($, tick, () => ({ now }))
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
    await $.command.register({ name: 'files-board', description: 'Open or close the files panel (shortcut: alt+e)' })
    const host = hostOf($)
    // La raíz de la sesión, no `e.cwd`: ese puede ser donde quedó la terminal de Bash.
    await loadRoot(host, toPosix(await $.session.root().catch(() => e.cwd)))
    await resetGitPrompts(host)
    const now = await $.clock.now()
    await update($, tick, () => ({ now }))
    if (e.isInteractive) {
      await refreshGit(host)
      let isTicking = false
      $.clock.every(TICK_MS, () => {
        if (isTicking) return
        isTicking = true
        void advanceClock($).finally(() => {
          isTicking = false
        })
      })
    }
    return next(e)
  })

  // try/finally: si la herramienta falla, la tarjeta no queda en "AHORA".
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const rel = await beforeFileTool(hostOf($), 'read', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool(hostOf($), 'read', rel)
    }
  })
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const rel = await beforeFileTool(hostOf($), 'edit', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool(hostOf($), 'edit', rel)
    }
  })
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const rel = await beforeFileTool(hostOf($), 'edit', e.file_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool(hostOf($), 'edit', rel)
    }
  })
  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const rel = await beforeFileTool(hostOf($), 'edit', e.notebook_path)
    try {
      return await next(e)
    } finally {
      await afterFileTool(hostOf($), 'edit', rel)
    }
  })

  on('tool.call', { tool: 'Grep' }, async ($, e, next) => {
    await trackSearch(hostOf($), e.pattern)
    try {
      return await next(e)
    } finally {
      await finish(hostOf($))
    }
  })
  on('tool.call', { tool: 'Glob' }, async ($, e, next) => {
    await trackSearch(hostOf($), e.pattern)
    try {
      return await next(e)
    } finally {
      await finish(hostOf($))
    }
  })

  // Un comando puede commitear, cambiar de rama o crear archivos.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    await refreshGit(hostOf($))
    return ran
  })

  registerGit(on)

  on('ui.key', { key: 'e', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'files-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Files panel opened.' : 'Files panel closed.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [f, g, t] = await Promise.all([read($, files), read($, git), read($, tick)])
    noteCreatingBranch(g.isCreatingBranch)
    const host = hostOf($)
    return draw($.ui.resolve(e), view(f, g, fileActions(host), gitActions(host), { now: t.now, agent: host.agent }))
  })
}
