#!/bin/bash
# Uso: check-command.sh [--raw] < comando. Sale con 2 y el motivo en stderr si el comando está
# prohibido; con 0 si pasa. No depende de ninguna herramienta: cada adaptador le pasa el comando.
# Frena todo `git push` salvo `git push [-u] <remoto> <tipo/rama-del-ticket>`, el merge y la edición
# de PR/repos con `gh`, y las librerías instaladas fuera del proyecto (npm/pnpm -g, pip fuera de un
# entorno virtual), `conenv`/`dotenv-get` fuera de posición de comando y `~/.env` nombrado
# en los argumentos. Es una red de seguridad: no ve variables, alias ni
# scripts propios; el respaldo real es la protección de rama en GitHub.
set -f
# Sin estas herramientas ninguna regla coincide y pasaría todo.
for tool in cat sed grep tr wc awk; do
    command -v "$tool" >/dev/null 2>&1 || { echo "Bloqueado: falta $tool para revisar el comando." >&2; exit 2; }
done
# Presentes pero rotas también dejarían pasar todo.
[ "$(printf 'a"b' | tr '"' ' ' | sed -E 's/(b)/c/' | grep -Eo 'c$')$(printf 'a\n' | wc -l | tr -d ' ')" = c1 ] ||
    { echo "Bloqueado: tr, sed, grep o wc no funcionan y no se pudo revisar el comando." >&2; exit 2; }
