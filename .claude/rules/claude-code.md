---
paths:
  - ".claude/**"
  - ".claude-plugin/**"
  - "claude-skills/**"
  - "docs/agent-skills-catalogo.md"
  - "AGENTS.md"
  - "global/**"
  - "harness/**"
  - "opencode/**"
  - "orchestrator/**"
  - "docs/harness-portable.md"
---

# Claude Code (`.claude/`)

Qué hace cada hook lo dice la cabecera de su script en `.claude/hooks/`, y
dónde se registra, `settings.json` (es el global: un symlink). Esos scripts
solo traducen el protocolo de Claude Code: la lógica va en `harness/`, que
también llaman los otros adaptadores. Acá van solo las trampas.

## Reglas para agentes

- `global/AGENTS.md` es la fuente única para todos los agentes (symlink a
  `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` y `~/.config/opencode/AGENTS.md`).
  Vive en `global/` y **no** en `.claude/`: un `.claude/CLAUDE.md` dentro del
  repo cuenta como `CLAUDE.md` del proyecto y Claude Code dejaría de leer el
  `AGENTS.md` de este repo (solo lo lee si no hay ningún `CLAUDE.md` en el
  working dir o arriba; el global no cuenta).
- En proyectos, el único `CLAUDE.md` permitido importa `AGENTS.md` en la
  primera línea (`docs/plantilla-agents-proyecto.md`): uno sin import, o un
  `CLAUDE.local.md`, tapa `AGENTS.md`. Este repo es la excepción: commitea
  directo en `main`, sin PR que revisar.
- Lo que solo aplica a veces vive en `docs/` y el global lo nombra con un
  puntero (`docs/worktrees.md`, `docs/proyecto-nuevo.md`, `docs/sesiones.md`):
  así no pesa en cada sesión.
- Subagentes (`.claude/agents/`, symlink de carpeta; al tocar uno, correr
  `opencode/build-agents.sh`): molde y equipo en
  [`docs/molde-agente.md`](../../docs/molde-agente.md), flujo en
  [`docs/playbook-desarrollo.md`](../../docs/playbook-desarrollo.md).

## Hooks y permisos

- `harness/check-command.sh` lee el comando de dos maneras (una simple y
  `split-command.awk`, que sigue las reglas del shell) y las dos tienen que
  pasar: al tocarlo no se saca ninguna. Lo ambiguo o sin cerrar se frena.
  Las reglas se evalúan dentro de bash (`matches`), sin `grep`, `sed` ni `$(…)`:
  con unos 60 programas por comando tardaba 26 s en Windows.
- Ignora el texto entre comillas (con `jq`), pero no un `$(…)` que haya adentro
  ni el cuerpo de un heredoc: uno que nombre un push o un merge se frena, y esos
  archivos se escriben con la herramienta de edición. La excepción es
  `"$(cat <<'EOF' … EOF)"`, que es solo texto. `conenv` y la ruta de `~/.env` se
  frenan aunque vayan entre comillas: buscarlos en los docs va con Grep.
- Cubre las herramientas Bash y PowerShell (en Windows, Claude Code trae las dos con la cuenta
  personal): el matcher es `Bash|PowerShell` y cada `Bash(…)` de `deny` y `ask` lleva su par
  `PowerShell(…)`. Las carpetas de secretos, que en Bash niega `Read(…)`, en PowerShell las frena
  `check-command.sh --folders`.
- Va también en `PreSkillShellCommand`: los comandos que una skill corre al
  cargarse no pasan por `PreToolUse`.
- Lleva `"onFailure": "block"`: si el hook, `jq` o Git Bash se rompen, se frena
  todo Bash (también al editarlo o moverlo: primero el núcleo, después el
  hook). Es una red, no un muro: el respaldo es la protección de rama en GitHub
  o GitLab.
