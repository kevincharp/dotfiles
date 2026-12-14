---
paths:
  - ".claude/**"
  - ".claude-plugin/**"
  - "claude-skills/**"
  - "docs/agent-skills-catalogo.md"
  - "AGENTS.md"
  - "global/**"
  - "orchestrator/**"
---

# Claude Code (`.claude/`)

Versiona la config de Claude Code para portabilidad. Ojo con el manejo distinto:

- `global/AGENTS.md` → **fuente única de reglas para TODOS los agentes de IA**:
  symlinkeado a `~/.claude/CLAUDE.md` (Claude Code; ese nombre es el único que
  lee para las reglas globales) y, si están instalados, a `~/.codex/AGENTS.md`
  (Codex) y `~/.config/opencode/AGENTS.md` (opencode). Editar ese archivo cambia
  las reglas de los tres. Vive en `global/` y **no** en `.claude/`: un
  `.claude/CLAUDE.md` dentro del repo cuenta como `CLAUDE.md` del proyecto y
  Claude Code dejaría de leer el `AGENTS.md` de este repo (solo lo lee si no hay
  ningún `CLAUDE.md` en el working dir o arriba; el `~/.claude/CLAUDE.md` global
  no cuenta). En proyectos que usan `AGENTS.md`, el único `CLAUDE.md` permitido
  es uno que lo importa (`@AGENTS.md` en la primera línea; lo crea `ginit`): la
  revisión de código solo lee `CLAUDE.md`, y Anthropic garantiza que el import
  no lo carga dos veces. Uno sin import, o un `CLAUDE.local.md`, tapa
  `AGENTS.md`. Lo que solo aplica a veces vive en
  `docs/` y el global lo nombra con un puntero (`docs/worktrees.md`,
  `docs/proyecto-nuevo.md`, `docs/sesiones.md`): así no pesa en cada sesión.
- `AGENTS.md` (raíz) → **reglas de este repo**, para cualquier agente. Claude Code
  lo lee solo, sin `CLAUDE.md` de por medio: este repo es la excepción a la
  regla del import porque commitea directo en `main`, sin PR que revisar.
- `.claude/agents/` → **symlink de carpeta** a `~/.claude/agents/`: subagentes
  propios (explorer, builder, verifier, reviewer, devops, security). Agregar uno es
  crear un archivo. Molde, equipo y formato en otras herramientas:
  [`docs/molde-agente.md`](../../docs/molde-agente.md); flujo de uso:
  [`docs/playbook-desarrollo.md`](../../docs/playbook-desarrollo.md); plantilla del
  `AGENTS.md` de cada proyecto:
  [`docs/plantilla-agents-proyecto.md`](../../docs/plantilla-agents-proyecto.md).
