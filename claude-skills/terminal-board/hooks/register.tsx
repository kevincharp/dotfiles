import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register } from 'claude-code'

import type { Entry, Span, Terminal } from '../types'
import { MAX_RAW, decodeHistory, isDrawable, paintCommand, readHistory, readOutput, readPrompt, requestOf, rowsOf, suggestionFor } from './command'

// Solo Claude Code: opencode trae su propio panel de terminal (ctrl+x t).

const PANE = 'terminal-board'
const MAX_ENTRIES = 20
const MAX_HISTORY = 100
const MAX_ROWS = 8
// Lo que Claude Code reserva al lado del campo para su ayuda (`⏎`; con varias filas, `⏎ · \⏎ new line`): ahí corta la línea.
const hintOf = (text: string) => (text.includes('\n') ? 18 : 4)
const lengthOf = (spans: Span[] = []) => spans.reduce((sum, x) => sum + x.text.length, 0)
// Un campo de una fila deja `\r` entre las líneas pegadas.
const withLines = (text: string) => text.replace(/\r\n?/g, '\n')
const INITIAL: Terminal = { root: '', cwd: '', prompt: [], entries: [], history: [], draft: '', sent: '', isWindows: false }

// Cambiar la etiqueta si cambian los campos: descarta lo guardado por una versión anterior.
const terminal = atom({ plugin: 'terminal-board', key: 'terminal' } as const, INITIAL, { shape: 'terminal-3' })

// El comando en curso; mientras corre, lo que se escribe en el campo va a su entrada.
// `early`: lo que se le escribió antes de que terminara de arrancar.
type Run = { id: number; token?: Child; early: string; isStopping: boolean }
let current: Run | undefined
// Con qué comando en curso se empezó a escribir lo que hay en el campo (undefined: con ninguno).
let draftRun: Run | undefined
let isDraftEmpty = true
// Lo que se ve escrito. Enter solo ejecuta eso.
let shown = ''
// La lista que abre ↑ (vacía: cerrada), cuál está elegido y lo que había escrito antes.
let matches: string[] = []
let selected = 0
let typed: { text: string; run?: Run } = { text: '' }
// A cuántos caracteres del final está el cursor: → completa la sugerencia solo desde el final.
let fromEnd = 0
// El historial de su terminal. Acá y no en `$.state`, que se guarda: puede tener claves.
let shellHistory: string[] = []
// La sugerencia que se ve: es la única que se puede aceptar.
let offered = { draft: '', text: '' }

