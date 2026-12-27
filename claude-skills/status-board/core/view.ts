// Dibujo del panel de pendientes como árbol neutro: un cambio visual se hace acá y se ve en
// Claude Code y en opencode.
import type { Board, Item, SectionKey } from '../types'
import { ORDER, PRIORITY_DOT, SECTIONS, editFieldKey, editingKey, isEditLost, matches } from './board'
import type { BoardActions } from './board'
import { box, button, input, text } from './tree'
import type { ViewNode } from './tree'

// Los glifos del spinner de Claude, de ida y vuelta.
const SPINNER = ['·', '✢', '✳', '∗', '✻', '✽', '✻', '∗', '✳', '✢']
const KPI_LABEL: Record<SectionKey, string> = { now: 'in progress', you: 'your turn', next: 'next', backlog: 'backlog' }
const PRIORITY_LABEL = { high: 'High', mid: 'Medium', low: 'Low' } as const
const CODE = '#f778ba'
const ACTIONS = '#f85149'

const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)

// Mezcla dos colores #rrggbb; k=0 da el primero, k=1 el segundo.
function mixHex(from: string, to: string, k: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2]
    .map(i => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * k).toString(16).padStart(2, '0'))
    .join('')}`
}

// Una franja clara que cruza el título de lo que está en curso y del último ítem cambiado.
function shimmer(title: string, color: string, now: number) {
  const pos = (Math.floor(now / 50) % (title.length + 12)) - 6
  return [...title].map((ch, i) => text({ key: String(i), color: mixHex(color, '#ffffff', Math.max(0, 1 - Math.abs(i - pos) / 4)), bold: true }, ch))
}

// `código` y **negrita** del markdown, con color.
const inline = (detail: string) =>
  detail
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part, i) =>
      part.startsWith('`')
        ? text({ key: String(i), color: CODE }, part.slice(1, -1))
        : part.startsWith('**')
          ? text({ key: String(i), bold: true }, part.slice(2, -2))
          : text({ key: String(i) }, part),
    )

