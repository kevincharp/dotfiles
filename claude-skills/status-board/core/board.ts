// Lógica del panel de pendientes, común a Claude Code y opencode: lee STATUS.local.md y
// BACKLOG.local.md y los edita. La E/S va por `Host`, que implementa cada adaptador.
import type { Board, Item, SectionKey } from '../types'

export interface Host {
  // La carpeta del proyecto; puede fallar (se conserva la anterior).
  root(): Promise<string>
  // Falla si el archivo no existe.
  read(path: string): Promise<string>
  stat(path: string): Promise<{ version: number }>
  // Escribe solo si el archivo sigue en `ifVersion`; si un agente lo tocó, no escribe y vuelve false.
  write(path: string, text: string, ifVersion: number): Promise<boolean>
  run(argv: string[]): Promise<{ exitCode: number; stdout: string }>
  now(): Promise<number>
  toast(message: string): Promise<void>
  // `asUser`: el texto lo tipeó la persona, no sale de un archivo.
  submit(text: string, asUser: boolean): Promise<void>
  // Lleva el teclado al campo del panel con esa clave.
  focus(key: string): Promise<void>
  // Si el teclado está en ese campo.
  isFocused(key: string): Promise<boolean>
  board(): Promise<Board>
  update(change: (prev: Board) => Board): Promise<void>
}

const MAX_TITLE = 90

export const ORDER: SectionKey[] = ['now', 'you', 'next', 'backlog']
export const SECTIONS: Record<SectionKey, { label: string; hint: string; color: string }> = {
  now: { label: '🚧 NOW', hint: 'What is being worked on', color: '#a371f7' },
  you: { label: '🙋 YOUR TURN', hint: 'What only you can do', color: '#d97757' },
  next: { label: '🔜 NEXT', hint: 'What comes next, in this order', color: '#7c8cf8' },
  backlog: { label: '📥 BACKLOG', hint: 'Saved ideas · tap the dot for priority, ✏️ to edit', color: '#f85149' },
}
const SOURCES: Record<SectionKey, string> = {
  now: 'sección Ahora del STATUS.local.md',
  you: 'sección Te toca a vos del STATUS.local.md',
  next: 'sección Próximo del STATUS.local.md',
  backlog: 'BACKLOG.local.md',
}
const TOUCHED_MS = 10_000
const RANK = { high: 0, mid: 1, low: 2, none: 3 }

// Estado inicial del panel.
export const INITIAL_BOARD: Board = {
  root: '',
  hasStatus: false,
  hasBacklog: false,
  statusDate: '',
  backlogDate: '',
  items: { now: [], you: [], next: [], backlog: [] },
  opened: [],
  collapsed: ['backlog'],
  draft: '',
  confirming: '',
  branch: '',
  draftPriority: '',
  query: '',
  editing: '',
  editDraft: '',
  editOriginal: '',
  editRoot: '',
  touched: '',
  touchedAt: 0,
}

// Lo que muestra el buscador: el texto buscado en el título o el detalle.
export const matches = (item: Item, query: string) => `${item.title}\n${item.detail}`.toLowerCase().includes(query.trim().toLowerCase())

export const toPosix = (p: string) => p.replace(/\\/g, '/')
const plain = (s: string) => s.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1')

// Posición de la primera marca fuera de paréntesis y de código; -1 si no hay.
function cutAt(text: string, marks: string[]) {
  let depth = 0
  let isCode = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '`') isCode = !isCode
    else if (!isCode) {
      if (c === '(') depth++
      else if (c === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && marks.some(m => text.startsWith(m, i))) return i
    }
  }
  return -1
}

// El título es lo que va antes de los dos puntos; lo demás queda como detalle.
// Prioridad al comienzo del ítem: `[!]` alta, `[~]` media, `[-]` baja; sin marca, sin prioridad.
const PRIORITY_MARK = { high: '[!]', mid: '[~]', low: '[-]' } as const
export const PRIORITY_DOT = { high: '🔴', mid: '🟡', low: '🟢' } as const
const PRIORITY_NAME = { high: 'High', mid: 'Medium', low: 'Low' } as const
const MARK_RE = /^\[([!~-])\]\s*/
const PRIORITY_OF_MARK = { '!': 'high', '~': 'mid', '-': 'low' } as const

