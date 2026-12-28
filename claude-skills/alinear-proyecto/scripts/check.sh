#!/usr/bin/env bash
# Compara el proyecto actual contra las convenciones del harness que se copian
# a cada proyecto (lo que se lee desde ~/.dotfiles ya llega solo). Solo lee,
# salvo --apply en las convenciones mecánicas.
#
# Uso: check.sh            diagnóstico (sale 1 si hay diferencias)
#      check.sh --list     lista de convenciones
#      check.sh --apply ID aplica una convención mecánica
#
# Agregar una convención: una línea en CONVENTIONS y su check_<id> (y apply_<id>
# si es mecánica). test-bootstrap.sh falla si una plantilla de git/ no figura acá.
set -euo pipefail

DOTFILES="${DOTFILES:-$HOME/.dotfiles}"
TPL="$DOTFILES/git"

# id|fecha de la versión vigente (git log)|riesgo|qué es|cómo se aplica
CONVENTIONS=(
    "gitignore|2026-11-15|Medio|.gitignore con secretos y archivos locales de agentes (git/gitignore-proyecto)|--apply suma las líneas que faltan (o copia la plantilla si no hay .gitignore)"
    "agents-md|2026-11-10|Bajo|AGENTS.md con las reglas del proyecto (git/agents-proyecto.md)|--apply copia la plantilla; completarla con el usuario"
    "claude-md|2026-12-10|Bajo|CLAUDE.md que importa AGENTS.md en la primera línea (la revisión de código lee CLAUDE.md)|--apply lo crea si falta; si existe sin el import, sumar @AGENTS.md arriba a mano"
    "review-md|2026-12-04|Bajo|REVIEW.md con criterios de revisión (git/review-proyecto.md)|--apply copia la plantilla; completar lo propio"
    "agents-secciones|2026-11-29|Medio|AGENTS.md con las secciones de la plantilla vigente|a mano: copiar la sección de la plantilla y adaptarla"
    "review-secciones|2026-12-10|Medio|REVIEW.md con las secciones de la plantilla vigente|a mano: copiar la sección de la plantilla y adaptarla"
    "hooks|2026-11-11|Medio|Sensor de secretos: gitleaks antes de cada commit (git/hooks, o en los hooks propios del repo)|--apply configura core.hooksPath si el repo no tiene hooks (local, no se commitea); con hooks propios, sumar gitleaks ahí a mano"
    "verify-sh|2026-11-29|Medio|.claude/verify.sh ejecutable: tests y linter rápidos al cerrar cada turno|a mano: armarlo con los comandos del proyecto; tiene que pasar y tardar poco"
    "ci|2026-11-14|Alto|Workflow de CI que corre los tests (git/ci-github.yml o git/ci-gitlab.yml)|a mano: partir de la plantilla; afecta a quien use el remoto"
    "status|2026-12-09|Bajo|STATUS.local.md con Ahora, Te toca a vos y Decisiones vigentes (Próximo, solo sin tablero)|--apply crea el esqueleto si falta el archivo; si existe, sumar las secciones a mano"
    "tablero|2026-12-18|Medio|Repo publicado con su tablero según la plantilla (docs/estado-trabajo.md, \"Plantilla del tablero de proyecto\")|a mano y con confirmación (crea cosas en GitHub o GitLab): seguir esa sección; después, BACKLOG.local.md pasa a tickets"
    "refs|2026-12-15|Medio|Las rutas que citan AGENTS.md, CLAUDE.md, REVIEW.md y .claude/rules existen|a mano: corregir o borrar la cita"
    "opencode|2026-12-22|Medio|La configuración de opencode del proyecto, si tiene, no pisa la global (bloqueo de comandos, agentes, modelo)|a mano: borrar esa clave o archivo, o declarar la excepción en AGENTS.md"
    "skills|2026-12-28|Medio|Las skills del proyecto son una sola copia que leen Claude Code, opencode y Codex (global/AGENTS.md, \"Skills de un proyecto\")|--apply deja la copia real en .agents/skills y el enlace en .claude/skills; lo demás, a mano. En Windows los enlaces piden Modo de desarrollador y core.symlinks=true en git"
)