export function view(b: Board, act: BoardActions, { now, columns }: { now: number; columns: number }): ViewNode {
  const editField = (hint: string, onSubmit: (value: string) => unknown) => [
    box(
      { width: Math.max(20, columns - 10), borderStyle: 'round', borderColor: SECTIONS.backlog.color, paddingX: 1 },
      input({
        key: editFieldKey(b),
        rows: 3,
        submitLabel: 'save',
        value: b.editDraft,
        onInput: value => act.setEditDraft(value),
        onSubmit,
      }),
    ),
    box({}, text({ dimColor: true }, `${hint} · `), button({ key: 'edit-cancel', plain: true, label: '⛔ Cancel', onPress: () => act.closeEdit() })),
  ]

  const itemRow = (section: SectionKey, item: Item, i: number) => {
    const isNow = section === 'now'
    const isBacklog = section === 'backlog'
    const isOpen = isNow || b.opened.includes(item.key)
    const isTouched = isBacklog && item.key === b.touched
    const touchedTitle = isTouched && text({ wrap: 'truncate-end' }, ...shimmer(item.title, SECTIONS.backlog.color, now))
    const mark = isNow ? SPINNER[Math.floor(now / 120) % SPINNER.length]! : section === 'you' ? '☐' : section === 'next' ? `${item.num ?? i + 1}.` : '○'
    return box(
      { key: item.key, flexDirection: 'column' },
      box(
        { justifyContent: 'space-between' },
        box(
          { flexShrink: 1 },
          box({ flexShrink: 0, marginRight: 1 }, text({ color: SECTIONS[section].color, bold: true }, mark)),
          (isBacklog || item.priority) &&
            box(
              { flexShrink: 0, marginRight: 1 },
              isBacklog
                ? button({ key: `prio:${item.key}`, plain: true, label: item.priority ? PRIORITY_DOT[item.priority] : '⚪', onPress: () => act.cyclePriority(item) })
                : text({}, PRIORITY_DOT[item.priority!]),
            ),
          isNow
            ? text({ wrap: 'truncate-end' }, ...shimmer(item.title, SECTIONS.now.color, now))
            : isTouched
              ? item.detail
                ? button({ key: `item:${item.key}`, plain: true, onPress: () => act.toggleItem(item.key) }, touchedTitle)
                : touchedTitle
              : item.detail
                ? button({ key: `item:${item.key}`, plain: true, label: item.title, onPress: () => act.toggleItem(item.key) })
                : text({}, item.title),
        ),
        box(
          { flexShrink: 0, marginLeft: 1 },
          b.confirming === item.key
            ? box(
                {},
                text({ color: '#f85149' }, 'Delete? '),
                button({ key: `del-yes:${item.key}`, plain: true, label: '✅ Yes', onPress: () => act.discard(section, item) }),
                text({}, ' '),
                button({ key: `del-no:${item.key}`, plain: true, label: '⛔ No', onPress: () => act.cancelDiscard() }),
              )
            : box(
                {},
                section !== 'you' && button({ key: `go:${item.key}`, plain: true, label: '🚀', onPress: () => act.start(section, item) }),
                section !== 'you' && text({}, ' '),
                isBacklog && button({ key: `edit:${item.key}`, plain: true, label: '✏️', onPress: () => act.startEdit(item) }),
                isBacklog && text({}, ' '),
                button({ key: `del:${item.key}`, plain: true, label: '🗑️', onPress: () => act.askDiscard(item.key) }),
              ),
        ),
      ),
      item.detail && isOpen && editingKey(b) !== item.key && box({ paddingLeft: 3 }, text({}, ...inline(item.detail))),
      editingKey(b) === item.key &&
        box({ flexDirection: 'column', paddingLeft: 3 }, ...editField('Enter saves', value => act.saveEdit(item.key, value))),
    )
  }

  // El campo sigue a la vista aunque su ítem ya no esté.
  const lostEditRow = () =>
    box(
      { key: 'lost-edit', flexDirection: 'column' },
      text({ color: SECTIONS.backlog.color, bold: true }, '✏️ YOUR EDIT'),
      text({ dimColor: true }, 'The item was renamed or deleted while you were editing it.'),
      box({ flexDirection: 'column', paddingLeft: 3 }, ...editField('Enter saves as new', value => act.saveLostEdit(value))),
    )

  const section = (key: SectionKey) => {
    const meta = SECTIONS[key]
    const needle = b.query.trim().toLowerCase()
    const list = needle ? b.items[key].filter(i => matches(i, needle)) : b.items[key]
    const hasLostEdit = key === 'backlog' && isEditLost(b)
    if (needle && list.length === 0 && !hasLostEdit) return null
    const isFolded = !needle && b.collapsed.includes(key)
    return box(
      { key, flexDirection: 'column', marginBottom: 1 },
      button(
        { key: `toggle:${key}`, plain: true, onPress: () => act.toggleSection(key) },
        text({ color: meta.color, bold: true }, `${isFolded ? '▸' : '▾'} ${meta.label} · ${list.length}`),
      ),
      text({ color: meta.color, dimColor: true }, meta.hint),
      text({ color: meta.color, wrap: 'truncate-end' }, '─'.repeat(200)),
      !isFolded && hasLostEdit && lostEditRow(),
      ...(isFolded ? [] : list.length === 0 ? [text({ dimColor: true }, 'Nothing here.')] : list.map((item, i) => itemRow(key, item, i))),
    )
  }

  if (!b.hasStatus && !b.hasBacklog) {
    return box({ paddingLeft: 1 }, text({ dimColor: true }, 'This project has no STATUS.local.md or BACKLOG.local.md.'))
  }

  const withDetail = ORDER.flatMap(k => b.items[k]).filter(i => i.detail)
  return box(
    { flexDirection: 'column', paddingLeft: 1, paddingRight: 2 },
    box(
      { flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, marginBottom: 1 },
      text(
        { bold: true },
        'STATUS',
        text({ dimColor: true }, ' | '),
        `📁 ${baseOf(b.root)}`,
        b.branch && text({ color: '#8b949e' }, text({ dimColor: true }, ' | '), `🌿 ${b.branch}`),
      ),
      box(
        { flexWrap: 'wrap' },
        ...ORDER.map(k =>
          box(
            { key: `kpi:${k}`, flexDirection: 'column', flexShrink: 0, borderStyle: 'round', borderColor: SECTIONS[k].color, paddingX: 1, marginRight: 1 },
            text({ color: SECTIONS[k].color, bold: true }, `${SECTIONS[k].label.split(' ')[0]} ${b.items[k].length}`),
            text({ color: SECTIONS[k].color, dimColor: true }, KPI_LABEL[k]),
          ),
        ),
      ),
      text({ dimColor: true }, 'Tap a title to see the details.'),
    ),
    box(
      { flexDirection: 'column', borderStyle: 'round', borderColor: SECTIONS.backlog.color, paddingX: 1, marginBottom: 1 },
      text({ color: SECTIONS.backlog.color, bold: true }, '📥 NEW IDEA'),
      text(
        { dimColor: true },
        b.hasBacklog
          ? 'Pick a priority and type it. Enter saves it to the backlog as is.'
          : 'Pick a priority and type it. Enter sends it to the project board.',
      ),
      box(
        { flexWrap: 'wrap' },
        ...(['high', 'mid', 'low'] as const).map(level =>
          button({
            key: `priority:${level}`,
            label: `${b.draftPriority === level ? '●' : '○'} ${PRIORITY_DOT[level]} ${PRIORITY_LABEL[level]}`,
            onPress: () => act.toggleDraftPriority(level),
          }),
        ),
      ),
      // Con ancho en celdas el campo parte las líneas al escribir; sin él corta con …
      box(
        { width: Math.max(20, columns - 7), borderStyle: 'round', borderDimColor: true, paddingX: 1 },
        input({
          key: 'new-backlog',
          placeholder: '＋ Type the idea',
          submitLabel: '',
          value: b.draft,
          onInput: value => act.setDraft(value),
          onSubmit: value => (b.hasBacklog ? act.addToBacklog(value, b.draftPriority) : act.sendIdea(value, b.draftPriority, 'board', false)),
        }),
      ),
      box(
        { flexWrap: 'wrap' },
        button({ key: 'send-agent', label: '🤖 Send to agent', onPress: () => act.sendIdea(b.draft, b.draftPriority, 'agent', b.hasBacklog) }),
        button({ key: 'send-board', label: '📋 Send to board', onPress: () => act.sendIdea(b.draft, b.draftPriority, 'board', b.hasBacklog) }),
      ),
    ),
    box(
      { flexDirection: 'column', borderStyle: 'round', borderColor: ACTIONS, paddingX: 1, marginBottom: 1 },
      text({ color: ACTIONS, bold: true }, '🔧 ACTIONS'),
      box(
        { borderStyle: 'round', borderDimColor: true, paddingX: 1 },
        input({ key: 'search', placeholder: '🔎 Search tasks or ideas', value: b.query, onInput: value => act.setQuery(value), onSubmit: () => undefined }),
      ),
      box(
        {},
        b.opened.length > 0
          ? button({ key: 'close-all', label: 'Collapse all', onPress: () => act.closeAll() })
          : button({ key: 'open-all', label: 'Open all', onPress: () => act.openAll(withDetail.map(i => i.key)) }),
      ),
    ),
    ...ORDER.map(section),
    text({ dimColor: true }, `STATUS ${b.statusDate || 'n/a'} · backlog ${b.backlogDate || 'n/a'}`),
  )
}
