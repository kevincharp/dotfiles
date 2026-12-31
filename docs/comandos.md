# Referencia de comandos

Todo lo que agregan los shells del repo (`bashrc` / `zshrc` / `profile.ps1`),
agrupado por categoría. En la terminal tenés esta misma ayuda con **`dothelp`**
(menú interactivo con fzf) o `dothelp <filtro>` (listado estático).

Convención de las plantillas: `<arg>` = requerido · `[arg]` = opcional.

**Disponibilidad:** salvo que se indique lo contrario, los comandos existen en
los tres shells (bash, zsh y PowerShell). Los marcados *(Linux)* viven solo en
bash/zsh; los *(Windows)* solo en PowerShell.

---

## Git — flujo diario

| Comando | Qué hace |
|---|---|
| `gs` / `gst` | `git status` / `git status -sb` |
| `ga` / `gc` / `gcm "msg"` / `gcmm "msg"` | add / commit / commit -m |
| `gca` / `gcam "msg"` | amend / amend con mensaje nuevo |
| `gl` / `glo` / `glg` | log gráfico corto (15) / medio (30) / completo con todas las ramas |
| `gpl` / `gp` / `gpf` / `gpo` | pull / push / push --force-with-lease / push origin |
| `gco` / `gcb` / `gnew` | checkout / checkout -b (ambos alias del mismo gesto) |
| `gb` / `gbd` / `gbr` / `gbra` | branch / branch -d / branch -vv / branch -a -vv |
| `gsta` / `gstp` | stash / stash pop |
| `grh` / `grs` | reset HEAD / reset --soft |
| `grls` | remote -v |

## Git — helpers con lógica

| Comando | Qué hace |
|---|---|
| `gsw <rama>` | Switch inteligente: usa la rama local, trackea la remota, o la crea si no existe |
| `gsync` | `fetch --all --prune` + `pull --rebase --autostash` |
| `gup` / `gpsu` | Set upstream de la rama actual / push inicial con tracking |
| `gfixup [commit]` | `commit --fixup` (HEAD por defecto) |
| `gundo` | Deshace el último commit conservando los cambios |
| `gclean` | Borra archivos sin trackear (muestra preview y pide confirmación) |
| `gprune` | Borra ramas locales ya mergeadas |
| `gcleanbranches` | Borra ramas cuyo upstream remoto ya no existe (`[gone]`) |
| `gcoi` *(Linux)* | Checkout interactivo de ramas con fzf |
| `gwork [dir]` *(Linux)* | `cd` al directorio de trabajo (`$work` por defecto) |
| `gbrowser <alias>:<grupo>` *(Windows)* | Lista los repos de un namespace GitLab/GitHub vía API |

## Git — identidades por perfil

Requieren el vault (ahí viven los nombres y emails).

| Comando | Qué hace |
|---|---|
| `gclone <url> [dir] [-p perfil]` | Clona y aplica la identidad del perfil (nombre, email, autocrlf, rebase). Sin `-p` deduce el perfil del host alias del remoto o de la carpeta de contexto; un `dir` que ya existe se usa como carpeta padre |
| `gset-profile <perfil>` | Aplica un perfil a un repo ya existente |
| `ginit <perfil> [path]` | `git init` + perfil + `.gitignore` y `AGENTS.md` base (plantillas `git/gitignore-proyecto` y `git/agents-proyecto.md`) + sensor de secretos (`git/hooks/pre-commit`, gitleaks) |
| `gremote <alias-ssh> <ns/repo> [nombre]` | Agrega/actualiza un remote usando un host alias SSH |

## SSH y vault

| Comando | Qué hace |
|---|---|
| `ssh-newkey <nombre>` | Genera un par ed25519, lo cifra con age y lo deja listo en el vault (con alta opcional en `ssh/config`) |
| `vault-sync` | Pull del vault + aplica `ssh/config` + desencripta las claves que falten + restaura `~/.env` si falta |
| `env-save` | Cifra `~/.env` con age y lo guarda en el vault (`env/env.age`); correrlo al agregar o rotar un token |
| `env-load` | Pull del vault y reemplaza `~/.env` con `env/env.age` (en la otra PC, tras rotar); antes muestra qué nombres cambian y pide confirmación |
| `conenv NOMBRE... -- comando` | Corre el comando con solo esas variables de `~/.env` (en PowerShell: `conenv NOMBRE { comando }`) |

## Sistema / procesos