// La sección del STATUS según su encabezado `## …`; las demás (Decisiones…) no son pendientes.
function sectionOf(heading: string): SectionKey | undefined {
  const name = heading.toLowerCase()
  return name.startsWith('ahora') ? 'now' : name.startsWith('te toca') ? 'you' : /^pr[oó]ximo/.test(name) ? 'next' : undefined
}

function splitItem(raw: string) {
  const all = raw.replace(/\s+/g, ' ').trim()
  const mark = MARK_RE.exec(all)
  const priority = mark ? PRIORITY_OF_MARK[mark[1] as keyof typeof PRIORITY_OF_MARK] : undefined
  const { title, detail } = splitText(mark ? all.slice(mark[0].length) : all)
  return { title, detail, priority }
}

function splitText(text: string) {
  const bold = /^\*\*(.+?)\*\*:?\s*(.*)$/.exec(text)
  if (bold) return { title: plain((bold[1] ?? '').replace(/:$/, '')), detail: bold[2] ?? '' }
  const colon = cutAt(text, [': '])
  if (colon > 0 && colon <= MAX_TITLE) return { title: plain(text.slice(0, colon)), detail: text.slice(colon + 2) }
  const stop = cutAt(text, ['; ', '. '])
  if (stop > 0 && stop <= MAX_TITLE) return { title: plain(text.slice(0, stop)), detail: text.slice(stop + 2) }
  if (text.length <= MAX_TITLE) return { title: plain(text.replace(/\.$/, '')), detail: '' }
  const cut = text.lastIndexOf(' ', MAX_TITLE - 20)
  return { title: `${plain(text.slice(0, cut > 0 ? cut : MAX_TITLE - 20))}…`, detail: text }
}

// Clave única por ítem: si el título se repite en la sección, las apariciones siguientes llevan `#n`.
function itemKey(seen: Map<string, number>, section: SectionKey, title: string) {
  const base = `${section}:${title}`
  const n = (seen.get(base) ?? 0) + 1
  seen.set(base, n)
  return n === 1 ? base : `${base}#${n}`
}

// Un ítem empieza con `- ` o `1. `; sus líneas siguientes van con sangría.
function parseItems(section: SectionKey, lines: string[]): Item[] {
  const raw: { num?: string; text: string }[] = []
  let current: { num?: string; text: string } | undefined
  for (const line of lines) {
    const start = /^(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line)
    if (start) {
      current = { num: start[1], text: start[2] ?? '' }
      raw.push(current)
    } else if (/^\s+\S/.test(line) && current) {
      current.text += ` ${line.trim()}`
    } else if (line.trim() !== '') {
      current = undefined
    }
  }
  const seen = new Map<string, number>()
  const items: Item[] = raw.map(r => {
    const { title, detail, priority } = splitItem(r.text)
    return {
      key: itemKey(seen, section, title),
      title,
      detail,
      ...(priority ? { priority } : {}),
      ...(r.num === undefined ? {} : { num: r.num }),
    }
  })
  // Próximo va en el orden numerado del archivo; en el resto sube lo más urgente.
  return section === 'next' ? items : items.sort((a, b) => RANK[a.priority ?? 'none'] - RANK[b.priority ?? 'none'])
}

function parseStatus(text: string) {
  const found: Partial<Record<SectionKey, Item[]>> = {}
  let section: SectionKey | undefined
  let lines: string[] = []
  const flush = () => {
    if (section) found[section] = parseItems(section, lines)
    lines = []
  }
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      section = sectionOf(heading[1] ?? '')
    } else {
      lines.push(line)
    }
  }
  flush()
  return { found, date: /Actualizado el ([^.\n]+)\./.exec(text)?.[1] ?? '' }
}

