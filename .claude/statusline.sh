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
# ==============================================================================

input="$(cat)"

# --- Paleta (38;5;N) ---
c() { printf '\033[38;5;%sm' "$1"; }
RESET=$'\033[0m'
ORANGE=172; CYAN=73; PURPLE=141; GREEN=114; YELLOW=220; RED=203; DIM=240
SEP="$(c "$DIM") · ${RESET}"

# --- Iconos (editar aca para cambiar el set) ---
# Los emoji traen su propio color: no se les aplica SGR (lo ignoran las fuentes
# COLRv1), el color queda solo en el texto que los sigue.
I_DIR="📁"; I_DRIFT="⚠️"; I_BRANCH="🌿"; I_MODEL="🤖"
I_ANTHROPIC="✨"; I_BEDROCK="☁️"; I_CTX="📊"; I_STYLE="🎨"
I_FAST="🚀"; I_THINKING="🧠"; I_COST="💰"; I_SESSION="🔖"

# --- Lectura del JSON: jq si esta; si no (Git Bash), grep/sed ---
# Las claves van estilo jq sin el punto inicial. Sin jq el parser recorta el JSON en cada
# padre antes de buscar la hija, porque hay nombres repetidos (name, used_percentage).
_json_get() {
    # $1 = str|num|bool, $2 = json, $3... = claves candidatas (por preferencia).
    # bool: true/false llegan sin comillas y el regex de "str" no los matchea.
    local kind="$1" json="$2"; shift 2
    local key val frag part re
    if command -v jq &>/dev/null; then
        for key in "$@"; do
            val="$(printf '%s' "$json" | jq -r ".${key} // empty" 2>/dev/null)"
            [[ -n "$val" && "$val" != "null" ]] && { printf '%s' "$val"; return; }
        done
        return
    fi
    if [[ "$kind" == "num" ]]; then re='-\?[0-9][0-9.eE+-]*'
    elif [[ "$kind" == "bool" ]]; then re='true\|false'
    else re='"[^"]*"'; fi
    for key in "$@"; do
        frag="$json"
        while [[ "$key" == *.* ]]; do
            part="${key%%.*}"; key="${key#*.}"
            [[ "$frag" == *"\"${part}\""* ]] || { frag=""; break; }
            frag="${frag#*\"${part}\"}"
        done
        [[ -z "$frag" ]] && continue
        # El sed anda con valores que contienen ":" (rutas C:/... de Windows):
        # el ancla ^[^:]* solo puede comerse el nombre de la clave.
        val="$(printf '%s' "$frag" | grep -o "\"${key}\"[[:space:]]*:[[:space:]]*${re}" | head -1 | sed -E 's/^[^:]*:[[:space:]]*//; s/^"//; s/"$//')"
        [[ -n "$val" ]] && { printf '%s' "$val"; return; }
    done
}

model="$(_json_get str "$input" 'model.display_name' 'model.id')"
cwd="$(_json_get str "$input" 'workspace.current_dir' 'cwd')"
project="$(_json_get str "$input" 'workspace.project_dir')"
effort="$(_json_get str "$input" 'effort.level')"
style="$(_json_get str "$input" 'output_style.name')"
ctx="$(_json_get num "$input" 'context_window.used_percentage')"
tok_in="$(_json_get num "$input" 'context_window.total_input_tokens')"
tok_out="$(_json_get num "$input" 'context_window.total_output_tokens')"
fast="$(_json_get bool "$input" 'fast_mode')"
thinking="$(_json_get bool "$input" 'thinking.enabled')"
cost="$(_json_get num "$input" 'cost.total_cost_usd')"
session_id="$(_json_get str "$input" 'session_id')"
lines_added="$(_json_get num "$input" 'cost.total_lines_added')"
lines_removed="$(_json_get num "$input" 'cost.total_lines_removed')"
# Solo opencode los manda: % de caché del último paso y costo de los subagentes (ya incluido en cost).
cache_pct="$(_json_get num "$input" 'context_window.cache_hit_percentage')"
sub_cost="$(_json_get num "$input" 'cost.subagents_usd')"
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
    printf '%s' "$p"
}
_display_dir() {  # nombre corto de una ruta: ~ si es HOME, si no el basename
    local p="$1"
    if [[ "$p" == "$(_norm_path "$HOME")" ]]; then
        printf '~'
    else
        printf '%s' "${p##*/}"
    fi
}

