import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { GIT_INITIAL } from '../core/shared'

// Adaptador de Claude Code para el campo de nueva rama: lo cierran el foco en otro elemento y Esc.

export const PANE = 'file-board'
// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
export const GIT_SHAPE = 'git-10'
const git = atom({ plugin: 'file-board', key: 'git' } as const, GIT_INITIAL, { shape: GIT_SHAPE })

// Espejo de `git.isCreatingBranch` que escribe el dibujo, para leerlo en `ui.key` sin llamar a `$`.
let isCreatingBranchNow = false

export const noteCreatingBranch = (isCreating: boolean) => {
  isCreatingBranchNow = isCreating
}

export function registerGit(on: Parameters<Register>[0]) {
  // Al salir del campo de nueva rama (otro elemento o fuera del panel) vuelve el botón.
  on('ui.focus', async ($, e, next) => {
    // Solo cuando la persona mueve el foco a otro elemento: al tocar el botón, el motor también lo mueve.
    const isElsewhere = e.origin.kind === 'person' && !!e.element && e.element !== 'new-branch' && e.element !== 'branch-create-toggle'
    if (e.requestId === PANE && isElsewhere && (await read($, git)).isCreatingBranch) {
      await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
    }
    return next(e)
  })

  // Esc, o cualquier tecla fuera del panel (click en el prompt y seguir escribiendo), cierra el campo de nueva rama.
  on('ui.key', async ($, e, next) => {
    // Corre en cada tecla: sin el campo abierto no toca `$`, por el límite de 50 ms.
    if (!isCreatingBranchNow || (e.key !== 'escape' && e.requestId === PANE)) return next(e)
    isCreatingBranchNow = false
    await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
    // El Esc que cerró el campo no sigue: no debe cerrar ni plegar el panel.
    return e.key === 'escape' ? {} : next(e)
  })
}