// Clave del ítem en edición; vacía si se abrió en otro proyecto (un /cd), donde puede haber uno igual.
export const editingKey = (b: Board) => (b.editRoot === b.root ? b.editing : '')
// El ítem que se editaba ya no está: un agente lo borró o le cambió el título.
export const isEditLost = (b: Board) => editingKey(b) !== '' && !b.items.backlog.some(i => i.key === b.editing)
// Clave del campo de edición, con la fila de su ítem (-1 si ya no está): al cambiar de fila el campo se
// crea de nuevo, y con la misma clave el foco puede ir al que está por desaparecer.
export const editFieldKey = (b: Board) => `edit-item:${b.items.backlog.findIndex(i => i.key === b.editing)}`

export async function load(host: Host) {
  const cur = await host.board()
  const root = toPosix(await host.root().catch(() => cur.root))
  const readFile = (name: string) => host.read(`${root}/${name}`).catch(() => undefined)
  const [status, backlog] = await Promise.all([readFile('STATUS.local.md'), readFile('BACKLOG.local.md')])
  const parsed = parseStatus(status ?? '')
  const head = await host.run(['git', '-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => undefined)
  const next = {
    root,
    branch: head?.exitCode === 0 ? head.stdout.trim() : '',
    hasStatus: status !== undefined,
    hasBacklog: backlog !== undefined,
    statusDate: parsed.date,
    backlogDate: /Revisado el ([^.\n]+)\./.exec(backlog ?? '')?.[1] ?? '',
    items: {
      now: parsed.found.now ?? [],
      you: parsed.found.you ?? [],
      next: parsed.found.next ?? [],
      backlog: parseItems('backlog', (backlog ?? '').split(/\r?\n/)),
    },
  }
  // Sin cambios no se escribe, para no redibujar de balde.
  const isSame = (Object.keys(next) as (keyof typeof next)[]).every(k => JSON.stringify(cur[k]) === JSON.stringify(next[k]))
  if (isSame) return
  // El ítem del backlog nuevo o cambiado (desde el panel o por un agente) brilla un rato. En la
  // primera lectura o al cambiar de proyecto no hay con qué comparar.
  // Sin `num`: en una lista numerada, agregar o borrar un ítem renumera los siguientes.
  const content = (i: Item) => JSON.stringify([i.title, i.detail, i.priority])
  const before = new Map(cur.items.backlog.map(i => [i.key, content(i)]))
  const changed = cur.hasBacklog && cur.root === root ? next.items.backlog.find(i => before.get(i.key) !== content(i)) : undefined
  const touchedAt = changed ? await host.now() : 0
  // El campo de edición va a cambiar de fila: si se estaba escribiendo ahí, el teclado lo sigue; si
  // no, lo que falta tipear iría al prompt.
  const after = { ...cur, ...next }
  const isMoving = editingKey(cur) !== '' && editingKey(after) !== '' && editFieldKey(cur) !== editFieldKey(after) && (await host.isFocused(editFieldKey(cur)))
  await host.update(prev => ({ ...prev, ...next, ...(changed ? { touched: changed.key, touchedAt } : {}) }))
  if (isMoving) await host.focus(editFieldKey(after)).catch(() => undefined)
}

// Qué hace el reloj del brillo en cada vuelta: apaga el ítem cambiado a los 10 s y devuelve false,
// o dice si hay algo brillando a la vista (lo que está en curso o el último ítem cambiado).
export async function shimmerStep(host: Host, now: number) {
  const b = await host.board()
  if (b.touched && now - b.touchedAt >= TOUCHED_MS) {
    await host.update(prev => ({ ...prev, touched: '' }))
    return false
  }
  const touched = b.items.backlog.find(i => i.key === b.touched)
  const isTouchedShown = touched !== undefined && (b.query.trim() ? matches(touched, b.query) : !b.collapsed.includes('backlog'))
  return b.items.now.length > 0 || isTouchedShown
}

// El archivo corta a unas 80 columnas, con las líneas siguientes sangradas.
function wrapItem(text: string) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    // `line.length > 2`: no dejar el "- " solo en su línea si la primera palabra es larguísima.
    if (line.length > 2 && line.length + 1 + word.length > 78) {
      lines.push(line)
      line = `  ${word}`
    } else {
      line = line ? `${line} ${word}` : word
    }
  }
  lines.push(line)
  return lines.join('\n')
}