cwd_n="$(_norm_path "$cwd")"
proj_n="$(_norm_path "$project")"

if [[ -z "$proj_n" || "$proj_n" == "$cwd_n" ]]; then
    dir="$(c "$ORANGE")$(_display_dir "$cwd_n")${RESET}"
elif [[ "$cwd_n" == "$proj_n"/* ]]; then
    dir="$(c "$ORANGE")$(_display_dir "$proj_n")/${cwd_n#"$proj_n"/}${RESET}"
else
    dir="$(c "$ORANGE")$(_display_dir "$proj_n")${RESET}"
    dir+=" ${I_DRIFT} $(c "$YELLOW")$(_display_dir "$cwd_n")${RESET}"
fi

# --- Rama git (si estamos dentro de un repo) ---
branch=""
if git -C "$cwd" rev-parse --is-inside-work-tree &>/dev/null; then
    branch="$(git -C "$cwd" branch --show-current 2>/dev/null)"
    [[ -z "$branch" ]] && branch="$(git -C "$cwd" rev-parse --short HEAD 2>/dev/null)"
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
[[ -r "$accounts_file" ]] && account_user="$(sed -n "s/^${kind}=//p" "$accounts_file" | head -1)"
account="${I_ACCOUNT}"$'\033[38;2;'"${ACCOUNT_RGB}m${ACCOUNT_NAME}${account_user:+/${account_user}}${RESET}"

# --- Proveedor del modelo activo: opencode lo manda en provider; Claude Code, por entorno ---
provider_id="$(_json_get str "$input" 'provider.id')"
if [[ "$provider_id" == "amazon-bedrock" || ( -z "$provider_id" && "${CLAUDE_CODE_USE_BEDROCK:-}" == "1" ) ]]; then
    # ☁️ lleva espacio: es un caracter angosto con selector de variante y opencode lo pisa con la letra.
    provider="${I_BEDROCK} $(c "$YELLOW")Bedrock${RESET}"
elif [[ -n "$provider_id" ]]; then
    provider="${I_ANTHROPIC}$(c "$PURPLE")$(_json_get str "$input" 'provider.name')${RESET}"
else
    provider="${I_ANTHROPIC}$(c "$PURPLE")Anthropic${RESET}"
fi

# --- Contexto usado (context_window.used_percentage + total_*_tokens) ---
# LC_ALL=C: el locale es_AR usa coma decimal y rompe el %.0f.
# Los tokens son los del contexto actual; el payload no trae un acumulado de la sesion.
_fmt_tokens() {  # entero -> "577.3K" / "1.2M" (aritmetica entera, sin awk/bc)
    local n="$1"
    if   (( n >= 1000000 )); then printf '%d.%dM' $((n / 1000000)) $(( (n % 1000000) / 100000 ))
    elif (( n >= 1000 ));    then printf '%d.%dK' $((n / 1000)) $(( (n % 1000) / 100 ))
    else                          printf '%d' "$n"
    fi
}
ctx_seg=""
if [[ "$ctx" =~ ^[0-9] ]]; then
    ctx_pct="$(LC_ALL=C printf '%.0f' "$ctx" 2>/dev/null)"
    if [[ -n "$ctx_pct" ]]; then
        if   (( ctx_pct >= 85 )); then ctx_color=$RED
        elif (( ctx_pct >= 60 )); then ctx_color=$YELLOW
        else                           ctx_color=$DIM
        fi
        ctx_seg="${I_CTX} $(c "$ctx_color")${ctx_pct}%${RESET}"
        if [[ "$tok_in" =~ ^[0-9]+$ ]]; then
            tok_out_n=0
            [[ "$tok_out" =~ ^[0-9]+$ ]] && tok_out_n="$tok_out"
            tok_total=$(( tok_in + tok_out_n ))
            ctx_seg+=" $(c "$DIM")($(_fmt_tokens "$tok_total"))${RESET}"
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
[[ -n "$branch" ]] && add_seg "${I_BRANCH} $(c "$GREEN")${branch}${RESET}"
add_seg "${provider}"
model_seg="${I_MODEL} $(c "$CYAN")${model}${RESET}"
# effort solo viene si el modelo lo soporta
[[ -n "$effort" ]] && model_seg+="$(c "$DIM") ${effort}${RESET}"
[[ "$fast" == "true" ]] && model_seg+=" ${I_FAST}"
[[ "$thinking" == "true" ]] && model_seg+=" ${I_THINKING}"
add_seg "$model_seg"
[[ -n "$ctx_seg" ]] && add_seg "$ctx_seg"
# output style: solo si no es el default
if [[ -n "$style" ]] && [[ "$(printf '%s' "$style" | tr '[:upper:]' '[:lower:]')" != "default" ]]; then
    add_seg "${I_STYLE} $(c "$DIM")${style}${RESET}" 3
fi
# Costo: si esta disponible, mostrarlo en gris (siempre crece, no necesita color de alarma)
if [[ "$cost" =~ ^[0-9] ]]; then
    cost_fmt="$(LC_ALL=C printf '%.2f' "$cost" 2>/dev/null)"
    [[ -n "$cost_fmt" ]] && add_seg "${I_COST} $(c "$DIM")\$${cost_fmt}${RESET}"
fi
[[ "$cache_pct" =~ ^[0-9] ]] && add_seg "$(c "$DIM")$(LC_ALL=C printf '%.1f' "$cache_pct")% cache${RESET}" 5
if [[ "$sub_cost" =~ ^[0-9] ]] && [[ "$(LC_ALL=C printf '%.2f' "$sub_cost")" != "0.00" ]]; then
    add_seg "$(c "$DIM")\$$(LC_ALL=C printf '%.2f' "$sub_cost") sub${RESET}" 6
fi
# Id de la sesion (8 caracteres): sirve para `claude --resume <id>` y para ubicar el .jsonl
[[ -n "$session_id" ]] && add_seg "${I_SESSION} $(c "$DIM")${session_id:0:8}${RESET}" 2
# Lineas +/- acumuladas de la sesion (cost.total_lines_added/removed): no es un
# git diff --stat del repo, es lo que Claude fue escribiendo con Edit/Write.
diff_seg=""
[[ "$lines_added" =~ ^[0-9]+$ ]] && (( lines_added > 0 )) && diff_seg+="$(c "$GREEN")+${lines_added}${RESET}"
[[ "$lines_removed" =~ ^[0-9]+$ ]] && (( lines_removed > 0 )) && diff_seg+="${diff_seg:+ }$(c "$RED")-${lines_removed}${RESET}"
[[ -n "$diff_seg" ]] && add_seg "$diff_seg" 4

# Ancho visible sin ANSI. Los emoji ocupan 2 columnas y bash cuenta 1: se suma uno por cada
# emoji de 4 bytes (empiezan con 0xF0) y por ✨; ☁️ y ⚠️ ya cuentan 2 por el selector de variante.
_visible_width() {
    local esc=$'\033' s wide
    s="$(printf '%s' "$1" | sed -E "s/${esc}\[[0-9;]*m//g")"
    wide="$(printf '%s' "$s" | LC_ALL=C tr -cd '\360' | wc -c)"
    s="${s//✨/✨ }"
    printf '%s' $(( ${#s} + wide ))
}
VISUAL_MARGIN=1
cols="${COLUMNS:-80}"

_joined() { local IFS=$'\x1f' j; j="${segs[*]}"; printf '%s' "${j//$'\x1f'/$SEP}"; }
while (( $(_visible_width "$(_joined)") + VISUAL_MARGIN > cols )); do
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
    if (( $(_visible_width "$candidate") + VISUAL_MARGIN <= cols )); then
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
