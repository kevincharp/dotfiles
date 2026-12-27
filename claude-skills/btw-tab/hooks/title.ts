// Claude Code abre cada pregunta de /btw como un panel `btw-<n>` titulado con sus primeras palabras.
const SIDE_QUESTION = /^btw-(\d+)$/

export function fixedTitle(id: string): string | undefined {
  const number = SIDE_QUESTION.exec(id)?.[1]
  if (!number) return undefined
  return number === '1' ? 'BTW' : `BTW ${number}`
}
