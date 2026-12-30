# Harness portable

El harness es la carrocería y el modelo es el cerebro: las reglas, los
agentes, las skills, la seguridad y el estado de trabajo tienen que andar con
cualquier herramienta de agentes (Claude Code, opencode, la que venga) y con
cualquier modelo (Claude, GPT, uno local). Decidido el 20/12/2026.

## Dos capas

| Capa | Qué es | Regla |
|---|---|---|
| **Núcleo** | Lo que define cómo trabajamos | Una sola fuente, escrita sin depender de una herramienta ni de un modelo |
| **Adaptador** | Cómo cada herramienta carga el núcleo | Uno por herramienta; se apoya en el núcleo, nunca al revés |

- El **modelo** no va en el núcleo: cada adaptador elige el cerebro de cada
  agente (el `reviewer` con un modelo, el `builder` con otro).
- La **seguridad** es núcleo en dos partes: la política (qué rutas y comandos
  se niegan) y los scripts que la aplican. Cada adaptador traduce la política
  a sus permisos nativos y llama a los scripts antes de ejecutar. Una
  herramienta que no pueda hacer las dos cosas no se usa en el trabajo.
- Lo **exclusivo de una herramienta** (auto mode, mensajes entre sesiones)
  es un extra del adaptador: nada del núcleo depende de eso.
- Un **modelo local** entra por un adaptador que lo soporte (opencode habla
  con Ollama o LM Studio), sin tocar el núcleo.

Adaptadores: **Claude Code** (completo) y **opencode** (en construcción).
**Codex** comparte `global/AGENTS.md` y las skills, y no tiene adaptador por ahora.

## Inventario