| Comando | Qué hace |
|---|---|
| `port <puerto>` | Muestra qué proceso escucha en ese puerto |
| `killport <puerto>` | Mata el proceso que escucha en ese puerto |
| `killdev` | Mata lo que escuche en puertos comunes de dev (3000, 4200, 5173, 8080…) |
| `backup-repos` *(Windows)* | Espeja `~/repositorios` en el OneDrive de la empresa (`Respaldos\repositorios`), sin lo regenerable (`node_modules`, `.venv`, `target`, artefactos…); a mano, cada tanto |
| `update-all` | Actualiza lo que el gestor de paquetes no cubre (Linux: dnf+flatpak+npm+openlogi+Claude Code; si Firefox está abierto y viene una actualización suya, pide cerrarlo antes; y al final avisa —sin actualizar— si ya salió la próxima Fedora con el comando para migrar · Windows: winget+npm+Claude Code) |
| `battery-limit [status\|on\|off]` *(Linux)* | Tope de carga ~80 % en Lenovo (conservation mode) |
| `rdp [texto]` *(Linux)* | Conecta por Remmina al perfil cuyo nombre contiene el texto; sin texto, lista los perfiles |

## Navegación / archivos

| Comando | Qué hace |
|---|---|
| `y` | yazi con *cd-on-exit*: al salir quedás en el último directorio navegado |
| `open [ruta]` | Abre archivo/carpeta con la app por defecto del sistema |
| `edit <archivo>` | Abre en VSCode si está; si no, nvim (Windows: Notepad) |
| `z <patrón>` | zoxide: salta al directorio más usado que matchee |
| `ll` / `la` / `ls` | Listados con eza (íconos, dirs primero) o fallback nativo |
| `vi` / `vim` / `nano` | Todos apuntan a nvim |
| `mkdirp` | `mkdir -p` |

**Solo Windows** (emulan comandos que en Linux son nativos): `cat`, `grep`,
`find`, `head`, `tail`, `tailf`, `which`, `less`, `touch`, `rmrf`, `lss`,
`export`, `unset`, `echolf`, `cd -`, `open-here`.

## Historial

| Comando | Qué hace |
|---|---|
| `↑` (flecha arriba) | Lista vertical del historial en fzf, filtrada por **prefijo** con lo ya tipeado (estilo PSReadLine ListView) |
| `Ctrl+R` | Búsqueda difusa por cualquier parte del comando |
| `clear-history [patrón]` | Sin argumentos vacía todo el historial (confirma antes); con patrón borra solo las líneas que matcheen (ideal para sacar un token pegado por error) |
| `edit-history` | Abre el archivo de historial en el editor |
| `claude-clean [-n] [-y] [--days N]` | Limpia la basura regenerable de `~/.claude` (historial, file-history, caches, snapshots, sesiones huérfanas, backups viejos). Muestra qué borra y cuánto libera, y confirma. Con `--days N` borra también conversaciones de más de N días. No toca memoria, skills, settings ni credenciales. En PowerShell: `-DryRun -Yes -Days N` |

## Nube (iCloud vía rclone) *(Linux)*

Requieren configurar el remote una vez con `rclone config` (pide Apple ID + 2FA).

| Comando | Qué hace |
|---|---|
| `icloud-mount` / `icloud-umount` | Monta/desmonta iCloud Drive en `~/icloud` |
| `icloud-ls [carpeta]` | Lista sin descargar |
| `icloud-pull <origen> <destino>` | Descarga incremental en paralelo |
| `icloud-move <origen> <destino>` | Como pull pero **borra de iCloud** lo copiado (antes muestra la lista y el total por extensión, y pide confirmación) |

## Dotfiles / configuración *(Linux)*

| Comando | Qué hace |
|---|---|
| `dothelp [filtro]` | Esta misma ayuda, en la terminal |
| `ptyxis-save` / `ptyxis-load` | Vuelca al repo / restaura la config de la terminal Ptyxis (dconf) |
| `gnome-save` / `gnome-load` | Ídem para GNOME (atajos, dock, extensiones) — ver [arquitectura](arquitectura.md#dconf) |

## Herramientas

| Comando | Qué hace |
|---|---|
| `opencode-smg` | Lanza opencode con la cuenta Bedrock del trabajo desde cualquier carpeta (renueva el login si expiró); `opencode` solo es la cuenta personal. Ver [harness portable](harness-portable.md#opencode-cuenta-personal-y-del-trabajo) |
| `claude-smg` | Lanza Claude Code contra AWS Bedrock con perfil SSO (renueva el login si expiró). Ver [instalación](instalacion.md#aws-sso--bedrock-opcional) |
