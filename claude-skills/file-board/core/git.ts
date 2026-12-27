// Sección GIT del panel de archivos: estado y acciones, comunes a Claude Code y opencode.
import { NotInstalledError, isDirtyIn, plain, reasonOf, toPosix, withErrors } from './shared'
import type { Host } from './shared'
import type { GitView } from '../types'

// Sin pedir nada por la terminal: si falta una clave o una contraseña, falla en vez de colgarse.
const GIT_NET_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }
const MAX_DIFF_LINES = 40
// Con el panel abierto, trae las ramas remotas cada tanto para que ↓N vea lo que se pushea desde otra PC.
const AUTO_FETCH_MS = 60_000
// Con el panel abierto relee `git status` seguido, para ver también lo que se edita fuera del agente.
const STATUS_POLL_MS = 3_000
const LOG_POLL_MS = 15_000
// Un doble clic cae sobre la confirmación que abrió el primero: antes de esto, sus botones no hacen nada.
const DOUBLE_CLICK_MS = 500
const CLOSED = { confirm: '' as const, deleteTarget: '', deleteScope: '' as const }

// La rama en la primera línea de `git status --porcelain=v1 -b`, que no se traduce al idioma del sistema.
const branchOf = (head: string) => (head.replace(/^## /, '').split('...')[0] ?? '').replace(/^No commits yet on /, '')
const firstLine = (text: string) => plain(text.trim()).split('\n')[0] ?? ''

// Con -z las rutas van tal cual (sin comillas ni escapes), separadas por NUL.
const STATUS = ['status', '--porcelain=v1', '-b', '-z']
type StatusEntry = { x: string; y: string; path: string; from?: string }

// La primera línea es la rama. Un renombre o copia ocupa dos campos: la ruta nueva y la anterior.
function parseStatus(stdout: string) {
  const [head = '', ...fields] = stdout.split('\0')
  const entries: StatusEntry[] = []
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    if (!field) continue
    const [x = ' ', y = ' '] = field
    entries.push({ x, y, path: field.slice(3), ...(/[RC]/.test(x + y) ? { from: fields[++i] } : {}) })
  }
  return { head, entries }
}

export async function refreshGit(host: Host) {
  const f = await host.files()
  if (!f.root) return
  const st = await host.run(['git', '--no-optional-locks', '-C', f.root, ...STATUS])
  if (st.exitCode !== 0) {
    await host.updateFiles(prev => ({ ...prev, isRepo: false, branch: '', dirty: [] }))
    return
  }
  const { head, entries: all } = parseStatus(st.stdout)
  const branch = branchOf(head)
  const ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0)
  const behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0)
  const entries = all.filter(e => e.path.startsWith(f.repoPrefix)).map(e => ({ ...e, path: e.path.slice(f.repoPrefix.length) }))
  const dirty = entries.map(e => e.path)
  // XY de `status --porcelain`: X es el stage, Y el árbol de trabajo; `??` es archivo nuevo.
  const staged = entries.filter(e => e.x !== ' ' && e.x !== '?').map(e => e.path)
  const unstaged = entries.filter(e => e.y !== ' ' || e.x === '?').map(e => e.path)
  // La ruta anterior va relativa a la carpeta del panel, y puede estar fuera de ella.
  const toRoot = '../'.repeat(f.repoPrefix.split('/').length - 1)
  const renames = entries.flatMap(e => (e.x === 'R' && e.from ? [{ path: e.path, from: `${toRoot}${e.from}` }] : []))
  // Una confirmación pedida para otra raíz o rama se cierra sola: el sí haría otra cosa que la pregunta.
  await host.updateGit(prev => ({
    ...prev,
    staged,
    unstaged,
    renames,
    ...(prev.confirm && (prev.confirmRoot !== f.root || prev.confirmBranch !== branch) ? CLOSED : {}),
  }))
  await host.updateFiles(prev => ({
    ...prev,
    isRepo: true,
    branch,
    ahead,
    behind,
    dirty,
    seenDirty: [...new Set([...prev.seenDirty, ...prev.touched.map(t => t.path).filter(p => isDirtyIn(dirty, p))])],
  }))
}