| Pieza | Núcleo | Claude Code | opencode |
|---|---|---|---|
| Reglas globales | `global/AGENTS.md` | Enlace como `~/.claude/CLAUDE.md` | Enlace como `~/.config/opencode/AGENTS.md` (bootstrap) |
| Reglas del proyecto | `AGENTS.md` de cada repo | Lo lee | Lo lee |
| Reglas por área | `.claude/rules/*.md` (contenido) | Carga por `paths:` | A mano: la tabla de `AGENTS.md` dice qué archivo leer antes de tocar un área |
| Docs de proceso | `docs/` (`playbook-desarrollo`, `estado-trabajo`, `sesiones`, `worktrees`, `proyecto-nuevo`) | Punteros desde el global | Igual |
| Agentes | El molde: [`docs/molde-agente.md`](molde-agente.md) | `.claude/agents/*.md` (con `model` y herramientas): el texto se edita acá | `opencode/agents/*.md`, generados con `opencode/build-agents.sh`; el modelo, en la config de cada cuenta |
| Skills propias | `claude-skills/*/SKILL.md` | Plugins del marketplace: `/librarian` | Enlace del bootstrap en `~/.agents/skills/`, que también lee Codex: `@librarian` (en Codex, `$librarian`) |
| Skills de un proyecto | `.agents/skills/<skill>/` del proyecto ("Skills de un proyecto" en `global/AGENTS.md`) | Por el enlace `.claude/skills/<skill>` | Directo, igual que Codex. `/alinear-proyecto` avisa lo que falte |
| Skills de terceros | — | Plugins (`mattpocock-skills`, marketplace) | Por proyecto, con `npx skills add` (lo hace `librarian`); las globales, sin camino todavía |
| Plantillas de proyecto | `git/` y `/alinear-proyecto` (`scripts/check.sh`) | Skill | Igual que las skills propias |
| Política de seguridad | Rutas y comandos negados (hoy en `permissions.deny`) | `permissions.deny` | `policies` de `opencode/opencode.jsonc` (`test-bootstrap.sh` compara las dos listas) |
| Bloqueo de comandos | `harness/check-command.sh` | `.claude/hooks/block-commands.sh` (`PreToolUse` y `PreSkillShellCommand`) | `opencode/plugins/harness-guard` (`execute.before`), enlazado por el bootstrap |
| Sensor de secretos | `git/hooks/pre-commit` | Igual (es de git) | Igual (es de git) |
| Agente `security` | Su rol en el molde | `.claude/agents/security.md` | `opencode/agents/security.md` |
| Guías de seguridad | — | `security-guidance`, `blast-radius` (mod) | Sin equivalente conocido |
| Estado al arrancar | `STATUS.local.md` y `harness/status-context.sh` | `.claude/hooks/read-status.sh` (`SessionStart`) | `instructions` de `opencode/opencode.jsonc`, sin los avisos de topes |
| Verificación al cerrar | `.claude/verify.sh` de cada repo y `harness/verify-project.sh` | `.claude/hooks/verify-on-stop.sh` (`Stop`, frena el cierre) | Al quedar quieta la sesión: pendiente |
| Formato al editar | `harness/format-file.sh` | `.claude/hooks/format.sh` (`PostToolUse`) | Pendiente |
| Sesión orquestadora | `orchestrator/AGENTS.md` | `orchestrator/CLAUDE.md` | Pendiente |
| MCP | Lista de servidores que usamos | `~/.claude.json` (sin versionar) y conectores de claude.ai | Config propia: pendiente |
| Statusline | `.claude/statusline.sh` (un solo script) | Lo llama `statusLine` | `opencode/plugins/statusline`: arma el mismo JSON, corre el script y pinta su salida bajo el prompt, con el ancho que deja libre el indicador de trabajo de la misma fila; oculta la carpeta y la rama nativas (`prompt.footer.location`), que repiten las suyas; `opencode/cli.json` apaga el pie nativo (`opencode.prompt.footer`) para no repetir datos. El usuario de cada cuenta va en `~/.config/statusline/accounts` (local, líneas `work=<usuario>` y `personal=<usuario>`). `cli.json` va por symlink y opencode guarda ahí lo que cambies en sus ajustes: queda como cambio en el repo |
| Mods (paneles) | `claude-skills/<mod>/core/`: lógica y dibujo como árbol neutro (un cambio visual va en `core/view.ts`) | `claude-skills/<mod>/hooks/register.tsx` lo dibuja con los elementos del panel | `opencode/plugins/<mod>/tui.tsx` hace la E/S y `opencode/lib/board-ui.tsx` (común, fuera de `plugins/` para que no se cargue como plugin) dibuja el árbol con OpenTUI en el panel de la sesión. Hecho: Status (alt+s), Subagents (alt+a; la banda va sobre el prompt) y Files (alt+e). Arriba de cada panel van las pestañas Subagents, Status y Files y una × para cerrar, que Claude Code dibuja solo; la de un plugin apagado no aparece. En las terminales que avanzan una columna con emojis que dibujan en dos (☁️, ✏️, 🛠; VTE: Ptyxis y GNOME Terminal), los paneles y la statusline les suman un espacio (`opencode/lib/emoji-fit.tsx`). Diferencias en opencode: los botones van solo con el mouse y, con el foco del otro lado, el primer clic solo lo mueve; `truncate-start` corta por el final; la escritura compara el mtime (no es atómica). En Subagents: no hay estado idle (una hija que termina queda con resultado); las tareas salen solo del último `todowrite` de la sesión principal (`experimental.todo`, prendido en `opencode/opencode.jsonc`); el panel se abre solo al arrancar una tanda salvo que haya otro panel abierto, que la terminal sea tan angosta que lo mostraría a pantalla completa o que se acabe de llegar a la sesión, y al abrirse le devuelve el teclado al prompt. En Files: lo que toca el agente sale de las partes `tool` de los mensajes (`read`, `edit`, `write`, `patch`, `grep`, `glob` y `shell`; de `patch`, los archivos de sus metadatos y el origen de cada movido); al llegar a una sesión se rehace con lo que ya hizo, sin "committed" para lo commiteado antes; los textos dicen "agent" en vez de "Claude" (el nombre lo da el `Host`); git corre sin los hooks del repo, como en Claude Code (`core.hooksPath` a una carpeta vacía propia y `hook.<evento>.enabled=false` para los de la config), sin `core.fsmonitor`, `log.showSignature` ni remotos `ext::`, y no usa un repo bare suelto en la carpeta (`safe.bareRepository=explicit`); va por el entorno (`GIT_CONFIG_COUNT`), para que llegue también al git que lanza gitleaks. Límite: los filtros `clean` del repo corren igual, y un `textconv` corre dentro de gitleaks; Esc no cierra el campo de nueva rama (Enter vacío sí). Subagents y Files pisan los atajos de opencode para ir al inicio y al final de la línea (quedan Home y End) |
| Aviso al retomar desde otra carpeta | — | `.claude/hooks/check-resume-folder.sh` (`SessionStart`, solo `resume`) | Sin equivalente |
| Avisos de plugins | — | `.claude/hooks/plugin-updates.sh` (`SessionStart`) | No aplica |
| Mensajes entre sesiones | Pedido listo para pegar (`docs/sesiones.md`) | `SendMessage` | Un `claude -p` que lo manda (`docs/sesiones.md`); si falla, pegar el pedido a mano |
| Auto mode | — | Nativo | Sin equivalente conocido |

