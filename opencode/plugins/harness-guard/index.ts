// Le pasa cada comando de opencode a harness/check-command.sh y bloquea si está prohibido o si la
// revisión no pudo correr.
import { spawnSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Plugin } from "@opencode/plugin"

import { findBash, holdsSecrets } from "./bash.ts"

const here = path.dirname(realpathSync(fileURLToPath(import.meta.url)))
const checkCommand = path.resolve(here, "../../../harness/check-command.sh")

// Holgado: en una PC con antivirus corporativo, solo abrir bash y awk pasa el segundo.
const TIMEOUT_MS = 30_000

type ShellCall = { command: unknown; workdir?: unknown }

// También los anidados: una automatización lleva el suyo en `action` y después corre sin otra revisión.
function shellCalls(value: unknown): ShellCall[] {
  if (typeof value !== "object" || value === null) return []
  const nested = Object.values(value).flatMap(shellCalls)
  return "command" in value ? [value as ShellCall, ...nested] : nested
}

function check({ command, workdir }: ShellCall, directory: string) {
  if (typeof command !== "string") throw new Error("Bloqueado: el comando no es texto y no se pudo revisar.")
  // La carpeta cuenta: `cat .env` corrido desde el home es leer ~/.env.
  const cwd = path.resolve(directory, typeof workdir === "string" ? workdir : ".").replaceAll("'", "")
  const bash = findBash()
  if (!bash) throw new Error("Bloqueado: no se encontró el bash de Git para revisar el comando. Instalá Git for Windows.")
  const result = spawnSync(bash, [checkCommand], {
    input: `cd '${cwd}'\n${command}`,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    // Sin esto, Windows abre una terminal en blanco por cada comando revisado.
    windowsHide: true,
  })
  if (result.status === 0) return
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code ?? result.signal ?? result.status
  const reason = code === "ETIMEDOUT" ? `la revisión tardó más de ${TIMEOUT_MS / 1000} s` : `la revisión falló (${code})`
  throw new Error(result.stderr?.trim() || `Bloqueado: no se pudo revisar el comando: ${reason}.`)
}

export default Plugin.define({
  id: "harness-guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", (event) => {
      const calls = shellCalls(event.input)
      if (event.tool === "shell" && calls.length === 0) throw new Error("Bloqueado: no se encontró el comando a revisar.")
      calls.forEach((call) => check(call, ctx.location.directory))
      // read, grep y compañía: abrir un archivo con la herramienta es lo mismo que mostrarlo con cat.
      const file = (event.input as { path?: unknown } | undefined)?.path
      const target = path.resolve(ctx.location.directory, typeof file === "string" ? file.replace(/^~(?=[\\/]|$)/, homedir()) : ".")
      if (typeof file === "string") check({ command: `cat '${target.replaceAll("'", "")}'` }, ctx.location.directory)
      if (event.tool === "grep" && holdsSecrets(target, homedir()))
        throw new Error("Bloqueado: grep sobre esa carpeta lee secretos. Buscá en una más acotada.")
    })
  },
})