- `settings.json` → **symlink** (cambios se versionan al instante).
- `.claude/hooks/` → scripts de hooks, registrados en `settings.json` con
  `bash ~/.dotfiles/.claude/hooks/<script>`: `block-commands.sh` (`PreToolUse`
  en Bash; deja pasar solo `git push [-u] <remoto> <tipo/rama>` (`feat/`, `fix/`,
  `docs/`…) y frena el resto: sin rama explícita, `main`, `HEAD`, tags,
  refspecs, variables, URLs como remoto y flags de fuerza o borrado. También
  frena `git remote add|set-url`, alias de git, `gh pr merge|review`,
  `gh repo edit|delete`, `gh release`, `gh secret`, `gh api` sobre merges,
  refs o rulesets, claves en el texto de un PR, `sh -c`/`eval`/`xargs` con un
  push, `conenv` y `dotenv-get` fuera de posición de comando (entre comillas, en
  `sh -c`, `eval`, `xargs` o una función: ahí el `ask` no pide confirmación;
  como mira el texto crudo, un mensaje que los nombre también se frena),
  la ruta de `~/.env` o de `/proc/*/environ` en cualquier parte del comando,
  también entre comillas (`grep`, `awk`, `cp`, `source`: `Read(~/.env)` no los
  cubre; buscar ese texto en los docs va con la herramienta Grep), un intérprete que lee el programa de stdin (`python -`, `node -`, heredoc
  a `python`/`node`: queda colgado esperando entrada; `-m` y `-c` pasan), y las librerías fuera del
  proyecto: `npm`/`pnpm -g` y `pip` sin la ruta de un entorno virtual en el
  mismo comando. Necesita `jq` para ignorar el texto entre comillas; sin él, un
  mensaje de commit que diga "push" se bloquea. Es una red de seguridad, no un
  muro: no ve variables, alias ni scripts propios (ni `bash script.sh`, ni
  `python -c`); el respaldo real es la protección de rama en GitHub. Analiza el
  texto completo del comando: un heredoc que nombre un push o un merge se
  bloquea, así que esos archivos se escriben con la herramienta de edición.
  Lleva `"onFailure": "block"`: si el hook no llega a correr (Git Bash que muere
  al arrancar con la máquina cargada), el comando se bloquea en vez de pasar sin
  revisar; el agente reintenta. Si `jq` o el script se rompen, se frena todo
  Bash. El `deny` de `permissions` repite una parte como
  segunda capa),
  `read-status.sh` (`SessionStart`; imprime el `STATUS.local.md` del proyecto,
  con un aviso antes si pasa de 120 líneas, 8.000 caracteres o "Ahora" de 3
  ítems, los topes de `docs/estado-trabajo.md`; del `BACKLOG.local.md` solo
  imprime cuántos ítems tiene y cuándo se revisó, y avisa si pasaron más de 21
  días),
  `plugin-updates.sh` (`SessionStart`; avisa con un `systemMessage` si un
  plugin de un marketplace con `"autoUpdate": false` tiene versión nueva, con
  el comando para actualizarlo. Una vez por día consulta los remotos en segundo
  plano con `git fetch` sobre el clon del marketplace (queda en `FETCH_HEAD`,
  sin mover la rama; ssh sin preguntas y con timeout), así que una versión
  recién salida se avisa en la sesión siguiente; sin red conserva lo que ya
  sabía. En cada sesión compara el caché contra `installed_plugins.json`. Solo
  ve plugins cuya fuente está en el repo del marketplace y que declaran
  `version` en su `plugin.json`; lo prueba la sección 17 de `test-bootstrap.sh`),
  `verify-on-stop.sh` (`Stop`; si el repo versiona un `.claude/verify.sh`, lo
  corre al terminar cada turno y sale con 2 si falla, para que Claude lo
  arregle antes de terminar; con 1 la tarea quedaría como completa. Solo en
  repos bajo `~/repositorios` o `~/.dotfiles` (un repo ajeno clonado ahí
  también corre el suyo); no repite si el repo no cambió desde la última corrida,
  así que una pregunta suelta no dispara tests y un repo ya roto no bloquea cada
  turno; en el reintento avisa y deja terminar para no entrar en bucle; sin `jq`
  avisa con un `systemMessage` en vez de callar. Normaliza las rutas antes de
  comparar (en Git Bash `git` da `C:/...` y `$HOME` `/c/...`), y
  `CLAUDE_VERIFY_ROOTS` acepta `;` como separador para rutas con letra de unidad. El de este repo corre `test-bootstrap.sh`) y
  `format.sh` (`PostToolUse` en Edit/Write; corre Prettier, ruff o rustfmt sobre
  el archivo recién tocado solo si el proyecto ya exige ese formato — el
  comando aparece en su CI, `scripts/`, hooks de git o `package.json`; tenerlo
  configurado no alcanza, porque reformatear un archivo que el proyecto no
  formatea mete ruido en el diff; mejor esfuerzo, nunca bloquea).
  `attribution` vacío (`commit`, `pr`) y `sessionUrl: false` quitan la coautoría
  y el tráiler `Claude-Session:` de commits y PR.
  `permissions.deny` también incluye `Artifact`: los informes visuales se escriben como
  archivo local y nunca se publican en claude.ai. Y bloquea leer secretos
  (`~/.ssh`, `~/.env`, `~/.dotfiles-vault`, `~/.aws`, y `/proc/**/environ`, el
  entorno de cada proceso): deny se evalúa antes que
  allow y que el clasificador de auto mode, así que es la única garantía. Cubre
  la herramienta Read y comandos simples (`cat`), no lo que abre un script por
  dentro (para eso, el sandbox, todavía sin activar: `python3 -c`, una variable
  con la ruta, `ps eww` o leer la memoria de un proceso siguen llegando). Las shells no exportan `~/.env`: `ask` pide
  confirmación para `conenv` y `dotenv-get`, la vía directa de un agente a esos
  tokens. Los `settings.local.json` no acumulan
  `allow` amplios (`git *`, `node *`, `Read` del home). Solo rigen en Claude Code; en Codex y opencode las mismas reglas son texto. En
  Windows necesitan bash (sin verificar). `skillOverrides` apaga
  `/auto-mode-setup`: guarda su resultado en `~/.claude/settings.json`, que acá
  es este archivo versionado y público; `autoMode` no se lee de
  `settings.local.json` ni del `settings.json` del proyecto.