- Con `glab` el agente abre y edita MR; no mergea, no aprueba ni toca ramas,
  permisos, secretos o contenido. `glab api` escribe solo en las rutas de una
  lista corta (`writable`), nunca una mutación de GraphQL; si falta una ruta de
  uso normal, se suma ahí. Las variables de CI no se leen: traen secretos. Tampoco escribe `/merge` o `/approve` en una
  nota (GitLab los ejecuta) ni crea un MR con `--fill` sin `--push=false`
  (pushea la rama actual). No se ve un texto que venga de un archivo
  (`--description-file`, `--input`).
- `permissions.deny` es la única garantía (se evalúa antes que allow y que el
  clasificador de auto mode), pero cubre la herramienta Read y comandos
  simples, no lo que abre un script por dentro: para eso, el sandbox, todavía
  sin activar. `Artifact` también está en deny: los informes visuales se
  escriben como archivo local y nunca se publican en claude.ai.
- Los `settings.local.json` no acumulan `allow` amplios (`git *`, `node *`,
  `Read` del home).
- Hooks y permisos solo rigen en Claude Code; en Codex las mismas reglas son
  texto, y opencode tiene los suyos en `opencode/` (un `deny` o `ask` nuevo
  en `settings.json` va también a sus `policies`: lo compara `test-bootstrap.sh`).
  En Windows necesitan el bash de Git: probado con opencode (28/12), no con Claude Code.
- `skillOverrides` apaga `/auto-mode-setup`: guarda su resultado en
  `~/.claude/settings.json`, que acá es este archivo versionado y público;
  `autoMode` no se lee de `settings.local.json` ni del `settings.json` del
  proyecto.

## Plugins y marketplace

- **Mods de terceros** (ni propios ni escritos por Anthropic; casi todo
  `claude-plugins-official` es de otros autores): un plugin con `"modules"` corre
  sin sandbox y puede aprobar lo que frena `block-commands.sh`. No se instala sin
  la revisión de `/librarian`, y entra fijado a un `sha` en nuestro marketplace.
  `test-bootstrap.sh` avisa si alguno instalado trae uno.
- **Los plugins viajan solos:** `/plugin marketplace add` y `/plugin install`
  escriben `extraKnownMarketplaces` y `enabledPlugins` en `settings.json`, o
  sea en el archivo versionado. Las skills de `~/.claude/skills/` **no** se
  versionan: lo que viaja entre máquinas va como plugin.
- **`.claude-plugin/marketplace.json` es un marketplace envoltorio** para repos
  que no publican el suyo:
  - un `SKILL.md` en la raíz del repo alcanza;
  - el marketplace se registra con `source: github` + `repo`, nunca con una
    ruta local (guardaría una ruta absoluta de esta máquina);
  - se lee del remoto: un plugin nuevo pide commit, push y reiniciar Claude Code;
  - los plugins con la fuente fuera de este repo van fijados a un `sha`, que se
    mueve a mano después de revisar el cambio con `librarian`.
- `docs/agent-skills-catalogo.md` documenta lo instalado y por qué; se
  actualiza en el mismo commit que `enabledPlugins` o el marketplace (el test
  comprueba que cada plugin habilitado figure). Lo evaluado y descartado no se
  documenta: lo evalúa `librarian` y va a la lista **Descartados**.
- Marketplaces de terceros: `"autoUpdate": false`, para que una versión nueva no
  entre sin revisar (`plugin-updates.sh` avisa cuando sale). Trampas de los
  updates: [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#updates-de-plugins-claude-update-actualiza-solo-el-cli).

## Archivos que no se versionan

- `keybindings.json`: se usan los defaults en las dos máquinas
  ([por qué](../../docs/notas-tecnicas.md#keybindingsjson-por-qué-no-se-versiona-y-por-qué-shiftenter-es-imposible-en-ptyxis)).
- `settings.local.json`: por máquina (rutas absolutas). El bootstrap genera
  uno solo, el de `~/orchestrator`.
