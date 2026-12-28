#!/usr/bin/env bash
# ==============================================================================
#   statusline.sh — linea de estado de Claude Code y de opencode
#   Muestra: cuenta carpeta · rama git · proveedor · modelo · effort · fast · thinking ·
#            contexto (% + tokens) · estilo · costo · caché · subagentes · id de sesion · +/-
#   - Carpeta: el PROYECTO y, si /cd movio el cwd afuera, tambien el cwd.
#   - Cuenta: la de inicio (claude-smg / opencode-smg = trabajo), con el usuario de
#     ~/.config/statusline/accounts; el proveedor va aparte (opencode lo manda en provider).
#   - opencode: opencode/plugins/statusline arma el mismo JSON y pinta la salida.
#   - Colores: paleta Claude Code (256-color), espejo de LS_COLORS del bashrc; la cuenta, truecolor.
#   - Iconos: emoji a color (Noto Color Emoji en Linux, Segoe UI Emoji en Windows).
#   - Responsive: si no entra en $COLUMNS, primero se sacan los datos opcionales y despues se parte.
#   Claude Code y el plugin lo ejecutan en cada refresco y le pasan un JSON por stdin.
#   - Sin programas ni `$(…)`, salvo un jq: en Windows cada uno puede tardar medio segundo. Las
#     funciones dejan su resultado en REPLY.
# ==============================================================================

IFS= read -r -d '' input

# --- Paleta (38;5;N) ---
RESET=$'\033[0m'
ORANGE=$'\033[38;5;172m'; CYAN=$'\033[38;5;73m'; PURPLE=$'\033[38;5;141m'; GREEN=$'\033[38;5;114m'
YELLOW=$'\033[38;5;220m'; RED=$'\033[38;5;203m'; DIM=$'\033[38;5;240m'
SEP="${DIM} · ${RESET}"

# --- Iconos (editar aca para cambiar el set) ---
# Los emoji traen su propio color: no se les aplica SGR (lo ignoran las fuentes
# COLRv1), el color queda solo en el texto que los sigue.
I_DIR="📁"; I_DRIFT="⚠️"; I_BRANCH="🌿"; I_MODEL="🤖"
I_ANTHROPIC="✨"; I_BEDROCK="☁️"; I_CTX="📊"; I_STYLE="🎨"
I_FAST="🚀"; I_THINKING="🧠"; I_COST="💰"; I_SESSION="🔖"

# --- Lectura del JSON: jq si esta; si no (Git Bash), bash ---
# Cada linea: variable, tipo (str|num|bool) y claves candidatas, por preferencia.
# cache_pct y sub_cost solo los manda opencode: % de caché del último paso y costo de los
# subagentes (ya incluido en cost).
FIELDS="model str model.display_name model.id
cwd str workspace.current_dir cwd
project str workspace.project_dir
effort str effort.level
style str output_style.name
ctx num context_window.used_percentage
tok_in num context_window.total_input_tokens
tok_out num context_window.total_output_tokens
fast bool fast_mode
thinking bool thinking.enabled
cost num cost.total_cost_usd
session_id str session_id
lines_added num cost.total_lines_added
lines_removed num cost.total_lines_removed
cache_pct num context_window.cache_hit_percentage
sub_cost num cost.subagents_usd
provider_id str provider.id
provider_name str provider.name"

# Sin jq se recorta el JSON en cada padre antes de buscar la hija, porque hay nombres repetidos
# (name, used_percentage).
_json_get() {  # $1 = str|num|bool, $2... = claves candidatas
    local key frag part re found
    case "$1" in
        num) re='-?[0-9][0-9.eE+-]*' ;;
        bool) re='true|false' ;;
        *) re='"[^"]*"' ;;
    esac
    shift
    REPLY=""
    for key in "$@"; do
        frag="$input"
        while [[ "$key" == *.* ]]; do
            part="${key%%.*}"; key="${key#*.}"
            [[ "$frag" == *"\"${part}\""* ]] || { frag=""; break; }
            frag="${frag#*\"${part}\"}"
        done
        found="\"${key}\"[[:space:]]*:[[:space:]]*(${re})"
        [[ "$frag" =~ $found ]] || continue
        REPLY="${BASH_REMATCH[1]//\"/}"
        [[ -n "$REPLY" ]] && return
    done
}