## Contrato de los scripts de `harness/`

Reciben texto plano y contestan con el código de salida; el adaptador traduce
el evento de su herramienta. La cabecera de cada script detalla su uso.

| Script | Entrada | Salida |
|---|---|---|
| `check-command.sh` | El comando por stdin (`--raw`: el evento sin interpretar, si no se pudo extraer) | `0` pasa; `2` prohibido, motivo en stderr. Usa `split-command.awk` para separar lo que se ejecuta de lo que es texto y `read-command.awk` para las otras lecturas; solo abre `awk`, una vez, porque en Windows cada programa puede tardar medio segundo. El adaptador bloquea ante **cualquier** código distinto de 0 |
| `verify-project.sh` | La carpeta | `0` pasa; `1` falla, resumen en stdout; `3` ya fallaba y nada cambió |
| `status-context.sh` | La carpeta | El texto para el contexto |
| `format-file.sh` | El archivo | Siempre `0` |

## Deuda conocida

- El núcleo todavía nombra herramientas de Claude Code: `SendMessage` y
  `ListAgents` en `docs/sesiones.md` y `orchestrator/AGENTS.md`.

## Uso por contexto

- **Personal:** Claude Code con la suscripción propia.
- **Trabajo:** opencode con los modelos de Bedrock de la empresa, cuando su
  adaptador tenga la seguridad del núcleo.
- Los dos adaptadores se mantienen a la par: un cambio del núcleo se prueba en
  los dos. Pasar todo a una sola herramienta (o sumar otra suscripción, como
  Codex) se decide después de usar opencode en serio, sin tocar el núcleo.

## opencode: qué protege cada parte

| Parte | Qué frena | Un proyecto la puede apagar |
|---|---|---|
| `policies` (`~/.config/opencode/opencode.jsonc`) | Rutas de secretos y comandos fijos (merge, push a `main`); confirmación para tokens y despliegues | No: gana la config más amplia |
| Plugin `harness-guard` | Lo mismo escrito de otras formas, y las reglas de `check-command.sh` | Sí, con `"-harness-guard"` en `plugins` |

- La herramienta `grep` sobre un archivo suelto (`~/.env`, `~/.netrc`, `~/.npmrc`…),
  sobre todo el home, `~/.config` o `~/.claude` la frena solo el plugin. Si no carga (por ejemplo, tras actualizar opencode), opencode sigue sin
  él: después de actualizar, probar que un `grep` sobre `~` se bloquee.
