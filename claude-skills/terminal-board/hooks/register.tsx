import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register } from 'claude-code'

import type { Entry, Span, Terminal } from '../types'
import { MAX_RAW, readOutput, readPrompt, requestOf } from './command'

// Solo Claude Code: opencode trae su propio panel de terminal (ctrl+x t).

const PANE = 'terminal-board'
const MAX_ENTRIES = 20
const MAX_HISTORY = 100
const MAX_ROWS = 8
const INITIAL: Terminal = { root: '', cwd: '', prompt: [], entries: [], history: [], draft: '', isWindows: false }

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const terminal = atom({ plugin: 'terminal-board', key: 'terminal' } as const, INITIAL, { shape: 'terminal-2' })

// El comando en curso; mientras corre, lo que se escribe en el campo va a su entrada.
// `early`: lo que se le escribió antes de que terminara de arrancar.
type Run = { id: number; token?: Child; early: string; isStopping: boolean }
let current: Run | undefined
// Con qué comando en curso se empezó a escribir lo que hay en el campo (undefined: con ninguno).
let draftRun: Run | undefined
let isDraftEmpty = true
// Cuántos comandos atrás se fue con ↑, y lo que había escrito antes.
let back = 0
let typed: { text: string; run?: Run } = { text: '' }

function forgetDraft() {
  draftRun = undefined
  isDraftEmpty = true
  back = 0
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
  void placeOf($).then(() => drawPrompt($))
  return true
}

// Una carpeta de red no se puede comprobar: se da por buena y, si no está, falla el arranque.
async function isThere($: EngineInterface, path: string) {
  return $.fs.exists(path).catch(() => true)
}

// Se ve al instante, mientras oh-my-posh responde o si no está.
const plainPrompt = (cwd: string): Span[][] => [[{ text: cwd }], [{ text: '❯ ' }]]

// Con un tema que no existe, oh-my-posh dibuja otro sin la carpeta y sale con 0: se comprueba antes.
async function themeOf($: EngineInterface, isWindows: boolean) {
  const file = 'claude-code.omp.json'
  const places = isWindows
    ? // La copia que arma profile.ps1 no intenta actualizar oh-my-posh.
      [`${await $.env.get('LOCALAPPDATA')}\\pwsh-init-cache\\${file}`, `${await $.env.get('POSH_THEMES_PATH')}\\${file}`]
    : [`${(await $.env.get('XDG_CONFIG_HOME')) || `${await $.env.get('HOME')}/.config`}/oh-my-posh/themes/${file}`]
  for (const path of places) if (await $.fs.exists(path)) return path
  return undefined
}

// El prompt de la persona, dibujado por oh-my-posh con su tema: el mismo de su terminal.
async function promptOf($: EngineInterface, cwd: string, status: number, isWindows: boolean): Promise<Span[][]> {
  try {
    const theme = await themeOf($, isWindows)
    if (!theme) return plainPrompt(cwd)
    const { exitCode, stdout } = await $.process.run(['oh-my-posh', 'print', 'primary', '--config', theme, '--shell', 'uni', '--pwd', cwd, '--status', String(status)], {
      cwd: isWindows ? 'C:\\Windows' : cwd,
      timeoutMs: 5_000,
    })
    return exitCode === 0 && stdout ? readPrompt(stdout) : plainPrompt(cwd)
  } catch {
    return plainPrompt(cwd)
  }
}

let drawings = 0

async function drawPrompt($: EngineInterface, status = 0) {
  const drawing = ++drawings
  const { cwd, isWindows } = await read($, terminal)
  const prompt = await promptOf($, cwd, status, isWindows)
  // Uno más nuevo ya está en camino.
  if (drawing !== drawings) return
  await update($, terminal, t => (t.cwd === cwd ? { ...t, prompt } : t))
  await scrollToEnd($)
}