names=(); filter=""
while read -r name kind keys; do
    names+=("$name")
    filter+="${filter:+,}(.${keys// / // .} // \"\" | tostring)"
done <<< "$FIELDS"
values=()
if command -v jq &>/dev/null; then
    # El separador no es un espacio para que un valor vacio no corra a los demas.
    IFS=$'\x1f' read -r -d '' -a values < <(jq -j "[${filter}, \"\"] | join(\"\\u001f\")" <<< "$input" 2>/dev/null)
    for i in "${!names[@]}"; do printf -v "${names[i]}" '%s' "${values[i]:-}"; done
else
    while read -r name kind keys; do
        # shellcheck disable=SC2086
        _json_get "$kind" $keys
        printf -v "$name" '%s' "$REPLY"
    done <<< "$FIELDS"
fi
[[ -z "$model" ]] && model="?"
[[ -z "$cwd" ]] && cwd="$PWD"

# --- Carpeta: proyecto (workspace.project_dir) y cwd (workspace.current_dir) ---
# Iguales -> proyecto; cwd adentro -> proyecto/relativa; cwd afuera -> proyecto ⚠️ cwd.
_norm_path() {  # backslashes de Windows a /, sin barras repetidas ni barra final
    # Sin jq los backslashes llegan escapados (C:\\Users), asi que la conversion
    # deja // y hay que colapsarlas para que la comparacion de prefijo funcione.
    local p="${1//\\//}"
    while [[ "$p" == *//* ]]; do p="${p//\/\//\/}"; done
    [[ "$p" != "/" ]] && p="${p%/}"
    REPLY="$p"
}
_display_dir() {  # nombre corto de una ruta: ~ si es HOME, si no el basename
    local p="$1"
    _norm_path "$HOME"
    if [[ "$p" == "$REPLY" ]]; then REPLY='~'; else REPLY="${p##*/}"; fi
}

_norm_path "$cwd"; cwd_n="$REPLY"
_norm_path "$project"; proj_n="$REPLY"

if [[ -z "$proj_n" || "$proj_n" == "$cwd_n" ]]; then
    _display_dir "$cwd_n"; dir="${ORANGE}${REPLY}${RESET}"
elif [[ "$cwd_n" == "$proj_n"/* ]]; then
    _display_dir "$proj_n"; dir="${ORANGE}${REPLY}/${cwd_n#"$proj_n"/}${RESET}"
else
    _display_dir "$proj_n"; dir="${ORANGE}${REPLY}${RESET}"
    _display_dir "$cwd_n"; dir+=" ${I_DRIFT} ${YELLOW}${REPLY}${RESET}"
fi

# --- Rama git (si estamos dentro de un repo): se lee de HEAD, sin abrir git ---
branch=""
repo="$cwd_n"
while [[ "$repo" == */* && ! -e "$repo/.git" ]]; do repo="${repo%/*}"; done
if [[ -e "$repo/.git" ]]; then
    git_dir="$repo/.git"
    # En un worktree o un submodulo, .git es un archivo que apunta a la carpeta real.
    if [[ -f "$git_dir" ]]; then
        IFS= read -r git_dir < "$git_dir"
        git_dir="${git_dir#gitdir: }"; git_dir="${git_dir%$'\r'}"
        [[ "$git_dir" == /* || "$git_dir" == [A-Za-z]:* ]] || git_dir="$repo/$git_dir"
    fi
    head=""
    [[ -r "$git_dir/HEAD" ]] && IFS= read -r head < "$git_dir/HEAD"
    # Un repo ajeno podria traer ahi secuencias que manejan la terminal.
    if [[ "$head" == "ref: refs/heads/"* ]]; then branch="${head#ref: refs/heads/}"; branch="${branch//[[:cntrl:]]/}"
    elif [[ "$head" =~ ^[0-9a-f]{40,64} ]]; then branch="${head:0:7}"; fi
fi

# --- Cuenta de inicio: la elige el comando (claude-smg / opencode-smg = trabajo) ---
# El usuario de cada cuenta vive en un archivo local sin versionar (work=… y personal=…).
if [[ "${CLAUDE_CODE_USE_BEDROCK:-}" == "1" || "${OPENCODE_CONFIG:-}" == *opencode-smg[/\\]* ]]; then
    kind=work; I_ACCOUNT="🏢"; ACCOUNT_RGB="228;0;43"; ACCOUNT_NAME="Work"
else
    kind=personal; I_ACCOUNT="🏠"; ACCOUNT_RGB="51;255;51"; ACCOUNT_NAME="Personal"
fi
accounts_file="${XDG_CONFIG_HOME:-$HOME/.config}/statusline/accounts"
account_user=""
if [[ -r "$accounts_file" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
        [[ "$line" == "$kind="* ]] && { account_user="${line#*=}"; break; }
    done < "$accounts_file"
fi
account="${I_ACCOUNT}"$'\033[38;2;'"${ACCOUNT_RGB}m${ACCOUNT_NAME}${account_user:+/${account_user}}${RESET}"

# --- Proveedor del modelo activo: opencode lo manda en provider; Claude Code, por entorno ---
if [[ "$provider_id" == "amazon-bedrock" || ( -z "$provider_id" && "${CLAUDE_CODE_USE_BEDROCK:-}" == "1" ) ]]; then
    # ☁️ lleva espacio: hay terminales que lo avanzan una sola columna y su dibujo pisa la letra.
    provider="${I_BEDROCK} ${YELLOW}Bedrock${RESET}"
elif [[ -n "$provider_id" ]]; then
    provider="${I_ANTHROPIC}${PURPLE}${provider_name}${RESET}"
else
    provider="${I_ANTHROPIC}${PURPLE}Anthropic${RESET}"
fi

# --- Contexto usado (context_window.used_percentage + total_*_tokens) ---
# LC_ALL=C: el locale es_AR usa coma decimal y rompe el %.0f.
# Los tokens son los del contexto actual; el payload no trae un acumulado de la sesion.
_fmt_tokens() {  # entero -> "577.3K" / "1.2M" (aritmetica entera, sin awk/bc)
    local n="$1"
    if   (( n >= 1000000 )); then printf -v REPLY '%d.%dM' $((n / 1000000)) $(( (n % 1000000) / 100000 ))
    elif (( n >= 1000 ));    then printf -v REPLY '%d.%dK' $((n / 1000)) $(( (n % 1000) / 100 ))
    else                          REPLY="$n"
    fi
}
ctx_seg=""
if [[ "$ctx" =~ ^[0-9] ]]; then
    LC_ALL=C printf -v ctx_pct '%.0f' "$ctx" 2>/dev/null
    if [[ -n "$ctx_pct" ]]; then
        if   (( ctx_pct >= 85 )); then ctx_color=$RED
        elif (( ctx_pct >= 60 )); then ctx_color=$YELLOW
        else                           ctx_color=$DIM
        fi
        ctx_seg="${I_CTX} ${ctx_color}${ctx_pct}%${RESET}"
        if [[ "$tok_in" =~ ^[0-9]+$ ]]; then
            tok_out_n=0
            [[ "$tok_out" =~ ^[0-9]+$ ]] && tok_out_n="$tok_out"
            tok_total=$(( tok_in + tok_out_n ))
            _fmt_tokens "$tok_total"
            ctx_seg+=" ${DIM}(${REPLY})${RESET}"
        fi
    fi
fi

# --- Construir la linea: un segmento por dato ---
# Si no entra en $COLUMNS se sacan primero los opcionales (drop: mayor = antes) y recien
# despues se parte en lineas. "tput cols" no sirve: Claude Code captura el stdout.
declare -a segs=() drop=()
add_seg() { segs+=("$1"); drop+=("${2:-0}"); }
# La cuenta va pegada a la carpeta, sin separador.
add_seg "${account} ${I_DIR} ${dir}"
[[ -n "$branch" ]] && add_seg "${I_BRANCH} ${GREEN}${branch}${RESET}"
add_seg "${provider}"
model_seg="${I_MODEL} ${CYAN}${model}${RESET}"
# effort solo viene si el modelo lo soporta
[[ -n "$effort" ]] && model_seg+="${DIM} ${effort}${RESET}"
[[ "$fast" == "true" ]] && model_seg+=" ${I_FAST}"
[[ "$thinking" == "true" ]] && model_seg+=" ${I_THINKING}"
add_seg "$model_seg"
[[ -n "$ctx_seg" ]] && add_seg "$ctx_seg"
# output style: solo si no es el default
if [[ -n "$style" && "${style,,}" != "default" ]]; then
    add_seg "${I_STYLE} ${DIM}${style}${RESET}" 3
fi
# Costo: si esta disponible, mostrarlo en gris (siempre crece, no necesita color de alarma)
if [[ "$cost" =~ ^[0-9] ]]; then
    LC_ALL=C printf -v cost_fmt '%.2f' "$cost" 2>/dev/null
    [[ -n "$cost_fmt" ]] && add_seg "${I_COST} ${DIM}\$${cost_fmt}${RESET}"
fi
if [[ "$cache_pct" =~ ^[0-9] ]]; then
    LC_ALL=C printf -v REPLY '%.1f' "$cache_pct"
    add_seg "${DIM}${REPLY}% cache${RESET}" 5
fi
if [[ "$sub_cost" =~ ^[0-9] ]]; then
    LC_ALL=C printf -v REPLY '%.2f' "$sub_cost"
    [[ "$REPLY" != "0.00" ]] && add_seg "${DIM}\$${REPLY} sub${RESET}" 6
fi
# Id de la sesion (8 caracteres): sirve para `claude --resume <id>` y para ubicar el .jsonl
[[ -n "$session_id" ]] && add_seg "${I_SESSION} ${DIM}${session_id:0:8}${RESET}" 2
# Lineas +/- acumuladas de la sesion (cost.total_lines_added/removed): no es un
# git diff --stat del repo, es lo que Claude fue escribiendo con Edit/Write.
diff_seg=""
[[ "$lines_added" =~ ^[0-9]+$ ]] && (( lines_added > 0 )) && diff_seg+="${GREEN}+${lines_added}${RESET}"
[[ "$lines_removed" =~ ^[0-9]+$ ]] && (( lines_removed > 0 )) && diff_seg+="${diff_seg:+ }${RED}-${lines_removed}${RESET}"
[[ -n "$diff_seg" ]] && add_seg "$diff_seg" 4

# Ancho visible sin ANSI. Los emoji ocupan 2 columnas y bash cuenta 1: se suma uno por cada
# emoji de 4 bytes (empiezan con 0xF0) y por ✨; ☁️ y ⚠️ ya cuentan 2 por el selector de variante.
_count_wide() { local LC_ALL=C; REPLY="${1//[!$'\360']/}"; REPLY=${#REPLY}; }
_visible_width() {
    local s="$1" sgr=$'\033\\[[0-9;]*m'
    while [[ "$s" =~ $sgr ]]; do s="${s//"${BASH_REMATCH[0]}"/}"; done
    _count_wide "$s"
    s="${s//✨/✨ }"
    REPLY=$(( ${#s} + REPLY ))
}
VISUAL_MARGIN=1
cols="${COLUMNS:-80}"

while :; do
    joined=""
    for seg in "${segs[@]}"; do joined+="${joined:+$SEP}$seg"; done
    _visible_width "$joined"
    (( REPLY + VISUAL_MARGIN > cols )) || break
    top=-1
    for i in "${!drop[@]}"; do
        (( drop[i] > 0 )) && { (( top < 0 )) || (( drop[i] > drop[top] )); } && top=$i
    done
    (( top < 0 )) && break
    unset 'segs[top]' 'drop[top]'
    segs=("${segs[@]}"); drop=("${drop[@]}")
done

declare -a out_lines=()
cur=""
for seg in "${segs[@]}"; do
    if [[ -z "$cur" ]]; then
        cur="$seg"
        continue
    fi
    candidate="${cur}${SEP}${seg}"
    _visible_width "$candidate"
    if (( REPLY + VISUAL_MARGIN <= cols )); then
        cur="$candidate"
    else
        out_lines+=("$cur")
        cur="$seg"
    fi
done
[[ -n "$cur" ]] && out_lines+=("$cur")

first=1
for l in "${out_lines[@]}"; do
    if (( first )); then printf '%s' "$l"; first=0
    else printf '\n%s' "$l"; fi
done