raw_command=$(cat) || { echo "Bloqueado: no se pudo leer el comando." >&2; exit 2; }
quoted='QQQ%QQQ'
start='(^|[^[:alnum:]_.-])'
sp='[[:space:]]'
# Envoltorios que ejecutan un texto citado o lo que reciben: no se ve qué corren.
wrapper="(^|[^[:alnum:]_])(((ba|z|da|k)?sh(${sp}+[^[:space:];|&]+)*${sp}+-[a-z]*c[a-z]*)|(ba|z|da|k)?sh${sp}*<<<|eval|xargs|[|]&?${sp}*((sudo|env|command|exec)${sp}+)*([^[:space:];|&]*/)?(ba|z|da)?sh)([][:space:];|&()\"'\`]|\$)|(^|[^[:alnum:]_])(source|[.]|(ba|z|da|k)?sh)${sp}[^;|&]*[<=][(]"
runs_text="${start}(trap|watch|foreach|bisect${sp}+run|rebase${sp}[^;|&]*(-x|--exec))([[:space:]=]|\$)"
# Las redirecciones no son argumentos; paréntesis, llaves y backticks no esconden un comando.
normalize() {
    sed -E 's/&>>?|[0-9]*(>>|>[|]|>&|>|<>|<&)/>/g; s/>[[:space:]]*[^][:space:];|&<>()`]*/ /g
        s/(^|[^<])<[[:space:]]*[^][:space:];|&<>()`]+/\1 /g; s/(git|gh)[.]exe/\1/Ig' | tr '\t(){}`' '     ;'
}
# Windows separa las rutas con `\`: otra lectura, solo para las rutas, las pasa a `/`.
slashed=$raw_command
# En el evento crudo una `\` sola es un escape (salto, comilla), no un separador.
[ "${1:-}" != --raw ] || slashed=$(printf '%s' "$slashed" | sed -E 's#\\\\#/#g; s#\\[nrt]# ; #g; s#\\"##g')
slashed=$(printf '%s' "$slashed" | sed -E 's#\\+#/#g' | tr -d "\"'" | tr '\n' ';')
# opencode en Windows llama a este script con la ruta en `\`.
here=${BASH_SOURCE[0]//\\//}
if [ "${1:-}" = --raw ]; then
    # El adaptador no pudo extraer el comando y pasa el evento crudo, con los saltos y comillas escapados.
    raw_command=$(printf '%s' "$raw_command" |
        sed -E 's/\\\\\\n/ /g; s/\\\\//g; s/\\[nr]|\\u[0-9a-fA-F]{4}/ ; /g; s/\\t|\\"/ /g')
    simple=$raw_command
    split=
    unquoted=$raw_command
else
    # El texto entre comillas se reemplaza por un marcador: un mensaje de commit que nombra un comando
    # no lo ejecuta, pero la posición del argumento sigue contando. Se hacen dos lecturas, una simple y
    # una que sigue las reglas del shell, y las dos tienen que pasar: lo que una no ve lo ve la otra.
    simple=$(printf '%s' "$raw_command" | sed -zE "s/\"[^\"]*\"/$quoted/g; s/'[^']*'/$quoted/g" |
        sed -E 's/(^|[[:space:]])#.*$//' | tr '\n' ';')
    split=$(printf '%s' "$raw_command" | LC_ALL=C awk -f "${here%/*}/split-command.awk") ||
        { echo "Bloqueado: no se pudo separar el comando para revisarlo (comillas o paréntesis ambiguos): escribilo más simple o en un archivo tmp-." >&2; exit 2; }
    split=$(printf '%s' "$split" | tr '\n' ';')
    unquoted=$(printf '%s' "$raw_command" | sed -zE 's/\\\n//g' | tr '\n' ';')
    raw_command=$(printf '%s' "$raw_command" | tr '\n' ' ')
fi
# Sin comillas ni barras invertidas: `~/'.env'` y `-X "PUT"` se leen igual que sin ellas.
unquoted=$(printf '%s' "$unquoted" | tr -d "\"'\\\\")
command_line="$simple ; $split"
# Con un envoltorio, lo citado se ejecuta: también se revisa como comando.
wrapped=
if printf '%s' "$raw_command" | grep -Eq "$wrapper|$runs_text"; then
    wrapped=1
    command_line="$command_line ; $unquoted"
fi
command_line=$(printf '%s' "$command_line" | normalize)

matches() { printf '%s' "$command_line" | grep -Eq "$1"; }
matches_i() { printf '%s' "$command_line" | grep -Eiq "$1"; }
unquoted_matches() { printf '%s' "$unquoted" | grep -Eq "$1"; }
unquoted_matches_i() { printf '%s' "$unquoted" | grep -Eiq "$1"; }
raw_matches() { printf '%s' "$raw_command" | grep -Eq "$1"; }
block() { echo "Bloqueado: $1" >&2; exit 2; }
# $1: programa y subcomando; $2: opciones que mandan datos. Mira solo los argumentos de ese programa:
# el `-d` de un `cut` que viene después no cuenta. Con GET o HEAD explícito es lectura.
writes() {
    local args
    args=$(printf '%s' "$command_line" | grep -Eo "$start$1($sp[^|;&]*|\$)") || return 1
    # `"" -X` pegados son una opción; con xargs o sh -c los argumentos pueden venir de otro lado.
    args=$(printf '%s' "$args" | sed "s/$quoted-/ -/g")
    [ -z "$wrapped" ] || args="$args $(printf '%s' "$unquoted" | tr '\n' ' ')"
    local read_only="$sp(-[[:alpha:]]*X|--method|--request)[[:space:]=]*(GET|HEAD)($sp|\$)"
    printf '%s' "$args" | sed -E "s/$read_only/ /g" |
        grep -Eq "$sp(-[^-[:space:]]*X|--method|--request|-[[:alpha:]-]*$quoted)" && return 0
    # Un GET que sigue a otra opción puede ser su valor (`-H -X GET`), y --next empieza otro pedido.
    printf '%s' "$args" | grep -Ev "(^|$sp)[^-[:space:]][^[:space:]]*$read_only" | grep -Eq "$sp($2)" && return 0
    printf '%s' "$args" | grep -Eq "$sp(--next|-:)" && return 0
    # Una opción entre comillas llega como marcador.
    raw_matches "$sp[\"']-(-[a-z]|[[:alpha:]]*[XfFdT])"
}
branch_re='^(feat|fix|docs|chore|refactor|test|perf|build|ci|style|revert)/[A-Za-z0-9._/-]+$'

# Opciones de git antes del subcomando, incluidas las que llevan el valor separado.
git_opts="(${sp}+(-[cC]|--git-dir|--work-tree|--namespace|--config-env)${sp}+[^[:space:];|&]+|${sp}+-[^[:space:];|&]+)*"
# Un verbo de git o gh entre comillas, o una palabra armada con comillas, esconde lo que se ejecuta.
matches "${start}(git|gh)${sp}+$quoted|${start}git$git_opts${sp}+(-c${sp}*|--config-env[=[:space:]]+)$quoted|${start}gh${sp}+(pr|repo|release|secret|ruleset|alias|extension)${sp}+$quoted|${start}(git|gh)${sp}[^|;&]*([[:alnum:]]$quoted|${quoted}[[:alnum:]])|${quoted}${sp}+(push|pr${sp}+merge)" &&
    block "no escribas el comando de git o gh entre comillas ni partido con comillas: escribilo directo."

# Cada `git push` debe ser: [-u|--set-upstream] <remoto> <tipo/descripcion>. Nada de main, HEAD, tags,
# refspecs, variables, marcadores de texto citado ni flags de fuerza o borrado.
while IFS= read -r full; do
    [[ "$full" =~ ${sp}(stash|subtree)${sp}+push ]] && continue
    push_args=${full#*[[:space:]]push}
    positional=()
    for word in $push_args; do
        case "$word" in
            -u|--set-upstream) ;;
            -*) block "solo se permite git push -u <remoto> <rama-del-ticket>: sin el flag $word." ;;
            *) positional+=("$word") ;;
        esac
    done
    [ "${#positional[@]}" -eq 2 ] || block "indicá remoto y rama: git push -u origin <tipo/rama-del-ticket>."
    remote=${positional[0]}
    branch=${positional[1]}
    [[ "$remote" =~ ^[A-Za-z0-9._-]+$ && "$remote" != . ]] ||
        block "el remoto tiene que ser un nombre (origin), no una URL ni una variable."
    [[ "$branch" =~ $branch_re && "$branch" != *..* && "$branch" != *//* && "$branch" != */ && "$branch" != *.lock ]] ||
        block "la rama tiene que ser tipo/descripcion (feat/, fix/, docs/…): el push de main, tags, HEAD o variables lo hace el usuario."
done < <(printf '%s' "$command_line" |
    grep -oE "${start}git(${sp}[^|;&]*)?${sp}push(${sp}[^|;&]*|\$|[|;&].*)")

# Lo que cambia el destino, la configuración o los alias del push.
matches "${start}git${sp}([^|;&]*${sp})?remote${sp}+(add|set-url|rename|remove|rm|set-head|set-branches|prune)" &&
    block "cambiar remotos lo hace el usuario."
# Cada `git config` por separado: leer después de escribir no habilita la escritura. Una clave entre
# comillas no se ve, así que cuenta como prohibida.
printf '%s' "$command_line" |
    grep -Eio "${start}git${sp}([^|;&]*${sp})?config(${sp}[^|;&]*(alias|remote[.]|url[.]|core[.]sshcommand|push[.]|include)|(${sp}+(set|unset|-[^[:space:];|&]+))*${sp}+$quoted)[^|;&]*" |
    grep -Eqv "${sp}(--get|--get-all|--get-regexp|--list|-l|--show-origin)" &&
    block "no cambies la configuración de remotos, alias o push de git, ni escribas la clave entre comillas."
matches "${start}git${sp}([^|;&]*${sp})?send-pack" && block "send-pack lo hace el usuario."
matches_i "${start}git$git_opts${sp}+(-c${sp}*|--config-env[=[:space:]]+)(alias|remote|url|core[.]sshcommand|push|include)|GIT_CONFIG_(COUNT|KEY|PARAMETERS)" &&
    block "no pases configuración de alias, remotos o push por -c ni por variables de git."

# gh: el agente abre PRs, pero no los mergea ni los aprueba ni toca el repo.
matches "${start}gh${sp}([^|;&]*${sp})?pr${sp}+(merge|review)" &&
    block "el merge y la aprobación de un PR los hace el usuario desde GitHub."
matches "${start}gh${sp}([^|;&]*${sp})?(repo${sp}+(edit|delete|rename|archive)|release${sp}+(create|delete|edit)|secret|ruleset|alias|extension)" &&
    block "ese cambio en GitHub lo hace el usuario."
if matches "${start}gh${sp}([^|;&]*${sp})?api${sp}"; then
    # Leer esas rutas (GET) está bien; escribirlas (-X, o campos -f/-F que vuelven POST) no.
    if writes "gh${sp}([^|;&]*${sp})?api" '-[^-[:space:]]*[fF]|--field|--raw-field|--input' &&
        unquoted_matches '/(merge|reviews|contents|collaborators|keys|dispatches|rulesets|protection|hooks|releases|transfer)|git/(refs|commits)|/branches/|/actions/secrets'; then
        block "gh api que escribe sobre merges, refs, ramas, rulesets, secretos, revisiones o contenido lo hace el usuario."
    fi
    raw_matches "mutation[^|;&]*(mergePullRequest|enablePullRequestAutoMerge|addPullRequestReview|deleteRef|updateRef|createRef|updateBranchProtectionRule|deleteBranchProtectionRule|deleteRepository|updateRepository|closePullRequest|createCommitOnBranch)" &&
        block "esa mutación de GitHub la hace el usuario."
    unquoted_matches_i "(-[[:alpha:]]*X|--method)[[:space:]=]*(PATCH|DELETE)" && unquoted_matches 'repos/[^/ ]+/[^/ ;]+([[:space:];]|$)' &&
        block "modificar o borrar el repo con gh api lo hace el usuario."
fi
unquoted_matches_i 'api[.]github[.]com' &&
    writes '(curl|wget)' '-[^-[:space:]]*[dFT]|--(data|json|form|upload-file|post-|body-)' &&
    block "no llames a la API de GitHub con curl para escribir."

# Envolver el comando en sh -c, eval o xargs esconde el texto: se pide escribirlo directo.
if raw_matches "$wrapper" &&
    raw_matches "(^|[^[:alnum:]_])(git${sp}([^|;&]*${sp})?push|gh${sp}([^|;&]*${sp})?pr${sp}+merge)"; then
    block "no envuelvas un push ni un merge en sh -c, eval o xargs: escribilo directo."
fi
# Los tokens de ~/.env piden confirmación (`ask` en los permisos), que solo ve el comando escrito
# directo: entre comillas, en sh -c, eval, xargs o el cuerpo de una función, no.
# Cada mención tiene que estar en posición de comando: una directa no habilita otra envuelta.
token_cmds=$(printf '%s' "$raw_command" | grep -Eo "(^|[^[:alnum:]_-])(conenv|dotenv-get)([^[:alnum:]_-]|\$)" | wc -l)
direct_cmds=$(printf '%s' "$simple" | tr '\t(){}' '     ' | grep -Eo "(^|[;&|\`]|\\$)${sp}*(conenv|dotenv-get)([[:space:]]|\$)" | wc -l)
# Un heredoc o un pipe a un shell pone el cuerpo en posición de comando sin que el `ask` lo vea.
{ [ "$token_cmds" -gt "$direct_cmds" ] || { [ "$token_cmds" -gt 0 ] && raw_matches "<<|$wrapper"; }; } &&
    block "escribí conenv o dotenv-get como comando directo (sin comillas ni envoltorios) para que pida confirmación."
# ~/.env se lee con conenv/dotenv-get; Read(~/.env) no cubre grep, awk, cp ni source; el entorno de
# un proceso (/proc/*/environ), igual. La ruta se compara escrita y resuelta (`//`, `/./`, `x/../`). No ve
# una búsqueda recursiva desde el home, `env -C` ni `../.env` desde una carpeta del home.
paths="$unquoted ; $slashed"
paths="$paths ; $(printf '%s' "$paths" | sed -E ':a
s#/(\./)*/#/#g; s#/\./#/#g; s#/[^][:space:]/;|&<>()]+/\.\./#/#; ta')"
# Sin distinguir mayúsculas, como el disco de Windows.
paths_match() { printf '%s' "$paths" | grep -Eiq "$1"; }
# Un comodín que puede dar `.env`; `.[0]` de jq no lo es.
env_glob='[.](e(nv?)?[][*?{]|[*?]|\[[^][:space:]]*e|\{[^[:space:]}]*env)'
# El home, y su carpeta en Windows: C:/Users/x, y /c/Users/x o /mnt/c/Users/x desde bash.
home_vars='~[[:alnum:]_-]*|\$HOME|\$\{HOME[^}]*\}|\$\{?env:(USERPROFILE|HOMEPATH|HOME)\}?|%(USERPROFILE|HOMEPATH)%|/home/[^/[:space:];&|]+'
win_disk='([a-z]:|(/mnt|/cygdrive)?/[a-z])/+users'
home_end='[)]?(/\.\./[^/[:space:];&|]+)?'
# Suelto en el comando tiene que empezar ahí: `src/a/users/b` es la carpeta de un proyecto.
home="($home_vars|((^|[^[:alnum:]])[a-z]:|(^|[^[:alnum:]_./-])(/mnt|/cygdrive)?/[a-z])/+users/[^/;&|]+)$home_end"
# PowerShell también une las partes con `$HOME + "/x"` o `Join-Path $HOME /x`.
in_home="$home($sp*[+]?$sp*)?/"
# Entrar al home, también con los nombres de PowerShell y cmd; Join-Path arma la ruta por partes.
word='(^|[^[:alnum:]_./-])'
enter="$word(cd|chdir|sl|set-location|pushd|push-location|join-path)(/d)?($sp+(-[^[:space:]]*|/d))*$sp+"
enters_home() { paths_match "$word(cd|pushd)$sp*([;&|]|\$)|$enter($home_vars|$win_disk/[^/;&|]+)$home_end/?[.]?/?([;&|)[:space:]]|\$)"; }
bare="(^|[^[:alnum:]_./-])([.]/)*"
{ paths_match "$in_home\\.env(\\.vault\\.tmp)?([^[:alnum:]._-]|\$)|/proc/[^[:space:]]*environ" ||
    paths_match "$home/([.](e(nv?)?)?[][*?{]|\\{[^[:space:]]*[.]e)" ||
    { enters_home && paths_match "$bare([.]env([^[:alnum:]._-]|\$)|$env_glob)"; } ||
    { paths_match "$enter(/home|$win_disk)/?([;&|)[:space:]]|\$)" &&
        paths_match "$bare[^/[:space:];&|]+/([.]env([^[:alnum:]._-]|\$)|$env_glob)"; }; } &&
    block "no leas ni copies ~/.env ni el entorno de un proceso: usá conenv o dotenv-get, que piden confirmación."

# Archivos sueltos con credenciales de otros programas; las carpetas enteras las niega cada adaptador.
credentials='[.](netrc|git-credentials|npmrc|docker/config[.]json|claude/[.]credentials[.]json)([^[:alnum:]._-]|$)'
{ paths_match "$in_home$credentials" || { enters_home && paths_match "$bare$credentials"; }; } &&
    block "ese archivo guarda credenciales: usá el programa dueño (npm, docker, git…) sin abrirlo."

# Un PR o un issue en un repo público no lleva claves.
if raw_matches "gh${sp}([^|;&]*${sp})?(pr|issue)${sp}+(create|comment|edit)" &&
    raw_matches 'ghp_[A-Za-z0-9]{20,}|github_pat_|gho_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|AGE-SECRET-KEY-|age1[a-z0-9]{50,}'; then
    block "el texto del PR o del issue parece traer una clave."
fi

if matches "${start}(npm|pnpm|bun)( [^|;&]*)? (-g|--global)([ =]|\$)" &&
    matches ' (install|i|add|update|upgrade)( |$)'; then
    block "no instales librerías globales; declarálas en el package.json del proyecto."
fi
matches "${start}yarn( [^|;&]*)? global add" &&
    block "no instales librerías globales; declarálas en el package.json del proyecto."

# Un pip ya activado en otro comando no se ve: hace falta la ruta del entorno en el mismo comando.
if matches "${start}(pip3?|python3? -m pip3?) install( |\$)" && [ -z "${VIRTUAL_ENV:-}" ] &&
    ! printf '%s' "$simple" | grep -Eq "venv[/\\\\](bin|Scripts)|activate|${start}uv( |\$)"; then
    block "pip fuera de un entorno virtual; usá python3 -m venv .venv y .venv/bin/pip install."
fi

# Un intérprete que lee el programa de stdin (`python -`, heredoc) puede quedar colgado esperando
# entrada y escribir de más al seguir: pasó en subagentes. `-m` y `-c` siguen permitidos.
matches "${start}(python[0-9.]*|py|node|ruby|perl)(\.exe)?${sp}+-(${sp}|;|\$)|${start}(python[0-9.]*|py|node|ruby|perl)(\.exe)?${sp}[^|;&]*<<" &&
    block "no le pases el programa por stdin al intérprete: escribí el script en un archivo tmp- y corrélo por su ruta."
exit 0
