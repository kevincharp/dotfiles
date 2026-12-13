import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Files, GitView } from '../types'
import { CLEAN, FILES_INITIAL, FILES_SHAPE, PANE, iconOf, isDirtyIn, plain } from './shared'

// Sección GIT del panel: estado, acciones y su dibujo.

const files = atom({ plugin: 'file-board', key: 'files' } as const, FILES_INITIAL, { shape: FILES_SHAPE })
const git = atom(
  { plugin: 'file-board', key: 'git' } as const,
  { isOpen: false, staged: [], unstaged: [], log: [], branches: [], isBranchesOpen: false, folded: ['log'], busy: '', message: '', newBranch: '', isCreatingBranch: false, confirm: '', diffFor: '', diff: '' } as GitView,
  { shape: 'git-6' },
)
const GIT = '#f0883e'
// Sin pedir nada por la terminal: si falta una clave o una contraseña, falla en vez de colgarse.
const GIT_NET_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }
const MAX_DIFF_LINES = 40
// Con el panel abierto, trae las ramas remotas cada tanto para que ↓N vea lo que se pushea desde otra PC.
const AUTO_FETCH_MS = 60_000
// Con el panel abierto relee `git status` seguido, para ver también lo que se edita fuera de Claude.
const STATUS_POLL_MS = 3_000
const LOG_POLL_MS = 15_000

export async function refreshGit($: EngineInterface) {
  const f = await read($, files)
  if (!f.root) return
  // quotePath=false: sin eso git escapa las tildes (`t\303\251cnicas.md`).
  const st = await $.process.run(['git', '--no-optional-locks', '-C', f.root, '-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-b'])
  if (st.exitCode !== 0) {
    await update($, files, prev => ({ ...prev, isRepo: false, branch: '', dirty: [] }))
    return
  }
  const [head = '', ...lines] = st.stdout.split('\n')
  const branch = (head.replace(/^## /, '').split('...')[0] ?? '').replace(/^No commits yet on /, '')
  const ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0)
  const behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0)
  const dirty = lines
    .filter(Boolean)
    .map(l => l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, ''))
    .filter(p => p.startsWith(f.repoPrefix))
    .map(p => p.slice(f.repoPrefix.length))
  // XY de `status --porcelain`: X es el stage, Y el árbol de trabajo; `??` es archivo nuevo.
  const entries = lines
    .filter(Boolean)
    .map(l => ({ x: l[0] ?? ' ', y: l[1] ?? ' ', path: l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, '') }))
    .filter(e => e.path.startsWith(f.repoPrefix))
    .map(e => ({ ...e, path: e.path.slice(f.repoPrefix.length) }))
  const staged = entries.filter(e => e.x !== ' ' && e.x !== '?').map(e => e.path)
  const unstaged = entries.filter(e => e.y !== ' ' || e.x === '?').map(e => e.path)
  await update($, git, prev => ({ ...prev, staged, unstaged }))
  await update($, files, prev => ({
    ...prev,
    isRepo: true,
    branch,
    ahead,
    behind,
    dirty,
    seenDirty: [...new Set([...prev.seenDirty, ...prev.touched.map(t => t.path).filter(p => isDirtyIn(dirty, p))])],
  }))
}

export async function gitIn($: EngineInterface, args: string[], isNetwork = false) {
  const f = await read($, files)
  return $.process.run(['git', '-C', f.root, '-c', 'core.quotePath=false', ...args], {
    timeoutMs: isNetwork ? 90_000 : 30_000,
    ...(isNetwork ? { env: GIT_NET_ENV } : {}),
  })
}

export async function loadGitLog($: EngineInterface) {
  const r = await gitIn($, ['log', '-n', '8', '--pretty=format:%h%x09%s%x09%cr']).catch(() => undefined)
  const log = r?.exitCode === 0 ? r.stdout.split('\n').filter(Boolean).map(l => {
    const [hash = '', subject = '', when = ''] = plain(l).split('\t')
    return { hash, subject, when }
  }) : []
  const rb = await gitIn($, ['branch', '--format=%(refname:short)']).catch(() => undefined)
  const branches = rb?.exitCode === 0 ? plain(rb.stdout).split('\n').filter(Boolean) : []
  await update($, git, prev => ({ ...prev, log, branches }))
}

