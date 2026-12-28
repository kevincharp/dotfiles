import { existsSync } from "node:fs"
import path from "node:path"

// En Windows, `bash` a secas suele ser el de WSL, que no entiende las rutas C:\: se usa el de Git, que
// está al lado del git del PATH o donde diga OPENCODE_GIT_BASH_PATH (la variable de opencode). Sin él,
// nada: `bash` a secas podría ser un bash.exe puesto en el repo, porque Windows busca primero ahí.
export function findBash(platform: string = process.platform, env = process.env, exists = existsSync) {
  if (platform !== "win32") return "bash"
  const dirs = (env.PATH ?? "").split(";").filter((dir) => path.win32.isAbsolute(dir))
  const besideGit = dirs
    .filter((dir) => exists(path.win32.join(dir, "git.exe")))
    .map((dir) => path.win32.join(dir, "..", "bin", "bash.exe"))
  return [env.OPENCODE_GIT_BASH_PATH, ...besideGit].find((file) => file && path.win32.isAbsolute(file) && exists(file))
}

// grep entra en las carpetas ocultas: desde el home (o más arriba) mostraría las claves, igual que
// desde estas dos, que no se niegan enteras porque también tienen configuración y skills.
export function holdsSecrets(target: string, home: string, p: path.PlatformPath = path) {
  if ([".config", ".claude"].some((name) => p.relative(target, p.join(home, name)) === "")) return true
  const toHome = p.relative(target, home)
  // Entre dos discos de Windows no hay ruta relativa: devuelve la absoluta.
  return !toHome.startsWith("..") && !p.isAbsolute(toHome)
}
