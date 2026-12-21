// Le pasa cada comando de opencode a harness/check-command.sh y bloquea si está prohibido o si la
// revisión no pudo correr.
import { spawnSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Plugin } from "@opencode/plugin"

const here = path.dirname(realpathSync(fileURLToPath(import.meta.url)))
const checkCommand = path.resolve(here, "../../../harness/check-command.sh")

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
  const result = spawnSync("bash", [checkCommand], { input: `cd '${cwd}'\n${command}`, encoding: "utf8", timeout: 10_000 })
  if (result.status !== 0) throw new Error(result.stderr?.trim() || "Bloqueado: no se pudo revisar el comando.")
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
      const target = path.resolve(ctx.location.directory, typeof file === "string" ? file.replace(/^~(?=\/|$)/, homedir()) : ".")
      if (typeof file === "string") check({ command: `cat '${target.replaceAll("'", "")}'` }, ctx.location.directory)
      // grep entra en las carpetas ocultas: desde el home (o más arriba) mostraría las claves, igual que
      // desde estas dos, que no se niegan enteras porque también tienen configuración y skills.
      const holdsSecrets = [".config", ".claude"].some((name) => target === path.join(homedir(), name))
      if (event.tool === "grep" && (holdsSecrets || !path.relative(target, homedir()).startsWith("..")))
        throw new Error("Bloqueado: grep sobre esa carpeta lee secretos. Buscá en una más acotada.")
    })
  },
})