// Agrega un ítem al final de BACKLOG.local.md; `line` arma su texto con la fecha de hoy (dd/mm).
// Con `ifVersion`, si un agente lo tocó mientras tanto, no escribe nada y el texto se conserva.
async function appendItem(host: Host, line: (stamp: string) => string) {
  const path = `${(await host.board()).root}/BACKLOG.local.md`
  try {
    const stat = await host.stat(path)
    const current = await host.read(path)
    const day = new Date(await host.now())
    const stamp = `${String(day.getDate()).padStart(2, '0')}/${String(day.getMonth() + 1).padStart(2, '0')}`
    const body = current.endsWith('\n') ? current : `${current}\n`
    const isSet = await host.write(path, `${body}${wrapItem(`- ${line(stamp)}`)}\n`, stat.version)
    if (!isSet) {
      await host.toast('Not saved: the backlog changed while you were typing. Your text is still in the field; try again.')
      return false
    }
  } catch (err) {
    await host.toast(`Could not save to the backlog: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
  return true
}

async function addToBacklog(host: Host, raw: string, priority: Board['draftPriority']) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return
  if (!(await appendItem(host, stamp => `${priority ? `${PRIORITY_MARK[priority]} ` : ''}${text} (${stamp})`))) return
  await host.update(prev => ({ ...prev, draft: '', draftPriority: '' as const, collapsed: prev.collapsed.filter(k => k !== 'backlog') }))
  await load(host)
  await host.toast(`Saved to the backlog: ${text}`)
}

// Ubica en `text` el ítem de `section` con esa clave, con sus líneas con sangría.
function findItem(text: string, section: SectionKey, key: string) {
  const lines = text.split('\n')
  let current: SectionKey | undefined = section === 'backlog' ? 'backlog' : undefined
  const seen = new Map<string, number>()
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').replace(/\r$/, '')
    const heading = section === 'backlog' ? null : /^##\s+(.*)$/.exec(line)
    if (heading) {
      current = sectionOf(heading[1] ?? '')
      continue
    }
    const start = current === section ? /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line) : null
    if (!start) continue
    let end = i + 1
    let body = start[1] ?? ''
    for (; end < lines.length && /^\s+\S/.test(lines[end] ?? ''); end++) body += ` ${(lines[end] ?? '').trim()}`
    if (itemKey(seen, section, splitItem(body).title) === key) return { lines, start: i, end, body: body.replace(/\s+/g, ' ').trim() }
  }
  return undefined
}

const fileOf = (root: string, section: SectionKey) => `${root}/${section === 'backlog' ? 'BACKLOG' : 'STATUS'}.local.md`
const NEXT_PRIORITY = { none: 'high', high: 'mid', mid: 'low', low: undefined } as const
const priorityOf = (body: string) => splitItem(body).priority
const withoutMark = (body: string) => body.replace(MARK_RE, '')

type Found = NonNullable<ReturnType<typeof findItem>>

// Reescribe las líneas del ítem con `change`: `[]` lo borra; un texto corta la escritura y se
// muestra como aviso. Con `ifVersion`, si un agente tocó el archivo mientras tanto, no escribe.
// `closing` es lo que se cierra en el panel si escribió, antes de releer el archivo.
async function rewriteItem(host: Host, section: SectionKey, key: string, change: (found: Found) => string[] | string, done: string, closing?: (prev: Board) => Board) {
  const path = fileOf((await host.board()).root, section)
  try {
    const [stat, text] = await Promise.all([host.stat(path), host.read(path)])
    const found = findItem(text, section, key)
    if (!found) {
      await host.toast('Could not find that item in the file: it already changed.')
      return
    }
    const lines = change(found)
    if (typeof lines === 'string') {
      await host.toast(lines)
      return
    }
    // Conserva el fin de línea del archivo (\r\n en Windows).
    const eol = (found.lines[found.start] ?? '').endsWith('\r') ? '\r' : ''
    found.lines.splice(found.start, found.end - found.start, ...lines.map(l => `${l}${eol}`))
    if (!(await host.write(path, found.lines.join('\n'), stat.version))) {
      await host.toast('Nothing changed: the file changed in the meantime. Try again.')
      return
    }
    if (closing) await host.update(closing)
    await host.toast(done)
  } catch (err) {
    await host.toast(`Could not update the file: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await load(host)
  }
}

// Un clic en el punto rota la prioridad según la del archivo, no la de la pantalla: sin
// prioridad → alta → media → baja → sin prioridad. Solo toca la marca de la primera línea.
async function cyclePriority(host: Host, item: Item) {
  await rewriteItem(
    host,
    'backlog',
    item.key,
    found => {
      const next = NEXT_PRIORITY[priorityOf(found.body) ?? 'none']
      const first = (found.lines[found.start] ?? '').replace(/\r$/, '')
      const marked = first.replace(/^(\s*(?:[-*]|\d+\.)\s+)(?:\[[!~-]\]\s*)?/, (_, bullet: string) => `${bullet}${next ? `${PRIORITY_MARK[next]} ` : ''}`)
      return [marked, ...found.lines.slice(found.start + 1, found.end).map(l => l.replace(/\r$/, ''))]
    },
    `Priority changed · ${item.title}`,
  )
}

// Abre el campo con el texto del archivo tal cual (markdown incluido), sin la marca de prioridad;
// `editOriginal` guarda ese texto para notar al guardar si un agente lo cambió mientras tanto.
async function startEdit(host: Host, item: Item) {
  const { root } = await host.board()
  const found = findItem(await host.read(fileOf(root, 'backlog')).catch(() => ''), 'backlog', item.key)
  if (!found) {
    await host.toast('Could not find that item in the file: it already changed.')
    return
  }
  const text = withoutMark(found.body)
  await host.update(prev => ({ ...prev, editing: item.key, editDraft: text, editOriginal: text, editRoot: root, confirming: '' }))
  // Sin foco, lo que se tipea va al prompt.
  await host.focus(editFieldKey(await host.board())).catch(() => undefined)
}

const withoutEdit = (prev: Board): Board => ({ ...prev, editing: '', editDraft: '', editOriginal: '', editRoot: '' })

async function saveEdit(host: Host, key: string, raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) {
    await host.toast('The text is empty: use 🗑️ to delete the item.')
    return
  }
  const { editOriginal } = await host.board()
  await rewriteItem(
    host,
    'backlog',
    key,
    found => {
      if (withoutMark(found.body) !== editOriginal) return 'Not saved: an agent changed this item while you edited. Your text is still in the field.'
      // Una marca tipeada en el campo manda; si no, queda la que tiene el archivo al guardar.
      const mark = MARK_RE.test(text) ? '' : (MARK_RE.exec(found.body)?.[0] ?? '')
      return wrapItem(`- ${mark}${text}`).split('\n')
    },
    'Saved the edited item.',
    withoutEdit,
  )
}

