import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register } from 'claude-code'

import type { Entry, Terminal } from '../types'
import { MAX_RAW, duration, readOutput, requestOf, shortPath } from './command'

// Solo Claude Code: opencode trae su propio panel de terminal (ctrl+x t).

const PANE = 'terminal-board'
const MAX_ENTRIES = 20
const INITIAL: Terminal = { root: '', cwd: '', entries: [], draft: '', isWindows: false }

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const terminal = atom({ plugin: 'terminal-board', key: 'terminal' } as const, INITIAL, { shape: 'terminal-1' })

// El comando en curso; mientras corre, lo que se escribe en el campo va a su entrada.
// `early`: lo que se le escribió antes de que terminara de arrancar.
type Run = { id: number; token?: Child; early: string; isStopping: boolean }
let current: Run | undefined
// Con qué comando en curso se empezó a escribir lo que hay en el campo (undefined: con ninguno).
let draftRun: Run | undefined
let isDraftEmpty = true

function forgetDraft() {
  draftRun = undefined
  isDraftEmpty = true
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function isPaneOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

async function togglePane($: EngineInterface) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  await $.ui.open({ id: PANE, title: 'Terminal', focus: true })
  // Sin esperarlo: el atajo tiene poco margen por pulsación.
  void placeOf($)
  return true
}

// Una carpeta de red no se puede comprobar: se da por buena y, si no está, falla el arranque.
async function isThere($: EngineInterface, path: string) {
  return $.fs.exists(path).catch(() => true)
}

// La carpeta que muestra el campo. Si el proyecto cambió (/cd, worktree) o la carpeta ya no está,
// la corrige y devuelve el motivo: lo que se iba a hacer no se hace en un lugar que no se veía.
async function placeOf($: EngineInterface): Promise<{ cwd: string; moved?: string }> {
  const [root, t] = await Promise.all([$.session.root(), read($, terminal)])
  const moved = t.root !== root ? 'The project folder changed' : (await isThere($, t.cwd)) ? undefined : 'The folder no longer exists'
  if (!moved) return { cwd: t.cwd }
  await update($, terminal, x => ({ ...x, root, cwd: root }))
  return { cwd: root, moved }
}

async function scrollToEnd($: EngineInterface) {
  // Con el panel cerrado no hay qué desplazar.
  await $.ui.scroll({ in: PANE, to: 'end' }).catch(() => undefined)
}

const withEntry = (t: Terminal, id: number, change: Partial<Entry>): Terminal => ({ ...t, entries: t.entries.map(e => (e.id === id ? { ...e, ...change } : e)) })

async function openChild($: EngineInterface, command: string, cwd: string, mark: string) {
  const { isWindows } = await read($, terminal)
  try {
    return (await $.process.open(requestOf(command, cwd, mark, isWindows))).token
  } catch (err) {
    // Sin PowerShell 7, el que trae Windows.
    if (isWindows && /ENOENT|not found/i.test(reasonOf(err))) return (await $.process.open(requestOf(command, cwd, mark, isWindows, 'powershell'))).token
    throw err
  }
}

// `again` es la carpeta de la fila que se repite; sin ella corre en la del campo.
async function runCommand($: EngineInterface, command: string, again?: string) {
  if (current) return
  const run: Run = { id: 0, early: '', isStopping: false }
  current = run
  try {
    const startedAt = await $.clock.now()
    const place: { cwd: string; moved?: string } = again === undefined ? await placeOf($) : { cwd: again, moved: (await isThere($, again)) ? undefined : 'The folder no longer exists' }
    forgetDraft()
    await update($, terminal, t => {
      run.id = (t.entries.at(-1)?.id ?? 0) + 1
      const base = { id: run.id, command, cwd: place.cwd, startedAt }
      const entry: Entry = place.moved ? { ...base, output: `${place.moved}, so this did not run.${again === undefined ? ` Press ↻ to run it in ${shortPath(place.cwd)}.` : ''}`, state: 'failed' } : { ...base, output: '', state: 'running' }
      return { ...t, draft: '', entries: [...t.entries, entry].slice(-MAX_ENTRIES) }
    })
    if (place.moved) return
    const mark = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    if (run.isStopping) throw new Error('stopped')
    const token = await openChild($, command, place.cwd, mark)
    run.token = token
    if (run.isStopping) {
      run.isStopping = false
      await stop($)
    } else if (run.early) {
      await $.process.send({ token, text: run.early }).catch(() => undefined)
    }
    let raw = ''
    for (;;) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) {
        // Antes de dibujar el final: lo que se envíe desde acá ya es otro comando.
        current = undefined
        const { output, cwd } = readOutput(raw, mark)
        const { code } = piece.exit
        const endedAt = await $.clock.now()
        await update($, terminal, t => ({
          ...withEntry(t, run.id, { output, state: code === null ? 'stopped' : 'done', exit: code ?? undefined, endedAt }),
          ...(cwd && again === undefined && { cwd }),
        }))
        return
      }
      if (!('text' in piece)) continue
      raw = (raw + piece.text).slice(-MAX_RAW)
      const { output } = readOutput(raw, mark)
      await update($, terminal, t => withEntry(t, run.id, { output }))
      await scrollToEnd($)
    }
  } catch (err) {
    // `stop` cierra el hijo y la lectura en curso falla: no es un error del comando.
    if (run.token && !run.isStopping) await $.process.close({ token: run.token }).catch(() => undefined)
    const endedAt = await $.clock.now()
    await update($, terminal, t => withEntry(t, run.id, run.isStopping ? { state: 'stopped', endedAt } : { state: 'failed', endedAt, output: reasonOf(err) }))
  } finally {
    if (current === run) current = undefined
    await scrollToEnd($)
  }
}

