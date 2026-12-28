import { existsSync } from "node:fs"
import path from "node:path"

// Windows puede buscar un programa primero en la carpeta actual: un git.exe puesto en un repo ajeno se
// ejecutaría. Se usa el del PATH con su ruta completa; si no está, undefined.
export function findProgram(name: string, platform: string = process.platform, env = process.env, exists = existsSync) {
  if (platform !== "win32") return name
  const file = /\.exe$/i.test(name) ? name : `${name}.exe`
  return (env.PATH ?? "")
    .split(";")
    .filter((dir) => path.win32.isAbsolute(dir))
    .map((dir) => path.win32.join(dir, file))
    .find((candidate) => exists(candidate))
}