// Guarda como ítem nuevo el texto de una edición cuyo ítem ya no está.
async function saveLostEdit(host: Host, raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text || !(await appendItem(host, () => text))) return
  await host.update(withoutEdit)
  await load(host)
  await host.toast('Saved your edit as a new item.')
}

async function discardItem(host: Host, section: SectionKey, item: Item) {
  await rewriteItem(host, section, item.key, () => [], `Discarded: ${item.title}`, prev => (editingKey(prev) === item.key ? withoutEdit(prev) : prev))
  await host.update(prev => ({ ...prev, confirming: '' }))
}

// Manda la idea cruda a la sesión: `agent` la redacta y la anota en BACKLOG.local.md (si el
// proyecto lo tiene); `board` crea el ticket en el tablero del proyecto, donde ya no hay backlog.
// Va como palabras de la persona (`asUser`): es lo que ella tipeó, no texto de un archivo.
async function sendIdea(host: Host, raw: string, priority: Board['draftPriority'], target: 'agent' | 'board', hasBacklog: boolean) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) {
    await host.toast('Type the idea in the field first.')
    return
  }
  const rule = priority ? `Prioridad ${PRIORITY_NAME[priority]}.` : 'Asignale prioridad (High, Medium o Low) según lo que te cuento.'
  const ask =
    target === 'board'
      ? `Tengo esta idea: «${text}». Creá el ticket en el tablero de este proyecto, con título breve y criterios de aceptación. ${rule} Si ya hay uno parecido, avisame en vez de duplicarlo.`
      : hasBacklog
        ? `Tengo esta idea para el backlog: «${text}». Ordenala y redactala breve, y anotala en BACKLOG.local.md con el formato del archivo; ${
            priority ? `empezá el ítem con ${PRIORITY_MARK[priority]}` : 'al comienzo [!] si es alta, [~] si es media, [-] si es baja'
          }. Si encaja en un pendiente que ya está, avisame en vez de duplicarla.`
        : `Tengo esta idea: «${text}». Ordenala y redactala breve, y decime dónde conviene anotarla. ${rule}`
  try {
    await host.submit(ask, true)
    await host.update(prev => ({ ...prev, draft: '', draftPriority: '' as const }))
    await host.toast(target === 'board' ? 'Idea sent to the session for the board.' : 'Idea sent to the session to organize it.')
  } catch {
    await host.toast('Could not send the idea to the session.')
  }
}