async function stop($: EngineInterface) {
  const run = current
  if (!run || run.isStopping) return
  run.isStopping = true
  // Si todavía no arrancó, lo cierra `runCommand` apenas lo tenga.
  if (!run.token) return
  try {
    // Termina también lo que el comando haya lanzado.
    await $.process.close({ token: run.token })
  } catch (err) {
    run.isStopping = false
    await $.ui.toast(`Could not stop the command: ${reasonOf(err)}`)
  }
}

async function edit($: EngineInterface, value: string) {
  if (isDraftEmpty) draftRun = current
  isDraftEmpty = value === ''
  await update($, terminal, t => ({ ...t, draft: value }))
}

async function submit($: EngineInterface, value: string) {
  const startedWith = draftRun
  forgetDraft()
  const run = current
  if (run) {
    const text = `${value}\n`
    const { token } = run
    if (!token) run.early += text
    await update($, terminal, t => ({ ...t, draft: '' }))
    if (token) await $.process.send({ token, text }).catch(() => undefined)
    return
  }
  // Era la respuesta a un comando que ya terminó (quizás una clave): no se ejecuta.
  if (startedWith) {
    await update($, terminal, t => ({ ...t, draft: '' }))
    await $.ui.toast('That command had already ended: what you typed was not run')
    return
  }
  const command = value.trim()
  if (!command) return
  if (command === 'clear' || command === 'cls') {
    await clear($)
    return
  }
  // Sin esperarlo: el campo no queda tomado mientras el comando corre.
  void runCommand($, command)
}

async function clear($: EngineInterface) {
  forgetDraft()
  await update($, terminal, t => ({ ...t, draft: '', entries: [] }))
}

// Le presta la pantalla entera a un shell interactivo, para vim, lazygit o algo que pida una clave.
async function openShell($: EngineInterface) {
  const { cwd, moved } = await placeOf($)
  if (moved) {
    await $.ui.toast(`${moved}: now in ${shortPath(cwd)}. Press again to open the shell there`)
    return
  }
  await $.process.run(['sh', '-c', 'exec "${SHELL:-sh}" -i'], { cwd, terminal: true }).catch(err => $.ui.toast(`Could not open the shell: ${reasonOf(err)}`))
}

const MARKS = { running: ['⏳', 'yellow'], done: ['✔', 'green'], stopped: ['⏹', 'yellow'], failed: ['✖', 'red'] } as const

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'terminal-board', description: 'Open or close the terminal panel (shortcut: alt+x)' })
    if (!e.isInteractive) return next(e)
    const [{ platform }, root] = await Promise.all([$.session.info(), $.session.root()])
    // Una recarga del mod termina el comando que corría.
    await update($, terminal, t => ({
      ...t,
      draft: '',
      ...(t.root === root ? {} : { root, cwd: root }),
      isWindows: platform === 'windows',
      entries: t.entries.map(x => (x.state === 'running' ? { ...x, state: 'stopped' as const } : x)),
    }))
    return next(e)
  })

  on('ui.key', { key: 'x', meta: true }, async $ => {
    await togglePane($)
    return {}
  })

  on('command.run', { command: 'terminal-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Terminal panel opened.' : 'Terminal panel closed.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const t = await read($, terminal)
    const isRunning = t.entries.at(-1)?.state === 'running'
    return (
      // El foco va por posición: con el campo primero, un botón nuevo no se lo lleva (lo escrito iría al chat).
      <Box flexDirection="column-reverse" justifyContent="flex-end" paddingX={1}>
        <Input
          key="command"
          label={isRunning ? '⏳' : shortPath(t.cwd)}
          placeholder={isRunning ? 'Input for the running command' : 'Command'}
          value={t.draft}
          submitLabel={isRunning ? 'send' : 'run'}
          autoFocus
          onInput={value => edit($, value)}
          onSubmit={value => submit($, value)}
        />
        <Box flexDirection="column" overflowY="scroll">
          {t.entries.length === 0 && <Text dimColor>Commands run here, outside the conversation.</Text>}
          {t.entries.map(x => {
            const [mark, color] = x.state === 'done' && x.exit ? MARKS.failed : MARKS[x.state]
            const detail = [x.exit ? `exit ${x.exit}` : '', x.endedAt ? duration(x.endedAt - x.startedAt) : '', shortPath(x.cwd)].filter(Boolean).join(' · ')
            return (
              <Box key={`entry-${x.id}`} flexDirection="column" marginTop={1}>
                <Box flexDirection="row" columnGap={1}>
                  <Text color={color}>{mark}</Text>
                  <Box flexGrow={1}>
                    <Text bold>{x.command}</Text>
                  </Box>
                  {!isRunning && <Button key={`again-${x.id}`} label="↻" plain onPress={() => void runCommand($, x.command, x.cwd)} />}
                </Box>
                <Text dimColor>{detail}</Text>
                {x.output && <Text>{x.output}</Text>}
              </Box>
            )
          })}
        </Box>
        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          {isRunning && <Button key="stop" label="⏹ Stop" onPress={() => stop($)} />}
          {!isRunning && t.entries.length > 0 && <Button key="clear" label="🧹 Clear" onPress={() => clear($)} />}
          {!isRunning && !t.isWindows && <Button key="shell" label="🖥️ Full shell" onPress={() => openShell($)} />}
        </Box>
      </Box>
    )
  })
}