- **Los plugins ya viajan solos, gratis:** `/plugin marketplace add` y
  `/plugin install` escriben `extraKnownMarketplaces` y `enabledPlugins` **dentro
  de `settings.json`**, o sea del archivo versionado. Registrar y habilitar un
  plugin en Windows queda aplicado en Fedora con un commit; lo único no versionado
  es el clon en `~/.claude/plugins/`, que se rebaja solo. **Las skills globales de
  `~/.claude/skills/` NO se versionan** (de `~/.claude/` el bootstrap solo enlaza las reglas globales,
  `settings.json` y `agents/`): lo que quieras portable va como plugin, no como carpeta suelta.
- **`.claude-plugin/marketplace.json` (raíz del repo) — marketplace envoltorio.**
  Muchos repos de skills útiles **no publican `marketplace.json`** (algunos ni
  siquiera `plugin.json`), y sin eso `/plugin marketplace add` no los toma: la
  única vía sería clonarlos sueltos en `~/.claude/skills/`, que NO se versiona.
  Este marketplace los declara apuntando a sus repos de origen
  (`"source": {"source": "url", "url": "https://…​.git"}`), así que quedan
  registrados en `settings.json` y viajan solos.
  - **Un `SKILL.md` en la RAÍZ del repo alcanza** — no hace falta
    `skills/<nombre>/SKILL.md`.
  - **El marketplace se declara con `source: github` + `repo`, nunca con una
    ruta local.** Un `claude plugin marketplace add <ruta>` guarda
    `{"source": "directory", "path": "C:\\…"}` — ruta **absoluta**, que en Fedora
    no existe. La forma `github` es la única portable.
  - **Consecuencia: hay que pushear antes de que resuelva.** Registrarlo lee el
    `marketplace.json` **del remoto**, no del working tree; sin push falla con
    `Marketplace file not found`. Los plugins nuevos se agregan editando el JSON
    → commit → push → reiniciar Claude Code.
  - **Nada se pinea a un sha** (a diferencia del marketplace oficial): se sigue
    la rama por default de cada repo upstream. El costo es que un cambio
    upstream entra sin revisión — son repos de terceros. Excepción: un plugin
    que corre código con tus permisos y cuya fuente está fuera del repo del
    marketplace (`plugin-updates.sh` no lo vigila), como `blast-radius`, va con
    `sha`, que se mueve a mano después de leer el diff.
- **Catálogo de skills:** `docs/agent-skills-catalogo.md` documenta el detalle
  técnico de qué está **instalado** hoy y por qué (hooks, invocación,
  solapamientos finos). Lo evaluado y lo descartado no se documenta: lo evalúa
  `librarian` en el momento sobre tus estrellas de GitHub, y los repos que
  rechazás van a la lista **Descartados**. **Actualizar el catálogo en el mismo
  commit** que toque `enabledPlugins` (`settings.json`) o
  `.claude-plugin/marketplace.json`.
