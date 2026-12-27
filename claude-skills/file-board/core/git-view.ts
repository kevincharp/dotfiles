// Dibujo de la sección GIT del panel de archivos.
import type { Files, GitView } from '../types'
import { isProtectedBranch } from './git'
import type { GitActions } from './git'
import { CLEAN, iconOf, shownName } from './shared'
import { box, button, input, text } from './tree'
import type { ViewNode } from './tree'

const GIT = '#f0883e'

export function gitSection(f: Files, g: GitView, act: GitActions): ViewNode | false {
  const gitButton = (key: string, emoji: string, label: string, color: string, onPress: () => unknown) =>
    box(
      { key, flexDirection: 'column', flexShrink: 0, borderStyle: 'round', borderColor: color, paddingX: 2, marginRight: 1 },
      button({ key: `${key}-btn`, plain: true, onPress: g.busy ? () => undefined : onPress }, text({ color, bold: true }, g.busy ? '⏳' : emoji, ' ', label)),
    )
  const confirmButton = (key: string, label: string, color: string, onPress: () => unknown) =>
    box(
      { key: `${key}-box`, flexShrink: 0, borderStyle: 'round', borderColor: color, paddingX: 2, marginRight: 1 },
      button({ key, plain: true, onPress }, text({ color, bold: true }, label)),
    )
  const isLocalTarget = g.branches.includes(g.deleteTarget)
  const questions = {
    '': '',
    pull: `Pull (fast-forward only) ${g.confirmBranch}?`,
    push: `Push ${g.confirmBranch}?`,
    delete: isLocalTarget ? `Delete branch ${g.deleteTarget}?` : `Delete ${g.deleteTarget} from origin?`,
    'force-delete': `${g.deleteTarget} has commits that are not in ${g.defaultBranch}. Delete anyway?`,
  }
  const question = questions[g.confirm]
  const onYes = () => {
    if (g.confirm === 'pull') return act.pull()
    if (g.confirm === 'push') return act.push()
    if (g.confirm === 'force-delete' && g.deleteScope) return act.deleteBranch(g.deleteTarget, g.deleteScope, true)
    return act.deleteBranch(g.deleteTarget, 'remote')
  }
  const isFolded = (name: string) => g.folded.includes(name)
  const gitHeading = (name: string, label: string) =>
    box(
      { key: `fold:${name}`, marginTop: 1 },
      button({ key: `fold-btn:${name}`, plain: true, onPress: () => act.toggleFold(name) }, text({ color: GIT, bold: true }, isFolded(name) ? '▸' : '▾', ' ', label)),
    )
  const gitRow = (path: string, isStaged: boolean) =>
    box(
      { key: `${isStaged ? 's' : 'u'}:${path}`, justifyContent: 'space-between', marginLeft: 1 },
      button({ key: `diff:${isStaged ? 's' : 'u'}:${path}`, plain: true, label: `${iconOf(path)} ${shownName(path)}`, onPress: () => act.diff(path, isStaged) }),
      button({
        key: `${isStaged ? 'unstage' : 'stage'}:${path}`,
        plain: true,
        label: isStaged ? '➖' : '➕',
        onPress: () => (isStaged ? act.unstage(path) : act.stage(path)),
      }),
    )
  const deleteButton = (name: string) =>
    !isProtectedBranch(name, f.branch, g.defaultBranch) && button({ key: `delete:${name}`, plain: true, label: ' 🗑️', onPress: () => act.askDelete(name) })

  return (
    f.isRepo &&
    box(
      { flexDirection: 'column', borderStyle: 'round', borderColor: GIT, paddingX: 1, marginBottom: 1 },
      button(
        { key: 'git-toggle', plain: true, onPress: act.toggleOpen },
        text(
          { color: GIT, bold: true },
          `${g.isOpen ? '▾' : '▸'} 🔀 GIT · 🌿 ${f.branch}${f.ahead ? ` ↑${f.ahead}` : ''}${f.behind ? ` ↓${f.behind}` : ''}${g.staged.length + g.unstaged.length ? ` · ${g.staged.length} staged · ${g.unstaged.length} changes` : ''}`,
        ),
      ),
      g.isOpen &&
        box(
          { flexDirection: 'column', marginTop: 1 },
          box(
            { flexDirection: 'column', borderStyle: 'round', borderColor: GIT, paddingX: 1 },
            box(
              {},
              box(
                { marginRight: 1 },
                button({ key: 'git-branch-btn', plain: true, onPress: act.toggleBranches }, text({ color: GIT, bold: true }, g.isBranchesOpen ? '▾' : '▸', ' 🌿 ', f.branch)),
              ),
              text({ dimColor: true }, '| '),
              g.isCreatingBranch
                ? box(
                    { width: 30 },
                    input({
                      key: 'new-branch',
                      autoFocus: true,
                      label: '🌿 ',
                      submitLabel: 'create',
                      value: g.newBranch,
                      onInput: act.typeBranch,
                      onSubmit: act.createBranch,
                    }),
                  )
                : button({ key: 'branch-create-toggle', plain: true, onPress: act.startBranch }, text({ color: CLEAN, bold: true }, '➕ New branch')),
            ),
            g.isBranchesOpen &&
              box(
                { flexDirection: 'column', marginLeft: 3 },
                ...g.branches
                  .filter(name => name !== f.branch)
                  .map(name =>
                    box(
                      { key: `branch:${name}` },
                      button({ key: `switch:${name}`, plain: true, label: `▸ 🌿 ${name}`, onPress: () => act.switchTo(name) }),
                      deleteButton(name),
                    ),
                  ),
                ...g.remoteBranches
                  .filter(name => name !== f.branch && !g.branches.includes(name))
                  .map(name => box({ key: `remote:${name}` }, text({ dimColor: true }, '☁️ ', name), deleteButton(name))),
              ),
          ),
          box(
            { marginTop: 1, flexWrap: 'wrap' },
            gitButton('git-fetch', '🔄', 'Fetch', '#58a6ff', act.fetch),
            gitButton('git-pull', '⬇️', 'Pull', '#3fb950', act.askPull),
            gitButton('git-push', '⬆️', 'Push', '#a371f7', act.askPush),
          ),
          g.confirm &&
            box(
              { flexDirection: 'column', borderStyle: 'round', borderColor: '#e3b341', paddingX: 1, marginTop: 1 },
              text({ color: '#e3b341', bold: true }, '⚠️ ', question),
              box(
                { flexWrap: 'wrap' },
                ...(g.confirm === 'delete' && isLocalTarget
                  ? [
                      confirmButton('git-delete-local', '🌿 Local', CLEAN, () => act.deleteBranch(g.deleteTarget, 'local')),
                      g.remoteBranches.includes(g.deleteTarget) &&
                        confirmButton('git-delete-both', '☁️ Local + remote', CLEAN, () => act.deleteBranch(g.deleteTarget, 'both')),
                    ]
                  : [confirmButton('git-yes', '✅ Yes', CLEAN, onYes)]),
                confirmButton('git-no', '⛔ No', '#f85149', act.cancel),
              ),
            ),
          gitHeading('stage', `✅ STAGED · ${g.staged.length}`),
          ...(isFolded('stage') ? [] : g.staged.length === 0 ? [text({ dimColor: true }, 'Nothing staged to commit.')] : g.staged.map(p => gitRow(p, true))),
          g.staged.length > 0 &&
            box(
              { flexDirection: 'column', marginTop: 1 },
              box(
                { borderStyle: 'round', borderDimColor: true, paddingX: 1 },
                input({
                  key: 'commit-message',
                  placeholder: '✍️ Commit message (type(scope): description)',
                  value: g.message,
                  onInput: act.typeMessage,
                  onSubmit: act.commit,
                }),
              ),
              box({}, gitButton('git-commit', '✅', 'Commit', CLEAN, act.commit)),
            ),
          gitHeading('changes', `✏️ CHANGES · ${g.unstaged.length}`),
          ...(isFolded('changes') ? [] : g.unstaged.length === 0 ? [text({ dimColor: true }, 'No changes.')] : g.unstaged.map(p => gitRow(p, false))),
          g.diffFor &&
            box(
              { flexDirection: 'column', borderStyle: 'round', borderDimColor: true, paddingX: 1, marginTop: 1 },
              ...g.diff.split('\n').map((l, i) =>
                text(
                  { key: String(i), wrap: 'truncate-end', color: l.startsWith('+') ? CLEAN : l.startsWith('-') ? '#f85149' : undefined, dimColor: l.startsWith('@@') },
                  l,
                ),
              ),
            ),
          gitHeading('log', `🕘 LATEST COMMITS · ${g.log.length}`),
          ...(isFolded('log')
            ? []
            : g.log.map(c => text({ key: c.hash, wrap: 'truncate-end' }, text({ dimColor: true }, c.hash, ' '), c.subject, text({ dimColor: true }, ' · ', c.when)))),
        ),
    )
  )
}