// `root` la fija quien llama: un /cd en medio de una acción no la lleva a otro repo.
function gitIn(host: Host, root: string, args: string[], isNetwork = false) {
  return host.run(['git', '-C', root, '-c', 'core.quotePath=false', ...args], {
    timeoutMs: isNetwork ? 90_000 : 30_000,
    ...(isNetwork ? { env: GIT_NET_ENV } : {}),
  })
}

export async function loadGitLog(host: Host) {
  const { root } = await host.files()
  const r = await gitIn(host, root, ['log', '-n', '8', '--pretty=format:%h%x09%s%x09%cr']).catch(() => undefined)
  const log = r?.exitCode === 0 ? r.stdout.split('\n').filter(Boolean).map(l => {
    const [hash = '', subject = '', when = ''] = plain(l).split('\t')
    return { hash, subject, when }
  }) : []
  const rb = await gitIn(host, root, ['branch', '--format=%(refname:short)']).catch(() => undefined)
  const branches = rb?.exitCode === 0 ? plain(rb.stdout).split('\n').filter(Boolean) : []
  const rr = await gitIn(host, root, ['branch', '-r', '--format=%(refname:short)']).catch(() => undefined)
  const remoteBranches = rr?.exitCode === 0
    ? plain(rr.stdout).split('\n').filter(n => n.startsWith('origin/') && n !== 'origin/HEAD').map(n => n.slice('origin/'.length))
    : []
  const rh = await gitIn(host, root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => undefined)
  const defaultBranch = rh?.exitCode === 0 && rh.stdout.trim().startsWith('origin/') ? plain(rh.stdout.trim()).slice('origin/'.length) : 'main'
  // Tras un /cd, estas ramas son de otro repo.
  if ((await host.files()).root !== root) return
  await host.updateGit(prev => ({ ...prev, log, branches, remoteBranches, defaultBranch }))
}

