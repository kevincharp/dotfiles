# AGENTS.md

Dotfiles multiplataforma (Linux/Fedora + Windows). Configs de shell, terminal,
git y Claude Code, reproducibles en cualquier máquina vía `bootstrap`.

El porqué largo de las reglas vive en
[`docs/notas-tecnicas.md`](docs/notas-tecnicas.md).

## Reglas del repo

(Commits, push, ramas, idioma y secretos: rigen las reglas de
`global/AGENTS.md` — commits granulares sin pedir permiso, nunca pushear `main`.
Este repo no tiene deploy: se commitea directo en `main` y el push lo hace el
usuario.)

**Sin backups:** bootstrap y uninstall no respaldan ni restauran nada. El repo
(y el vault) es el historial: un archivo o carpeta real en el destino de un
symlink se reemplaza sin copia previa.

**Docs al día:** si un cambio contradice una regla o una nota
(`.claude/rules/`, `docs/`), se actualiza en el mismo commit.

**Plantillas de proyecto (`git/`, `ginit`):** lo que los proyectos existentes
también deban recibir se suma como convención en
`claude-skills/alinear-proyecto/scripts/check.sh`, en el mismo commit; así
`/alinear-proyecto` lo detecta en cada proyecto.

**Estado de trabajo:** sin tablero: el backlog va en `BACKLOG.local.md`. El
diario es `git log`; no hay changelog aparte.

## Reglas de `set -e` (bootstrap/install/uninstall)

Los scripts corren con `set -euo pipefail`; tres trampas ya nos mordieron y
están prohibidas:

- **`((x++))`** devuelve exit 1 cuando `x` vale 0 y aborta el script: usar
  `x=$((x + 1))` (lo frena `test-bootstrap.sh`).
- **`var="$(comando)"`** hereda el exit del comando: si puede fallar
  legítimamente (p.ej. un test con FAILs), capturar con `|| rc=$?`.
- **Operadores dentro de variables** (`CMD="algo || true"`) no funcionan al
  expandir sin comillas: `||` llega como argumento literal. Ejecutar con
  `bash -c "$CMD"`.

## Paridad obligatoria

Una función o alias que se toque en un shell **se replica en los otros**:
`shell/bashrc` ↔ `shell/zshrc` ↔ `shell/profile.ps1` (cuando aplique).
`test-bootstrap.sh` compara bash con zsh; PowerShell, a mano.

## Arquitectura

- **Harness portable:** núcleo (reglas, agentes, skills, seguridad, estado de
  trabajo) independiente de la herramienta y del modelo; un adaptador por herramienta
  (Claude Code, opencode). Algo nuevo del harness se ubica según
  [`docs/harness-portable.md`](docs/harness-portable.md).
- **Dos repos:** este es el **público**. Lo sensible (claves SSH, identidades git,
  tokens) vive en `dotfiles-vault` (privado), referenciado vía `$VAULT_DIR`.
- **`bootstrap.sh`** (Linux) / **`bootstrap.ps1`** (Windows): instalan paquetes y
  crean los symlinks. Primitivas: `copy_dotfile <src> <dst> [link|copy]` para
  archivos y `link_dir <src> <dst>` para directorios (nvim, user-themes).
- **Contextos:** `personal`, `work` y `cei_walle` son a la vez las carpetas
  bajo `~/repositorios/` y los sufijos de `~/.gitconfig-<sufijo>`; están fijos
  en bootstrap, uninstall y tests.
- **`~/.env` en el vault:** opcional, cifrado con age en `env/env.age` (lo
  escribe `env-save`, paridad bash/zsh/pwsh). Bootstrap y `vault-sync` lo
  restauran **solo si falta** — nunca pisan un `~/.env` local; para traer
  uno rotado en otra PC está `env-load`, que muestra qué nombres cambian y pide
  confirmación.
- **Globs de `hasconfig`** (wildmatch): `*` no cruza `/` y `**` solo es especial
  delimitado por `/`. Para URLs scp (`user/repo`) usar `:*/*` y `:**/**` —
  nunca `:**` pelado (no matchea).

## Obsidian (`~/obsidian`)

Opcional (grupo `apps`/`extras`). La **bóveda es un repo privado aparte**, nunca
parte de este repo (son notas personales). El bootstrap solo la clona en
`~/obsidian` si `~/.env` define `OBSIDIAN_REPO` (URL con alias SSH) y la
carpeta no existe. Dentro de la bóveda, `.gitignore` excluye `workspace.json` y el `data.json` del plugin
Jira (cuenta); la sincronización entre PCs la hace el plugin Obsidian Git.

## Reglas por área

Lo que solo importa en un área vive en `.claude/rules/`, un archivo por área.
Claude Code carga cada uno solo al tocar los archivos de su `paths:`; con otro
agente (Codex, opencode), **leer el archivo del área antes de tocarla**. Una
regla nueva de área va a su archivo, no acá.

| Área | Reglas | Aplica a |
|---|---|---|
| `install.ps1` (ASCII puro, PowerShell 5.1) | [`.claude/rules/install-ps1.md`](.claude/rules/install-ps1.md) | `install.ps1` |
| dconf: Ptyxis y GNOME | [`.claude/rules/gnome-dconf.md`](.claude/rules/gnome-dconf.md) | `gnome/**`, `terminal/**` |
| Ulauncher / Flow Launcher | [`.claude/rules/launcher.md`](.claude/rules/launcher.md) | `ulauncher/**`, `flowlauncher/**`, `gnome/media-keys.dconf` |
| Claude Code, plugins y skills | [`.claude/rules/claude-code.md`](.claude/rules/claude-code.md) | `.claude/**`, `.claude-plugin/**`, `claude-skills/**`, `docs/agent-skills-catalogo.md`, `docs/harness-portable.md`, `AGENTS.md`, `global/**`, `harness/**`, `opencode/**`, `orchestrator/**` |
| Mods (paneles de Claude Code y opencode) | [`.claude/rules/mods.md`](.claude/rules/mods.md) | `claude-skills/*/hooks/**`, `claude-skills/*/core/**`, `opencode/plugins/status-board/**`, `opencode/plugins/agent-board/**`, `opencode/plugins/file-board/**`, `opencode/lib/**` |
| Emojis a color en Chrome | [`.claude/rules/fontconfig.md`](.claude/rules/fontconfig.md) | `fontconfig/**` |
| Override del `.desktop` de Chrome | [`.claude/rules/chrome-predeterminado.md`](.claude/rules/chrome-predeterminado.md) | `bootstrap.sh`, `uninstall.sh` |
| Historial con fzf (flecha ↑) | [`.claude/rules/historial.md`](.claude/rules/historial.md) | `shell/**` |
| Flameshot y captura nativa | [`.claude/rules/capturas.md`](.claude/rules/capturas.md) | `gnome/**` |
| yazi y la función `y` | [`.claude/rules/yazi.md`](.claude/rules/yazi.md) | `yazi/**`, `shell/**` |
| Neovim | [`.claude/rules/neovim.md`](.claude/rules/neovim.md) | `nvim/**` |
| Firefox (perfiles, `user.js`) | [`.claude/rules/firefox.md`](.claude/rules/firefox.md) | `firefox/**` |

## Verificación

- `bash .claude/verify.sh`: sintaxis de los shells y `test-bootstrap.sh`. En
  Claude Code lo corre el hook Stop al cerrar cada turno y esa es la validación
  final: a mano, solo antes de un commit. Sin ese hook (opencode, Codex), a mano
  también al final.
- CI: `gitleaks` sobre todo el historial (el repo es público) y
  `test-bootstrap.sh --repo`. Avisa después del push, no lo frena.