- En Windows, el plugin y la statusline usan el `bash` de Git (el del `git` del
  `PATH`, o `OPENCODE_GIT_BASH_PATH`), no el de WSL. Sin él, el plugin bloquea
  todos los comandos. Las rutas con `\` se revisan igual que las de Linux.
- La config global es un enlace a este repo público: los MCP y los modelos nunca
  van ahí (`opencode mcp add` global guarda sus tokens). Los MCP van en la config
  del proyecto y los modelos en la de la cuenta; `test-bootstrap.sh` falla si
  aparece otra clave.
- La config de un proyecto gana sobre la global y la de la cuenta, salvo en
  `policies`: puede apagar `harness-guard`, cambiar un agente o fijar el modelo.
  `/alinear-proyecto` lo avisa.
- También se niegan el `.env` de otro proyecto por ruta absoluta,
  `ssh -i ~/.ssh/clave` (usar un alias de `~/.ssh/config`), `kubectl --kubeconfig`
  con la ruta de `~/.kube` y un commit que nombre uno de esos archivos.
- No se frena copiar o recorrer por shell la carpeta entera (`cp -r ~/.kube x`,
  `grep -r x ~/.config`).
- Piden confirmación, también con permisos automáticos: los comandos que
  imprimen un token (`gh auth token`, `rclone config show`…) y los que publican o
  borran afuera (`vercel`, `wrangler`, `terraform`, publicar un paquete o correr un script
  `deploy`), salvo algunos subcomandos de lectura o locales. Corren sin preguntar
  `aws`, `kubectl`, un script de despliegue con otro nombre y el programa llamado por
  su ruta o detrás de otro (`./node_modules/.bin/wrangler`, `timeout 60 npx …`).
- Una prohibición de una carpeta o proyecto va en `policies`: los agentes de solo
  lectura tapan las que estén en `permissions`.
- Es una red contra errores, no una jaula: el shell corre con los permisos del
  usuario. En `main`, la barrera firme es la protección de rama.
- No abrir opencode en el home: ahí las rutas son relativas y `external_directory`
  no aplica.

## opencode: cuenta personal y del trabajo

Como `claude` y `claude-smg`, la cuenta se elige al abrir, sin importar la carpeta:

| Comando | Cuenta | Proveedores |
|---|---|---|
| `opencode` | Personal | Los que conectes con `/connect` o un modelo local |
| `opencode-smg` | Trabajo | Bedrock de la empresa |

- `opencode-smg` carga `~/.config/opencode-smg/opencode.json` con `OPENCODE_CONFIG` y
  renueva el login de AWS si venció. Usa un servidor propio (`--standalone`): el de fondo
  es compartido y se queda con la cuenta de quien lo arrancó. Al cerrar la ventana se
  corta lo que esté corriendo; se retoma con `opencode-smg -s <id>`, no con `opencode`.
  Ese archivo es local de cada PC (datos de la
  empresa): `model`, los modelos de los agentes, y `profile` y `region` en
  `providers.amazon-bedrock.settings`.
- La cuenta del trabajo muestra solo Bedrock (`provider.use` en sus `policies`) y,
  de Bedrock, solo los modelos probados: el catálogo de opencode lista todos los
  que existen, no los que la cuenta tiene habilitados. Sin filtro por patrón, el
  resto lleva `disabled: true`; un modelo nuevo del catálogo aparece hasta volver
  a generarlos (en `KEEP`, los que quedan; lo configurado en ellos se conserva):

  ```bash
  C=~/.config/opencode-smg/opencode.json
  KEEP='^global\.(openai\.gpt-6\.3-astra|anthropic\.claude-(sonnet|haiku)-5-5)$'
  ids=$(OPENCODE_CONFIG=$C opencode models | sed -n 's#^amazon-bedrock/##p')
  jq --arg ids "$ids" --arg keep "$KEEP" '.providers["amazon-bedrock"].models =
    ((.providers["amazon-bedrock"].models // {} | map_values(select(.disabled | not))) +
     ($ids | split("\n") | map(select(length > 0 and (test($keep) | not)))
      | map({(.): {disabled: true}}) | add))' "$C" > "$C.tmp" && mv "$C.tmp" "$C"
  ```
- Las reglas, los agentes y las prohibiciones son los mismos en las dos cuentas.
- Un modelo por defecto o por agente para la cuenta personal iría en otro archivo
  local, nunca en la config global del repo.

## opencode: agentes y modelos

- Un agente se edita en `.claude/agents/` y después se corre
  `opencode/build-agents.sh`, que copia el texto y traduce `tools` a permisos.
  `test-bootstrap.sh` falla si quedaron distintos.
- Los agentes globales no llevan modelo: usan el de la sesión. El de cada uno va
  en la config de la cuenta (`~/.config/opencode-smg/opencode.json` en el trabajo),
  que se suma al agente global:

  ```json
  "agents": {
    "builder":  { "model": "amazon-bedrock/<modelo>#medium" },
    "reviewer": { "model": "amazon-bedrock/<modelo>#high" },
    "explorer": { "model": "amazon-bedrock/<modelo-chico>#low" }
  }
  ```

  Lo que va después de `#` es el nivel de razonamiento (`effort` en Claude Code).
- El orquestador es la sesión principal, con el `model` de la cuenta.
- **Respuestas cortas:** lo que en Claude Code es `outputStyle: Concise`, en opencode solo
  existe para los modelos GPT (verbosidad `low`). En Bedrock va en el cuerpo del pedido, en
  `providers.amazon-bedrock` de la config de la cuenta: `settings.textVerbosity` se ignora sin aviso (probado con la
  v2.7.0). La statusline lo muestra como `🎨 Concise`.

  ```json
  "providers": { "amazon-bedrock": { "models": {
    "<modelo-gpt>": { "body": { "additionalModelRequestFields": { "text": { "verbosity": "low" } } } }
  } } }
  ```

## Al sumar algo al harness

- Si es una regla, un rol de agente, una skill o un chequeo de seguridad, va
  al núcleo, escrito sin depender de una herramienta.
- Si solo existe en una herramienta, va a su adaptador y se anota en la tabla
  de arriba qué hace la otra (o que no tiene equivalente).