field() { local IFS='|'; read -r -a _f <<< "$1"; echo "${_f[$2]}"; }

has_line() { [[ -f "$2" ]] && grep -qxF -- "$1" "$2"; }

# Líneas de la plantilla que no son negociables: secretos y archivos locales.
GITIGNORE_REQUIRED=(".env" ".env.*" "!.env.example" ".claude/settings.local.json" "*.local.md" "*.local.html")

check_gitignore() {
    local line missing=()
    for line in "${GITIGNORE_REQUIRED[@]}"; do
        has_line "$line" .gitignore || missing+=("$line")
    done
    ((${#missing[@]} == 0)) && return 0
    echo "faltan en .gitignore: ${missing[*]}"
    return 1
}
apply_gitignore() {
    local line
    if [[ ! -f .gitignore ]]; then
        cp "$TPL/gitignore-proyecto" .gitignore
        return 0
    fi
    { echo; echo "# Del harness (git/gitignore-proyecto)"; } >> .gitignore
    for line in "${GITIGNORE_REQUIRED[@]}"; do
        has_line "$line" .gitignore || echo "$line" >> .gitignore
    done
    local tracked
    tracked="$(git ls-files -ci --exclude-standard)"
    [[ -z "$tracked" ]] || printf 'Ojo: versionados que ahora ignora el .gitignore (siguen versionados):\n%s\n' "$tracked"
}

check_agents_md() { [[ -f AGENTS.md ]] && return 0; echo "no hay AGENTS.md"; return 1; }
apply_agents_md() { cp -n "$TPL/agents-proyecto.md" AGENTS.md; }

check_claude_md() {
    [[ -f CLAUDE.md ]] || { echo "no hay CLAUDE.md"; return 1; }
    # Lo que sigue al import es del proyecto (puede ser privado si está ignorado).
    [[ "$(grep -m1 -v '^[[:space:]]*$' CLAUDE.md)" == "@AGENTS.md" ]] && return 0
    echo "CLAUDE.md no importa @AGENTS.md en la primera línea: tapa a AGENTS.md"
    return 1
}
apply_claude_md() {
    [[ -f CLAUDE.md ]] && { echo "CLAUDE.md ya existe: sumar @AGENTS.md arriba a mano" >&2; return 1; }
    [[ -f AGENTS.md ]] || { echo "primero agents-md: CLAUDE.md solo importa AGENTS.md" >&2; return 1; }
    printf '@AGENTS.md\n' > CLAUDE.md
}

check_review_md() { [[ -f REVIEW.md ]] && return 0; echo "no hay REVIEW.md"; return 1; }
apply_review_md() { cp -n "$TPL/review-proyecto.md" REVIEW.md; }

# Secciones ## de la plantilla, sin las opcionales ("Borrar la sección si…").
required_headings() {
    awk '/^## /{ if (h != "" && !opt) print h; h=$0; opt=0; next }
         /Borrar la/{ opt=1 }
         END { if (h != "" && !opt) print h }' "$1"
}
check_headings() {
    local tpl="$1" file="$2" h missing=()
    [[ -f "$file" ]] || return 2
    while IFS= read -r h; do
        grep -qxF -- "$h" "$file" || missing+=("${h#\#\# }")
    done < <(required_headings "$tpl")
    ((${#missing[@]} == 0)) && return 0
    local IFS=','
    echo "faltan secciones: ${missing[*]}"
    return 1
}
check_agents_secciones() { check_headings "$TPL/agents-proyecto.md" AGENTS.md; }
check_review_secciones() { check_headings "$TPL/review-proyecto.md" REVIEW.md; }

# Hooks propios: el repo ya decide qué corre antes del commit.
own_hooks() {
    local f
    for f in .husky .pre-commit-config.yaml lefthook.yml .lefthook.yml; do
        [[ -e "$f" ]] && { echo "$f"; return 0; }
    done
    return 1
}
check_hooks() {
    local current own
    current="$(git config --local --get core.hooksPath || true)"
    # El literal es el que escriben ginit y --apply (vale en cualquier máquina).
    [[ "$current" == '~/.dotfiles/git/hooks' || "$current" == "$DOTFILES/git/hooks" ]] && return 0
    local places=()
    own="$(own_hooks || true)"
    [[ -n "$own" ]] && places+=("$own")
    [[ -n "$current" ]] && places+=("${current/#\~/$HOME}")
    if ((${#places[@]} > 0)); then
        # Hooks propios: alcanza con que alguno corra gitleaks.
        grep -rqs gitleaks "${places[@]}" && return 0
        echo "hooks propios (${places[*]}) sin gitleaks: sumarlo ahí, sin cambiar core.hooksPath"
        return 1
    fi
    echo "core.hooksPath sin configurar: los commits no pasan por gitleaks"
    return 1
}
apply_hooks() {
    if own_hooks >/dev/null || git config --local --get core.hooksPath >/dev/null; then
        echo "el repo tiene hooks propios: va a mano" >&2
        return 1
    fi
    git config --local core.hooksPath '~/.dotfiles/git/hooks'
}

check_verify_sh() {
    [[ -x .claude/verify.sh ]] && return 0
    [[ -f .claude/verify.sh ]] && { echo ".claude/verify.sh no es ejecutable"; return 1; }
    echo "no hay .claude/verify.sh: el hook Stop no valida nada al cerrar el turno"
    return 1
}

check_ci() {
    compgen -G '.github/workflows/*.y*ml' >/dev/null && return 0
    [[ -f .gitlab-ci.yml || -f Jenkinsfile ]] && return 0
    echo "no hay CI (.github/workflows, .gitlab-ci.yml ni Jenkinsfile)"
    return 1
}

# Próximo no se exige: con tablero sale del STATUS (docs/estado-trabajo.md).
STATUS_SECTIONS=("## Ahora" "## Te toca a vos" "## Decisiones vigentes")
check_status() {
    [[ -f STATUS.local.md ]] || { echo "no hay STATUS.local.md"; return 1; }
    local s missing=()
    # Por prefijo, como harness/status-context.sh: "## Próximo (en orden…)" vale.
    for s in "${STATUS_SECTIONS[@]}"; do
        grep -q "^$s" STATUS.local.md || missing+=("${s#\#\# }")
    done
    ((${#missing[@]} == 0)) && return 0
    local IFS=','
    echo "STATUS.local.md sin: ${missing[*]}"
    return 1
}
apply_status() {
    [[ -f STATUS.local.md ]] && { echo "STATUS.local.md ya existe: completar las secciones a mano" >&2; return 1; }
    { echo "# Estado de $(basename "$PWD")"; echo
      printf '%s\n\n' "## Ahora" "## Te toca a vos" "## Próximo" "## Decisiones vigentes"; } > STATUS.local.md
}

# Sin remoto no hay tablero (se arma en el primer push). Consulta la API: sin
# gh o glab autenticado, lo informa como diferencia para que no pase por alineado.
# Revisa columnas, tipos y etiquetas (no el campo Priority ni las listas del
# board de GitLab), y solo los Projects del dueño del repo.
TABLERO_TYPES=(Bug Feature Task Incident)
TABLERO_STATUS='To do,In progress,In review,Done'
check_tablero() {
    local url missing=() l labels types
    url="$(git remote get-url origin 2>/dev/null)" || return 0
    # El CRM de clientes tiene su propio tablero (docs/estado-trabajo.md).
    [[ "$(basename "$url" .git)" == dashboard-clients ]] && return 0
    if [[ "$url" == *github.com* ]]; then
        local repo owner board
        repo="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null)" \
            || { echo "no se pudo consultar GitHub (¿gh auth con permiso read:project?)"; return 1; }
        owner="${repo%%/*}"
        # El enlace se ve desde el Project, no desde el repo.
        local query='query($o:String!){ repositoryOwner(login:$o) { ... on ProjectV2Owner { projectsV2(first:50) { nodes { closed title field(name:"Status") { ... on ProjectV2SingleSelectField { options { name } } } repositories(first:20) { nodes { nameWithOwner } } } } } } }'
        local pick='[.data.repositoryOwner.projectsV2.nodes[] | select(.closed | not) | select(any(.repositories.nodes[]; .nameWithOwner == $repo))][0] | if . then "\(.title)|\([.field.options[]?.name] | join(","))" else "" end'
        board="$(gh api graphql -f o="$owner" -f query="$query" | jq -r --arg repo "$repo" "$pick" 2>/dev/null)" \
            || { echo "no se pudo consultar los Projects (¿gh auth con permiso read:project?)"; return 1; }
        if [[ -z "$board" ]]; then
            missing+=("sin Project enlazado al repo")
        elif [[ "${board#*|}" != "$TABLERO_STATUS" ]]; then
            missing+=("columnas de \"${board%%|*}\": ${board#*|}")
        fi
        [[ -n "$board" && "${board%%|*}" != "${repo#*/}" ]] \
            && missing+=("el Project se llama \"${board%%|*}\" y no ${repo#*/}")
        # En GitHub el tipo es el tipo de issue nativo (de la cuenta o la organización).
        types="$(gh api graphql -f r="${repo#*/}" -f o="$owner" -f query='query($o:String!,$r:String!){ repository(owner:$o, name:$r) { issueTypes(first:50) { nodes { name isEnabled } } } }' --jq '.data.repository.issueTypes.nodes[] | select(.isEnabled) | .name' 2>/dev/null)" \
            || { echo "no se pudo consultar los tipos de issue de $repo"; return 1; }
        for l in "${TABLERO_TYPES[@]}"; do
            grep -qxF -- "$l" <<< "$types" || missing+=("tipo de issue $l")
        done
    elif [[ "$url" == *gitlab* ]]; then
        # El alias SSH por perfil (gitlab.com-<perfil>) no es un host que glab conozca.
        local host path
        host="$(sed -E 's#^[a-z]+://##; s#^[^@/]*@##; s#[:/].*##' <<< "$url")"
        if [[ "$url" == *://* ]]; then
            path="$(sed -E 's#^[a-z]+://[^/]+/##' <<< "$url")"
        else
            path="${url#*:}"
        fi
        path="${path%/}"; path="${path%.git}"
        [[ "$host" == gitlab.com-* ]] && host=gitlab.com
        labels="$(GITLAB_HOST="$host" glab label list -R "$path" --per-page 100 --output json 2>/dev/null | jq -r '.[].name' 2>/dev/null)" \
            || { echo "no se pudo consultar GitLab (¿glab auth en $host con la cuenta de este repo?)"; return 1; }
        for l in "In progress" "In review" "priority: high" "priority: medium" "priority: low" "${TABLERO_TYPES[@],,}"; do
            grep -qxF -- "$l" <<< "$labels" || missing+=("etiqueta $l")
        done
    else
        return 0
    fi
    # El ítem de alineación queda local a propósito (SKILL.md, paso 2).
    if [[ -f BACKLOG.local.md ]] && awk '/^- / && !/^- (\[.\] )?Alinear con el harness/ { found = 1 } END { exit !found }' BACKLOG.local.md; then
        missing+=("BACKLOG.local.md sin pasar a tickets")
    fi
    ((${#missing[@]} == 0)) && return 0
    local out
    out="$(printf '%s; ' "${missing[@]}")"
    echo "${out%; }"
    return 1
}

# Citas entre comillas invertidas con forma de ruta: con extensión o barra
# final. Se saltean las que la plantilla también cita (son genéricas), los
# archivos locales y lo que el .gitignore excluye (se genera al correr).
cited_paths() {
    local f
    for f in AGENTS.md CLAUDE.md REVIEW.md .claude/rules/*.md; do
        [[ -f "$f" ]] || continue
        grep -o '`[^` ]*`' "$f" | tr -d '`' | sed "s|^|$f\t|"
    done | awk -F'\t' '$2 ~ /\// && $2 !~ /[<>*$:{}@|+…]/ && $2 !~ /^(-|\/|https?)/ &&
                       ($2 ~ /\/$/ || $2 ~ /\.[A-Za-z0-9]+$/)'
}
check_refs() {
    local file path real missing=() tpl_refs tracked ignored
    tpl_refs="$(cat "$TPL/agents-proyecto.md" "$TPL/review-proyecto.md")"
    tracked="$(git ls-files)"
    ignored="$(git ls-files -z '*.gitignore' | xargs -0 -r cat)"
    while IFS=$'\t' read -r file path; do
        [[ "$path" == *.local.* || "$path" == material-cliente/ ]] && continue
        grep -qF -- "\`$path\`" <<< "$tpl_refs" && continue
        real="${path/#\~/$HOME}"
        [[ -e "$real" || -e "$(dirname "$file")/$real" ]] && continue
        git check-ignore -q "$real" 2>/dev/null && continue
        # Ignorado en una subcarpeta (/app/target/ cubre target/).
        grep -qE -- "(^|/)${path%/}/?\$" <<< "$ignored" && continue
        # Citada desde una subcarpeta (lib/x.js dentro de extension/).
        grep -qE -- "(^|/)${path//./\\.}" <<< "$tracked" && continue
        missing+=("$file: $path")
    done < <(cited_paths | sort -u)
    ((${#missing[@]} == 0)) && return 0
    echo "citas que no existen:"
    printf '        %s\n' "${missing[@]}"
    return 1
}

# JSONC a JSON: sin comentarios ni comas finales, respetando lo que va entre comillas.
jsonc() {
    perl -0777 -pe 's{("(?:[^"\\]|\\.)*")|//[^\n]*|/\*.*?\*/}{$1 // ""}gse;
                    s{("(?:[^"\\]|\\.)*")|,(?=\s*[\]\}])}{$1 // ""}gse' "$1"
}
# Lo que un proyecto le puede pisar a la config global de opencode. Las "policies"
# globales y sus "instructions" no: opencode no deja levantarlas o las suma.
# "plugin", "agent" y "mode" son las claves viejas, que opencode sigue aceptando.
check_opencode() {
    local file name found missing=() harness_agents
    harness_agents="$(cd "$DOTFILES/opencode/agents" && echo *.md)"
    for file in opencode.json opencode.jsonc .opencode/opencode.json .opencode/opencode.jsonc; do
        [[ -f "$file" ]] || continue
        found="$(jsonc "$file" | jq -r --arg agents "$harness_agents" '
            (if any(.plugins[]?, .plugin[]?; . == "-harness-guard" or . == "-*") then "apaga el bloqueo de comandos (plugins)" else empty end),
            (if .experimental.todo == false then "apaga las tareas (experimental.todo)" else empty end),
            (if .model then "fija el modelo (model): la cuenta se elige al abrir" else empty end),
            ((.agents // {}) + (.agent // {}) + (.mode // {}) | keys[] | select(IN($agents | split(" ")[] | rtrimstr(".md"))) | "cambia el agente \(.)")' 2>/dev/null | tr -d '\r')" \
            || { missing+=("$file: no se pudo leer (JSON inválido, o falta jq o perl)"); continue; }
        while IFS= read -r name; do
            [[ -z "$name" ]] || missing+=("$file: $name")
        done <<< "$found"
    done
    for file in .opencode/{agent,agents,mode,modes}/*.md; do
        [[ -f "$file" && -f "$DOTFILES/opencode/agents/$(basename "$file")" ]] \
            && missing+=("$file: reemplaza al agente del harness")
    done
    ((${#missing[@]} == 0)) && return 0
    echo "pisa la configuración global de opencode, o no se pudo comprobar:"
    printf '        %s\n' "${missing[@]}"
    return 1
}

# Claude Code lee .claude/skills; Codex, .agents/skills; opencode, las dos.
skill_names() {
    local d
    for d in .claude/skills/* .agents/skills/*; do
        # -L: también un enlace que quedó sin destino.
        [[ -f "$d/SKILL.md" || -L "$d" ]] && basename "$d"
    done | sort -u
}
check_skills() {
    local name dir path missing=()
    while IFS= read -r name; do
        for dir in .claude .agents; do
            path="$dir/skills/$name"
            if [[ ! -f "$path/SKILL.md" ]]; then
                missing+=("$name: no está en $dir/skills (falta el enlace, está roto, o git lo bajó como archivo de texto)")
            elif [[ ! -L "$path" ]] && tr '\\' / < "$path/SKILL.md" | grep -qF "/skills/$name/"; then
                missing+=("$name: SKILL.md cita su carpeta con ruta fija; van relativas a la skill")
            fi
            [[ -e "$path" ]] && git check-ignore -q "$path" 2>/dev/null \
                && missing+=("$name: git ignora $path, no viaja con el repo")
        done
        [[ -d ".claude/skills/$name" && -d ".agents/skills/$name" && ! ".claude/skills/$name" -ef ".agents/skills/$name" ]] \
            && missing+=("$name: dos copias, dejar la de .agents/skills y enlazar la otra")
        [[ -L ".agents/skills/$name" && -f ".agents/skills/$name/SKILL.md" ]] \
            && missing+=("$name: .agents/skills/$name es un enlace; ahí va la copia real")
    done < <(skill_names)
    ((${#missing[@]} == 0)) && return 0
    echo "skills que no son una sola copia para todas las herramientas:"
    printf '        %s\n' "${missing[@]}"
    return 1
}
apply_skills() {
    local name real link dir
    # Con la carpeta entera enlazada, mover sacaría la skill de donde otros la leen.
    for dir in .claude .claude/skills .agents .agents/skills; do
        [[ ! -L "$dir" ]] || { echo "skills: $dir es un enlace, va a mano" >&2; return 1; }
    done
    # En Git Bash, sin esta variable ln -s copia la carpeta en vez de enlazarla.
    local -x MSYS=winsymlinks:nativestrict
    while IFS= read -r name; do
        real=".agents/skills/$name"; link=".claude/skills/$name"
        mkdir -p .agents/skills .claude/skills
        if [[ ! -e "$link" && ! -L "$link" && -f "$real/SKILL.md" ]]; then
            ln -s "../../$real" "$link"
        elif [[ ! -L "$link" && -f "$link/SKILL.md" ]] && [[ ! -e "$real" || ( -L "$real" && "$real" -ef "$link" ) ]]; then
            [[ ! -L "$real" ]] || rm "$real"
            mv "$link" "$real"
            # Sin permiso para crear enlaces, la skill vuelve a donde estaba.
            ln -s "../../$real" "$link" || { mv "$real" "$link"; return 1; }
        fi
    done < <(skill_names)
}

run_check() {
    local id="$1" fn="check_${1//-/_}"
    "$fn"
}

icon() { case "$1" in Bajo) echo "🟢";; Medio) echo "🟡";; Alto) echo "🔴";; esac; }

diagnose() {
    local c id risk desc how evidence rc diffs=0
    for c in "${CONVENTIONS[@]}"; do
        id="$(field "$c" 0)"; risk="$(field "$c" 2)"; how="$(field "$c" 4)"
        rc=0; evidence="$(run_check "$id")" || rc=$?
        ((rc == 1)) || continue
        diffs=$((diffs + 1))
        printf '%s %-5s %-17s %s\n      → %s\n' "$(icon "$risk")" "$risk" "$id" "$evidence" "$how"
    done
    echo
    echo "$diffs diferencias con el harness ($(basename "$PWD"))"
    ((diffs == 0))
}

list() {
    local c
    for c in "${CONVENTIONS[@]}"; do
        printf '%s %-17s %s  %s\n' "$(icon "$(field "$c" 2)")" "$(field "$c" 0)" "$(field "$c" 1)" "$(field "$c" 3)"
    done
}

apply() {
    local id="$1" fn="apply_${1//-/_}"
    declare -F "$fn" >/dev/null || { echo "'$id' no es mecánica: va a mano (ver --list)" >&2; return 2; }
    local rc=0 evidence
    run_check "$id" >/dev/null && { echo "$id: ya estaba alineado"; return 0; }
    "$fn"
    evidence="$(run_check "$id")" || rc=$?
    ((rc == 0)) && echo "$id: alineado" || { echo "$id: sigue distinto: $evidence" >&2; return 1; }
}

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "No es un repo git" >&2; exit 2; }
cd "$(git rev-parse --show-toplevel)"

case "${1:-}" in
    "")      diagnose ;;
    --list)  list ;;
    --apply) apply "${2:?falta el id}" ;;
    *)       echo "Uso: check.sh [--list | --apply ID]" >&2; exit 2 ;;
esac