function forgetDraft() {
  draftRun = undefined
  isDraftEmpty = true
  matches = []
  fromEnd = 0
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
  // El campo se crea de nuevo, con lo que se estaba escribiendo y el cursor al final.
  fromEnd = 0
  await update($, terminal, t => ({ ...t, sent: t.draft }))
  await $.ui.open({ id: PANE, title: 'Terminal', focus: true })
  // Sin esperarlo: el atajo tiene poco margen por pulsación.
  void loadHistory($).then(() => placeOf($)).then(() => drawPrompt($))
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

async function loadHistory($: EngineInterface) {
  try {
    const { isWindows } = await read($, terminal)
    const shell = isWindows ? 'powershell' : (await $.env.get('SHELL'))?.endsWith('bash') ? 'bash' : 'zsh'
    const path = isWindows
      ? `${await $.env.get('APPDATA')}\\Microsoft\\Windows\\PowerShell\\PSReadLine\\ConsoleHost_history.txt`
      : `${await $.env.get('HOME')}/.${shell}_history`
    shellHistory = readHistory(decodeHistory((await $.fs.read(path, { as: 'bytes' })).base64, shell), shell)
  } catch {
    // Sin ese archivo quedan los comandos del panel.
    shellHistory = []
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
        history: [...t.history.filter(x => x !== command), command].slice(-MAX_HISTORY),
        entries: [...t.entries, entry].slice(-MAX_ENTRIES),
      }
    })
    if (moved) {
      draftRun = undefined
      await put($, command)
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

async function edit($: EngineInterface, input: string) {
  const value = withLines(input)
  shown = value
  if (isDraftEmpty) draftRun = current
  isDraftEmpty = value === ''
  matches = []
  fromEnd = Math.min(fromEnd, value.length)
  // Al campo no se le devuelve lo que ya tiene: con teclas rápidas llegaría viejo y se perderían letras.
  await update($, terminal, t => ({ ...t, draft: value, sent: value === input ? t.sent : value }))
  // Un comando más alto que el panel: que se vea el final si se escribe ahí. Recién dibujado se sabe cuánto mide.
  if (!fromEnd) void $.clock.sleep(40).then(() => scrollToEnd($)).catch(() => undefined)
}

async function submit($: EngineInterface, input: string) {
  const value = withLines(input)
  // El campo tenía otra cosa (por ejemplo, Claude Code lo creó de nuevo): vuelve lo que se ve, sin ejecutar.
  if (!current && value !== shown) return put($, shown)
  shown = ''
  const startedWith = draftRun
  forgetDraft()
  const run = current
  if (run) {
    const text = `${value}\n`
    const { token } = run
    if (!token) run.early += text
    await update($, terminal, t => ({ ...t, draft: '', sent: '' }))
    if (token) await $.process.send({ token, text }).catch(() => undefined)
    return
  }
  // Era la respuesta a un comando que ya terminó (quizás una clave): no se ejecuta.
  if (startedWith) {
    await update($, terminal, t => ({ ...t, draft: '', sent: '' }))
    await $.ui.toast('That command had already ended: what you typed was not run')
    return
  }
  // Antes de arrancar: lo que se escriba desde acá ya es para lo que sigue.
  await update($, terminal, t => ({ ...t, draft: '', sent: '' }))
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

// Como en su terminal: ↑ abre la lista con lo que empieza igual, lo más nuevo primero. Con ↑ desde el primero se cierra.
async function recall($: EngineInterface, step: 1 | -1) {
  const t = await read($, terminal)
  if (!matches.length) {
    if (step === 1) return
    // Con su origen: la respuesta a un comando que ya terminó sigue sin poder ejecutarse.
    typed = { text: t.draft, run: draftRun }
    matches = [...new Set([...t.history.toReversed(), ...shellHistory.toReversed()])].filter(x => x.startsWith(t.draft))
    selected = 0
    if (!matches.length) return
  } else if (selected + step < 0) matches = []
  else selected = Math.min(matches.length - 1, selected + step)
  const draft = matches[selected] ?? typed.text
  draftRun = matches.length ? undefined : typed.run
  await put($, draft)
}

let puts = 0

// Pone un texto en el campo, con el cursor al final. El campo solo toma un valor distinto del último que se le
// dio, y deja el cursor donde estaba salvo que antes se vacíe.
// Sin pasar por `edit`: lo que se empezó a escribir para otro comando sigue sin poder ejecutarse.
async function put($: EngineInterface, draft: string) {
  const turn = ++puts
  const startedWith = draftRun
  shown = draft
  const { draft: before } = await read($, terminal)
  fromEnd = 0
  await update($, terminal, t => ({ ...t, draft, sent: t.sent || before }))
  await update($, terminal, t => ({ ...t, sent: '' }))
  void $.clock
    .sleep(40)
    .then(async () => {
      if (turn !== puts) return
      draftRun = startedWith
      await update($, terminal, t => {
        // Lo que se haya escrito mientras tanto, antes o después de vaciarlo, va al final.
        const added = t.draft === draft ? '' : t.draft.startsWith(before) ? t.draft.slice(before.length) : t.draft
        shown = draft + added
        isDraftEmpty = shown === ''
        return { ...t, draft: shown, sent: shown }
      })
      await $.clock.sleep(40)
      await scrollToEnd($)
    })
    .catch(() => undefined)
}

// → al final del texto completa la sugerencia. Devuelve si lo hizo; si no, la tecla sigue su camino.
async function moveCursor($: EngineInterface, key: string, isPlain: boolean) {
  const t = await read($, terminal)
  const suggestion = !current && fromEnd === 0 && (key === 'right' || key === 'end') && offered.draft === t.draft ? offered.text : ''
  if (suggestion) {
    // Ctrl+→ acepta una palabra.
    await put($, t.draft + (isPlain ? suggestion : suggestion.match(/^\s*\S+/)![0]))
    return true
  }
  if (key === 'end' || key === 'e') fromEnd = 0
  else if (isPlain && key === 'left') fromEnd = Math.min(t.draft.length, fromEnd + 1)
  else if (isPlain && key === 'right') fromEnd = Math.max(0, fromEnd - 1)
  // Al principio, o de a palabras: alcanza con saber que no está al final.
  else fromEnd = t.draft.length
  return false
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'terminal-board', description: 'Open or close the terminal panel (shortcut: alt+x)' })
    if (!e.isInteractive) return next(e)
    const [{ platform }, root] = await Promise.all([$.session.info(), $.session.root()])
    // Una recarga del mod termina el comando que corría, y el campo queda con lo que tenía: se sigue viendo,
    // salvo que fuera la respuesta a ese comando.
    const before = await read($, terminal)
    shown = before.entries.some(x => x.isRunning) ? '' : before.draft
    isDraftEmpty = shown === ''
    await update($, terminal, t => ({
      ...t,
      draft: shown,
      sent: shown,
      ...(t.root === root ? {} : { root, cwd: root, prompt: plainPrompt(root) }),
      isWindows: platform === 'windows',
      entries: t.entries.map(x => ({ ...x, isRunning: false })),
    }))
    if (await isPaneOpen($)) void loadHistory($).then(() => drawPrompt($))
    return next(e)
  })

  on('ui.key', { key: 'x', meta: true }, async $ => {
    await togglePane($)
    return {}
  })
  // Con un comando en curso no hacen nada: si siguieran de largo, le sacarían el foco al campo.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'up' }, async $ => {
    if (!current) await recall($, -1)
    return {}
  })
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'down' }, async $ => {
    if (!current) await recall($, 1)
    return {}
  })
  for (const key of ['left', 'right', 'home', 'end', 'a', 'e', 'b']) {
    on('ui.key', { component: 'Pane', requestId: PANE, key }, async ($, e, next) => {
      if (key.length === 1 && !e.ctrl && !e.meta) return next(e)
      return (await moveCursor($, key, !e.ctrl && !e.meta)) ? {} : next(e)
    })
  }
  // Una `\` al final sigue en otra línea, como en el shell. Si lo hiciera el campo, la borraría: `rm -rf \⏎dist`
  // serían dos comandos. En Windows no continúa la línea: queda como lo haga el campo.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'return' }, async ($, e, next) => {
    const { draft, isWindows } = await read($, terminal)
    if (current || isWindows || fromEnd || !/(^|[^\\])(\\\\)*\\$/.test(draft)) return next(e)
    await put($, `${draft}\n`)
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
    const last = isRunning ? [] : (t.prompt.at(-1) ?? [])
    const columns = Math.max(1, e.props.bodyColumns - 2 - lengthOf(last))
    const width = Math.max(1, columns - hintOf(t.draft))
    const needed = rowsOf(t.draft, width)
    const hasLines = t.draft.includes('\n')
    const maxRows = Math.max(1, Math.min(MAX_ROWS, e.props.scroll.bodyRows))
    const rows = Math.min(maxRows, needed)
    // Lo que se le escribe a un programa no es un comando.
    const paint = (text: string): Span[][] => (isRunning ? text.split('\n').map(x => [{ text: x }]) : paintCommand(text))
    // Con más filas el campo no se ve entero, y con caracteres invisibles o anchos no coincidiría: se ve el campo solo.
    const isPainted = needed <= maxRows && isDrawable(t.draft)
    const from = Math.max(0, Math.min(selected - MAX_ROWS / 2, matches.length - MAX_ROWS))
    const suggestion = !isRunning && isPainted && !matches.length && t.draft.length < width ? suggestionFor(t.draft, t.history, shellHistory) : ''
    offered = { draft: t.draft, text: suggestion }
    const line = (spans: Span[]) => spans.map(x => <Text color={x.color}>{x.text}</Text>)
    const above = (prompt: Span[][]) => prompt.slice(0, -1).map(spans => <Text>{line(spans)}</Text>)
    return (
      // El foco va por posición: con el campo primero, un botón nuevo no se lo lleva (lo escrito iría al chat).
      <Box flexDirection="column-reverse" justifyContent="flex-end" paddingX={1}>
        {!isRunning && matches.length > 0 && (
          <Box flexDirection="column">
            {matches.slice(from, from + MAX_ROWS).map((x, i) => (
              <Box backgroundColor={from + i === selected ? '#3A2E2A' : undefined}>
                <Text wrap="truncate-end">
                  <Text color="#D4874E">{from + i === selected ? '▌ ' : '  '}</Text>
                  {line(paintCommand(x.replace(/\n/g, ' ⏎ '))[0]!)}
                </Text>
              </Box>
            ))}
          </Box>
        )}
        <Box flexDirection="row-reverse" justifyContent="flex-end">
          <Box width={columns} height={isPainted ? rows : undefined} overflow="hidden">
            <Input key="command" value={t.sent} rows={!hasLines ? 1 : isPainted ? rows : maxRows} submitLabel="" autoFocus onInput={value => edit($, value)} onSubmit={value => submit($, value)} />
            {/* `Input` no tiene colores: se dibujan encima, y tapan la ayuda. El cursor es el de la terminal y se ve igual. */}
            {isPainted && (
              <Box position="absolute" top={0} left={0} width={columns} flexDirection="column">
                {Array.from({ length: rows }, () => (
                  <Text>{' '.repeat(columns)}</Text>
                ))}
              </Box>
            )}
            {isPainted && (
              <Box position="absolute" top={0} left={0} width={width} flexDirection="column">
                {paint(t.draft).map(spans => (
                  <Text>{spans.length ? line(spans) : ' '}</Text>
                ))}
              </Box>
            )}
            {suggestion !== '' && (
              <Box position="absolute" top={0} left={t.draft.length} width={width - t.draft.length} height={1}>
                <Text color="#6B5448" wrap="truncate-end">{suggestion}</Text>
              </Box>
            )}
          </Box>
          {last.length > 0 && <Text>{line(last)}</Text>}
        </Box>
        {!isRunning && <Box flexDirection="column">{above(t.prompt)}</Box>}
        {t.entries.toReversed().map(x => (
          <Box key={`entry-${x.id}`} flexDirection="column">
            {above(x.prompt)}
            {/* Con el mismo corte que el campo: al dar Enter la línea no cambia de forma. */}
            <Box flexDirection="row">
              <Text>{line(x.prompt.at(-1) ?? [])}</Text>
              <Box width={Math.max(1, e.props.bodyColumns - 2 - lengthOf(x.prompt.at(-1)) - hintOf(x.command))} flexDirection="column">
                {paintCommand(x.command).map(spans => (
                  <Text>{spans.length ? line(spans) : ' '}</Text>
                ))}
              </Box>
            </Box>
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