export async function loadAllFiles(host: Host) {
  const f = await host.files()
  const ls = await host.run(['git', '-C', f.root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  const allFiles = ls.exitCode === 0 ? ls.stdout.split('\0').filter(Boolean).slice(0, 20_000) : []
  await host.updateFiles(prev => ({ ...prev, allFiles }))
}

type RunGit = (args: string[], isNetwork?: boolean) => ReturnType<typeof gitIn>

// Corre una acción sobre `root`, de a una: marca `busy`, avisa si no termina y relee el estado.
async function withBusy(host: Host, root: string, name: string, action: (git: RunGit) => Promise<void>) {
  let isMine = false
  await host.updateGit(prev => {
    isMine = !prev.busy
    return isMine ? { ...prev, ...CLOSED, busy: name } : prev
  })
  if (!isMine) {
    await host.toast('Git is busy with another action; try again in a moment.')
    return
  }
  try {
    await action((args, isNetwork) => gitIn(host, root, args, isNetwork))
  } catch (err) {
    await host.toast(`git ${name} did not finish: ${reasonOf(err)}`)
  } finally {
    await host.updateGit(prev => ({ ...prev, busy: '' }))
  }
  await refreshGit(host)
  await loadGitLog(host)
  await loadAllFiles(host)
}

async function report(host: Host, name: string, running: ReturnType<RunGit>) {
  const r = await running
  const detail = firstLine(r.stderr || r.stdout)
  await host.toast(r.exitCode === 0 ? `git ${name}: done${detail ? ` · ${detail}` : ''}` : `git ${name} failed: ${detail}`)
}

async function runGitAction(host: Host, name: string, args: string[], isNetwork = false, root?: string) {
  await withBusy(host, root ?? (await host.files()).root, name, git => report(host, name, git(args, isNetwork)))
}

// Con qué sale gitleaks si encuentra algo (1 también es un error suyo).
const LEAK_FOUND = 3
const SCAN = ['gitleaks', 'git', '--pre-commit', '--staged', '--redact', '--no-banner', '--no-color', '--log-level', 'error', '--exit-code', String(LEAK_FOUND)]

// Un archivo del PATH sin permiso de ejecución también figura como no instalado. Sin `sh` (Windows) no hay
// tal permiso; ante otra falla, se supone que está.
const isOnPath = (host: Host, name: string) =>
  host
    .run(['sh', '-c', 'IFS=:; for dir in $PATH; do [ -e "$dir/$1" ] && exit 0; done; exit 1', 'sh', name])
    .then(r => r.exitCode === 0, err => !(err instanceof NotInstalledError))

// Falla con el motivo si no se puede commitear lo que hay en stage. El sensor de secretos va a mano: los
// adaptadores corren git sin los hooks del repo.
async function checkCommit(host: Host, git: RunGit, branch: string, repoPrefix: string) {
  const read = async (args: string[]) => {
    const r = await git(args)
    if (r.exitCode !== 0) throw new Error(firstLine(r.stderr) || `git ${args[0]} failed.`)
    return r.stdout
  }
  const top = (await read(['rev-parse', '--show-toplevel'])).trim()
  // El commit lleva todo el stage; el panel solo muestra lo de su carpeta.
  const staged = (await read(['diff', '--cached', '--name-only', '--no-renames', '-z'])).split('\0').filter(Boolean)
  if (staged.some(path => !path.startsWith(repoPrefix))) throw new Error('there are staged files outside this folder. Unstage them or commit from the terminal.')
  const tree = await read(['write-tree'])
  // En inglés: gitleaks solo reconoce así los avisos inofensivos de git.
  const scan = await host.run(SCAN, { cwd: top, timeoutMs: 60_000, env: { LC_ALL: 'C' } }).catch(async err => {
    const isNotFound = err instanceof NotInstalledError
    if (isNotFound && !(await isOnPath(host, 'gitleaks'))) return undefined
    throw new Error(`gitleaks could not scan the staged changes: ${isNotFound ? 'it is not executable.' : reasonOf(err)}`)
  })
  if (!scan) await host.toast('gitleaks is not installed: this commit was not scanned for secrets.')
  else if (scan.exitCode === LEAK_FOUND) throw new Error('gitleaks found a possible secret in the staged changes.')
  // Si falla el git que corre adentro, sale con 0 y solo lo dice por stderr.
  else if (scan.exitCode !== 0 || scan.stderr.trim()) throw new Error(`gitleaks could not scan the staged changes: ${firstLine(scan.stderr)}`)
  if ((await read(['write-tree'])) !== tree) throw new Error('the staged changes changed during the scan. Try again.')
  const current = branchOf(parseStatus(await read(['--no-optional-locks', ...STATUS])).head)
  if (current !== branch) throw new Error(`the repo is now on ${current}, not on ${branch}.`)
}

// Commitea lo que está en stage con el mensaje escrito; sin mensaje no hace nada.
async function commitStaged(host: Host) {
  const message = (await host.git()).message.trim().replace(/\s+/g, ' ')
  if (!message) {
    await host.toast('Write a commit message first.')
    return
  }
  const { root, branch, repoPrefix } = await host.files()
  await withBusy(host, root, 'commit', async git => {
    try {
      await checkCommit(host, git, branch, repoPrefix)
    } catch (err) {
      await host.toast(`Commit blocked: ${reasonOf(err)}`)
      return
    }
    await report(host, 'commit', git(['commit', '-m', message], true))
  })
  if (!(await host.git()).busy) await host.updateGit(prev => (prev.staged.length === 0 ? { ...prev, message: '' } : prev))
}

// Crea la rama desde donde está parado y se pasa a ella; git valida el nombre.
async function createBranch(host: Host) {
  const name = (await host.git()).newBranch.trim()
  // Enter con el campo vacío cancela y vuelve al botón.
  if (!name) {
    await host.updateGit(prev => ({ ...prev, isCreatingBranch: false }))
    return
  }
  if (name.startsWith('-')) {
    await host.toast('Write a valid branch name first.')
    return
  }
  await runGitAction(host, 'switch -c', ['switch', '-c', name])
  await host.updateGit(prev => (prev.branches.includes(name) ? { ...prev, newBranch: '', isCreatingBranch: false } : prev))
}

// Nombra la rama confirmada, con refs completas (`+main` sería un push forzado): va a su upstream si se
// llama igual y, sin upstream, a `origin`. Si git la mandaría a otro lado, no pushea y lo dice.
async function pushBranch(host: Host, root: string, branch: string) {
  const ref = `refs/heads/${branch}`
  const r = await gitIn(host, root, ['for-each-ref', '--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(push:remotename)', ref])
  if (r.exitCode !== 0) {
    await host.toast(`Reading the upstream of ${branch} failed: ${firstLine(r.stderr)}`)
    return
  }
  const [upstreamRemote = '', upstreamRef = '', pushRemote = ''] = plain(r.stdout).split('\n')[0]!.split('\t')
  // for-each-ref no informa un upstream sin rama de seguimiento (una URL, como el de un PR de un fork).
  const unresolved = upstreamRemote ? '' : plain((await gitIn(host, root, ['config', '--get', `branch.${branch}.remote`])).stdout.trim())
  const remote = upstreamRemote || 'origin'
  if (unresolved || remote === '.' || (upstreamRemote && upstreamRef !== ref) || (pushRemote && pushRemote !== remote)) {
    const upstream = upstreamRemote ? `${upstreamRemote}/${upstreamRef.replace(/^refs\/heads\//, '')}` : unresolved || 'not set'
    const goesTo = pushRemote && pushRemote !== remote ? ` and it pushes to ${pushRemote}` : ''
    await host.toast(`Nothing was pushed: the upstream of ${branch} is ${upstream}${goesTo}. Push it from the terminal.`)
    return
  }
  await runGitAction(host, 'push', ['push', ...(upstreamRemote ? [] : ['-u']), remote, `${ref}:${ref}`], true, root)
}

// Antes de un sí: toma la confirmación (un segundo clic ya no la encuentra), relee el estado y la
// devuelve solo si la raíz, la rama (y la rama a borrar) son las de la pregunta; otra terminal o un /cd
// pudieron cambiarlas.
async function takeConfirmed(host: Host, target?: string) {
  const now = await host.now()
  const taken: { asked?: GitView } = {}
  await host.updateGit(prev => {
    taken.asked = prev.confirm && now - prev.confirmAt >= DOUBLE_CLICK_MS ? prev : undefined
    return taken.asked ? { ...prev, ...CLOSED } : prev
  })
  const { asked } = taken
  if (!asked) return undefined
  await refreshGit(host)
  const f = await host.files()
  const root = await host.root().then(toPosix, () => f.root)
  if (root === asked.confirmRoot && f.root === asked.confirmRoot && f.branch === asked.confirmBranch && (target === undefined || target === asked.deleteTarget)) return asked
  await host.toast('The repo or branch changed since you asked: nothing was done.')
  return undefined
}

// Abre una confirmación para la raíz y la rama de ahora.
async function ask(host: Host, confirm: 'pull' | 'push' | 'delete', deleteTarget = '') {
  const [f, confirmAt] = await Promise.all([host.files(), host.now()])
  await host.updateGit(prev => ({ ...prev, confirm, confirmAt, confirmRoot: f.root, confirmBranch: f.branch, deleteTarget }))
}

// El panel no borra la rama actual, la por defecto de `origin` ni las principales.
export const isProtectedBranch = (name: string, current: string, defaultBranch: string) =>
  name === current || name === defaultBranch || ['main', 'master'].includes(name.toLowerCase())

// Borra la rama local, la de `origin` o las dos. Si alguna copia tiene commits que no están en la
// rama por defecto, no borra nada y pide una segunda confirmación (`branch -d` no alcanza: compara
// contra el upstream, no contra `main`).
async function deleteBranch(host: Host, name: string, scope: 'local' | 'remote' | 'both', { confirmRoot, confirmBranch }: GitView, isConfirmed: boolean) {
  const g = await host.git()
  // Las ramas remotas vienen de un repo que puede ser ajeno: un nombre con guion inicial sería una opción de git.
  if (isProtectedBranch(name, confirmBranch, g.defaultBranch) || name.startsWith('-')) {
    await host.toast(`${name} cannot be deleted from the panel.`)
    return
  }
  const fail = (what: string, stderr: string) => host.toast(`${what} failed: ${firstLine(stderr)}`)
  await withBusy(host, confirmRoot, 'branch -d', async git => {
    const localRef = `refs/heads/${name}`
    const remoteRef = `refs/remotes/origin/${name}`
    if (!isConfirmed) {
      const base = g.remoteBranches.includes(g.defaultBranch) ? `refs/remotes/origin/${g.defaultBranch}` : `refs/heads/${g.defaultBranch}`
      const tips = [scope !== 'remote' && localRef, scope !== 'local' && remoteRef].filter((ref): ref is string => !!ref)
      for (const tip of tips) {
        const merged = await git(['merge-base', '--is-ancestor', tip, base])
        if (merged.exitCode !== 0) {
          const confirmAt = await host.now()
          await host.updateGit(prev => ({ ...prev, confirm: 'force-delete' as const, confirmAt, confirmRoot, confirmBranch, deleteTarget: name, deleteScope: scope }))
          return
        }
      }
    }
    if (scope !== 'remote') {
      const r = await git(['branch', '-D', name])
      if (r.exitCode !== 0) return fail(`git branch -D ${name}`, r.stderr)
    }
    if (scope !== 'local') {
      // Ref completa y con lease: borra solo esa rama (nunca un tag) y solo si sigue donde la vimos.
      const seen = await git(['rev-parse', '--verify', remoteRef])
      if (seen.exitCode !== 0) return fail(`Reading origin/${name}`, seen.stderr)
      const r = await git(['push', `--force-with-lease=${localRef}:${seen.stdout.trim()}`, 'origin', `:${localRef}`], true)
      if (r.exitCode !== 0) return fail(`Deleting origin/${name}`, r.stderr)
    }
    const deleted = { local: name, remote: `origin/${name}`, both: `${name} and origin/${name}` }[scope]
    await host.toast(`Deleted ${deleted}.`)
  })
}

// Una acción sobre un archivo: la ruta va literal (un `*` en el nombre no es un comodín), y un
// renombre en stage lleva también la ruta anterior, para no partirlo en dos.
async function onPath(host: Host, args: string[], path: string, isStaged: boolean) {
  const from = isStaged ? (await host.git()).renames.find(r => r.path === path)?.from : undefined
  return ['--literal-pathspecs', ...args, '--', path, ...(from ? [from] : [])]
}

async function showDiff(host: Host, path: string, isStaged: boolean) {
  const g = await host.git()
  const id = `${isStaged ? 's' : 'u'}:${path}`
  if (g.diffFor === id) {
    await host.updateGit(prev => ({ ...prev, diffFor: '', diff: '' }))
    return
  }
  const { root } = await host.files()
  // Sin los programas de diff y textconv que defina la config del repo.
  const r = await gitIn(host, root, await onPath(host, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', ...(isStaged ? ['--cached'] : [])], path, isStaged)).catch(() => undefined)
  const lines = plain(r?.stdout ?? '').split('\n')
  const diff = lines.length > 1 ? lines.slice(0, MAX_DIFF_LINES).join('\n') + (lines.length > MAX_DIFF_LINES ? '\n…' : '') : '(new file or no changes to show)'
  await host.updateGit(prev => ({ ...prev, diffFor: id, diff }))
}

let lastFetchAt = 0
let isFetching = false
let lastStatusAt = 0
let lastLogAt = 0
let isPolling = false

// Lectura de solo lectura, en segundo plano; sin solaparse con la anterior.
async function pollGit(host: Host, withLog: boolean) {
  isPolling = true
  try {
    if (!(await host.files()).isRepo) return
    await refreshGit(host)
    if (withLog) await loadGitLog(host)
  } catch {
    // Un fallo suelto de git se reintenta en la próxima vuelta.
  } finally {
    isPolling = false
  }
}

// Fetch en segundo plano y en silencio: no avisa si falla (sin red, sin clave).
async function autoFetch(host: Host) {
  isFetching = true
  try {
    const f = await host.files()
    if (!f.isRepo || (await host.git()).busy) return
    const r = await gitIn(host, f.root, ['fetch', '--quiet'], true)
    if (r.exitCode === 0) await refreshGit(host)
  } catch {
    // Se reintenta en el próximo minuto.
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
export function pollGitOnTick(host: Host, now: number) {
  if (!isPolling && now - lastStatusAt >= STATUS_POLL_MS) {
    const withLog = now - lastLogAt >= LOG_POLL_MS
    lastStatusAt = now
    if (withLog) lastLogAt = now
    void pollGit(host, withLog)
  }
  if (!isFetching && now - lastFetchAt >= AUTO_FETCH_MS) {
    lastFetchAt = now
    void autoFetch(host)
  }
}

// Al arrancar o abrir el panel no queda nada a medias: una confirmación vieja podría ser de otro repo.
export async function resetGitPrompts(host: Host) {
  await host.updateGit(prev => ({ ...prev, ...CLOSED, isCreatingBranch: false, newBranch: '' }))
}

// Lo que hacen los botones y campos de la sección GIT.
export function gitActions(host: Host) {
  const set = (change: Parameters<Host['updateGit']>[0]) => host.updateGit(change)
  return withErrors(host, {
    toggleOpen: () => set(prev => ({ ...prev, isOpen: !prev.isOpen })),
    toggleBranches: () => set(prev => ({ ...prev, isBranchesOpen: !prev.isBranchesOpen })),
    toggleFold: (name: string) =>
      set(prev => ({ ...prev, folded: prev.folded.includes(name) ? prev.folded.filter(n => n !== name) : [...prev.folded, name] })),
    startBranch: async () => {
      await set(prev => ({ ...prev, isCreatingBranch: true }))
      await host.focus('new-branch').catch(() => undefined)
    },
    typeBranch: (value: string) => set(prev => ({ ...prev, newBranch: value })),
    createBranch: () => createBranch(host),
    switchTo: (name: string) => runGitAction(host, 'switch', ['switch', name]),
    askDelete: (name: string) => ask(host, 'delete', name),
    deleteBranch: async (name: string, scope: 'local' | 'remote' | 'both', isConfirmed = false) => {
      const asked = await takeConfirmed(host, name)
      if (asked) await deleteBranch(host, name, scope, asked, isConfirmed)
    },
    fetch: () => runGitAction(host, 'fetch', ['fetch', '--prune'], true),
    askPull: () => ask(host, 'pull'),
    askPush: () => ask(host, 'push'),
    pull: async () => {
      const asked = await takeConfirmed(host)
      if (asked) await runGitAction(host, 'pull', ['pull', '--ff-only'], true, asked.confirmRoot)
    },
    push: async () => {
      const asked = await takeConfirmed(host)
      if (asked) await pushBranch(host, asked.confirmRoot, asked.confirmBranch)
    },
    cancel: async () => {
      const now = await host.now()
      await set(prev => (now - prev.confirmAt >= DOUBLE_CLICK_MS ? { ...prev, ...CLOSED } : prev))
    },
    stage: async (path: string) => runGitAction(host, 'stage', await onPath(host, ['add'], path, false)),
    unstage: async (path: string) => runGitAction(host, 'unstage', await onPath(host, ['restore', '--staged'], path, true)),
    diff: (path: string, isStaged: boolean) => showDiff(host, path, isStaged),
    typeMessage: (value: string) => set(prev => ({ ...prev, message: value })),
    commit: () => commitStaged(host),
  })
}

export type GitActions = ReturnType<typeof gitActions>