- `statusline.sh` → **no se copia**; `settings.json` lo referencia desde el repo.
  Lo verifica la **sección 14 de `test-bootstrap.sh`**. Muestra proyecto vs. cwd
  cuando difieren (`/cd` mueve el cwd, no el proyecto de la sesión — detalle de
  los campos del payload:
  [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#cd-mueve-el-cwd-no-el-proyecto-de-la-sesión)).
- `settings.local.json` → **per-máquina** (permisos con rutas absolutas que
  difieren Linux/Windows). **No está trackeado** (lo cubre el `.gitignore`).
  El bootstrap genera uno solo: el de `~/orchestrator` (`additionalDirectories`
  sobre `~/repositorios` y `~/.dotfiles`), si falta.
- `orchestrator/` → `AGENTS.md` y `CLAUDE.md` de la sesión orquestadora,
  enlazados en `~/orchestrator/` (`docs/sesiones.md`).
- `keybindings.json` → **NO se versiona a propósito**: se usan los defaults de
  Claude Code en ambas máquinas. `Alt+Enter` en Ptyxis ya manda los mismos
  bytes que `shift+enter` en Windows Terminal, sin configurar nada — y
  `shift+enter` real es imposible en Ptyxis/VTE (limitación del terminal, no
  nuestra). Detalle: [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#keybindingsjson-por-qué-no-se-versiona-y-por-qué-shiftenter-es-imposible-en-ptyxis).
- **Atajos que "no funcionan"** casi nunca son un bug del archivo: los bindings
  son **por contexto** (`Task`, `Transcript`, `Scroll`…), no globales. Y el
  **terminal se queda las teclas antes** que Claude (`Ctrl+Shift+K` lo toma
  Windows Terminal, `Ctrl+Shift+C`/`B` los toma Ptyxis/GNOME, `ctrl+s` puede
  morir en el flow control del tty). Los warnings de validación salen con
  `claude --debug` (líneas `[keybindings]`).
- **Updates de plugins — `claude update` actualiza SOLO el CLI:**
  - **`"autoUpdate": true`** en cada entrada de `extraKnownMarketplaces` —
    hay que ponerlo **a mano** en marketplaces de terceros: el default sale de
    una allowlist de nombres oficiales hardcodeada en el binario. Cualquier
    otro nombre arranca en `false`, en silencio. Excepción: los plugins que
    corren código propio con tus permisos y no se re-auditan solos (`watch`)
    van con `false` explícito; `plugin-updates.sh` avisa cuando
    tienen versión nueva.
  - `claude plugin marketplace update [nombre]` refresca el índice;
    `claude plugin update <plugin>` actualiza el código, de a uno — no existe
    un "update all" de plugins.
  - **Trampa: el update compara el string `version`, no el commit.** Sin
    `version` en el manifest, Claude Code usa el sha corto y cada commit
    upstream es una versión nueva (agarra siempre). Con `version` fija, no
    actualiza hasta que el autor la bumpee — para forzar igual: reinstalar
    (`claude plugin install <plugin>@<marketplace> -y`).
  - `installed_plugins.json` guarda un `gitCommitSha` que **queda
    desactualizado** tras un update: no sirve para saber qué commit está
    instalado.
- **Instalar plugins en Windows tras un proxy corporativo** puede fallar por el
  SSL de git (no por Claude Code) — variable `GIT_SSL_CAINFO`, mecanismo
  completo: [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#instalar-plugins-en-windows-lo-bloquea-el-ssl-de-git-no-claude-code).
- **Atajos de los mods (`ui.key`): 50 ms en total por pulsación**, llamadas a la
  API incluidas. El handler abre o cierra el panel y nada más: cargar archivos o
  correr `git` va después, sin esperarlo. Un `ui.key` sin matcher corre en
  cada tecla (también en el prompt): sin trabajo pendiente vuelve `next(e)`
  sin llamar a `$`. Por qué:
  [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#atajos-de-los-mods-el-límite-de-50-ms-de-uikey).
- **Textos de los paneles de los mods en inglés** (secciones, botones, KPI,
  avisos), aunque el usuario hable español, para que los tres paneles sean
  coherentes. Siguen en español lo que el mod lee de archivos del usuario
  (encabezados de `STATUS.local.md`) y los prompts que envía al agente.
- **Mods en varios archivos** (como `file-board/hooks/git.tsx`): el validador
  exige que cada archivo declare con `atom(...)` los atoms que lee o escribe
  (se comparte el valor inicial, no el atom), y que una función importada que
  recibe `$` sea una declaración (`function f($)`), no una flecha.
- **Atajos de los mods:** `alt+f`, `alt+b` y `alt+t` los usa Claude Code; los
  de los mods (`alt+s`, `alt+a`, `alt+e`) se prueban en Linux y Windows.
