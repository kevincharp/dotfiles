import type { Register } from 'claude-code'
import { fixedTitle } from './title'

export const register: Register = (on) => {
  on('ui.open', ($, e, next) => {
    const title = fixedTitle(e.id)
    return next(title ? { ...e, title } : e)
  })
}