// La carpeta que muestra el prompt. Si el proyecto cambió (/cd, worktree) o la carpeta ya no está,
// la corrige y devuelve el motivo: lo que se iba a hacer no se hace en un lugar que no se veía.
async function placeOf($: EngineInterface): Promise<{ cwd: string; moved?: string }> {
  const [root, t] = await Promise.all([$.session.root(), read($, terminal)])
  const moved = t.root !== root ? 'The project folder changed' : (await isThere($, t.cwd)) ? undefined : 'The folder no longer exists'
  if (!moved) return { cwd: t.cwd }
  await update($, terminal, x => ({ ...x, root, cwd: root, prompt: plainPrompt(root) }))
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

async function runCommand($: EngineInterface, command: string) {
  if (current) return
  const run: Run = { id: 0, early: '', isStopping: false }
  current = run
  let status = 0
  try {
    const { prompt } = await read($, terminal)
    const { cwd, moved } = await placeOf($)
    await update($, terminal, t => {
      run.id = (t.entries.at(-1)?.id ?? 0) + 1
      const entry: Entry = { id: run.id, prompt: prompt.length ? prompt : plainPrompt(cwd), command, output: moved ? `${moved}, so this did not run. Press Enter to run it in ${cwd}` : '', isRunning: !moved }
      return {
        ...t,
        draft: moved ? command : '',
        history: [...t.history.filter(x => x !== command), command].slice(-MAX_HISTORY),
        entries: [...t.entries, entry].slice(-MAX_ENTRIES),
      }
    })
    if (moved) {
      draftRun = undefined
      isDraftEmpty = false
      return
    }
    await scrollToEnd($)
    const mark = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    if (run.isStopping) throw new Error('stopped')
    const token = await openChild($, command, cwd, mark)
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
        const { output, cwd: endedIn } = readOutput(raw, mark)
        status = piece.exit.code ?? 1
        await update($, terminal, t => ({ ...withEntry(t, run.id, { output, isRunning: false }), cwd: endedIn ?? t.cwd, prompt: [] }))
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
    status = run.isStopping ? 130 : 1
    const last = run.isStopping ? '^C' : reasonOf(err)
    await update($, terminal, t => ({
      ...t,
      prompt: [],
      entries: t.entries.map(e => (e.id === run.id ? { ...e, isRunning: false, output: e.output ? `${e.output}\n${last}` : last } : e)),
    }))
  } finally {
    if (current === run) current = undefined
    await drawPrompt($, status)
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
  back = 0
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
    await update($, terminal, t => ({ ...t, draft: '' }))
    await clear($)
    return
  }
  // Sin esperarlo: el campo no queda tomado mientras el comando corre.
  void runCommand($, command)
}

async function clear($: EngineInterface) {
  await update($, terminal, t => ({ ...t, entries: [] }))
}

// Le presta la pantalla entera a un shell interactivo, para vim, lazygit o algo que pida una clave.
async function openShell($: EngineInterface) {
  const { cwd, moved } = await placeOf($)
  if (moved) {
    void drawPrompt($)
    await $.ui.toast(`${moved}: now in ${cwd}. Press again to open the shell there`)
    return
  }
  await $.process.run(['sh', '-c', 'exec "${SHELL:-sh}" -i'], { cwd, terminal: true }).catch(err => $.ui.toast(`Could not open the shell: ${reasonOf(err)}`))
}

// ↑ y ↓ recorren los comandos anteriores, como en el shell.
async function recall($: EngineInterface, step: 1 | -1) {
  const t = await read($, terminal)
  const next = Math.min(t.history.length, Math.max(0, back + step))
  if (next === back) return
  // Con su origen: la respuesta a un comando que ya terminó sigue sin poder ejecutarse.
  if (back === 0) typed = { text: t.draft, run: draftRun }
  back = next
  const draft = back === 0 ? typed.text : t.history.at(-back)!
  draftRun = back === 0 ? typed.run : undefined
  isDraftEmpty = draft === ''
  await update($, terminal, t => ({ ...t, draft }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'terminal-board', description: 'Open or close the terminal panel (shortcut: alt+x)' })
    if (!e.isInteractive) return next(e)
    const [{ platform }, root] = await Promise.all([$.session.info(), $.session.root()])
    // Una recarga del mod termina el comando que corría.
    await update($, terminal, t => ({
      ...t,
      draft: '',
      ...(t.root === root ? {} : { root, cwd: root, prompt: plainPrompt(root) }),
      isWindows: platform === 'windows',
      entries: t.entries.map(x => ({ ...x, isRunning: false })),
    }))
    if (await isPaneOpen($)) void drawPrompt($)
    return next(e)
  })

  on('ui.key', { key: 'x', meta: true }, async $ => {
    await togglePane($)
    return {}
  })
  // Con un comando en curso no hacen nada: si siguieran de largo, le sacarían el foco al campo.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'up' }, async $ => {
    if (!current) await recall($, 1)
    return {}
  })
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'down' }, async $ => {
    if (!current) await recall($, -1)
    return {}
  })
  // Ctrl+C no llega: se lo queda Claude Code.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'c', meta: true }, async ($, e, next) => {
    if (!current) return next(e)
    void stop($)
    return {}
  })
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'l', ctrl: true }, async ($, e, next) => {
    if (current) return next(e)
    void clear($)
    return {}
  })

  on('command.run', { command: 'terminal-board' }, async $ => {
    const isOpen = await togglePane($)
    return { text: isOpen ? 'Terminal panel opened.' : 'Terminal panel closed.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const t = await read($, terminal)
    const isRunning = t.entries.at(-1)?.isRunning ?? false
    // Con una sola fila, el campo junta en un comando las líneas pegadas.
    const rows = Math.min(MAX_ROWS, Math.max(2, t.draft.split('\n').length))
    const line = (spans: Span[]) => spans.map(x => <Text color={x.color}>{x.text}</Text>)
    const above = (prompt: Span[][]) => prompt.slice(0, -1).map(spans => <Text>{line(spans)}</Text>)
    return (
      // El foco va por posición: con el campo primero, un botón nuevo no se lo lleva (lo escrito iría al chat).
      <Box flexDirection="column-reverse" justifyContent="flex-end" paddingX={1}>
        <Box flexDirection="row-reverse" justifyContent="flex-end">
          <Box flexGrow={1}>
            <Input key="command" value={t.draft} rows={rows} submitLabel="" autoFocus onInput={value => edit($, value)} onSubmit={value => submit($, value)} />
          </Box>
          {!isRunning && t.prompt.length > 0 && <Text>{line(t.prompt.at(-1)!)}</Text>}
        </Box>
        {!isRunning && <Box flexDirection="column">{above(t.prompt)}</Box>}
        {t.entries.toReversed().map(x => (
          <Box key={`entry-${x.id}`} flexDirection="column">
            {above(x.prompt)}
            <Text>
              {line(x.prompt.at(-1) ?? [])}
              {x.command}
            </Text>
            {x.output && <Text>{x.output}</Text>}
          </Box>
        ))}
        <Box flexDirection="row" columnGap={2}>
          {isRunning && <Button key="stop" label="Stop (alt+c)" plain onPress={() => stop($)} />}
          {!isRunning && t.entries.length > 0 && <Button key="clear" label="Clear (ctrl+l)" plain onPress={() => clear($)} />}
          {!isRunning && !t.isWindows && <Button key="shell" label="Full shell" plain onPress={() => openShell($)} />}
        </Box>
      </Box>
    )
  })
}