// Sin `asUser`: el detalle sale de archivos que editan agentes, no lo tipeó la persona.
async function startItem(host: Host, section: SectionKey, item: Item) {
  const text = `Encaremos este pendiente (${SOURCES[section]}): «${item.title}».${item.detail ? `\n\n${item.detail}` : ''}`
  try {
    await host.submit(text, false)
    await host.toast(`Sent to the session: ${item.title}`)
  } catch {
    await host.toast(`Could not send to the session: ${item.title}`)
  }
}

// Lo que dispara cada control del panel, ya atado al host.
export function boardActions(host: Host) {
  const set = (change: (prev: Board) => Board) => host.update(change)
  return {
    toggleItem: (key: string) =>
      set(prev => ({ ...prev, opened: prev.opened.includes(key) ? prev.opened.filter(k => k !== key) : [...prev.opened, key] })),
    toggleSection: (key: SectionKey) =>
      set(prev => ({
        ...prev,
        collapsed: prev.collapsed.includes(key) ? prev.collapsed.filter(k => k !== key) : [...prev.collapsed, key],
        // Plegar el backlog apaga el brillo del último ítem cambiado.
        touched: key === 'backlog' && !prev.collapsed.includes('backlog') ? '' : prev.touched,
      })),
    openAll: (keys: string[]) => set(prev => ({ ...prev, opened: keys, collapsed: [] })),
    closeAll: () => set(prev => ({ ...prev, opened: [] })),
    askDiscard: (key: string) => set(prev => ({ ...prev, confirming: key })),
    cancelDiscard: () => set(prev => ({ ...prev, confirming: '' })),
    setDraft: (value: string) => set(prev => ({ ...prev, draft: value })),
    toggleDraftPriority: (level: 'high' | 'mid' | 'low') =>
      set(prev => ({ ...prev, draftPriority: prev.draftPriority === level ? ('' as const) : level })),
    setQuery: (value: string) => set(prev => ({ ...prev, query: value })),
    setEditDraft: (value: string) => set(prev => ({ ...prev, editDraft: value })),
    start: (section: SectionKey, item: Item) => startItem(host, section, item),
    cyclePriority: (item: Item) => cyclePriority(host, item),
    startEdit: (item: Item) => startEdit(host, item),
    closeEdit: () => set(withoutEdit),
    saveEdit: (key: string, value: string) => saveEdit(host, key, value),
    saveLostEdit: (value: string) => saveLostEdit(host, value),
    discard: (section: SectionKey, item: Item) => discardItem(host, section, item),
    addToBacklog: (value: string, priority: Board['draftPriority']) => addToBacklog(host, value, priority),
    sendIdea: (value: string, priority: Board['draftPriority'], target: 'agent' | 'board', hasBacklog: boolean) =>
      sendIdea(host, value, priority, target, hasBacklog),
  }
}

export type BoardActions = ReturnType<typeof boardActions>