// Corre una operación de git sin trabar el panel: marca `busy`, avisa el resultado y relee el estado.
async function runGitAction($: EngineInterface, name: string, args: string[], isNetwork = false) {
  if ((await read($, git)).busy) {
    await $.ui.toast('Git is busy with another action; try again in a moment.')
    return
  }
  await update($, git, prev => ({ ...prev, busy: name, confirm: '' as const }))
  try {
    const r = await gitIn($, args, isNetwork)
    const detail = plain((r.stderr || r.stdout).trim()).split('\n')[0] ?? ''
    await $.ui.toast(r.exitCode === 0 ? `git ${name}: done${detail ? ` · ${detail}` : ''}` : `git ${name} failed: ${detail}`)
  } catch (err) {
    await $.ui.toast(`git ${name} did not finish: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, git, prev => ({ ...prev, busy: '' }))
  }
  await refreshGit($)
  await loadGitLog($)
  await loadAllFiles($)
}

// Commitea lo que está en stage con el mensaje escrito; sin mensaje no hace nada.
async function commitStaged($: EngineInterface) {
  const message = (await read($, git)).message.trim().replace(/\s+/g, ' ')
  if (!message) {
    await $.ui.toast('Write a commit message first.')
    return
  }
  // $.process.run corre git sin los hooks del repo: el sensor de secretos va a mano.
  const { root } = await read($, files)
  const scan = await $.process
    .run(['gitleaks', 'git', '--pre-commit', '--staged', '--redact', '--no-banner', '--log-level', 'warn'], { cwd: root, timeoutMs: 60_000 })
    .catch(() => undefined)
  if (!scan) await $.ui.toast('gitleaks is not installed: this commit was not scanned for secrets.')
  else if (scan.exitCode !== 0) {
    await $.ui.toast('Commit blocked: gitleaks found a possible secret in the staged changes.')
    return
  }
  await runGitAction($, 'commit', ['commit', '-m', message], true)
  if (!(await read($, git)).busy) await update($, git, prev => (prev.staged.length === 0 ? { ...prev, message: '' } : prev))
}

// Crea la rama desde donde está parado y se pasa a ella; git valida el nombre.
async function createBranch($: EngineInterface) {
  const name = (await read($, git)).newBranch.trim()
  // Enter con el campo vacío cancela y vuelve al botón.
  if (!name) {
    await update($, git, prev => ({ ...prev, isCreatingBranch: false }))
    return
  }
  if (name.startsWith('-')) {
    await $.ui.toast('Write a valid branch name first.')
    return
  }
  await runGitAction($, 'switch -c', ['switch', '-c', name])
  await update($, git, prev => (prev.branches.includes(name) ? { ...prev, newBranch: '', isCreatingBranch: false } : prev))
}

async function pushBranch($: EngineInterface) {
  const f = await read($, files)
  const upstream = await gitIn($, ['rev-parse', '--abbrev-ref', '@{u}']).catch(() => undefined)
  await runGitAction($, 'push', upstream?.exitCode === 0 ? ['-c', 'push.default=simple', 'push'] : ['push', '-u', 'origin', f.branch], true)
}

async function showDiff($: EngineInterface, path: string, isStaged: boolean) {
  const g = await read($, git)
  const id = `${isStaged ? 's' : 'u'}:${path}`
  if (g.diffFor === id) {
    await update($, git, prev => ({ ...prev, diffFor: '', diff: '' }))
    return
  }
  const r = await gitIn($, isStaged ? ['diff', '--no-color', '--cached', '--', path] : ['diff', '--no-color', '--', path]).catch(() => undefined)
  const lines = plain(r?.stdout ?? '').split('\n')
  const diff = lines.length > 1 ? lines.slice(0, MAX_DIFF_LINES).join('\n') + (lines.length > MAX_DIFF_LINES ? '\n…' : '') : '(new file or no changes to show)'
  await update($, git, prev => ({ ...prev, diffFor: id, diff }))
}

export async function loadAllFiles($: EngineInterface) {
  const f = await read($, files)
  const ls = await $.process.run(['git', '-C', f.root, '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard'])
  const allFiles = ls.exitCode === 0 ? ls.stdout.split('\n').filter(Boolean).slice(0, 20_000) : []
  await update($, files, prev => ({ ...prev, allFiles }))
}

let lastFetchAt = 0
let isFetching = false
let lastStatusAt = 0
let lastLogAt = 0
let isPolling = false

// Lectura de solo lectura, en segundo plano; sin solaparse con la anterior.
async function pollGit($: EngineInterface, withLog: boolean) {
  isPolling = true
  try {
    if (!(await read($, files)).isRepo) return
    await refreshGit($)
    if (withLog) await loadGitLog($)
  } catch {
    // Un fallo suelto de git se reintenta en la próxima vuelta.
  } finally {
    isPolling = false
  }
}

// Fetch en segundo plano y en silencio: no avisa si falla (sin red, sin clave).
async function autoFetch($: EngineInterface) {
  isFetching = true
  try {
    const f = await read($, files)
    if (!f.isRepo || (await read($, git)).busy) return
    const r = await gitIn($, ['fetch', '--quiet'], true).catch(() => undefined)
    if (r?.exitCode === 0) await refreshGit($)
  } finally {
    isFetching = false
  }
}

export function resetGitPolls(now: number) {
  lastFetchAt = 0
  lastStatusAt = now
  lastLogAt = now
}

// Con el panel abierto, en cada tick: relee el estado y trae el remoto cuando toca.
export function pollGitOnTick($: EngineInterface, now: number) {
  if (!isPolling && now - lastStatusAt >= STATUS_POLL_MS) {
    const withLog = now - lastLogAt >= LOG_POLL_MS
    lastStatusAt = now
    if (withLog) lastLogAt = now
    void pollGit($, withLog)
  }
  if (!isFetching && now - lastFetchAt >= AUTO_FETCH_MS) {
    lastFetchAt = now
    void autoFetch($)
  }
}

export async function closeBranchField($: EngineInterface) {
  await update($, git, prev => ({ ...prev, isCreatingBranch: false, newBranch: '' }))
}

// Espejo de `git.isCreatingBranch` que escribe el dibujo, para leerlo en `ui.key` sin llamar a `$`.
let isCreatingBranchNow = false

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

export async function renderGitSection($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], f: Files) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const g = await read($, git)
  isCreatingBranchNow = g.isCreatingBranch
  const gitButton = (key: string, emoji: string, label: string, color: string, onPress: () => void) => (
    <Box key={key} flexDirection="column" borderStyle="round" borderColor={color} paddingX={2} marginRight={1}>
      <Button key={`${key}-btn`} plain onPress={g.busy ? () => undefined : onPress}>
        <Text color={color} bold>
          {g.busy ? '⏳' : emoji} {label}
        </Text>
      </Button>
    </Box>
  )
  const isFolded = (name: string) => g.folded.includes(name)
  const gitHeading = (name: string, text: string) => (
    <Box key={`fold:${name}`} marginTop={1}>
      <Button
        key={`fold-btn:${name}`}
        plain
        onPress={() => update($, git, prev => ({ ...prev, folded: isFolded(name) ? prev.folded.filter(n => n !== name) : [...prev.folded, name] }))}
      >
        <Text color={GIT} bold>
          {isFolded(name) ? '▸' : '▾'} {text}
        </Text>
      </Button>
    </Box>
  )
  const gitRow = (path: string, isStaged: boolean) => (
    <Box key={`${isStaged ? 's' : 'u'}:${path}`} justifyContent="space-between" marginLeft={1}>
      <Button key={`diff:${isStaged ? 's' : 'u'}:${path}`} plain label={`${iconOf(path)} ${path}`} onPress={() => showDiff($, path, isStaged)} />
      <Button
        key={`${isStaged ? 'unstage' : 'stage'}:${path}`}
        plain
        label={isStaged ? '➖' : '➕'}
        onPress={() => runGitAction($, isStaged ? 'unstage' : 'stage', isStaged ? ['restore', '--staged', '--', path] : ['add', '--', path])}
      />
    </Box>
  )
  return f.isRepo && (
    <Box flexDirection="column" borderStyle="round" borderColor={GIT} paddingX={1} marginBottom={1}>
      <Button key="git-toggle" plain onPress={() => update($, git, prev => ({ ...prev, isOpen: !prev.isOpen }))}>
        <Text color={GIT} bold>
          {`${g.isOpen ? '▾' : '▸'} 🔀 GIT · 🌿 ${f.branch}${f.ahead ? ` ↑${f.ahead}` : ''}${f.behind ? ` ↓${f.behind}` : ''}${g.staged.length + g.unstaged.length ? ` · ${g.staged.length} staged · ${g.unstaged.length} changes` : ''}`}
        </Text>
      </Button>
      {g.isOpen && (
        <Box flexDirection="column" marginTop={1}>
          <Box flexDirection="column" borderStyle="round" borderColor={GIT} paddingX={1}>
            <Box>
              <Box marginRight={1}>
                <Button key="git-branch-btn" plain onPress={() => update($, git, prev => ({ ...prev, isBranchesOpen: !prev.isBranchesOpen }))}>
                  <Text color={GIT} bold>
                    {g.isBranchesOpen ? '▾' : '▸'} 🌿 {f.branch}
                  </Text>
                </Button>
              </Box>
              <Text dimColor>| </Text>
              {g.isCreatingBranch ? (
                <Box width={30}>
                  <Input
                    key="new-branch"
                    autoFocus
                    // Sin etiqueta, un campo vacío y sin foco no se ve.
                    label="🌿 "
                    submitLabel="create"
                    value={g.newBranch}
                    onInput={value => update($, git, prev => ({ ...prev, newBranch: value }))}
                    onSubmit={() => createBranch($)}
                  />
                </Box>
              ) : (
                <Button
                  key="branch-create-toggle"
                  plain
                  onPress={async () => {
                    await update($, git, prev => ({ ...prev, isCreatingBranch: true }))
                    await $.ui.focus({ requestId: PANE, key: 'new-branch' }).catch(() => undefined)
                  }}
                >
                  <Text color={CLEAN} bold>
                    ➕ New branch
                  </Text>
                </Button>
              )}
            </Box>
            {g.isBranchesOpen && (
              <Box flexDirection="column" marginLeft={3}>
                {g.branches
                  .filter(name => name !== f.branch)
                  .map(name => (
                    <Button key={`switch:${name}`} plain label={`▸ 🌿 ${name}`} onPress={() => runGitAction($, 'switch', ['switch', name])} />
                  ))}
              </Box>
            )}
          </Box>
          <Box marginTop={1}>
            {gitButton('git-fetch', '🔄', 'Fetch', '#58a6ff', () => runGitAction($, 'fetch', ['fetch', '--prune'], true))}
            {gitButton('git-pull', '⬇️', 'Pull', '#3fb950', () => update($, git, prev => ({ ...prev, confirm: 'pull' as const })))}
            {gitButton('git-push', '⬆️', 'Push', '#a371f7', () => update($, git, prev => ({ ...prev, confirm: 'push' as const })))}
          </Box>
          {g.confirm && (
            <Box flexDirection="column" borderStyle="round" borderColor="#e3b341" paddingX={1} marginTop={1}>
              <Text color="#e3b341" bold>
                ⚠️ {g.confirm === 'pull' ? `Pull (fast-forward only) ${f.branch}?` : `Push ${f.branch}?`}
              </Text>
              <Box>
                <Box borderStyle="round" borderColor={CLEAN} paddingX={2} marginRight={1}>
                  <Button
                    key="git-yes"
                    plain
                    onPress={() => (g.confirm === 'pull' ? runGitAction($, 'pull', ['pull', '--ff-only'], true) : pushBranch($))}
                  >
                    <Text color={CLEAN} bold>
                      ✅ Yes
                    </Text>
                  </Button>
                </Box>
                <Box borderStyle="round" borderColor="#f85149" paddingX={2}>
                  <Button key="git-no" plain onPress={() => update($, git, prev => ({ ...prev, confirm: '' as const }))}>
                    <Text color="#f85149" bold>
                      ⛔ No
                    </Text>
                  </Button>
                </Box>
              </Box>
            </Box>
          )}
          {gitHeading('stage', `✅ STAGED · ${g.staged.length}`)}
          {!isFolded('stage') &&
            (g.staged.length === 0 ? <Text dimColor>Nothing staged to commit.</Text> : g.staged.map(p => gitRow(p, true)))}
          {g.staged.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Box borderStyle="round" borderDimColor paddingX={1}>
                <Input
                  key="commit-message"
                  placeholder="✍️ Commit message (type(scope): description)"
                  value={g.message}
                  onInput={value => update($, git, prev => ({ ...prev, message: value }))}
                  onSubmit={() => commitStaged($)}
                />
              </Box>
              <Box>{gitButton('git-commit', '✅', 'Commit', CLEAN, () => commitStaged($))}</Box>
            </Box>
          )}
          {gitHeading('changes', `✏️ CHANGES · ${g.unstaged.length}`)}
          {!isFolded('changes') &&
            (g.unstaged.length === 0 ? <Text dimColor>No changes.</Text> : g.unstaged.map(p => gitRow(p, false)))}
          {g.diffFor && (
            <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginTop={1}>
              {g.diff.split('\n').map((l, i) => (
                <Text key={String(i)} wrap="truncate-end" color={l.startsWith('+') ? CLEAN : l.startsWith('-') ? '#f85149' : undefined} dimColor={l.startsWith('@@')}>
                  {l}
                </Text>
              ))}
            </Box>
          )}
          {gitHeading('log', `🕘 LATEST COMMITS · ${g.log.length}`)}
          {!isFolded('log') &&
            g.log.map(c => (
            <Text key={c.hash} wrap="truncate-end">
              <Text dimColor>{c.hash} </Text>
              {c.subject}
              <Text dimColor> · {c.when}</Text>
            </Text>
          ))}
        </Box>
      )}
    </Box>
  )
}
