#!/bin/bash
# Uso: check-command.sh [--raw] < comando. Sale con 2 y el motivo en stderr si el comando está
# prohibido; con 0 si pasa. No depende de ninguna herramienta: cada adaptador le pasa el comando.
# Frena todo `git push` salvo `git push [-u] <remoto> <tipo/rama-del-ticket>`, el merge y la edición
# de PR/repos con `gh`, y las librerías instaladas fuera del proyecto (npm/pnpm -g, pip fuera de un
# entorno virtual), `conenv`/`dotenv-get` fuera de posición de comando y `~/.env` nombrado
# en los argumentos. Es una red de seguridad: no ve variables, alias ni
# scripts propios; el respaldo real es la protección de rama en GitHub.
set -f
# Un byte es un carácter, también para awk: la misma lectura en todas las máquinas, y mucho más rápida.
export LC_ALL=C
block() { echo "Bloqueado: $1" >&2; exit 2; }
# Casi todo se resuelve dentro de bash: en Windows abrir un programa puede tardar medio segundo, y hay
# decenas de reglas. Solo se abre awk, una vez.
raw_command=
while IFS= read -r -d '' part || [ -n "$part" ]; do raw_command+=$part; done
# Uno enorme o armado para eso haría esperar minutos; un archivo así se escribe con la herramienta de edición.
[ "${#raw_command}" -le 65536 ] || block "el comando pasa de 64 KB: escribí el archivo con la herramienta de edición."
while [[ "$raw_command" == *$'\n' ]]; do raw_command=${raw_command%$'\n'}; done
[ -n "$raw_command" ] || block "no llegó ningún comando para revisar."
quoted='QQQ%QQQ'
start='(^|[^[:alnum:]_.-])'
sp='[[:space:]]'
# Envoltorios que ejecutan un texto citado o lo que reciben: no se ve qué corren.
wrapper="(^|[^[:alnum:]_])(((ba|z|da|k)?sh(${sp}+[^[:space:];|&]+)*${sp}+-[a-z]*c[a-z]*)|(ba|z|da|k)?sh${sp}*<<<|eval|xargs|[|]&?${sp}*((sudo|env|command|exec)${sp}+)*([^[:space:];|&]*/)?(ba|z|da)?sh)([][:space:];|&()\"'\`]|\$)|(^|[^[:alnum:]_])(source|[.]|(ba|z|da|k)?sh)${sp}[^;|&]*[<=][(]"
runs_text="${start}(trap|watch|foreach|bisect${sp}+run|rebase${sp}[^;|&]*(-x|--exec))([[:space:]=]|\$)"
# opencode en Windows llama a este script con la ruta en `\`.
here=${BASH_SOURCE[0]//\\//}
here=${here%/*}
is_raw=0
# El adaptador no pudo extraer el comando y pasa el evento crudo, con los saltos y comillas escapados.
[ "${1:-}" != --raw ] || is_raw=1
# Se hacen dos lecturas, una simple y una que sigue las reglas del shell (split-command.awk), y las dos
# tienen que pasar: lo que una no ve lo ve la otra.
readings=$(awk -v raw="$is_raw" -f "$here/split-command.awk" -f "$here/read-command.awk" <<<"$raw_command") || case $? in
    3) block "hay un espacio Unicode fuera de comillas: usá uno común." ;;
    4) block "demasiadas rutas con ../ en un comando: escribí el archivo con la herramienta de edición." ;;
    *) block "no se pudo separar el comando para revisarlo (comillas o paréntesis ambiguos): escribilo más simple o en un archivo tmp-." ;;
esac
{ IFS= read -r simple; IFS= read -r command_line; IFS= read -r unquoted_line; IFS= read -r raw_command
    IFS= read -r unquoted; IFS= read -r paths; IFS= read -r last; } <<<"$readings"
[ "$last" = 'QQQ%END' ] || block "awk no funciona y no se pudo revisar el comando."

# Una expresión que este bash no entiende da 2: sin esto pasaría como "no coincide".
test_re() {
    [[ "$1" =~ $2 ]]
    case $? in 0) return 0 ;; 1) return 1 ;; *) block "bash no pudo evaluar una regla." ;; esac
}
test_re_i() {
    local rc=0
    shopt -s nocasematch; test_re "$1" "$2" || rc=1; shopt -u nocasematch
    return $rc
}
# Parte $1 en la primera coincidencia de $2: `before`, `match` y `after`. bash no dice dónde coincidió;
# se saca del largo que queda hasta el final, porque buscar el texto encontraría otro igual de antes.
split_at() {
    test_re "$1" "$2" && [ -n "${BASH_REMATCH[0]}" ] || return 1
    match=${BASH_REMATCH[0]}
    test_re "$1" "($2).*"
    local start=$((${#1} - ${#BASH_REMATCH[0]}))
    before=${1:0:start}
    [ "${1:start:${#match}}" = "$match" ] || block "bash no ubicó una coincidencia y no se pudo revisar el comando."
    after=${1:start + ${#match}}
}
# Deja en `found` cada coincidencia de $2 en $1. El `_` evita que `^` coincida a mitad del texto.
find_all() {
    after=$1
    found=()
    while split_at "$after" "$2"; do
        found+=("$match")
        after=_$after
    done
}
{ test_re 'a git push' "${start}git${sp}+push(${sp}|\$)" && test_re_i 'X;.ENV' '[;&]([.]env([^[:alnum:]._-]|$))' &&
    ! test_re 'agit' "${start}git"; } || block "bash no evalúa bien las reglas y no se pudo revisar el comando."

# Con un envoltorio, lo citado se ejecuta: también se revisa como comando.
wrapped=
if test_re "$raw_command" "$wrapper|$runs_text"; then
    wrapped=1
    command_line="$command_line ; $unquoted_line"
fi

matches() { test_re "$command_line" "$1"; }
matches_i() { test_re_i "$command_line" "$1"; }
unquoted_matches() { test_re "$unquoted" "$1"; }
unquoted_matches_i() { test_re_i "$unquoted" "$1"; }
raw_matches() { test_re "$raw_command" "$1"; }
# $1: programa y subcomando; $2: opciones que mandan datos. Mira solo los argumentos de ese programa:
# el `-d` de un `cut` que viene después no cuenta. Con GET o HEAD explícito es lectura.
writes() {
    local found line kept
    find_all "$command_line" "$start$1($sp[^|;&]*|\$)"
    [ "${#found[@]}" -gt 0 ] || return 1
    # `"" -X` pegados son una opción; con xargs o sh -c los argumentos pueden venir de otro lado.
    found=("${found[@]//"$quoted-"/ -}")
    [ -z "$wrapped" ] || found[-1]+=" $unquoted"
    local read_only="$sp(-[[:alpha:]]*X|--method|--request)[[:space:]=]*(GET|HEAD)($sp|\$)"
    for line in "${found[@]}"; do
        # Sin los GET y HEAD explícitos. El espacio final hace que cada uno termine en separador.
        after="$line "; kept=
        while split_at "$after" "$read_only"; do kept+="$before "; done
        test_re "$kept$after" "$sp(-[^-[:space:]]*X|--method|--request|-[[:alpha:]-]*$quoted)" && return 0
        # Un GET que sigue a otra opción puede ser su valor (`-H -X GET`), y --next empieza otro pedido.
        ! test_re "$line" "(^|$sp)[^-[:space:]][^[:space:]]*$read_only" && test_re "$line" "$sp($2)" && return 0
        test_re "$line" "$sp(--next|-:)" && return 0
    done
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
# Cada comando se busca aparte: si no, una coincidencia se comería el separador que delata al siguiente.
pushes=()
while IFS= read -r segment; do
    find_all "$segment" "${start}git(${sp}.*)?${sp}push(${sp}.*|\$)"
    pushes+=("${found[@]}")
done <<<"${command_line//[|;&]/$'\n'}"
# Las únicas opciones con las que `git … stash push` no es un push: con otra, stash puede ser su valor.
stash_opts="(${sp}+(-[cC]${sp}+[^[:space:]]+|--no-pager|--no-optional-locks|-P))*"
for full in "${pushes[@]}"; do
    if split_at "$full" "^[^[:alnum:]]?git$stash_opts${sp}+stash${sp}+push(${sp}|\$)"; then
        # zsh encadena sin separador: `{ git stash push } always { git push … }`.
        test_re " $after" "${start}git${sp}(.*${sp})?push(${sp}|\$)" && block "escribí el git push en un comando aparte."
        continue
    fi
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
done

# Lo que cambia el destino, la configuración o los alias del push.
matches "${start}git${sp}([^|;&]*${sp})?remote${sp}+(add|set-url|rename|remove|rm|set-head|set-branches|prune)" &&
    block "cambiar remotos lo hace el usuario."
# Cada `git config` por separado: leer después de escribir no habilita la escritura. Una clave entre
# comillas no se ve, así que cuenta como prohibida.
shopt -s nocasematch
find_all "$command_line" "${start}git${sp}([^|;&]*${sp})?config(${sp}[^|;&]*(alias|remote[.]|url[.]|core[.]sshcommand|push[.]|include)|(${sp}+(set|unset|-[^[:space:];|&]+))*${sp}+$quoted)[^|;&]*"
shopt -u nocasematch
for full in "${found[@]}"; do
    test_re "$full" "${sp}(--get|--get-all|--get-regexp|--list|-l|--show-origin)" ||
        block "no cambies la configuración de remotos, alias o push de git, ni escribas la clave entre comillas."
done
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
find_all "$raw_command" "(^|[^[:alnum:]_-])(conenv|dotenv-get)([^[:alnum:]_-]|\$)"
token_cmds=${#found[@]}
find_all "${simple//[$'\t'()\{\}]/ }" "(^|[;&|\`]|\\$)${sp}*(conenv|dotenv-get)([[:space:]]|\$)"
direct_cmds=${#found[@]}
# Un heredoc o un pipe a un shell pone el cuerpo en posición de comando sin que el `ask` lo vea.
{ [ "$token_cmds" -gt "$direct_cmds" ] || { [ "$token_cmds" -gt 0 ] && raw_matches "<<|$wrapper"; }; } &&
    block "escribí conenv o dotenv-get como comando directo (sin comillas ni envoltorios) para que pida confirmación."
# ~/.env se lee con conenv/dotenv-get; Read(~/.env) no cubre grep, awk, cp ni source; el entorno de
# un proceso (/proc/*/environ), igual. La ruta se compara escrita y resuelta (`//`, `/./`, `x/../`). No ve
# una búsqueda recursiva desde el home, `env -C` ni `../.env` desde una carpeta del home.
# Sin distinguir mayúsculas, como el disco de Windows.
paths_match() { test_re_i "$paths" "$1"; }
# Un comodín que puede dar `.env`; `.[0]` de jq no lo es.
env_glob='[.](e(nv?)?[][*?{]|[*?]|\[[^][:space:]]*e|\{[^[:space:]}]*env)'
# El home, y su carpeta en Windows: C:/Users/x, y /c/Users/x o /mnt/c/Users/x desde bash.
home_vars='~[^/[:space:];&|]*|\$HOME|\$\{HOME[^}]*\}|\$\{?env:(USERPROFILE|HOMEPATH|HOME)\}?|%(USERPROFILE|HOMEPATH)%|/home/[^/[:space:];&|]+'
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
    ! test_re "$simple" "venv[/\\\\](bin|Scripts)|activate|${start}uv( |\$)"; then
    block "pip fuera de un entorno virtual; usá python3 -m venv .venv y .venv/bin/pip install."
fi

# Un intérprete que lee el programa de stdin (`python -`, heredoc) puede quedar colgado esperando
# entrada y escribir de más al seguir: pasó en subagentes. `-m` y `-c` siguen permitidos.
matches "${start}(python[0-9.]*|py|node|ruby|perl)(\.exe)?${sp}+-(${sp}|;|\$)|${start}(python[0-9.]*|py|node|ruby|perl)(\.exe)?${sp}[^|;&]*<<" &&
    block "no le pases el programa por stdin al intérprete: escribí el script en un archivo tmp- y corrélo por su ruta."
exit 0
