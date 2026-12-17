import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Item, SectionKey, Tick } from '../types'

const PANE = 'status-board'
const POLL_MS = 2000
const MAX_TITLE = 90

const ORDER: SectionKey[] = ['now', 'you', 'next', 'backlog']
const SECTIONS: Record<SectionKey, { label: string; hint: string; color: string }> = {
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
const SHIMMER_TICK_MS = 100
const TOUCHED_MS = 10_000
// Los glifos del spinner de Claude, de ida y vuelta.
const SPINNER = ['·', '✢', '✳', '∗', '✻', '✽', '✻', '∗', '✳', '✢']
const RANK = { high: 0, mid: 1, low: 2, none: 3 }
const KPI_LABEL: Record<SectionKey, string> = { now: 'in progress', you: 'your turn', next: 'next', backlog: 'backlog' }
const CODE = '#f778ba'
const ACTIONS = '#f85149'

const tick = atom({ plugin: 'status-board', key: 'tick' } as const, { now: 0 } as Tick, { shape: 'tick-1' })

// Mezcla dos colores #rrggbb; k=0 da el primero, k=1 el segundo.
function mixHex(from: string, to: string, k: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2]
    .map(i => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * k).toString(16).padStart(2, '0'))
    .join('')}`
}

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const board = atom(
  { plugin: 'status-board', key: 'board' } as const,
  {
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
    touched: '',
    touchedAt: 0,
  } as Board,
  { shape: 'board-10' },
)

// Lo que muestra el buscador: el texto buscado en el título o el detalle.
const matches = (item: Item, query: string) => `${item.title}\n${item.detail}`.toLowerCase().includes(query.trim().toLowerCase())

const toPosix = (p: string) => p.replace(/\\/g, '/')
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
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
const PRIORITY_DOT = { high: '🔴', mid: '🟡', low: '🟢' } as const
const PRIORITY_NAME = { high: 'alta', mid: 'media', low: 'baja' } as const
const PRIORITY_LABEL = { high: 'High', mid: 'Medium', low: 'Low' } as const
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

async function load($: EngineInterface) {
  const cur = await read($, board)
  const root = toPosix(await $.session.root().catch(() => cur.root))
  const readFile = (name: string) => $.fs.read(`${root}/${name}`).catch(() => undefined)
  const [status, backlog] = await Promise.all([readFile('STATUS.local.md'), readFile('BACKLOG.local.md')])
  const parsed = parseStatus(status ?? '')
  const head = await $.process.run(['git', '-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => undefined)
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
  const touchedAt = changed ? await $.clock.now() : 0
  await update($, board, prev => ({ ...prev, ...next, ...(changed ? { touched: changed.key, touchedAt } : {}) }))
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

// Agrega la idea al final de BACKLOG.local.md; con `ifVersion`, si un agente lo tocó
// mientras tanto, no escribe nada (responde `isSet: false`) y el borrador se conserva.
async function addToBacklog($: EngineInterface, raw: string, priority: Board['draftPriority']) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return
  const path = `${(await read($, board)).root}/BACKLOG.local.md`
  try {
    const stat = await $.fs.stat(path)
    const current = await $.fs.read(path)
    const day = new Date(await $.clock.now())
    const stamp = `${String(day.getDate()).padStart(2, '0')}/${String(day.getMonth() + 1).padStart(2, '0')}`
    const body = current.endsWith('\n') ? current : `${current}\n`
    const result = await $.fs.write(path, `${body}${wrapItem(`- ${priority ? `${PRIORITY_MARK[priority]} ` : ''}${text} (${stamp})`)}\n`, {
      ifVersion: stat.version ?? 0,
    })
    if (result?.isSet === false) {
      await $.ui.toast('Not saved: the backlog changed while you were typing. Your idea is still in the field; try again.')
      return
    }
  } catch (err) {
    await $.ui.toast(`Could not save to the backlog: ${err instanceof Error ? err.message : String(err)}`)
    return
  }
  await update($, board, prev => ({ ...prev, draft: '', draftPriority: '' as const, collapsed: prev.collapsed.filter(k => k !== 'backlog') }))
  await load($)
  await $.ui.toast(`Saved to the backlog: ${text}`)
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
async function rewriteItem($: EngineInterface, section: SectionKey, key: string, change: (found: Found) => string[] | string, done: string) {
  const path = fileOf((await read($, board)).root, section)
  try {
    const [stat, text] = await Promise.all([$.fs.stat(path), $.fs.read(path)])
    const found = findItem(text, section, key)
    if (!found) {
      await $.ui.toast('Could not find that item in the file: it already changed.')
      return false
    }
    const lines = change(found)
    if (typeof lines === 'string') {
      await $.ui.toast(lines)
      return false
    }
    // Conserva el fin de línea del archivo (\r\n en Windows).
    const eol = (found.lines[found.start] ?? '').endsWith('\r') ? '\r' : ''
    found.lines.splice(found.start, found.end - found.start, ...lines.map(l => `${l}${eol}`))
    const result = await $.fs.write(path, found.lines.join('\n'), { ifVersion: stat.version ?? 0 })
    if (result?.isSet === false) {
      await $.ui.toast('Nothing changed: the file changed in the meantime. Try again.')
      return false
    }
    await $.ui.toast(done)
    return true
  } catch (err) {
    await $.ui.toast(`Could not update the file: ${err instanceof Error ? err.message : String(err)}`)
    return false
  } finally {
    await load($)
  }
}

// Un clic en el punto rota la prioridad según la del archivo, no la de la pantalla: sin
// prioridad → alta → media → baja → sin prioridad. Solo toca la marca de la primera línea.
async function cyclePriority($: EngineInterface, item: Item) {
  await rewriteItem(
    $,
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
async function startEdit($: EngineInterface, item: Item) {
  const found = findItem(await $.fs.read(fileOf((await read($, board)).root, 'backlog')).catch(() => ''), 'backlog', item.key)
  if (!found) {
    await $.ui.toast('Could not find that item in the file: it already changed.')
    return
  }
  const text = withoutMark(found.body)
  await update($, board, prev => ({ ...prev, editing: item.key, editDraft: text, editOriginal: text, confirming: '' }))
}

function closeEdit($: EngineInterface) {
  return update($, board, prev => ({ ...prev, editing: '', editDraft: '', editOriginal: '' }))
}

async function saveEdit($: EngineInterface, key: string, raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) {
    await $.ui.toast('The text is empty: use 🗑️ to delete the item.')
    return
  }
  const { editOriginal } = await read($, board)
  const isSaved = await rewriteItem(
    $,
    'backlog',
    key,
    found => {
      if (withoutMark(found.body) !== editOriginal) return 'Not saved: an agent changed this item while you edited. Your text is still in the field.'
      // Una marca tipeada en el campo manda; si no, queda la que tiene el archivo al guardar.
      const mark = MARK_RE.test(text) ? '' : (MARK_RE.exec(found.body)?.[0] ?? '')
      return wrapItem(`- ${mark}${text}`).split('\n')
    },
    'Saved the edited item.',
  )
  if (isSaved) await closeEdit($)
}

async function discardItem($: EngineInterface, section: SectionKey, item: Item) {
  await rewriteItem($, section, item.key, () => [], `Discarded: ${item.title}`)
  await update($, board, prev => ({ ...prev, confirming: '' }))
}

// Manda la idea cruda a la sesión: `agent` la redacta y la anota en BACKLOG.local.md (si el
// proyecto lo tiene); `board` crea el ticket en el tablero del proyecto, donde ya no hay backlog.
// Va como palabras de la persona (`asUser`): es lo que ella tipeó, no texto de un archivo.
async function sendIdea(
  $: EngineInterface,
  raw: string,
  priority: Board['draftPriority'],
  target: 'agent' | 'board',
  hasBacklog: boolean,
) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) {
    await $.ui.toast('Type the idea in the field first.')
    return
  }
  const rule = priority
    ? `Prioridad ${PRIORITY_NAME[priority]}.`
    : 'Asignale prioridad (alta, media o baja) según lo que te cuento.'
  const ask =
    target === 'board'
      ? `Tengo esta idea: «${text}». Creá el ticket en el tablero de este proyecto, con título breve y criterios de aceptación. ${rule} Si ya hay uno parecido, avisame en vez de duplicarlo.`
      : hasBacklog
        ? `Tengo esta idea para el backlog: «${text}». Ordenala y redactala breve, y anotala en BACKLOG.local.md con el formato del archivo; ${
            priority
              ? `empezá el ítem con ${PRIORITY_MARK[priority]}`
              : 'al comienzo [!] si es alta, [~] si es media, [-] si es baja'
          }. Si encaja en un pendiente que ya está, avisame en vez de duplicarla.`
        : `Tengo esta idea: «${text}». Ordenala y redactala breve, y decime dónde conviene anotarla. ${rule}`
  try {
    await $.prompt.submit({ text: ask, asUser: true })
    await update($, board, prev => ({ ...prev, draft: '', draftPriority: '' as const }))
    await $.ui.toast(target === 'board' ? 'Idea sent to the session for the board.' : 'Idea sent to the session to organize it.')
  } catch {
    await $.ui.toast('Could not send the idea to the session.')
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
      await load($)
      // Con el panel cerrado no lee nada: el archivo se vuelve a leer solo mientras se mira.
      // El brillo de lo que está en curso y del último ítem cambiado: solo escribe con el panel
      // abierto; el del ítem cambiado se apaga solo a los 10 s.
      let isTicking = false
      $.clock.every(SHIMMER_TICK_MS, () => {
        if (isTicking) return
        isTicking = true
        void (async () => {
          const [b, now] = await Promise.all([read($, board), $.clock.now()])
          if (b.touched && now - b.touchedAt >= TOUCHED_MS) {
            await update($, board, prev => ({ ...prev, touched: '' }))
            return
          }
          const touched = b.items.backlog.find(i => i.key === b.touched)
          const isTouchedShown = touched !== undefined && (b.query.trim() ? matches(touched, b.query) : !b.collapsed.includes('backlog'))
          if ((b.items.now.length > 0 || isTouchedShown) && (await isPaneOpen($))) await update($, tick, () => ({ now }))
        })().finally(() => {
          isTicking = false
        })
      })
      let isLoading = false
      $.clock.every(POLL_MS, () => {
        if (isLoading) return
        isLoading = true
        void (async () => {
          if (await isPaneOpen($)) await load($)
        })().finally(() => {
          isLoading = false
        })
      })
    }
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
    const b = await read($, board)
    const t = await read($, tick)

    // Una franja clara que cruza el título de lo que está en curso y del último ítem cambiado.
    const shimmer = (text: string, color: string, now: number) => {
      const pos = (Math.floor(now / 50) % (text.length + 12)) - 6
      return [...text].map((ch, i) => (
        <Text key={String(i)} color={mixHex(color, '#ffffff', Math.max(0, 1 - Math.abs(i - pos) / 4))} bold>
          {ch}
        </Text>
      ))
    }

    // `código` y **negrita** del markdown, con color.
    const inline = (text: string) =>
      text
        .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
        .filter(Boolean)
        .map((part, i) =>
          part.startsWith('`') ? (
            <Text key={String(i)} color={CODE}>
              {part.slice(1, -1)}
            </Text>
          ) : part.startsWith('**') ? (
            <Text key={String(i)} bold>
              {part.slice(2, -2)}
            </Text>
          ) : (
            <Text key={String(i)}>{part}</Text>
          ),
        )

    const toggleItem = (key: string) =>
      update($, board, prev => ({
        ...prev,
        opened: prev.opened.includes(key) ? prev.opened.filter(k => k !== key) : [...prev.opened, key],
      }))

    // Sin `asUser`: el detalle sale de archivos que editan agentes, no lo tipeó la persona.
    const start = async (section: SectionKey, item: Item) => {
      const text = `Encaremos este pendiente (${SOURCES[section]}): «${item.title}».${item.detail ? `\n\n${item.detail}` : ''}`
      try {
        await $.prompt.submit({ text })
        await $.ui.toast(`Sent to the session: ${item.title}`)
      } catch {
        await $.ui.toast(`Could not send to the session: ${item.title}`)
      }
    }

    const itemRow = (section: SectionKey, item: Item, i: number) => {
      const isNow = section === 'now'
      const isBacklog = section === 'backlog'
      const isOpen = isNow || b.opened.includes(item.key)
      const isTouched = isBacklog && item.key === b.touched
      const touchedTitle = isTouched && <Text wrap="truncate-end">{shimmer(item.title, SECTIONS.backlog.color, t.now)}</Text>
      const mark = section === 'now' ? SPINNER[Math.floor(t.now / 120) % SPINNER.length]! : section === 'you' ? '☐' : section === 'next' ? `${item.num ?? i + 1}.` : '○'
      return (
        <Box key={item.key} flexDirection="column">
          <Box justifyContent="space-between">
            <Box flexShrink={1}>
              <Box flexShrink={0} marginRight={1}>
                <Text color={SECTIONS[section].color} bold>
                  {mark}
                </Text>
              </Box>
              {(isBacklog || item.priority) && (
                <Box flexShrink={0} marginRight={1}>
                  {isBacklog ? (
                    <Button key={`prio:${item.key}`} plain label={item.priority ? PRIORITY_DOT[item.priority] : '⚪'} onPress={() => cyclePriority($, item)} />
                  ) : (
                    <Text>{PRIORITY_DOT[item.priority!]}</Text>
                  )}
                </Box>
              )}
              {isNow ? (
                <Text wrap="truncate-end">{shimmer(item.title, SECTIONS.now.color, t.now)}</Text>
              ) : isTouched ? (
                item.detail ? (
                  <Button key={`item:${item.key}`} plain onPress={() => toggleItem(item.key)}>
                    {touchedTitle}
                  </Button>
                ) : (
                  touchedTitle
                )
              ) : item.detail ? (
                <Button key={`item:${item.key}`} plain label={item.title} onPress={() => toggleItem(item.key)} />
              ) : (
                <Text>{item.title}</Text>
              )}
            </Box>
            <Box flexShrink={0} marginLeft={1}>
              {b.confirming === item.key ? (
                <Box>
                  <Text color="#f85149">Delete? </Text>
                  <Button key={`del-yes:${item.key}`} plain label="✅ Yes" onPress={() => discardItem($, section, item)} />
                  <Text> </Text>
                  <Button
                    key={`del-no:${item.key}`}
                    plain
                    label="⛔ No"
                    onPress={() => update($, board, prev => ({ ...prev, confirming: '' }))}
                  />
                </Box>
              ) : (
                <Box>
                  {section !== 'you' && <Button key={`go:${item.key}`} plain label="🚀" onPress={() => start(section, item)} />}
                  {section !== 'you' && <Text> </Text>}
                  {isBacklog && <Button key={`edit:${item.key}`} plain label="✏️" onPress={() => startEdit($, item)} />}
                  {isBacklog && <Text> </Text>}
                  <Button
                    key={`del:${item.key}`}
                    plain
                    label="🗑️"
                    onPress={() => update($, board, prev => ({ ...prev, confirming: item.key }))}
                  />
                </Box>
              )}
            </Box>
          </Box>
          {item.detail && isOpen && b.editing !== item.key && (
            <Box paddingLeft={3}>
              <Text>{inline(item.detail)}</Text>
            </Box>
          )}
          {b.editing === item.key && (
            <Box flexDirection="column" paddingLeft={3}>
              <Box width={Math.max(20, (e.props.bodyColumns || 60) - 10)} borderStyle="round" borderColor={SECTIONS.backlog.color} paddingX={1}>
                <Input
                  key="edit-item"
                  rows={3}
                  autoFocus
                  submitLabel="save"
                  value={b.editDraft}
                  onInput={value => update($, board, prev => ({ ...prev, editDraft: value }))}
                  onSubmit={value => saveEdit($, item.key, value)}
                />
              </Box>
              <Box>
                <Text dimColor>Enter saves · </Text>
                <Button key="edit-cancel" plain label="⛔ Cancel" onPress={() => closeEdit($)} />
              </Box>
            </Box>
          )}
        </Box>
      )
    }

    const section = (key: SectionKey) => {
      const meta = SECTIONS[key]
      const needle = b.query.trim().toLowerCase()
      const list = needle ? b.items[key].filter(i => matches(i, needle)) : b.items[key]
      if (needle && list.length === 0) return null
      const isFolded = !needle && b.collapsed.includes(key)
      return (
        <Box key={key} flexDirection="column" marginBottom={1}>
          <Button
            key={`toggle:${key}`}
            plain
            onPress={() =>
              update($, board, prev => ({
                ...prev,
                collapsed: prev.collapsed.includes(key) ? prev.collapsed.filter(k => k !== key) : [...prev.collapsed, key],
                // Plegar el backlog apaga el brillo del último ítem cambiado.
                touched: key === 'backlog' && !prev.collapsed.includes('backlog') ? '' : prev.touched,
              }))
            }
          >
            <Text color={meta.color} bold>
              {`${isFolded ? '▸' : '▾'} ${meta.label} · ${list.length}`}
            </Text>
          </Button>
          <Text color={meta.color} dimColor>
            {meta.hint}
          </Text>
          <Text color={meta.color} wrap="truncate-end">
            {'─'.repeat(200)}
          </Text>
          {!isFolded &&
            (list.length === 0 ? <Text dimColor>Nothing here.</Text> : list.map((item, i) => itemRow(key, item, i)))}
        </Box>
      )
    }

    if (!b.hasStatus && !b.hasBacklog) {
      return (
        <Box paddingLeft={1}>
          <Text dimColor>This project has no STATUS.local.md or BACKLOG.local.md.</Text>
        </Box>
      )
    }

    const withDetail = ORDER.flatMap(k => b.items[k]).filter(i => i.detail)
    const count = (k: SectionKey) => b.items[k].length
    return (
      <Box flexDirection="column" paddingLeft={1} paddingRight={2}>
        <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginBottom={1}>
          <Text bold>
            STATUS
            <Text dimColor> | </Text>📁 {baseOf(b.root)}
            {b.branch && (
              <Text color="#8b949e">
                <Text dimColor> | </Text>🌿 {b.branch}
              </Text>
            )}
          </Text>
          <Box>
            {ORDER.map(k => (
              <Box key={`kpi:${k}`} flexDirection="column" borderStyle="round" borderColor={SECTIONS[k].color} paddingX={1} marginRight={1}>
                <Text color={SECTIONS[k].color} bold>
                  {SECTIONS[k].label.split(' ')[0]} {count(k)}
                </Text>
                <Text color={SECTIONS[k].color} dimColor>
                  {KPI_LABEL[k]}
                </Text>
              </Box>
            ))}
          </Box>
          <Text dimColor>Tap a title to see the details.</Text>
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor={SECTIONS.backlog.color} paddingX={1} marginBottom={1}>
          <Text color={SECTIONS.backlog.color} bold>
            📥 NEW IDEA
          </Text>
          <Text dimColor>
            {b.hasBacklog
              ? 'Pick a priority and type it. Enter saves it to the backlog as is.'
              : 'Pick a priority and type it. Enter sends it to the project board.'}
          </Text>
          <Box>
            {(['high', 'mid', 'low'] as const).map(level => (
              <Button
                key={`priority:${level}`}
                label={`${b.draftPriority === level ? '●' : '○'} ${PRIORITY_DOT[level]} ${PRIORITY_LABEL[level]}`}
                onPress={() => update($, board, prev => ({ ...prev, draftPriority: prev.draftPriority === level ? ('' as const) : level }))}
              />
            ))}
          </Box>
          {/* Con ancho en celdas el campo parte las líneas al escribir; sin él corta con … */}
          <Box width={Math.max(20, (e.props.bodyColumns || 60) - 7)} borderStyle="round" borderDimColor paddingX={1}>
            <Input
              key="new-backlog"
              placeholder="＋ Type the idea"
              submitLabel=""
              value={b.draft}
              onInput={value => update($, board, prev => ({ ...prev, draft: value }))}
              onSubmit={value =>
                b.hasBacklog ? addToBacklog($, value, b.draftPriority) : sendIdea($, value, b.draftPriority, 'board', false)
              }
            />
          </Box>
          <Box>
            <Button
              key="send-agent"
              label="🤖 Send to agent"
              onPress={() => sendIdea($, b.draft, b.draftPriority, 'agent', b.hasBacklog)}
            />
            <Button
              key="send-board"
              label="📋 Send to board"
              onPress={() => sendIdea($, b.draft, b.draftPriority, 'board', b.hasBacklog)}
            />
          </Box>
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor={ACTIONS} paddingX={1} marginBottom={1}>
          <Text color={ACTIONS} bold>
            🔧 ACTIONS
          </Text>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <Input
              key="search"
              placeholder="🔎 Search tasks or ideas"
              value={b.query}
              onInput={value => update($, board, prev => ({ ...prev, query: value }))}
              onSubmit={() => undefined}
            />
          </Box>
          <Box>
            {b.opened.length > 0 ? (
              <Button key="close-all" label="Collapse all" onPress={() => update($, board, prev => ({ ...prev, opened: [] }))} />
            ) : (
              <Button
                key="open-all"
                label="Open all"
                onPress={() => update($, board, prev => ({ ...prev, opened: withDetail.map(i => i.key), collapsed: [] }))}
              />
            )}
          </Box>
        </Box>
        {ORDER.map(section)}
        <Text dimColor>
          STATUS {b.statusDate || 'n/a'} · backlog {b.backlogDate || 'n/a'}
        </Text>
      </Box>
    )
  })
}
