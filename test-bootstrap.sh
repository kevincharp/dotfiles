#!/usr/bin/env bash
# ==============================================================================
#   test-bootstrap.sh — Validacion post-bootstrap (Linux / bash)
#   Uso:   bash test-bootstrap.sh [--repo]
#          --repo: solo lo que se prueba sin instalar (secciones 12 a 17); lo
#          usa el CI, que corre en una máquina limpia.
# ==============================================================================

set -uo pipefail

REPO_ONLY=false
[[ "${1:-}" == "--repo" ]] && REPO_ONLY=true
# Shells a revisar: los instalados, o los del repo en modo --repo.
BASHRC="$HOME/.bashrc"
ZSHRC="$HOME/.zshrc"
if $REPO_ONLY; then
    _here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    BASHRC="$_here/shell/bashrc"
    ZSHRC="$_here/shell/zshrc"
fi

# ==============================================================================
# CONFIG
# ==============================================================================

LOG_DIR="$HOME/.local/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/test-bootstrap-$(date +%Y%m%d-%H%M%S).log"

PASS=0
FAIL=0
WARN=0

# ==============================================================================
# HELPERS
# ==============================================================================

green()  { printf '\033[32m%s\033[0m\n' "$*"; }
red()    { printf '\033[31m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }
cyan()   { printf '\033[36m%s\033[0m\n' "$*"; }

test_ok() {
    ((PASS++))
    green "[OK]   $1"
    echo "[OK]   $1" >> "$LOG_FILE"
}

test_fail() {
    ((FAIL++))
    red "[FAIL] $1: $2"
    echo "[FAIL] $1: $2" >> "$LOG_FILE"
}

test_warn() {
    ((WARN++))
    yellow "[WARN] $1: $2"
    echo "[WARN] $1: $2" >> "$LOG_FILE"
}

section() {
    echo ""
    cyan "--- $1 ---"
    echo "--- $1 ---" >> "$LOG_FILE"
}

has_cmd() {
    command -v "$1" &>/dev/null
}

# Identidades y aliases SSH esperados (desde el vault, misma fuente que el shell).
# Si el vault no esta, las secciones que dependen de el se saltean.
_GI_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/git-identities.sh"
declare -gA GIT_IDENTITIES_NAME GIT_IDENTITIES_EMAIL GIT_SSH_ALIASES
[[ -f "$_GI_FILE" ]] && . "$_GI_FILE"
VAULT_LOADED=$([[ ${#GIT_IDENTITIES_EMAIL[@]} -gt 0 ]] && echo true || echo false)
# ~/.gitconfig-<sufijo> pertenece a <perfil>.
declare -A GIT_IDENTITY_FILES=([personal]=kevincharp [work]=work [cei_walle]=cei_walle)

# Las secciones 1 a 11 revisan la máquina instalada; --repo las salta.
if ! $REPO_ONLY; then

# ==============================================================================
# 1. DIRECTORIOS REQUERIDOS
# ==============================================================================

section "1. Directorios requeridos"

DIRS=(
    "$HOME/.config/git"
    "$HOME/.config/lazygit"
    "$HOME/.local/bin"
    "$HOME/.local/logs"
    "$HOME/.cache"
    "$HOME/.ssh"
    "$HOME/repositorios/personal"
    "$HOME/repositorios/work"
    "$HOME/repositorios/cei_walle"
)

for dir in "${DIRS[@]}"; do
    if [[ -d "$dir" ]]; then
        test_ok "$dir existe"
    else
        test_fail "$dir" "no existe"
    fi
done

# ==============================================================================
# 2. DOTFILES COPIADOS Y NO VACIOS
# ==============================================================================

section "2. Dotfiles copiados"

# Publicos: siempre exigibles (los aplica el bootstrap sin depender del vault).
DOTFILES=(
    "$HOME/.bashrc"
    "$HOME/.bash_profile"
    "$HOME/.config/git/ignore"
    "$HOME/.editorconfig"
)
# Del vault: solo exigibles si el vault esta cargado.
VAULT_DOTFILES=(
    "$HOME/.gitconfig"
    "$HOME/.ssh/config"
)
for _sfx in "${!GIT_IDENTITY_FILES[@]}"; do
    VAULT_DOTFILES+=("$HOME/.gitconfig-$_sfx")
done

for f in "${DOTFILES[@]}"; do
    if [[ -f "$f" && -s "$f" ]]; then
        test_ok "$(basename "$f") presente y no vacio"
    elif [[ -f "$f" ]]; then
        test_fail "$(basename "$f")" "existe pero esta vacio"
    else
        test_fail "$(basename "$f")" "no encontrado en $f"
    fi
done

if [[ "$VAULT_LOADED" == true ]]; then
    for f in "${VAULT_DOTFILES[@]}"; do
        if [[ -f "$f" && -s "$f" ]]; then
            test_ok "$(basename "$f") presente y no vacio"
        elif [[ -f "$f" ]]; then
            test_fail "$(basename "$f")" "existe pero esta vacio"
        else
            test_fail "$(basename "$f")" "no encontrado en $f"
        fi
    done
else
    test_warn "gitconfigs + ssh/config" "vault no cargado — saltando"
fi

# Dotfiles de zsh: solo se exigen si zsh esta instalado (es opcional por maquina).
if has_cmd zsh; then
    for f in "$HOME/.zshrc" "$HOME/.zprofile"; do
        if [[ -f "$f" && -s "$f" ]]; then
            test_ok "$(basename "$f") presente y no vacio"
        elif [[ -f "$f" ]]; then
            test_fail "$(basename "$f")" "existe pero esta vacio"
        else
            test_fail "$(basename "$f")" "no encontrado en $f"
        fi
    done
fi

# Overrides que deduplican Chrome y Google Maps en GNOME: si esta el .desktop
# del sistema, el bootstrap tuvo que dejar su copia con Hidden=true.
for _app in com.google.Chrome google-maps-geo-handler; do
    [[ -f "/usr/share/applications/$_app.desktop" ]] || continue
    if grep -q '^Hidden=true' "$HOME/.local/share/applications/$_app.desktop" 2>/dev/null; then
        test_ok "override $_app.desktop con Hidden=true"
    else
        test_fail "override $_app.desktop" "falta o no tiene Hidden=true (correr bootstrap)"
    fi
done
unset _app

# ==============================================================================
# 3. COMANDOS EN PATH
# ==============================================================================

section "3. Comandos en PATH"

# Solo git es requisito duro. El resto sale del catalogo y es opt-in en el
# selector: no haberlo marcado no es un fallo.
REQUIRED_CMDS=(git)
source "$(dirname "${BASH_SOURCE[0]}")/catalog.sh"
OPTIONAL_CMDS=()
for _entry in "${TOOLS_CATALOG[@]}"; do
    _cmd="$(cut -d'|' -f3 <<< "$_entry")"
    [[ -n "$_cmd" ]] && OPTIONAL_CMDS+=("$_cmd")
done

for cmd in "${REQUIRED_CMDS[@]}"; do
    if has_cmd "$cmd"; then
        test_ok "$cmd disponible"
    else
        test_fail "$cmd" "no encontrado en PATH"
    fi
done

for cmd in "${OPTIONAL_CMDS[@]}"; do
    if has_cmd "$cmd"; then
        test_ok "$cmd disponible"
    else
        test_warn "$cmd" "no encontrado en PATH (opcional)"
    fi
done

# ==============================================================================
# 4. PERMISOS ~/.ssh
# ==============================================================================

section "4. Permisos ~/.ssh"

if [[ -d "$HOME/.ssh" ]]; then
    perms=$(stat -c '%a' "$HOME/.ssh" 2>/dev/null)
    if [[ "$perms" == "700" ]]; then
        test_ok "~/.ssh permisos 700"
    else
        test_fail "~/.ssh permisos" "tiene $perms, esperado 700"
    fi
else
    test_fail "~/.ssh" "directorio no existe"
fi

# ==============================================================================
# 5. PERMISOS ~/.env
# ==============================================================================

section "5. Permisos ~/.env"

if [[ -f "$HOME/.env" ]]; then
    perms=$(stat -c '%a' "$HOME/.env" 2>/dev/null)
    if [[ "$perms" == "600" ]]; then
        test_ok "~/.env permisos 600"
    else
        test_fail "~/.env permisos" "tiene $perms, esperado 600"
    fi
else
    test_warn "~/.env" "no existe (crealo manualmente con tus tokens)"
fi

# ==============================================================================
# 6. SSH CONFIG: HOST ALIASES
# ==============================================================================

section "6. SSH config — host aliases"

SSH_CONFIG="$HOME/.ssh/config"

if [[ "$VAULT_LOADED" != true ]]; then
    test_warn "SSH host aliases" "vault no cargado ($_GI_FILE) — saltando"
elif [[ -f "$SSH_CONFIG" ]]; then
    for host_alias in "${!GIT_SSH_ALIASES[@]}"; do
        expected_key="${GIT_SSH_ALIASES[$host_alias]}"

        if grep -q "Host $host_alias" "$SSH_CONFIG"; then
            test_ok "SSH host $host_alias definido"
        else
            test_fail "SSH host $host_alias" "no encontrado en ssh/config"
            continue
        fi

        if grep -A5 "Host $host_alias" "$SSH_CONFIG" | grep -q "IdentityFile.*$expected_key"; then
            test_ok "SSH $host_alias → IdentityFile $expected_key"
        else
            test_fail "SSH $host_alias IdentityFile" "esperado $expected_key"
        fi

        if grep -A5 "Host $host_alias" "$SSH_CONFIG" | grep -q "IdentitiesOnly yes"; then
            test_ok "SSH $host_alias → IdentitiesOnly yes"
        else
            test_fail "SSH $host_alias IdentitiesOnly" "no tiene IdentitiesOnly yes"
        fi
    done
else
    test_fail "SSH config" "$SSH_CONFIG no existe"
fi

# ==============================================================================
# 7. GIT CONFIG: useConfigOnly + includeIf
# ==============================================================================

section "7. Git config — useConfigOnly + includeIf"

GITCONFIG="$HOME/.gitconfig"

if [[ "$VAULT_LOADED" != true ]]; then
    test_warn "Git config (useConfigOnly/includeIf)" "vault no cargado — saltando"
elif [[ -f "$GITCONFIG" ]]; then
    val=$(git config --file "$GITCONFIG" --get user.useConfigOnly 2>/dev/null)
    if [[ "$val" == "true" ]]; then
        test_ok "user.useConfigOnly = true"
    else
        test_fail "user.useConfigOnly" "valor: '$val', esperado: 'true'"
    fi

    for host_alias in "${!GIT_SSH_ALIASES[@]}"; do
        if grep -q "git@$host_alias" "$GITCONFIG"; then
            test_ok "includeIf para git@$host_alias presente"
        else
            test_fail "includeIf git@$host_alias" "no encontrado en .gitconfig"
        fi
    done
else
    test_fail ".gitconfig" "no existe (el vault esta cargado pero no se aplico)"
fi

# ==============================================================================
# 8. IDENTITY CONFIGS
# ==============================================================================

section "8. Identity configs — user.name y user.email"

# Valores esperados desde el vault (cargado al inicio del script).
if [[ "$VAULT_LOADED" != true ]]; then
    test_warn "Identity configs" "vault no cargado ($_GI_FILE) — saltando"
else
declare -A ID_NAME=() ID_EMAIL=()
for _sfx in "${!GIT_IDENTITY_FILES[@]}"; do
    _prof="${GIT_IDENTITY_FILES[$_sfx]}"
    ID_NAME["$HOME/.gitconfig-$_sfx"]="${GIT_IDENTITIES_NAME[$_prof]:-}"
    ID_EMAIL["$HOME/.gitconfig-$_sfx"]="${GIT_IDENTITIES_EMAIL[$_prof]:-}"
done

for cfg in "${!ID_NAME[@]}"; do
    label="$(basename "$cfg")"
    if [[ ! -f "$cfg" ]]; then
        test_fail "$label" "archivo no existe"
        continue
    fi

    actual_name=$(git config --file "$cfg" --get user.name 2>/dev/null)
    expected_name="${ID_NAME[$cfg]}"
    if [[ "$actual_name" == "$expected_name" ]]; then
        test_ok "$label user.name = $actual_name"
    else
        test_fail "$label user.name" "tiene '$actual_name', esperado '$expected_name'"
    fi

    actual_email=$(git config --file "$cfg" --get user.email 2>/dev/null)
    expected_email="${ID_EMAIL[$cfg]}"
    if [[ "$actual_email" == "$expected_email" ]]; then
        test_ok "$label user.email = $actual_email"
    else
        test_fail "$label user.email" "tiene '$actual_email', esperado '$expected_email'"
    fi
done
fi  # fin del check de vault cargado

# ==============================================================================
# 9. SSH KEYS EXISTEN
# ==============================================================================

section "9. SSH keys"

if [[ "$VAULT_LOADED" != true ]]; then
    test_warn "SSH keys" "vault no cargado — saltando"
else
    # Nombres de clave = valores de GIT_SSH_ALIASES (unicos)
    declare -A _seen_keys=()
    for host_alias in "${!GIT_SSH_ALIASES[@]}"; do
        key="${GIT_SSH_ALIASES[$host_alias]}"
        [[ -n "${_seen_keys[$key]:-}" ]] && continue
        _seen_keys[$key]=1
        if [[ -f "$HOME/.ssh/$key" ]]; then
            test_ok "SSH key ~/.ssh/$key existe"
        else
            test_fail "SSH key ~/.ssh/$key" "no encontrada"
        fi
    done
fi

# ==============================================================================
# 10. RESOLUCION DE IDENTIDAD GIT
# ==============================================================================

section "10. Resolucion de identidad git (includeIf + hasconfig)"

git_version=$(git --version 2>/dev/null | grep -oP '\d+\.\d+' | head -1)
git_major=$(echo "$git_version" | cut -d. -f1)
git_minor=$(echo "$git_version" | cut -d. -f2)

if [[ "$git_major" -lt 2 ]] || { [[ "$git_major" -eq 2 ]] && [[ "$git_minor" -lt 36 ]]; }; then
    test_warn "Git version" "git $git_version < 2.36, hasconfig:remote no soportado — saltando"
else
    test_git_identity() {
        local remote_url="$1"
        local exp_name="$2"
        local exp_email="$3"
        local label="$4"
        local tmpdir
        tmpdir=$(mktemp -d)

        (
            cd "$tmpdir" || exit 1
            git init -b main >/dev/null 2>&1
            git remote add origin "$remote_url" 2>/dev/null
            actual_name=$(git config --get user.name 2>/dev/null)
            actual_email=$(git config --get user.email 2>/dev/null)

            if [[ "$actual_name" == "$exp_name" && "$actual_email" == "$exp_email" ]]; then
                echo "OK|$label"
            else
                echo "FAIL|$label|name='$actual_name' email='$actual_email' (esperado: '$exp_name' / '$exp_email')"
            fi
        )

        rm -rf "$tmpdir"
    }

    if [[ "$VAULT_LOADED" != true ]]; then
        test_warn "Resolucion de identidad" "vault no cargado — saltando"
    else
    while IFS='|' read -r status label detail; do
        if [[ "$status" == "OK" ]]; then
            test_ok "Identidad $label resuelta correctamente"
        else
            test_fail "Identidad $label" "$detail"
        fi
    done < <(
        for entry in "${GIT_PROFILE_REMOTES[@]}"; do
            IFS='|' read -r r_url r_profile r_label <<< "$entry"
            test_git_identity "$r_url" "${GIT_IDENTITIES_NAME[$r_profile]}" "${GIT_IDENTITIES_EMAIL[$r_profile]}" "$r_label"
        done
    )
    fi
fi

fi # fin de las secciones que necesitan la instalación

# ==============================================================================
# 11. FUNCIONES SHELL DISPONIBLES
# ==============================================================================

section "11. Funciones shell"

# fn_in_file <funcion> <archivo> — 0 si la funcion esta definida ahi
fn_in_file() {
    grep -qE "^(function )?$1\s*\(\)" "$2" 2>/dev/null
}

# Toda funcion del bashrc debe existir en zsh: la lista sale del archivo, asi
# una funcion nueva no se olvida. Excepcion: _init_cacheado (cache de inits de bash).
mapfile -t SHELL_FUNCTIONS < <(grep -oE '^(function )?[A-Za-z_][A-Za-z0-9_-]*\s*\(\)' "$BASHRC" \
    | sed -E 's/^function //; s/\s*\(\)//' | grep -vx '_init_cacheado' | sort -u)
((${#SHELL_FUNCTIONS[@]} > 20)) || test_fail "Funciones shell" "no se pudo leer la lista del bashrc"

for fn in "${SHELL_FUNCTIONS[@]}"; do
    if fn_in_file "$fn" "$BASHRC"; then
        test_ok "Funcion $fn definida en .bashrc"
    else
        test_fail "Funcion $fn" "no encontrada en .bashrc"
    fi
done


# ==============================================================================
# 12. PARIDAD BASH <-> ZSH
# ==============================================================================

section "12. Paridad bash <-> zsh"

if ! has_cmd zsh; then
    test_warn "Paridad zsh" "zsh no instalado — saltando"
elif [[ ! -f "$ZSHRC" ]]; then
    test_fail "Paridad zsh" "~/.zshrc no existe pese a tener zsh instalado"
else
    # Cada funcion del set compartido debe estar tambien en .zshrc (espejo del bashrc)
    for fn in "${SHELL_FUNCTIONS[@]}"; do
        if fn_in_file "$fn" "$ZSHRC"; then
            test_ok "Funcion $fn definida en .zshrc"
        else
            test_fail "Funcion $fn" "falta en .zshrc (paridad rota con .bashrc)"
        fi
    done

    # El .zshrc debe cargar sin errores de sintaxis ni en ejecucion interactiva.
    if zsh -n "$ZSHRC" 2>/dev/null; then
        test_ok ".zshrc pasa chequeo de sintaxis (zsh -n)"
    else
        test_fail ".zshrc sintaxis" "zsh -n reporta errores"
    fi
    if $REPO_ONLY; then
        :  # sin instalar no hay .zshrc que cargar
    elif zsh -ic 'exit' </dev/null &>/dev/null; then
        test_ok ".zshrc carga limpia (zsh -ic exit)"
    else
        test_warn ".zshrc carga" "zsh -ic salio con error (revisar plugins/paths)"
    fi
fi

# ==============================================================================
# 13. GATE DE CONFIGS POR HERRAMIENTA
# ------------------------------------------------------------------------------
# Las configs pasan por want_tool / Test-ToolWanted. Se verifica con grep: correr el
# bootstrap real desde el test cambiaria la maquina.
# ==============================================================================

section "13. Gate de configs por herramienta"

# Raiz del repo = donde vive este script (funciona corriendolo desde cualquier cwd).
_repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_bs_sh="$_repo_root/bootstrap.sh"
_bs_ps="$_repo_root/bootstrap.ps1"

# La primitiva tiene que existir en los dos bootstraps (paridad).
if grep -q '^want_tool()' "$_bs_sh"; then
    test_ok "want_tool definida en bootstrap.sh"
else
    test_fail "want_tool" "no esta definida en bootstrap.sh"
fi
if grep -q 'function Test-ToolWanted' "$_bs_ps"; then
    test_ok "Test-ToolWanted definida en bootstrap.ps1 (paridad)"
else
    test_fail "Test-ToolWanted" "falta en bootstrap.ps1 (paridad rota con want_tool)"
fi

# Configs de Linux que NO deben aplicarse sin su herramienta. Formato:
# <patron del copy_dotfile/link_dir> | <id que lo tiene que gatear>
_gated_sh=(
    'link_dir "nvim"|neovim'
    'yazi/yazi.toml|yazi'
    'copy_dotfile ".claude/settings.json"|claude'
    'link_dir ".claude/agents"|claude'
    'copy_dotfile "orchestrator/AGENTS.md"|claude'
    'copy_dotfile "opencode/opencode.jsonc"|opencode'
    'copy_dotfile "opencode/cli.json"|opencode'
    'link_dir "opencode/plugins/harness-guard"|opencode'
    'link_dir "opencode/plugins/statusline"|opencode'
    'link_dir "opencode/plugins/status-board"|opencode'
    'link_dir "opencode/plugins/agent-board"|opencode'
    'link_dir "opencode/plugins/file-board"|opencode'
    'link_dir "opencode/agents"|opencode'
    'link_dir "claude-skills/librarian"|opencode'
    'link_dir "claude-skills/librarian"|codex'
    'link_dir "claude-skills/alinear-proyecto"|opencode'
    'link_dir "claude-skills/alinear-proyecto"|codex'
    'ulauncher/settings.json|ulauncher'
    'openlogi/config.toml|openlogi'
    'shell/zshrc|zsh'
    'bash "$REPO_ROOT/firefox/apply-profiles.sh"|firefox'
)
for _entry in "${_gated_sh[@]}"; do
    _pat="${_entry%%|*}"; _tool="${_entry##*|}"
    # Linea de la config y el want_tool mas cercano por encima: si el gate
    # correcto no aparece en las 12 lineas previas, la config esta suelta.
    _ln=$(grep -nF "$_pat" "$_bs_sh" | head -1 | cut -d: -f1)
    if [[ -z "$_ln" ]]; then
        test_warn "Gate de $_tool" "no encontre '$_pat' en bootstrap.sh (¿se renombro?)"
    elif sed -n "$(( _ln > 12 ? _ln - 12 : 1 )),${_ln}p" "$_bs_sh" | grep -q "want_tool $_tool"; then
        test_ok "Config de $_tool gateada por want_tool (bootstrap.sh)"
    else
        test_fail "Config de $_tool" "se aplica sin want_tool $_tool en bootstrap.sh:$_ln"
    fi
done

# Windows: el gate es declarativo (clave Tool en $DOTFILES) + el filtro del loop.
if grep -q "ContainsKey('Tool')" "$_bs_ps"; then
    test_ok "bootstrap.ps1 filtra \$DOTFILES por la clave Tool"
else
    test_fail "Gate de \$DOTFILES" "bootstrap.ps1 no filtra por la clave Tool"
fi
# OJO: los paths de $DOTFILES son de Windows (un backslash). En comillas simples
# '\\' seria DOS backslashes literales y no matchearia nada.
for _entry in 'yazi\yazi.toml|yazi' 'global\AGENTS.md|claude' 'orchestrator\AGENTS.md|claude' '.claude\settings.json|claude' 'opencode\opencode.jsonc|opencode' 'opencode\cli.json|opencode' 'opencode\plugins\harness-guard|opencode' 'opencode\plugins\statusline|opencode' 'opencode\plugins\status-board|opencode' 'opencode\plugins\agent-board|opencode' 'opencode\plugins\file-board|opencode' 'opencode\agents|opencode' 'claude-skills\librarian|opencode' 'claude-skills\librarian|codex' 'claude-skills\alinear-proyecto|opencode' 'claude-skills\alinear-proyecto|codex' 'terminal\settings.json|windows-terminal'; do
    _pat="${_entry%%|*}"; _tool="${_entry##*|}"
    if grep -F "$_pat" "$_bs_ps" | grep -qE "Tool=(@\(.*)?'$_tool'"; then
        test_ok "Config de $_tool con Tool='$_tool' (bootstrap.ps1)"
    else
        test_fail "Config de $_tool" "la entrada de \$DOTFILES no declara Tool='$_tool'"
    fi
done

# Una funcion cuyo ultimo comando es '(( flag )) && cmd' devuelve 1 con flag en 0 y
# set -e aborta. Se chequea con grep.
for _bs in "$_bs_sh" "$_repo_root/install.sh" "$_repo_root/uninstall.sh"; do
    [[ -f "$_bs" ]] || continue
    _bad=$(awk '/^[[:space:]]*\(\(.*\)\)[[:space:]]*&&/ { prev=NR; line=$0; next }
                /^\}/ && prev == NR-1 { printf "%d:%s\n", prev, line }' "$_bs")
    if [[ -z "$_bad" ]]; then
        test_ok "$(basename "$_bs"): sin '(( x )) && cmd' como ultimo comando de una funcion"
    else
        test_fail "$(basename "$_bs") set -e" "linea $_bad devuelve 1 sin TTY y aborta el script"
    fi
done
unset _bs _bad

unset _bs_sh _bs_ps _gated_sh _entry _pat _tool _ln

# ==============================================================================
# 14. STATUSLINE DE CLAUDE CODE
# ==============================================================================
# Se ejercita con JSON por stdin: tiene dos caminos (jq y el fallback grep/sed) y debe
# mostrar proyecto y cwd cuando /cd los separa.
# ==============================================================================

section "14. Statusline de Claude Code"

_sl="$_repo_root/.claude/statusline.sh"

# PATH vacio: fuerza el fallback sin jq y comprueba que no abre otro programa (en Windows cada uno
# puede tardar medio segundo). "$BASH" va con ruta absoluta porque 'PATH=... bash' lo buscaria ahi.
_sl_nojq="$(mktemp -d)"

# La cuenta sale del entorno: se corre sin las variables de la sesion, salvo lo que pida el caso.
_sl_run() {  # $1 = json, $2 = jq|nojq, $3 = VAR=valor extras (con espacios) → la linea sin ANSI
    local out
    local -a base=(env -u CLAUDE_CODE_USE_BEDROCK -u OPENCODE_CONFIG) extra=()
    read -ra extra <<< "${3:-}"
    base+=("${extra[@]}")
    if [[ "$2" == "nojq" ]]; then
        out="$(printf '%s' "$1" | "${base[@]}" PATH="$_sl_nojq" "$BASH" "$_sl" 2>/dev/null)"
    else
        out="$(printf '%s' "$1" | "${base[@]}" "$BASH" "$_sl" 2>/dev/null)"
    fi
    printf '%s' "$out" | sed -E 's/\x1b\[[0-9;]*m//g'
}

# Casos: <descripcion>|<json>|<subcadena que debe estar>|<subcadena prohibida>|<VAR=valor>
# El campo prohibido y el entorno pueden quedar vacios. Los paths NO existen a proposito: asi no
# aparece rama git y la salida es determinista.
_sl_ctx='"context_window":{"current_usage":{"input_tokens":9},"used_percentage":12.3456},"rate_limits":{"five_hour":{"used_percentage":99.9}}'
_sl_cases=(
    "cwd == proyecto|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"}}|no-existe-proy|⚠️"
    "cwd bajo el proyecto|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy/nvim/lua\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy/nvim/lua\",\"project_dir\":\"/tmp/no-existe-proy\"}}|no-existe-proy/nvim/lua|⚠️"
    "cwd fuera del proyecto (/cd)|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-otro\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-otro\",\"project_dir\":\"/tmp/no-existe-proy\"}}|no-existe-proy ⚠️ no-existe-otro|"
    "sin project_dir (Claude Code viejo)|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-otro\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-otro\"}}|no-existe-otro|⚠️"
    "contexto redondeado, no el de rate_limits|{\"model\":{\"display_name\":\"M\"},${_sl_ctx},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"}}|12%|99"
    # En el texto JSON los paths de Windows llegan con \\ (jq los devuelve con uno
    # solo, el fallback grep con los dos): las dos formas tienen que dar dot/nvim.
    "paths de Windows sin barras dobles|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"C:\\\\Users\\\\k\\\\dot\\\\nvim\",\"workspace\":{\"current_dir\":\"C:\\\\Users\\\\k\\\\dot\\\\nvim\",\"project_dir\":\"C:\\\\Users\\\\k\\\\dot\"}}|dot/nvim|//"
    # fast_mode llega como true/false SIN comillas (no son
    # strings): protege contra que el fallback sin jq los trate como si lo fueran.
    "fast_mode true (booleano sin comillas)|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"},\"fast_mode\":true,\"thinking\":{\"enabled\":false}}|🚀|🧠"
    "cost.total_cost_usd redondeado a 2 decimales|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"},\"cost\":{\"total_cost_usd\":3.14159}}|\$3.14|\$3.14159"
    # total_*_tokens formateados compacto (k/M), nunca el numero crudo.
    "tokens de contexto en formato k|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"},\"context_window\":{\"used_percentage\":58,\"total_input_tokens\":577328,\"total_output_tokens\":289}}|58% (577.6K)|577328"
    "tokens de contexto en formato M|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"workspace\":{\"current_dir\":\"/tmp/no-existe-proy\",\"project_dir\":\"/tmp/no-existe-proy\"},\"context_window\":{\"used_percentage\":99,\"total_input_tokens\":1234567,\"total_output_tokens\":0}}|99% (1.2M)|1234567"
    # Cuenta de inicio (la elige el comando) y proveedor del modelo, por separado.
    "cuenta personal|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\"}|🏠Personal 📁 no-existe-proy|🏢|"
    "cuenta de trabajo con claude-smg|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\"}|🏢Work 📁|🏠|CLAUDE_CODE_USE_BEDROCK=1"
    "cuenta de trabajo con opencode-smg|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"provider\":{\"id\":\"amazon-bedrock\",\"name\":\"Amazon Bedrock\"}}|☁️ Bedrock|🏠|OPENCODE_CONFIG=/x/opencode-smg/opencode.json"
    "proveedor de opencode que no es Bedrock|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"provider\":{\"id\":\"opencode\",\"name\":\"OpenCode\"}}|✨OpenCode|Bedrock|"
    "caché del último paso|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"cost\":{\"total_cost_usd\":5.86},\"context_window\":{\"used_percentage\":26,\"total_input_tokens\":102812,\"current_usage\":{\"input_tokens\":800,\"cache_creation_input_tokens\":100,\"cache_read_input_tokens\":101912}}}|26% (102.8K) · 💰 \$5.86 · 99.1% cache||COLUMNS=200"
    "un texto en lugar de un número no se ejecuta|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"context_window\":{\"current_usage\":{\"input_tokens\":\"x[\$(echo 7 >&2)]\",\"cache_read_input_tokens\":10}}}|100.0% cache||COLUMNS=200"
    "sin lugar, se saca la caché antes de partir la línea|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"cost\":{\"total_cost_usd\":5.86},\"context_window\":{\"used_percentage\":26,\"total_input_tokens\":102812,\"current_usage\":{\"input_tokens\":800,\"cache_creation_input_tokens\":100,\"cache_read_input_tokens\":101912}}}|💰 \$5.86|cache|COLUMNS=75"
    "estilo de salida|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"output_style\":{\"name\":\"Concise\"},\"thinking\":{\"enabled\":true}}|🎨 Concise|🧠|"
    "el estilo no puede manejar la terminal|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"output_style\":{\"name\":\"a\\u001b]0;x\\u0007b\"}}||$(printf '\033')|"
    "el estilo por defecto no se muestra|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\",\"output_style\":{\"name\":\"default\"}}|🤖 M|🎨|"
    "cuenta de trabajo con opencode-smg en Windows|{\"model\":{\"display_name\":\"M\"},\"cwd\":\"/tmp/no-existe-proy\"}|🏢Work|🏠|OPENCODE_CONFIG=C:\\Users\\x\\.config\\opencode-smg\\opencode.json"
)

if [[ ! -f "$_sl" ]]; then
    test_fail "statusline.sh" "no existe en $_sl"
else
    if bash -n "$_sl" 2>/dev/null; then
        test_ok "statusline.sh: sintaxis valida"
    else
        test_fail "statusline.sh" "error de sintaxis (bash -n)"
    fi
    has_cmd jq || test_warn "statusline.sh" "sin jq instalado: el modo 'con jq' repite el fallback"
    for _mode in jq nojq; do
        for _case in "${_sl_cases[@]}"; do
            IFS='|' read -r _desc _json _want _deny _env <<< "$_case"
            _out="$(_sl_run "$_json" "$_mode" "$_env")"
            if [[ "$_out" != *"$_want"* ]]; then
                test_fail "statusline ($_mode): $_desc" "esperaba '$_want' en: $_out"
            elif [[ -n "$_deny" && "$_out" == *"$_deny"* ]]; then
                test_fail "statusline ($_mode): $_desc" "no deberia contener '$_deny': $_out"
            else
                test_ok "statusline ($_mode): $_desc"
            fi
        done
    done
    # La rama se lee de HEAD: repo comun, worktree (.git es un archivo) y HEAD suelto.
    _r="$(mktemp -d)"; mkdir -p "$_r/a/.git" "$_r/a/sub/x" "$_r/w" "$_r/d/.git"
    echo 'ref: refs/heads/feat/rama-x' > "$_r/a/.git/HEAD"; echo 'gitdir: ../a/.git' > "$_r/w/.git"
    echo '0123456789abcdef0123456789abcdef01234567' > "$_r/d/.git/HEAD"
    mkdir -p "$_r/e/.git"; printf 'ref: refs/heads/ra\033]0;x\007ma\n' > "$_r/e/.git/HEAD"
    for _case in 'a/sub/x|feat/rama-x' 'w|feat/rama-x' 'd|0123456' 'e|ra]0;xma'; do
        _out="$(_sl_run "{\"cwd\":\"$_r/${_case%|*}\"}" nojq)"
        [[ "$_out" == *"🌿 ${_case#*|} ·"* ]] && test_ok "statusline: rama en ${_case%|*}" || test_fail "statusline: rama en ${_case%|*}" "$_out"
    done
    rm -rf "$_r"
    unset _mode _case _desc _json _want _deny _env _out _r
fi

rm -rf "$_sl_nojq"
unset _sl _sl_nojq _sl_cases _sl_ctx
unset -f _sl_run

# ==============================================================================
# 15. DRIFT ENTRE BOOTSTRAP.SH Y UNINSTALL.SH
# ------------------------------------------------------------------------------
# uninstall.sh mantiene DOTFILES_TARGETS a mano: un copy_dotfile/link_dir nuevo que no
# se refleje ahi queda huerfano al desinstalar. Se verifica con grep.
# ==============================================================================

section "15. Drift bootstrap <-> uninstall (Linux)"

_bs_sh="$_repo_root/bootstrap.sh"
_target_block=$(sed -n '/^DOTFILES_TARGETS=/,/^)/p' "$_repo_root/uninstall.sh")
while IFS= read -r _dest; do
    [[ -z "$_dest" ]] && continue
    # ${XDG_CONFIG_HOME:-$HOME/.config}/... (opencode) normaliza a $HOME/.config/...
    _norm="${_dest/\$\{XDG_CONFIG_HOME:-\$HOME\/.config\}/\$HOME/.config}"
    # Los destinos dinamicos (otro '$' ademas de $HOME) se saltan: uninstall.sh los cubre aparte.
    _check="${_norm/\$HOME/}"
    if [[ "$_check" == *'$'* ]]; then
        continue
    fi
    if grep -qF "\"$_norm\"" <<< "$_target_block"; then
        test_ok "uninstall.sh limpia $_norm"
    else
        test_fail "Drift bootstrap->uninstall" "bootstrap.sh crea '$_norm' pero uninstall.sh no lo tiene en DOTFILES_TARGETS (quedaria huerfano)"
    fi
done < <(grep -oP '(?:copy_dotfile|link_dir)\s+"[^"]+"\s+"\K[^"]+' "$_bs_sh")
unset _target_block _dest _norm _check _bs_sh

# ==============================================================================
# 16. FIREFOX: apply-profiles.sh contra un perfil de mentira
# ------------------------------------------------------------------------------
# El script resuelve los perfiles por nombre en "Profile Groups/*.sqlite" y
# escribe user.js, excepciones de cookies, zoom y un .desktop. Se prueba con un
# HOME y un FIREFOX_DIR temporales: nunca toca los perfiles reales.
# ==============================================================================

section "16. Firefox: apply-profiles.sh"

_ff_sh="$_repo_root/firefox/apply-profiles.sh"
if bash -n "$_ff_sh" 2>/dev/null; then
    test_ok "apply-profiles.sh: sintaxis"
else
    test_fail "apply-profiles.sh" "error de sintaxis"
fi

if ! command -v sqlite3 &>/dev/null; then
    test_warn "Firefox" "sin sqlite3: salteo la prueba con perfil de mentira"
else
    _ff_tmp="$(mktemp -d)"
    mkdir -p "$_ff_tmp/home" "$_ff_tmp/ff/Profile Groups" "$_ff_tmp/ff/p1.Personal" "$_ff_tmp/ff/p2.Apps"
    sqlite3 "$_ff_tmp/ff/Profile Groups/x.sqlite" "CREATE TABLE Profiles (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL); INSERT INTO Profiles(path,name) VALUES ('p1.Personal','Personal'),('p2.Apps','Aplicaciones');"
    for _p in p1.Personal p2.Apps; do
        sqlite3 "$_ff_tmp/ff/$_p/permissions.sqlite" "CREATE TABLE moz_perms (id INTEGER PRIMARY KEY, origin TEXT, type TEXT, permission INTEGER, expireType INTEGER, expireTime INTEGER, modificationTime INTEGER);"
        sqlite3 "$_ff_tmp/ff/$_p/content-prefs.sqlite" "CREATE TABLE settings (id INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE prefs (id INTEGER PRIMARY KEY, groupID INTEGER, settingID INTEGER NOT NULL, value BLOB, timestamp INTEGER NOT NULL DEFAULT 0);"
    done
    printf '[Desktop Entry]\nExec=firefox %%u\n[Desktop Action a]\nExec=firefox --ProfileManager\n' > "$_ff_tmp/sistema.desktop"
    _ff_env=(HOME="$_ff_tmp/home" FIREFOX_DIR="$_ff_tmp/ff" FIREFOX_SYSTEM_DESKTOP="$_ff_tmp/sistema.desktop")

    _rc=0; env "${_ff_env[@]}" bash "$_ff_sh" --dry-run >/dev/null 2>&1 || _rc=$?
    if [[ $_rc -eq 0 && ! -e "$_ff_tmp/ff/p1.Personal/user.js" ]]; then
        test_ok "--dry-run no escribe nada"
    else
        test_fail "--dry-run" "rc=$_rc o escribio user.js"
    fi

    _rc=0; env "${_ff_env[@]}" bash "$_ff_sh" >/dev/null 2>&1 || _rc=$?
    [[ $_rc -eq 0 ]] && test_ok "aplica a los dos perfiles (rc 0)" || test_fail "aplicar" "rc=$_rc"

    if grep -q 'browser.contentblocking.category' "$_ff_tmp/ff/p1.Personal/user.js" \
       && ! grep -q 'ESPEJO DE INTERFAZ' "$_ff_tmp/ff/p1.Personal/user.js" \
       && grep -q 'ESPEJO DE INTERFAZ' "$_ff_tmp/ff/p2.Apps/user.js"; then
        test_ok "user.js: Personal sin espejo de interfaz, Aplicaciones con espejo"
    else
        test_fail "user.js por perfil" "el espejo de interfaz no esta donde corresponde"
    fi

    _n_rep=$(grep -c '^https' "$_repo_root/firefox/cookie-exceptions.txt")
    _n_db=$(sqlite3 "$_ff_tmp/ff/p2.Apps/permissions.sqlite" "SELECT COUNT(*) FROM moz_perms WHERE type='cookie' AND permission=1;")
    [[ "$_n_rep" == "$_n_db" ]] && test_ok "excepciones de cookies cargadas ($_n_db)" \
        || test_fail "excepciones de cookies" "lista=$_n_rep, base=$_n_db"

    [[ "$(sqlite3 "$_ff_tmp/ff/p1.Personal/content-prefs.sqlite" "SELECT p.value FROM prefs p JOIN settings s ON s.id=p.settingID WHERE s.name='browser.content.full-zoom' AND p.groupID IS NULL;")" == "0.9" ]] \
        && test_ok "zoom global en 0.9" || test_fail "zoom" "no quedo en 0.9"

    _d="$_ff_tmp/home/.local/share/applications/org.mozilla.firefox.desktop"
    if grep -q 'Exec=firefox -profile .*p1.Personal %u' "$_d" && grep -q '^Exec=firefox --ProfileManager' "$_d"; then
        test_ok ".desktop fija el perfil Personal y deja intacto el gestor de perfiles"
    else
        test_fail ".desktop" "no fija el perfil o rompio --ProfileManager"
    fi

    _antes="$(md5sum "$_ff_tmp/ff/p1.Personal/user.js" "$_d" | md5sum)"
    env "${_ff_env[@]}" bash "$_ff_sh" >/dev/null 2>&1 || true
    [[ "$_antes" == "$(md5sum "$_ff_tmp/ff/p1.Personal/user.js" "$_d" | md5sum)" ]] \
        && test_ok "idempotente (segunda corrida sin cambios)" || test_fail "idempotencia" "la segunda corrida cambio archivos"

    sqlite3 "$_ff_tmp/ff/Profile Groups/x.sqlite" "DELETE FROM Profiles WHERE name='Aplicaciones';"
    _rc=0; env "${_ff_env[@]}" bash "$_ff_sh" >/dev/null 2>&1 || _rc=$?
    [[ $_rc -eq 3 ]] && test_ok "perfil inexistente -> rc 3 (advertencia, no error)" || test_fail "perfil inexistente" "rc=$_rc, esperaba 3"

    env "${_ff_env[@]}" bash "$_ff_sh" --remove >/dev/null 2>&1 || true
    [[ ! -e "$_ff_tmp/ff/p1.Personal/user.js" && ! -e "$_d" ]] \
        && test_ok "--remove remueve user.js y .desktop generados" || test_fail "--remove" "quedaron archivos"

    rm -rf "$_ff_tmp"
    unset _ff_tmp _ff_env _p _rc _n_rep _n_db _d _antes
fi
unset _ff_sh

# ==============================================================================
# 17. HARNESS DE CLAUDE CODE: agentes, skills y hooks
# ------------------------------------------------------------------------------
# Chequeo estructural, no evals de comportamiento (eso necesitaria tareas
# curadas y presupuesto de API): valida que lo que Claude Code carga en cada
# sesion (agentes, skills propias, hooks registrados, marketplace) tenga el
# formato minimo que exige, para no descubrirlo recien al usarlo.
# ==============================================================================

section "17. Harness de Claude Code"

for _f in "$_repo_root"/.claude/agents/*.md; do
    [[ -f "$_f" ]] || continue
    if grep -q '^name:' "$_f" && grep -q '^description:' "$_f"; then
        test_ok "agente $(basename "$_f" .md): frontmatter completo"
    else
        test_fail "agente $(basename "$_f" .md)" "falta 'name:' o 'description:' en el frontmatter"
    fi
done

for _f in "$_repo_root"/claude-skills/*/SKILL.md; do
    [[ -f "$_f" ]] || continue
    _skill="$(basename "$(dirname "$_f")")"
    if grep -q '^name:' "$_f" && grep -q '^description:' "$_f"; then
        test_ok "skill $_skill: frontmatter completo"
    else
        test_fail "skill $_skill" "falta 'name:' o 'description:' en el frontmatter"
    fi
    # Claude Code reemplaza $1, $2... del texto de la skill por sus argumentos.
    if grep -qE '\$[0-9]' "$_f"; then
        test_fail "skill $_skill" "SKILL.md tiene marcadores posicionales (dolar+numero): moverlos a un script"
    else
        test_ok "skill $_skill: sin marcadores posicionales"
    fi
done

_mp="$_repo_root/.claude-plugin/marketplace.json"
if has_cmd jq && jq empty "$_mp" 2>/dev/null; then
    test_ok "marketplace.json: JSON valido"
else
    test_fail "marketplace.json" "JSON invalido o sin jq para chequearlo"
fi

_settings="$_repo_root/.claude/settings.json"
while IFS= read -r _hook; do
    [[ -z "$_hook" ]] && continue
    _script="${_hook#bash }"
    _script="${_script/#\~\/.dotfiles/$_repo_root}"
    _script="${_script/#\~/$HOME}"
    if [[ ! -f "$_script" ]]; then
        test_fail "hook $_hook" "el script no existe"
    elif bash -n "$_script" 2>/dev/null; then
        test_ok "hook $(basename "$_script"): sintaxis valida"
    else
        test_fail "hook $(basename "$_script")" "error de sintaxis (bash -n)"
    fi
done < <(has_cmd jq && jq -r '.hooks[][] | .hooks[]?.command' "$_settings" 2>/dev/null)
unset _f _skill _mp _settings _hook _script

# Comportamiento del hook que frena los push: solo pasa la rama de un ticket.
_guard="$_repo_root/.claude/hooks/block-commands.sh"
if has_cmd jq && [[ -f "$_guard" ]]; then
    _guard_rc() {
        printf '{"tool_input":{"command":%s}}' "$(jq -Rn --arg c "$1" '$c')" | bash "$_guard" >/dev/null 2>&1
        echo $?
    }
    _guard_fail=0
    for _c in 'git push -u origin feat/x' 'git push origin fix/bug-1' 'git push  -u   origin   feat/x' \
              'git push -u origin feat/main-menu' 'git push -u origin feat/x 2>&1' 'git commit -m "no push"' \
              'echo "git push"' 'gh pr create --title x --base main' 'gh api graphql -f query=x' 'git pushx' \
              $'git push -u origin feat/x\ngh pr create --fill' 'git stash push -m wip' 'git -C a stash push' 'git stash push; ls' 'git stash push && git push -u origin feat/x' \
              'git config --get remote.origin.url' 'grep -rn "git push" docs/' \
              'gh api repos/o/r/contents/README.md' 'gh api repos/o/r/branches/main' \
              'python -m pytest' 'python3 -c x' 'node tmp-x.js' 'python3 tmp-x.py' 'cat <<EOF' \
              'git commit -F - <<EOF' 'npx -y x' 'conenv gh repo list' 'cd x && conenv gh repo list' 'conenv a; dotenv-get B' \
              $'git commit -m "$(cat <<\'EOF\'\nfix: don\'t usar git push origin main :)\nEOF\n)"' \
              $'# don\'t\nls # it\'s' \
              'git commit -m "$(date)"' $'git commit -m "docs: 10\u00a0MB"' "find . -name '*.sh' -exec wc -l {} \;" 'git log --format="%h (%s)"' \
              'curl -sSfL https://api.github.com/repos/o/r' 'git -c user.name=x commit -m y' \
              'cd ~/.dotfiles && cat .env.example' 'cat .env.example' 'ls ~/.config/*' 'cat ./app/.env' \
              'cd ~ && ls' "cd ~; gh api repos/o/r/issues --jq '.[0].type'" 'gh api repos/o/r/pulls/3/reviews' \
              'curl -s https://api.github.com/repos/o/r/releases/latest | grep tag_name | cut -d: -f2' \
              'gh api repos/o/r/contents/a.csv --jq .name | cut -d. -f1' 'gh api repos/o/r/contents/x --jq .name | sort -f' \
              'gh api -X GET repos/o/r/contents/x -f ref=main' 'echo $((1<<2)); echo "$(( (1+2)*3 ))"' \
              'x="$(case $y in a) echo 1;; (b) echo 2;; esac)"' 'echo "${x:-"a b"} ${#x}"' 'echo ${x#a} ${x%%b*}' \
              'git -C "$dir" status' 'diff <(ls a) <(ls b) >/dev/null 2>&1' 'git push origin feat/x >/tmp/l 2>&1' \
              $'cat > a.cpp <<\'EOF\'\ncout << "it\'s" << x;\nEOF' $'cat <<-EOF\n\tdon\'t\n\tEOF' 'cat <<< "a"' 'git config --get "remote.origin.url"' "git config --global --get-regexp 'url.*'" 'git config user.name "a b"' \
              'type C:\Users\u\p\.env' 'gc .\.env' 'gc C:\Users\u\.env.example' 'cd C:\Users\u\p; gc .env' 'cat src/users/a/.env' 'gc C:\Users\u\p\.npmrc' \
              'cat src/a/users/b/.env' 'cat ./a/Users/b/.npmrc' 'curl https://x.com/api/v/users/me/.env' 'curl https://users/me/.env' \
              "rg 'chdir'; cat .env" 'git commit -m "ci: CI/CD"; cat .env.example .env' 'cd ~/p && cat .npmrc' 'ls ~ /*' \
              'cat .npmrc' 'cat ~/repositorios/x/.npmrc' 'ls ~/.docker ~/.claude' \
              'gh api repos/o/r/contents/x -X GET -f ref=main' 'curl -s -4 https://api.github.com/repos/o/r' 'cd /home && ls u' 'source .venv/bin/activate && pip install x' \
              'x=$(git config --get remote.origin.url | sed s/a/b/); git log v$(cat VERSION)..HEAD' \
              "glab mr create --assignee u --title x --target-branch main" "glab mr create --fill --push=false --assignee u" "glab mr list --search merge" \
              "glab mr view 3" "glab mr update 3 --title 'merge x'" "glab mr note 3 -m 'listo para merge/approve'" \
              "glab mr -R o/r diff 3" "glab repo view o/r" "glab repo clone o/r" \
              "glab release list" "glab ci status" "glab issue update 3 --unlabel a" \
              "glab label list -R o/r --output json" "glab api projects/1/protected_branches/main" "glab api projects/o%2Fr/merge_requests/3/approvals" \
              "glab api projects/o%2Fr/issues -f title=x" "glab api -X PUT projects/1/merge_requests/3 -f description=x" "glab api projects/1/merge_requests/3/notes -f body=x" \
              "glab api projects/1/repository/files/a -X GET -f ref=main" "git commit -m 'docs: glab mr merge'" "curl -s https://gitlab.com/api/v4/projects/1" \
              "glab auth status" "glab issue list --search token" "glab label create -n alias" \
              "glab api projects/1/issues -f title='mutation testing'" "glab api projects/1/merge_requests/\$IID/notes -f body='ver ../x'" "git commit -m 'docs: la CLI (glab)'" \
              "glab mr approvers 3" "glab token list" "glab ssh-key list" \
              "glab alias list" "glab issue create --label release --title 'x'" "glab issue list --label mr --search 'x'" \
              "glab mr create -afede -t x -d y" "glab api projects/1/merge_requests/3/notes -f body='Revise src/services/auth.ts'" "glab api -X PUT 'projects/1/issues/3?add_labels=priority%3A%20high'" \
              "glab api -X DELETE projects/1/labels/priority%3A%20low" "glab api projects/1/issues -f description='baja el 50%de carga'" "glab issue create -t x -d 'el endpoint /merge falla'" \
              "glab api graphql -f query='{currentUser{id}}'" "curl -d x http://localhost:3000/api/graphql" \
              $'git commit -m "$(cat <<EOF\nno usar git push origin main\nEOF\n)"'; do
        [[ "$(_guard_rc "$_c")" == 0 ]] || { test_fail "hook de push" "debía permitir: $_c"; _guard_fail=1; }
    done
    for _c in 'git push' 'git push origin' 'git push origin main' 'git push -u origin master' \
              'git push -f origin feat/x' 'git push origin feat/x --force' 'git push origin HEAD:main' \
              'git push origin @' 'git push origin Main' 'git push origin v1.0' 'git push --tags' \
              'git push origin $BRANCH' 'git push https://x.example/r.git feat/x' '(git push origin main)' \
              'git push origin feat/x && git push origin main' "sh -c 'git push origin main'" \
              'eval "git push origin main"' 'git remote set-url origin x' 'gh pr merge 3' 'gh pr  merge 3' \
              'gh api -X PUT repos/o/r/pulls/3/merge' 'gh repo delete o/r' \
              'git push origin feat/x "main"' 'git push -u origin feat/x "--force"' 'git "push" origin main' \
              'gh pr "merge" 3' 'git config remote.origin.url x' 'git -c core.sshCommand=x push origin feat/x' \
              'gh api graphql -f query="mutation{mergePullRequest(input:{}){x}}"' \
              'python3 - <<PY' 'python -' 'node -' 'py -' 'python3 <<EOF' 'node <<EOF' 'cd x && python -' \
              "bash -c 'conenv gh repo list'" "zsh -ic 'dotenv-get GH_TOKEN'" "zsh -i -c 'conenv x'" "bash -ce 'conenv x'" \
              "bash --norc -c 'conenv x'" '"dotenv-get" X' 'f(){ conenv x; }; f' 'xargs conenv' \
              'grep -h . ~/.env' 'awk 1 $HOME/.env' 'cp ~/.env /tmp/x' 'source /home/u/.env' 'eval "$(dotenv-get X)"' \
              "conenv x; bash -c 'conenv y'" "cat ~/'.env'" 'cat "$HOME"/.env' 'cat /proc/self/environ' \
              'cat /proc/1/task/1/environ' 'cat ~/.\env' "$(printf 'bash <<EOF\nconenv x\nEOF')" \
              'echo \" ; git push origin main ; echo \"' 'echo "$(git push origin main)"' \
              'echo "`git push origin main`"' 'echo "a $(echo "b $(git push origin main)")"' \
              'echo "$(case x in x) git push origin main;; esac)"' "echo '\\' ; git push origin main ; echo '\\'" \
              "echo \$'\\'' ; git push origin main ; echo \$'\\''" 'g\it push origin main' $'gh pr \\\nmerge 3' \
              $'# don\'t\ngit push origin main # it\'s' 'echo \ # ; git push origin main' \
              $'cat <<EOF\ndon\'t\nEOF\ngit push origin main\necho \'x\'' $'cat <<EOF\nit\'s $(git push origin main) it\'s\nEOF' \
              $'cat <<\'EOF\'\n)"\nEOF\ngit push origin main\necho "x"' $'echo "$(cat <<\'X\'\na\nX\ngit push origin main)"' \
              'git -c user.name=x -c core.sshCommand=x fetch' 'git -C /tmp -c alias.p=push p' \
              'git -c include.path=/tmp/x fetch' 'gh api repos/o/r/pulls/3/reviews -fevent=APPROVE' \
              'gh api -X "PUT" repos/o/r/pulls/3/merge' 'curl -d x https://api.github.com/repos/o/r/merges' \
              'curl --json x https://api.github.com/repos/o/r/merges' 'cat ~//.env' 'cat ~/./.env' \
              'cat ~/.dotfiles/../.env' 'cat ~kevin/.env' 'git subtree push --prefix=x origin main' '{ git stash push } always { git push origin main }' 'git stash push;git push origin main' 'git stash push|git push -f origin x' $'git stash push\ngit push origin main' 'git --attr-source stash push origin main' 'git stash push&git push origin main' 'git stash push; git push origin main' 'git stash push && git push origin main' 'git stash push | git push -f origin x' 'git -C stash push origin main' 'cat ~josé/.env' $'git\u3000push origin main' $'git push\u00a0origin main' $'gh pr\u2003merge 3' $'echo a\u00a0# ; git push origin main' $'echo a\u2003# ; git push origin main' \
              $'echo "$(cat <<\'X\'\u00a0\nhola\nX\u00a0\ngit push origin main\nX\n)"' $'curl -d x https://api.github.com/repos/o/r/merges -H a:\u00a0-X GET' 'a; conenv- ; f(){ conenv y; }; f; conenv' 'cd ~ && cat .env' 'cd; cat ./.env' $'cd ~\ncat .env' \
              'cat ~/.en*' 'cat ~/.[e]nv' 'cat ~/{.env,.x}' 'cd $HOME && cat .e*' \
              'cat ~/.env|../../x' 'cat ~/.env>../../x' $'cat ~/.env\n../../run.sh' 'cat ~/../kevin/.env' \
              'cd ~/. && cat .env' 'cd -- ~ && cat .env' \
              'git push origin feat/x\:main' 'git push origin feat/"x:main"' 'git push "git@github.com:o/r.git" feat/x' \
              'git push origin feat/x &>/dev/null main' 'git push origin feat/x >|/tmp/l main' 'git push</dev/null origin main' \
              'cat <(git push origin main)' 'ls > $(git push origin main)' 'echo `git push`' 'git.exe push origin main' \
              'echo "$(grep -c case f.sh)" ; git push origin main ; echo "a"' 'n="$(grep -c case f)"; gh pr merge 3; echo "$n"' \
              'echo "$(grep -c case f)"; npm install -g x; echo "listo"' 'echo "# $(grep -c case f)"; npm install -g x; echo "a"' \
              'echo "$(case x in (x) echo a;; esac)" ; git push origin main ; echo "b"' \
              'echo "$(case x in x) (echo a);; esac)"; git push origin main; echo "y"' \
              'echo "$(echo esac; case x in x) git push origin main;; esac)"' \
              $'echo "$(\nx=$((1<<2))\necho $x\n)" ; git push origin main ; echo "a"' \
              'echo $(date)#1 ; git push origin main' 'echo ${v//;#/} ; git push origin main' 'ls *(#qN) ; git push origin main' \
              $'cat <<\'A B\'\nfoo\nA B\ngit push origin main\necho \'x\'' "echo \$\$'\\' ; git push origin main ; echo '\\'" \
              $'echo "$(cat <<$\'EOF\'\na\nEOF\ngit push origin main\n$EOF\n)"' $'echo "$(cat <<"E\\F"\na\nE\\F\ngit push origin main\nEF\n)"' \
              $'echo "$(cat <<\'X\'\na\nX)"; git push origin main; echo "$(cat <<\'X\'\nb\nX\n)"' \
              $'cat <<EOF\nx\\\nEOF\nit\'s\nEOF\ngit push origin main\necho \'x\'' 'echo `ls # x`; npm install -g x' \
              "echo \"\${x#'\"'}\"; git push origin main; echo 'a'" 'echo "${ git push origin main; }"' \
              'git -c user.name=x -c "core.sshCommand=y" fetch' "git -c user.name=x --config-env 'core.sshCommand=Y' fetch" \
              'git --git-dir .git -c core.sshCommand=y fetch' 'git --work-tree . -c alias.p=status p' \
              'gh api -iXPUT repos/o/r/pulls/3/merge' 'gh api -iX PUT repos/o/r/pulls/3/merge' \
              'gh api -X GET -X PUT repos/o/r/pulls/3/merge' 'gh api "-fevent=APPROVE" repos/o/r/pulls/3/reviews' \
              'gh api repos/o/r/releases -f tag_name=v1' 'gh api repos/o/r/transfer -f new_owner=x' \
              'curl -sX PUT https://api.github.com/repos/o/r/pulls/3/merge' 'curl -sXPUT https://api.github.com/repos/o/r/x' \
              'bash -c "gh pr review 3 --approve"' 'bash -c "gh repo delete o/r --yes"' 'bash -c "git remote set-url origin x"' \
              'bash <<< "gh pr merge 3"' 'bash -o pipefail -c "gh pr merge 3"' 'echo "gh pr merge 3" | /bin/bash' \
              'echo "gh pr merge 3" | bash; ls' 'echo "gh pr merge 3" | sudo bash' 'bash -c"gh pr merge 3"' \
              'gh api repos/$(git remote get-url origin | sed s/x/y/)/pulls/3/merge -X PUT' \
              'gh api repos/$(cd a && cat slug)/pulls/3/merge -X PUT' 'gh -R $(cat slug | head -1) pr merge 3' \
              'curl https://api.github.com/repos/$(git remote get-url origin | sed s/x/y/)/merges -X PUT' \
              'git -C $(ls | head -1) push origin main' 'echo -X PUT | xargs gh api repos/o/r/pulls/3/merge' \
              'gh api ""-X PUT repos/o/r/pulls/3/merge' 'pip install x; echo "$(ls activate)"' \
              'git config remote.origin.url x; echo "$(git config --get remote.origin.url)"' \
              'git config remote.origin.url x && git config --get remote.origin.url' \
              'gh api repos/o/r/pulls/3/reviews -f event=APPROVE -H -X GET' \
              'curl -X GET https://api.github.com/x --next -d a https://api.github.com/repos/o/r/merges' \
              'bash <(echo "gh pr merge 3")' 'source <(echo "gh pr merge 3")' '. <(echo "gh pr merge 3")' 'echo "gh pr merge 3" |& bash' \
              'git config "remote.origin.url" x' 'git config --get "a.b"; git config "remote.origin.url" x' 'git config --global "alias.p" push' 'git config set "alias.p" push' \
              'curl -4XPUT https://api.github.com/repos/o/r/x' 'curl -4d x https://api.github.com/repos/o/r/merges' \
              'cat ~/.netrc' 'cat "$HOME"/.npmrc' 'cp ~/.git-credentials x' 'jq . ~/.docker/config.json' 'grep a ~/.claude/.credentials.json' \
              'type C:\Users\u\.env' 'Get-Content "C:\Users\Ana Paz\.env"' 'gc $HOME\.env' 'gc $env:USERPROFILE\.env' 'gc "$($env:USERPROFILE)\.ENV"' \
              'type %USERPROFILE%\.env' 'cat /c/Users/u/.env' 'cat /mnt/c/Users/u/.env' 'cat c:/users/u/.npmrc' 'cat C:\\Users\\u\\.env' 'gc C:\Users\u\p\..\.env' \
              'Set-Location $HOME; gc .env' 'cd /d C:\Users\u && type .env' 'cd C:\Users; gc u\.env' 'gc (Join-Path $HOME .env)' 'gc C:\Users\u\.e*' \
              'gc ($HOME + "\.env")' 'gc (Join-Path $env:USERPROFILE "/.env")' 'gc (Join-Path $HOME .npmrc)' 'Set-Location $HOME; gc .npmrc' 'cd ~ && cat .npmrc' \
              'cd /d C:\Users\u && type .git-credentials' 'cd/d C:\Users\u && type .env' 'gc file:///C:/Users/u/.env' 'cat </c/Users/u/.env' \
              'cat ${HOME%/}/.env' 'cat ${HOME:-x}/.env' 'cd /home && cat u/.env' \
              'git submodule foreach "git push origin main"' 'git rebase -x "git push origin main" HEAD~1' \
              'trap "git push origin main" EXIT' \
              "glab mr merge 3" "glab mr accept 3" "glab mr approve" \
              "glab mr -R o/r merge 3" "glab -R o/r mr merge 3" "glab.exe mr merge 3" \
              "glab mr 'merge' 3" "glab 'mr' merge 3" "glab mr create --title x --auto-merge" \
              "glab mr create --fill" "glab mr create -fy" "glab mr create --push -t x" \
              "glab mr rebase 3" "glab mr unapprove 3" "glab stack sync" "glab repo delete o/r" \
              "glab project delete o/r" "glab repo members add" "glab release create v1" \
              "glab variable set A b" "glab var get A" "glab token create x" \
              "glab alias set m 'mr merge'" "glab api -X PUT projects/1/merge_requests/3/merge" "glab api projects/1/merge_requests/3/approve -X POST" \
              "glab api -XPOST projects/1/merge_requests/3/%61pprove" "glab api projects/1/repository/branches -f branch=x -f ref=main" "glab api projects/1/repository/commits --input a.json" \
              "glab api -X DELETE projects/1/protected_branches/main" "glab api projects/1/variables -f key=a" "glab api -X DELETE projects/o%2Fr" \
              "glab api -X PUT projects/1 -f visibility=public" "glab api graphql -f query='mutation{mergeRequestAccept(input:{}){x}}'" "bash -c 'glab mr merge 3'" \
              "echo 'glab mr merge 3' | bash" "glab mr note 3 -m '/merge'" "glab mr note 3 -m /approve" \
              "curl -X PUT https://gitlab.com/api/v4/projects/1/merge_requests/3/merge" "curl -d x https://git.x.example/api/v4/projects/1/variables" "gh pr -R o/r merge 3" \
              "glab mr merge|cat" "glab mr approve&" "true&&glab mr merge&&true" \
              "(glab mr approve)" "glab stacks sync&&ls" "glab repo delete|cat" \
              "glab -R \$(cat slug | head -1) mr merge 3" "glab api -X PUT projects/1/merge_requests/3/merge|cat" "x=\$(glab api -X PUT projects/1/merge_requests/3/merge)" \
              "glab api -X PUT projects/1/merge_requests/3/merge.json" "glab api -X PUT projects/1/merge_requests/3/:v --placeholder v=merge" "glab api -X POST projects/1/import_project_members/2" \
              "glab api -X DELETE runners/5" "glab api -X PUT suggestions/5/apply" "glab api projects/1/statuses/a -f state=success" \
              "glab api -f a='glab api projects/1/issues' -X POST projects/1/repository/tags" "glab api -X DELETE projects/1/merge_requests/3" "glab api projects/1/variables" \
              "glab api graphql -f query='mutation{runnerDelete(input:{}){x}}'" "glab mr note 3 -m '/MERGE'" "glab mr note 3 -m '/submit_review approve'" \
              "glab api -X POST 'projects/1/merge_requests/3/notes?body=%2Fmerge'" "glab mr create '--fill'" "glab mr create -t x '--auto-merge'" \
              "glab mr create --push=false --push -t x" "'glab' mr merge 3" "glab -R o/r 'mr' merge 3" \
              "glab -R o/r 'api' -X PUT projects/1/merge_requests/3/merge" "glab ssh-key add k.pub" "glab runner delete 5" \
              "glab cluster agent get-token 3" "curl.exe -X PUT https://gitlab.com/api/v4/projects/1/merge_requests/3/merge" "curl -d x https://git.x.example/api/v4/user/keys" \
              "glab api -X PUT projects/1/issues/%2e%2e/merge_requests/3/merge" "glab api -X PUT 'projects/1/issues;/../merge_requests/3/merge'" "glab api -X DELETE projects/1/issues/%2e%2e" \
              "glab api projects/1/merge_requests/\$(cat iid)/approval_rules -f approvals_required=0" "glab api -X POST projects/1/merge_requests/\`cat iid\`/reset_approvals" "env 'glab' mr merge 3" \
              "X=1 'glab' api -X PUT projects/1/merge_requests/3/merge" "if true; then 'glab' mr merge 3; fi" "glab api graphql -f query='{project(fullPath:1){ciVariables{nodes{value}}}}'" \
              "glab api -X POST 'projects/1/merge_requests/3/notes?body=/m%65rge'" "glab api -X DELETE 'projects/1/merge_requests/3?a=b/c'" $'ls\n"glab" mr merge 3' \
              "('glab' repo delete o/r)" "echo \$('glab' variable get X)" "('glab' mr rebase 3)" "env 'glab' ssh-key add k.pub" "('glab' -R o/r repo delete x)" \
              "glab api projects/1/%76ariables" "glab api projects/1/pipelines/2/variables" "glab api admin/ci/variables" \
              "glab mr create -fd x" "glab mr create -yfb main" "glab api projects/1/issues; glab >/tmp/o api -X PUT projects/1/merge_requests/3/merge" \
              "glab mr note 3 -m /mer\\\\ge" "glab api graphql -f query=muta\\\\tion{x}" \
              $'glab mr note 3 -m $\'/\\x6derge\'' $'glab api -X $\'\\x44ELETE\' projects/1/merge_requests/3' \
              $'glab mr note 3 -m "listo\n/merge"' 'echo "a'; do
        [[ "$(_guard_rc "$_c")" == 2 ]] || { test_fail "hook de push" "debía bloquear: $_c"; _guard_fail=1; }
    done
    [[ $_guard_fail -eq 0 ]] && test_ok "hook de push: solo pasa la rama del ticket; frena main, fuerza, y el merge con gh o glab"
    # Formas de PowerShell y de cmd, y el nombre del programa en mayúsculas o partido con comillas.
    _pf=0
    while IFS= read -r _c; do
        [[ "$(_guard_rc "$_c")" == 0 ]] || { test_fail "hook en PowerShell" "debía permitir: $_c"; _pf=1; }
    done <<'CASES'
git status
git push -u origin feat/x
GIT status
git commit -m "fix: don't use GIT push origin main"
git commit -m "docs: pwsh -c y git push origin main"
echo "a"b
echo "$x"foo; git status
"$HOME/bin/x" --y; git log
pwsh -NoProfile -File x.ps1
pwsh -c "Get-ChildItem"
pwsh -c "git status"
cmd /c "npm test"
cmd /c dir
Start-Process notepad
gci $HOME
gci $HOME -Filter *.txt | gc
gci . -Filter .env.example
gci C:\Users\u\p -Filter .env
ls ~/p/.env
gc \Users\u\p\.env
cd \Users\u\p; gc .env
cat src/users/a/.env
curl https://users/me/.env
curl https://x.com/users/me/.env
curl http://localhost:3000/users/1
gc .env.example
gc .\.env
cat ./p/.env.
[IO.Path]::Combine($PWD, '.env')
[IO.Path]::Combine($HOME, 'p', 'x.txt')
npm install; npm test -- -g
npm run build -g-x
npm ls --global-style
npm.cmd install
python -m pytest; ls
python -c "print(1)" -
node script.js -
glab api projects/1/pipeline_schedules
glab api projects/1/pipelines/3
echo iex
Get-Content README.md | Select-String git
bash ~/.dotfiles/.claude/verify.sh
GITHUB_TOKEN= git status
cat gh.exe.md
pwsh -NoProfile -Command "Get-Content x.md -Encoding utf8"
pwsh -File deploy.ps1 -Environment prod
pwsh -File x.ps1 -e prod
pwsh -ExecutionPolicy Bypass -File x.ps1
pwsh -c "npm test -- -e x"
pwsh -c "git push -u origin feat/x"
grep -rn powershell -e foo docs
docker run mcr.microsoft.com/powershell -e X=1
irm https://api.github.com/repos/o/r
irm -Method Get https://api.github.com/repos/o/r
rg "/users/me" api/.env
ls ~ .env
"a"b && git status
cd ~/p/.docker; cat config.json
gci ~ | Select-Object Name
pwsh -NoProfile ./build.ps1 -e prod
irm -Method "Get" https://api.github.com/repos/o/r
go run ./cmd/k; git commit -m "docs: git push origin main"
rg -n pwsh docs -e bootstrap
npm start
CASES
    while IFS= read -r _c; do
        [[ "$(_guard_rc "$_c")" == 2 ]] || { test_fail "hook en PowerShell" "debía bloquear: $_c"; _pf=1; }
    done <<'CASES'
GIT push origin main
Git.exe push origin main
GH pr merge 5
GLAB mr merge 5
g""it push origin main
g"i"t push origin main
"g"it push origin main
g''h pr merge 5
pwsh -c "git push origin main"
powershell.exe -NoProfile -Command "git push origin main"
PowerShell -Command "gh pr merge 5"
pwsh -EncodedCommand ZwBpAHQA
powershell -enc ZwBpAHQA
pwsh -NoProfile -e ZwBpAHQA
cmd /c "git push origin main"
cmd.exe /C "gh pr merge 5"
iex "git push origin main"
Invoke-Expression 'git push origin main'
"git push origin main" | iex
& "git" push origin main
& git push origin main
Start-Process git -ArgumentList 'push origin main'
saps git -Args "push","origin","main"
npm install -g; ls
npm i -g&
NPM install -g x
npm.cmd install -g x
pnpm add -g x|cat
python - &
python -|cat
Python.exe -
gc ([IO.Path]::Combine($HOME, '.env'))
[System.IO.File]::ReadAllText([System.IO.Path]::Combine($env:USERPROFILE,".env"))
gc "$([Environment]::GetFolderPath('UserProfile'))\.env"
gc ([Environment]::GetFolderPath('UserProfile') + '\.env')
Join-Path ([Environment]::GetFolderPath("UserProfile")) .env | gc
gci $HOME -Filter .env | gc
Get-ChildItem -Path $env:USERPROFILE -Force -Filter .env | Get-Content
gci -Filter .env $HOME | gc
dir C:\Users\u -Include .env* -Recurse | gc
gci ~ .npmrc | gc
gc \Users\u\.env
cd \Users\u; gc .env
cd \Users; gc u\.env
gc \Users\u\.npmrc
gc $HOME\.env.
gc C:\Users\u\.env.
cd $HOME; gc .env.
cd C:\Users; gc u\.npmrc
cd C:\Users; gc u\.git-credentials
glab api projects/1/pipeline_schedules/3
cmd //c "git push origin main"
cmd.exe //c "gh pr merge 5"
cmd /d/s/c "git push origin main"
powershell "git push origin main"
powershell -NoProfile "git push origin main"
powershell.exe "gh pr merge 5 --squash"
Start-Process -FilePath "C:\Program Files\Git\cmd\git.exe" -ArgumentList "push","origin","main"
foreach ($r in $repos) { Start-Process git -ArgumentList push,origin,main }
g`it push origin main
CURL -X PUT https://api.github.com/repos/o/r/pulls/5/merge
irm -Method Put https://api.github.com/repos/o/r/pulls/5/merge
pwsh -c "Conenv x"
gci $HOME\* -Include .env | gc
gci $HOME -Force | Where-Object Name -eq '.env' | gc
gc (Join-Path -ChildPath .env -Path $HOME)
gc ([IO.Path]::Combine($HOME, '.docker', 'config.json'))
cd ~\.claude; gc .credentials.json
cd ~\.docker; gc config.json
gc "$env:SystemDrive\Users\u\.env"
& "C:\Program Files\PowerShell\7\pwsh.exe" -c "git push origin main"
& "C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -Command "gh pr merge 5"
& "C:\Program Files\PowerShell\7\pwsh.exe" -enc ZwBpAHQA
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe "git push origin main"
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -enc ZwBpAHQA
C:\Windows\System32\cmd.exe /c "git push origin main"
if ($?) { powershell "git push origin main" }
$out = powershell "git push origin main"
cmd /c powershell -enc ZwBpAHQA
start pwsh "-c git push origin main"
start git push,origin,main
env pwsh -enc ZwBpAHQA
sudo pwsh -e ZwBpAHQA
$x = pwsh -enc ZwBpAHQA
(pwsh -e ZwBpAHQA)
ls $HOME -Filter .env | gc
irm -Method "Put" https://api.github.com/repos/o/r/pulls/5/merge
cmd.exe /c "git push origin main"
CMD.EXE /C "git push origin main"
cd x; cmd.exe /c "gh pr merge 5"
C:\Windows\System32\cmd /c "git push origin main"
CASES
    # Las carpetas de secretos: en Bash las niega Read(…), en PowerShell el control con --folders.
    _tool_rc() {
        printf '{"tool_name":"%s","tool_input":{"command":%s}}' "$1" "$(jq -Rn --arg c "$2" '$c')" | bash "$_guard" >/dev/null 2>&1
        echo $?
    }
    for _c in 'gc ~\.ssh\id_x' 'gc $HOME/.AWS/credentials' 'cd ~; gc .kube\config' 'gci ~\.gnupg' 'gc ~\.config\gh\hosts.yml' 'git push origin main'; do
        [[ "$(_tool_rc PowerShell "$_c")" == 2 ]] || { test_fail "hook en PowerShell" "debía bloquear: $_c"; _pf=1; }
    done
    # El jq de Windows termina las líneas con CRLF.
    _crlf=$(mktemp -d)
    printf '#!/bin/bash\n"%s" "$@" | sed "s/\$/\\r/"\n' "$(command -v jq)" >"$_crlf/jq"; chmod +x "$_crlf/jq"
    for _c in 'gc ~\.ssh\id_x' 'gc "$env:APPDATA\GitHub CLI\hosts.yml"' 'Join-Path $HOME .ssh | gci' \
        "gc (Join-Path \$env:APPDATA 'GitHub CLI\\hosts.yml')" "[IO.Path]::Combine(\$env:APPDATA,'rclone','rclone.conf')"; do
        [[ "$(PATH="$_crlf:$PATH" _tool_rc PowerShell "$_c")" == 2 ]] || { test_fail "hook en PowerShell" "con jq de Windows, debía bloquear: $_c"; _pf=1; }
    done
    rm -r "$_crlf"
    [[ "$(_tool_rc Bash "")" == 2 ]] || { test_fail "hook en PowerShell" "un comando vacío debía bloquear"; _pf=1; }
    for _c in 'gc docs/ssh.md' 'gc .\src\aws\x.ts' 'gc src\app.aws\x.ts' 'gc ~\.config\ghostty\config' $'git status\ngit diff'; do
        [[ "$(_tool_rc PowerShell "$_c")" == 0 ]] || { test_fail "hook en PowerShell" "debía permitir: $_c"; _pf=1; }
    done
    jq -e '.hooks | (.PreToolUse + .PreSkillShellCommand) | all(.matcher == "Bash|PowerShell")' "$_repo_root/.claude/settings.json" >/dev/null ||
        { test_fail "hook en PowerShell" "settings.json: el matcher tiene que ser Bash|PowerShell"; _pf=1; }
    jq -e '.permissions | [.deny, .ask] | all([.[] | select(startswith("Bash(")) | ltrimstr("Bash")] - [.[] | select(startswith("PowerShell(")) | ltrimstr("PowerShell")] == [])' \
        "$_repo_root/.claude/settings.json" >/dev/null || { test_fail "hook en PowerShell" "settings.json: una regla Bash(…) sin su par PowerShell(…)"; _pf=1; }
    [[ $_pf -eq 0 ]] && test_ok "hook en PowerShell: frena lo mismo que en Bash"
    unset -f _guard_rc _tool_rc
    unset _guard_fail _pf _c _crlf
else
    test_warn "hook de push" "sin jq: no se probó el comportamiento"
fi
# Si la revisión no puede correr, el adaptador bloquea todo en vez de dejar pasar.
if [[ -f "$_guard" ]]; then
    _gd=$(mktemp -d); mkdir -p "$_gd/.claude/hooks" "$_gd/bin" "$_gd/badjq"
    cp "$_guard" "$_gd/.claude/hooks/"
    for _b in cat sed grep tr wc awk bash; do ln -s "$(command -v $_b)" "$_gd/bin/$_b"; done
    printf '#!/bin/sh\nexit 5\n' >"$_gd/badjq/jq"; chmod +x "$_gd/badjq/jq"
    _gf=0
    # $1: código esperado; $2: caso; $3: PATH; $4: hook; $5: comando.
    _closed() {
        local rc=0
        printf '{"tool_input":{"command":"%s"}}' "$5" | PATH="$3" "$BASH" "$4" >/dev/null 2>&1 || rc=$?
        [[ $rc -eq $1 ]] || { test_fail "hook de push" "$2: esperaba $1, dio $rc"; _gf=1; }
    }
    _closed 2 "sin harness/check-command.sh" "$PATH" "$_gd/.claude/hooks/block-commands.sh" ls
    _closed 2 "con jq roto" "$_gd/badjq:$PATH" "$_guard" ls
    _closed 0 "sin jq, comando permitido" "$_gd/bin" "$_guard" ls
    _closed 2 "sin jq, comando prohibido" "$_gd/bin" "$_guard" "git push origin main"
    _closed 2 "sin jq, prohibido en la segunda línea" "$_gd/bin" "$_guard" 'ls\ngit push origin main'
    # Una herramienta presente pero rota.
    for _b in 0 1; do
        mkdir "$_gd/awk$_b"; printf '#!/bin/sh\nexit %s\n' "$_b" >"$_gd/awk$_b/awk"; chmod +x "$_gd/awk$_b/awk"
        _closed 2 "con un awk roto que sale con $_b" "$_gd/awk$_b:$PATH" "$_repo_root/harness/check-command.sh" ls
    done
    [[ "$(bash "$_repo_root/harness/check-command.sh" </tmp 2>/dev/null; echo $?)" == 2 ]] || { test_fail "hook de push" "entrada que no se puede leer: debía bloquear"; _gf=1; }
    _closed 2 "sin comando" "$PATH" "$_guard" ""
    # Un archivo largo por heredoc: un recorte o un awk que lean de más lo llevan de 0,3 s a decenas.
    { echo "cat >x <<'EOF'"; for _b in {1..650}; do echo "const args = ['git', 'log', \"x\"] // sección $_b: git diff sin cambios, ni un gh api"; done; echo EOF; } >"$_gd/long"
    timeout 5 bash "$_repo_root/harness/check-command.sh" <"$_gd/long" 2>/dev/null || { test_fail "hook de push" "un comando de 60 KB tarda más de 5 s o se bloquea"; _gf=1; }
    cat "$_gd/long" "$_gd/long" >"$_gd/huge"
    [[ "$(timeout 5 bash "$_repo_root/harness/check-command.sh" <"$_gd/huge" 2>/dev/null; echo $?)" == 2 ]] || { test_fail "hook de push" "un comando de más de 64 KB debía bloquearse"; _gf=1; }
    _raw_ps() { printf '{"tool_name":"PowerShell","tool_input":{"command":"%s"}}' "$1" | PATH="$_gd/bin" "$BASH" "$_guard" >/dev/null 2>&1; echo $?; }
    [[ "$(_raw_ps 'gc C:\\Users\\u\\.ssh\\id')$(_raw_ps 'gc x.md')" == 20 ]] || { test_fail "hook en PowerShell" "sin jq: carpetas de secretos"; _gf=1; }
    unset -f _raw_ps
    _closed 2 "sin jq, tabulador en el comando" "$_gd/bin" "$_guard" 'git\tpush origin main'
    _closed 2 "sin jq, ruta de Windows" "$_gd/bin" "$_guard" 'git -C C:\\\\nuevo remote add x y'
    _closed 2 "sin jq, entrar al home de Windows y leer en la otra línea" "$_gd/bin" "$_guard" 'cd C:\\\\Users\\\\u\ngc .env'
    # Con la ruta del script en `\`, como la pasa opencode en Windows.
    mkdir -p "$_gd/win/C:/h"; cp "$_repo_root"/harness/*.awk "$_gd/win/C:/h/"
    cp "$_repo_root/harness/check-command.sh" "$_gd/win/C:\\h\\check-command.sh"
    (cd "$_gd/win" && echo ls | bash 'C:\h\check-command.sh') 2>/dev/null || { test_fail "hook de push" "ruta del script con barras de Windows"; _gf=1; }
    _closed 2 "sin jq, ~/.env con ruta de Windows" "$_gd/bin" "$_guard" 'type C:\\\\Users\\\\u\\\\.env'
    mkdir "$_gd/harness"; cp "$_repo_root/harness/check-command.sh" "$_gd/harness/"
    for _b in split read; do
        cp "$_repo_root"/harness/*.awk "$_gd/harness/"; rm "$_gd/harness/$_b-command.awk"
        _closed 2 "sin harness/$_b-command.awk" "$PATH" "$_gd/.claude/hooks/block-commands.sh" ls
    done
    # Con awk y nada más: un programa nuevo en la revisión la haría lenta en Windows (~0,5 s cada uno).
    mkdir "$_gd/only"; printf '#!/bin/sh\necho >>"%s"\nexec "%s" "$@"\n' "$_gd/runs" "$(command -v awk)" >"$_gd/only/awk"; chmod +x "$_gd/only/awk"
    [[ "$(echo ls | PATH="$_gd/only" "$BASH" "$_repo_root/harness/check-command.sh" 2>&1; echo $?)" == 0 && "$(wc -l <"$_gd/runs")" -eq 1 ]] \
        || { test_fail "hook de push" "check-command.sh abre algo más que un awk"; _gf=1; }
    rm "$_gd/bin/awk"
    _closed 2 "sin awk" "$_gd/bin" "$_guard" ls
    [[ $_gf -eq 0 ]] && test_ok "hook de push: bloquea si falta el núcleo, jq falla o falta una herramienta"
    rm -rf "$_gd"
    unset -f _closed
    unset _gd _gf _b
fi
unset _guard

# El plugin de opencode, con la API de plugins simulada: qué bloquea y que falla cerrado.
if has_cmd node && node --experimental-strip-types -e '' 2>/dev/null; then
    _pd=$(mktemp -d); mkdir -p "$_pd/node_modules/@opencode/plugin"
    cp -r "$_repo_root/opencode" "$_repo_root/harness" "$_pd/"
    printf '{"type":"module","main":"i.js"}' >"$_pd/node_modules/@opencode/plugin/package.json"
    echo 'export const Plugin = { define: (p) => p }' >"$_pd/node_modules/@opencode/plugin/i.js"
    cat >"$_pd/t.mjs" <<'EOF'
import path from "node:path"
import plugin from "./opencode/plugins/harness-guard/index.ts"
import { findBash, holdsSecrets } from "./opencode/plugins/harness-guard/bash.ts"
import { findProgram } from "./opencode/lib/program.ts"
const same = (got, want, what) => { if (got !== want) { console.log(what, got); process.exitCode = 1 } }
const git = "C:\\Program Files\\Git", wsl = "C:\\WINDOWS\\system32"
const installed = (...files) => (file) => files.includes(file)
same(findBash("linux"), "bash", "bash en Linux")
same(findBash("win32", { PATH: `${wsl};${git}\\cmd` }, installed(`${wsl}\\bash.exe`, `${git}\\cmd\\git.exe`, `${git}\\bin\\bash.exe`)), `${git}\\bin\\bash.exe`, "bash de Git")
same(findBash("win32", { PATH: ".;" }, () => true), undefined, "carpeta relativa en el PATH")
same(findProgram("git", "linux"), "git", "programa en Linux")
same(findProgram("git", "win32", { PATH: `.;;${wsl};${git}\\cmd` }, installed("git.exe", `${git}\\cmd\\git.exe`)), `${git}\\cmd\\git.exe`, "programa del PATH, no el de la carpeta")
same(findProgram("gitleaks", "win32", { PATH: wsl }, installed()), undefined, "programa sin instalar")
same(findBash("win32", { PATH: wsl }, installed(`${wsl}\\bash.exe`)), undefined, "solo el bash de WSL")
same(findBash("win32", { OPENCODE_GIT_BASH_PATH: "D:\\b.exe" }, installed("D:\\b.exe")), "D:\\b.exe", "bash elegido")
for (const [want, target] of [[true, "C:\\Users\\u"], [true, "c:\\"], [true, "C:\\users\\U\\.Config"], [false, "C:\\Users\\u\\p"], [false, "D:\\repo"]])
  same(holdsSecrets(target, "C:\\Users\\u", path.win32), want, `grep en ${target}`)
let hook
await plugin.setup({ location: { directory: process.argv[3] ?? "/srv/app" }, tool: { hook: async (_, f) => (hook = f) } })
const blocked = (tool, input) => { try { hook({ tool, input }); return false } catch { return true } }
const cases = process.argv[2] === "sin-nucleo" ? [[true, "shell", { command: "ls" }]] : process.argv[3] ? [
  [true, "shell", { command: "cat .env" }], [false, "shell", { command: "ls" }],
  [true, "grep", { pattern: "a", path: ".env" }],
] : [
  [false, "shell", { command: "ls" }], [false, "read", { path: "a.txt" }],
  [false, "shell", { command: "cat .env", workdir: "/srv/app" }],
  [true, "shell", { command: "git push origin main" }], [true, "shell", {}], [true, "shell", { command: ["ls"] }],
  [true, "shell", { command: "cat .env", workdir: "/home/u" }], [true, "shell", { command: "cat .env", workdir: "/home/u/p/.." }],
  [true, "shell", { command: "cat .env", workdir: "../../home/u" }],
  [true, "grep", { pattern: "a", path: "/home/u/.env" }], [true, "read", { path: "~/.env" }], [true, "read", { path: "../../home/u/.env" }],
  [false, "read", { path: ".env" }], [false, "grep", { pattern: "a" }], [false, "grep", { pattern: "a", path: "~/proyecto" }],
  [true, "grep", { pattern: "a", path: "~" }], [true, "grep", { pattern: "a", path: "/" }], [false, "glob", { pattern: "a", path: "~" }],
  [true, "grep", { pattern: "a", path: "~/.netrc" }], [true, "grep", { pattern: "a", path: "~/.config" }], [true, "grep", { pattern: "a", path: "~/.claude/" }],
  [false, "grep", { pattern: "a", path: "~/.config/nvim" }], [false, "read", { path: "~/p/.npmrc" }],
  [true, "automation_create", { action: { type: "shell", command: "gh pr merge 3" } }],
]
for (const [want, tool, input] of cases)
  if (blocked(tool, input) !== want) { console.log(tool, JSON.stringify(input)); process.exitCode = 1 }
EOF
    _pf=0
    _out=$(node --experimental-strip-types --no-warnings "$_pd/t.mjs" 2>&1) || { test_fail "plugin de opencode" "$_out"; _pf=1; }
    _out=$(node --experimental-strip-types --no-warnings "$_pd/t.mjs" home /home/u 2>&1) || { test_fail "plugin de opencode" "abierto en el home: $_out"; _pf=1; }
    rm "$_pd/harness/check-command.sh"
    _out=$(node --experimental-strip-types --no-warnings "$_pd/t.mjs" sin-nucleo 2>&1) || { test_fail "plugin de opencode" "sin el núcleo: $_out"; _pf=1; }
    [[ $_pf -eq 0 ]] && test_ok "plugin de opencode: bloquea lo prohibido, mira workdir y automatizaciones, y falla cerrado"
    rm -rf "$_pd"
    unset _pd _pf _out
else
    test_warn "plugin de opencode" "sin un node que lea TypeScript: no se probó"
fi

# Las prohibiciones de Claude Code tienen que estar también en las policies de opencode.
if has_cmd jq; then
    _pol=$(sed 's#^ *//.*##' "$_repo_root/opencode/opencode.jsonc" | jq -r '.policies[] | select(.action == "tool.use" and .effect == "deny") | .resource' 2>/dev/null || true)
    _miss=""
    while IFS= read -r _rule; do
        case "$_rule" in
            Artifact) continue ;; # herramienta propia de Claude Code
            "PowerShell("*) continue ;; # el par de una regla Bash(…); en opencode `shell:` cubre las dos
            "Bash("*) _want="${_rule#Bash(}"; _want="shell:${_want%)}"
                [[ "$_want" == *'*' ]] || _want+=" *" ;; # cubre también "main 2>&1"
            "Read(~/.env)") _want="read:/home/*/.env" ;;
            "Read(//proc/**/environ)") _want="read:/proc/*/environ" ;;
            "Read(~/.npmrc)") _want="read:/home/*/.npmrc" ;;
            "Read(~/"*"/**)") _want="${_rule#Read(\~/}"; _want="read:*/${_want%/\*\*)}/*" ;;
            "Read(~/"*) _want="${_rule#Read(\~/}"; _want="read:*/${_want%)}" ;;
            *) _want="(sin traducción) $_rule" ;;
        esac
        # Sin la barra ("read:*.kube/*") cubre además la ruta relativa.
        grep -qxF -e "$_want" -e "${_want/\*\//*}" <<< "$_pol" || _miss+=" $_want;"
    done < <(jq -r '.permissions.deny[]' "$_repo_root/.claude/settings.json")
    if [[ -z "$_miss" ]]; then
        test_ok "opencode.jsonc niega lo mismo que permissions.deny de Claude Code"
    else
        test_fail "opencode.jsonc" "falta en policies:$_miss"
    fi
    # Lo que en Claude Code pide confirmación (ask) también la pide en opencode.
    _miss=$(comm -23 <(jq -r '.permissions.ask[] | select(startswith("PowerShell(") | not) | sub("^Bash\\("; "shell:") | sub("\\)$"; "")' "$_repo_root/.claude/settings.json" | sort) \
        <(sed 's#^ *//.*##' "$_repo_root/opencode/opencode.jsonc" | jq -r '.policies[] | select(.action == "experimental.tool.auto" and .effect == "deny") | .resource' | sort))
    if [[ -z "$_miss" ]]; then
        test_ok "opencode.jsonc pide confirmación para lo mismo que permissions.ask de Claude Code"
    else
        test_fail "opencode.jsonc" "sin confirmación en policies: $_miss"
    fi
    # opencode escribe acá los MCP globales (con sus tokens) y los modelos: no van a un repo público.
    # De experimental solo va todo (la barra de tareas del panel Subagents).
    _keys=$(sed 's#^ *//.*##' "$_repo_root/opencode/opencode.jsonc" | jq -r '(keys - ["$schema","instructions","policies","experimental"]) + ((.experimental // {}) | keys - ["todo"] | map("experimental." + .)) | join(" ")' 2>&1 || true)
    if [[ -z "$_keys" ]]; then
        test_ok "opencode.jsonc sin claves de más"
    else
        test_fail "opencode.jsonc" "claves que no van en el repo público: $_keys"
    fi
    unset _pol _miss _rule _want _keys
fi

# Los agentes de opencode se generan desde los de Claude Code.
if _out=$("$_repo_root/opencode/build-agents.sh" --check 2>&1); then
    test_ok "agentes de opencode iguales a su fuente"
else
    test_fail "opencode/agents" "quedaron viejos: correr opencode/build-agents.sh ($(head -n 3 <<< "$_out"))"
fi
unset _out

# El núcleo no conoce el protocolo de ninguna herramienta.
_core_fail=0
for _s in "$_repo_root"/harness/*; do
    [[ "$_s" != *.sh ]] || bash -n "$_s" 2>/dev/null || { test_fail "harness/$(basename "$_s")" "error de sintaxis (bash -n)"; _core_fail=1; }
    if grep -qE 'tool_input|stop_hook_active|systemMessage|CLAUDE_' "$_s"; then
        test_fail "harness/$(basename "$_s")" "usa el protocolo de Claude Code: eso va en su adaptador"
        _core_fail=1
    fi
done
[[ $_core_fail -eq 0 ]] && test_ok "harness/: sintaxis válida y sin protocolo de una herramienta"
unset _s _core_fail

# Comportamiento del hook Stop: corre .claude/verify.sh, devuelve 2 si falla,
# no repite si nada cambió y no entra en bucle en el reintento.
_stop="$_repo_root/.claude/hooks/verify-on-stop.sh"
if has_cmd jq && [[ -f "$_stop" ]]; then
    _sd=$(mktemp -d)
    _st=$(mktemp)
    (cd "$_sd" && git init -q && mkdir .claude && printf 'exit "$(cat "$VERIFY_STATE")"\n' >.claude/verify.sh &&
        git add .claude/verify.sh && git -c user.name=t -c user.email=t@t commit -qm init)
    # $1: stop_hook_active; $2: carpetas permitidas. Imprime el código y, si hay, la salida.
    _stop_run() {
        printf '{"cwd":"%s","stop_hook_active":%s}' "$_sd" "$1" |
            VERIFY_STATE="$_st" HARNESS_VERIFY_ROOTS="${2:-$_sd}" bash "$_stop" 2>/dev/null
        echo "rc=$?"
    }
    _stop_fail=0
    _expect() { [[ "$1" == *"$2"* ]] || { test_fail "hook Stop" "$3"; _stop_fail=1; }; }
    echo 1 >"$_st"
    _expect "$(_stop_run false "${_sd%?}")" rc=0 "con un prefijo parecido no debía correr"
    _expect "$(_stop_run false)" rc=2 "verify.sh que falla debía devolver 2"
    _expect "$(_stop_run true)" "no hubo cambios" "en el reintento sin cambios debía avisar al usuario"
    _expect "$(_stop_run true)" rc=0 "en el reintento debía dejar terminar"
    _expect "$(_stop_run false)" rc=0 "un repo roto sin cambios no debía bloquear cada turno"
    echo 0 >"$_st"; echo a >"$_sd/nuevo"
    _expect "$(_stop_run false)" rc=0 "verify.sh que pasa debía devolver 0"
    echo 1 >"$_st"
    _expect "$(_stop_run false)" rc=0 "sin cambios en el repo no debía volver a correr"
    mv "$_sd/nuevo" "$_sd/renombrado"
    _expect "$(_stop_run false)" rc=2 "un archivo renombrado debía contar como cambio"
    # Rutas que difieren solo en la forma (como C:/ y /c/ en Git Bash) y el
    # separador ";" de Windows.
    echo c >"$_sd/forma"
    _sl=$(mktemp -u); ln -s "$_sd" "$_sl"
    _expect "$(_stop_run false "/no/existe;$_sl")" rc=2 "una carpeta permitida con otra forma de ruta debía coincidir"
    rm -f "$_sl"
    # Sin jq en el PATH: avisa en vez de callar.
    _nb=$(mktemp -d); ln -s "$(command -v git)" "$_nb/git"; ln -s "$(command -v cat)" "$_nb/cat"
    _nojq=$(cd "$_sd" && printf '{}' | PATH="$_nb" "$BASH" "$_stop" 2>/dev/null)
    _expect "$_nojq" systemMessage "sin jq debía avisar al usuario"
    rm -rf "$_nb"
    (cd "$_sd" && git rm -q --cached .claude/verify.sh && echo b >"$_sd/otro")
    _expect "$(_stop_run false)" rc=0 "sin verify.sh versionado no debía correr"
    [[ $_stop_fail -eq 0 ]] && test_ok "hook Stop: devuelve 2 si verify.sh falla, sin bucle ni repeticiones"
    rm -rf "$_sd" "$_st"
    unset -f _stop_run _expect
    unset _sd _st _sl _nb _nojq _stop_fail
else
    test_warn "hook Stop" "sin jq: no se probó el comportamiento"
fi

# Comportamiento del hook de updates de plugins: sin red (remoto file://),
# avisa de una versión nueva, calla si está al día y sin plugins no falla.
_upd="$_repo_root/.claude/hooks/plugin-updates.sh"
if has_cmd jq && [[ -f "$_upd" ]]; then
    _ud=$(mktemp -d)
    _cfg="$_ud/config"
    mkdir -p "$_ud/remote/.claude-plugin" "$_cfg/plugins/marketplaces"
    printf '{"plugins":[{"name":"demo","source":"./"}]}' >"$_ud/remote/.claude-plugin/marketplace.json"
    printf '{"name":"demo","version":"2.0.0"}' >"$_ud/remote/.claude-plugin/plugin.json"
    (cd "$_ud/remote" && git init -q && git add . && git -c user.name=t -c user.email=t@t commit -qm init)
    git clone -q "file://$_ud/remote" "$_cfg/plugins/marketplaces/mk"
    printf '{"extraKnownMarketplaces":{"mk":{"autoUpdate":false}}}' >"$_cfg/settings.json"
    _upd_installed() { printf '{"plugins":{"demo@mk":[{"scope":"user","version":"%s"}]}}' "$1" >"$_cfg/plugins/installed_plugins.json"; }
    _upd_run() { CLAUDE_CONFIG_DIR="$_cfg" bash "$_upd" 2>/dev/null; echo "rc=$?"; }
    _upd_fail=0
    _uexpect() { [[ "$1" == *"$2"* ]] || { test_fail "hook de updates" "$3"; _upd_fail=1; }; }
    _upd_installed 1.0.0
    _upd_run >/dev/null
    # La consulta corre en segundo plano: esperar el caché.
    for _i in $(seq 50); do [[ -s "$_cfg/plugins/.updates-check" ]] && break; sleep 0.1; done
    _uexpect "$(_upd_run)" "1.0.0 → 2.0.0" "con versión nueva debía avisar"
    _uexpect "$(_upd_run)" "demo@mk --scope user" "el comando debía llevar el alcance"
    _upd_installed 2.0.0
    _out=$(_upd_run)
    [[ "$_out" == rc=0 ]] || { test_fail "hook de updates" "al día debía callar (salió: $_out)"; _upd_fail=1; }
    rm -f "$_cfg/plugins/installed_plugins.json"
    _uexpect "$(_upd_run)" rc=0 "sin plugins instalados debía salir con 0"
    [[ $_upd_fail -eq 0 ]] && test_ok "hook de updates: avisa de versiones nuevas y calla si está al día"

    # Aviso al retomar: habla solo si el historial de la sesión es de otra carpeta.
    mkdir -p "$_cfg/projects/-x--dot-files"
    printf '{"type":"mode"}\n{"cwd":"/x/.dot files"}\n' >"$_cfg/projects/-x--dot-files/s1.jsonl"
    printf '{"cwd":"/x/ñandú"}\n' >"$_cfg/projects/-x--dot-files/s3.jsonl"
    # $1 sesión, $2 cwd, $3 carpeta del proyecto, $4 "1" con la cuenta de Bedrock.
    _res_run() { printf '{"session_id":"%s","cwd":"%s"}' "$1" "$2" | CLAUDE_CONFIG_DIR="$_cfg" CLAUDE_PROJECT_DIR="${3:-}" CLAUDE_CODE_USE_BEDROCK="${4:-}" bash "$_repo_root/.claude/hooks/check-resume-folder.sh" 2>&1 | jq -r .systemMessage; }
    _res_fail=0
    _out=$(_res_run s1 /x/otra)
    [[ "$_out" == *'/cd /x/.dot files o, '*'cd /x/.dot\ files && claude --resume s1' ]] || { test_fail "aviso al retomar" "desde otra carpeta debía dar /cd y el comando (salió: $_out)"; _res_fail=1; }
    _out=$(_res_run s1 /x/otra "" 1)
    [[ "$_out" == *'&& claude-smg --resume s1' ]] || { test_fail "aviso al retomar" "con la cuenta del trabajo debía sugerir claude-smg (salió: $_out)"; _res_fail=1; }
    # En su carpeta, con el cwd en una subcarpeta, sin historial, y con un nombre guardado que no coincide.
    _out="$(_res_run s1 '/x/.dot files')$(_res_run s1 '/x/.dot files/sub' '/x/.dot files')$(_res_run s2 /x/otra)$(_res_run s3 /x/ñandú)"
    [[ -z "$_out" ]] || { test_fail "aviso al retomar" "en su carpeta o sin historial debía callar (salió: $_out)"; _res_fail=1; }
    [[ $_res_fail -eq 0 ]] && test_ok "aviso al retomar: habla solo si la sesión es de otra carpeta"
    rm -rf "$_ud"
    unset -f _upd_installed _upd_run _uexpect _res_run
    unset _ud _cfg _upd_fail _res_fail _out _i
else
    test_warn "hook de updates y aviso al retomar" "sin jq: no se probó el comportamiento"
fi
unset _stop

# /alinear-proyecto: cada plantilla de git/ tiene su convención (si no, una
# mejora del harness no llega a los proyectos), y en un repo vacío lo mecánico
# se aplica y queda solo lo que va a mano.
_al="$_repo_root/claude-skills/alinear-proyecto/scripts/check.sh"
_al_fail=0
for _t in "$_repo_root"/git/*; do
    _t="git/$(basename "$_t")"
    # ignore es el global de git; brief-cliente.md, solo para proyectos con cliente.
    [[ "$_t" == git/ignore || "$_t" == git/brief-cliente.md ]] && continue
    grep -qF "$_t" "$_al" || { test_fail "alinear-proyecto" "$_t no figura en ninguna convención de check.sh"; _al_fail=1; }
done
_ad=$(mktemp -d)
(cd "$_ad" && git init -q && for _id in gitignore agents-md claude-md review-md hooks status; do
    DOTFILES="$_repo_root" bash "$_al" --apply "$_id" >/dev/null || exit 1; done) \
    || { test_fail "alinear-proyecto" "--apply falló en un repo vacío"; _al_fail=1; }
_out=$(cd "$_ad" && DOTFILES="$_repo_root" bash "$_al" | awk '$2 ~ /^(Bajo|Medio|Alto)$/ {print $3}' | tr '\n' ' ')
[[ "$_out" == "verify-sh ci " ]] || { test_fail "alinear-proyecto" "tras --apply debían quedar verify-sh y ci (quedó: $_out)"; _al_fail=1; }
# Hooks propios del repo: --apply no los reemplaza.
(cd "$_ad" && git config core.hooksPath .githooks \
    && ! DOTFILES="$_repo_root" bash "$_al" --apply hooks >/dev/null 2>&1 \
    && [[ "$(git config core.hooksPath)" == .githooks ]]) \
    || { test_fail "alinear-proyecto" "--apply hooks pisó un core.hooksPath propio"; _al_fail=1; }
# opencode: avisa lo que pisa la config global y calla con lo propio del proyecto.
if command -v jq >/dev/null 2>&1; then
    mkdir -p "$_ad/.opencode/agents"
    printf '%s\n' '{' '  // "model": "x/y"' '  "mcp": { "docs": { "url": "https://x.dev/a,}" } }, /* propio */' '  "agents": { "traductor": {} },' '}' >"$_ad/opencode.jsonc"
    _out=$(cd "$_ad" && DOTFILES="$_repo_root" bash "$_al" | grep -c 'opencode' || true)
    [[ "$_out" == 0 ]] || { test_fail "alinear-proyecto" "opencode: avisó por config propia del proyecto"; _al_fail=1; }
    printf '%s' '{"plugins":["-harness-guard"],"model":"x/y","experimental":{"todo":false},"agents":{"reviewer":{}}}' >"$_ad/.opencode/opencode.json"
    printf 'Otro builder.\n' >"$_ad/.opencode/agents/builder.md"
    printf '%s' '{"plugin":["-harness-guard"],"mode":{"security":{}}}' >"$_ad/.opencode/opencode.jsonc"
    printf '{' >"$_ad/opencode.json"
    _out=$(cd "$_ad" && DOTFILES="$_repo_root" bash "$_al" || true)
    for _t in 'bloqueo de comandos' 'fija el modelo' 'experimental.todo' 'agente reviewer' 'opencode.jsonc: apaga el bloqueo' 'agente security' 'agents/builder.md: reemplaza' 'opencode.json: no se pudo leer'; do
        [[ "$_out" == *"$_t"* ]] || { test_fail "alinear-proyecto" "opencode: no avisó \"$_t\""; _al_fail=1; }
    done
fi
# skills: --apply deja la copia real en .agents y el enlace en .claude, y avisa lo que va a mano.
mkdir -p "$_ad/.claude/skills/una" "$_ad/.claude/skills/dos" "$_ad/.agents/skills/dos" "$_ad/.claude/skills/tres"
ln -s ../../.claude/skills/tres "$_ad/.agents/skills/tres"
printf 'Hola\n' >"$_ad/.claude/skills/tres/SKILL.md"
printf 'Correr scripts/x.sh\n' >"$_ad/.claude/skills/una/SKILL.md"
(cd "$_ad" && DOTFILES="$_repo_root" bash "$_al" --apply skills >/dev/null \
    && [[ -L .claude/skills/una && .agents/skills/una/SKILL.md -ef .claude/skills/una/SKILL.md && ! -L .agents/skills/una && -L .claude/skills/tres && ! -L .agents/skills/tres && -f .claude/skills/tres/SKILL.md ]]) \
    || { test_fail "alinear-proyecto" "--apply skills no enlazó la skill"; _al_fail=1; }
printf 'bash .claude/skills/dos/x.sh\n' | tee "$_ad/.claude/skills/dos/SKILL.md" >"$_ad/.agents/skills/dos/SKILL.md"
echo '.claude/skills/una' >>"$_ad/.gitignore"
# Carpeta entera enlazada a otra: no mueve nada.
mkdir -p "$_ad/otro/.claude" "$_ad/otro/comun/cuatro"
echo hola >"$_ad/otro/comun/cuatro/SKILL.md"
ln -s ../comun "$_ad/otro/.claude/skills"
(cd "$_ad/otro" && git init -q && ! DOTFILES="$_repo_root" bash "$_al" --apply skills >/dev/null 2>&1 \
    && [[ ! -L comun/cuatro && -f comun/cuatro/SKILL.md && ! -e .agents ]]) \
    || { test_fail "alinear-proyecto" "--apply skills movió una skill de una carpeta enlazada"; _al_fail=1; }
ln -s ../../.agents/skills/rota "$_ad/.claude/skills/rota"
_out=$(cd "$_ad" && DOTFILES="$_repo_root" bash "$_al" || true)
for _t in 'dos: dos copias' 'dos: SKILL.md cita' 'una: git ignora .claude' 'rota: no está en .claude'; do
    [[ "$_out" == *"$_t"* ]] || { test_fail "alinear-proyecto" "skills: no avisó \"$_t\""; _al_fail=1; }
done
# Un mod corre sin sandbox y puede aprobar lo que frena block-commands.sh. Uno de terceros puede llegar en una
# actualización: se mira todo lo instalado, también por proyecto, salvo lo propio y lo que escribe
# Anthropic (en su marketplace, la carpeta ./plugins/; el resto es de otros autores).
unreviewed_mods() { # <installed_plugins.json> <marketplace oficial>
    local _plugin _dir _json
    jq -r --slurpfile m "$2" '($m[0].plugins | map(select(.source | type == "string" and startswith("./plugins/")) | .name + "@claude-plugins-official")) as $own
        | .plugins | to_entries[] | select((.key | endswith("@kevincharp-dotfiles") | not) and (.key | IN($own[]) | not))
        | .key as $k | .value[].installPath | "\($k)\t\(.)"' "$1" | tr -d '\r' |
        while IFS=$'\t' read -r _plugin _dir; do
            while IFS= read -r _json; do
                jq -e 'any(.. | objects | .modules; type == "array")' "$_json" >/dev/null 2>&1 && echo "$_plugin"
            done < <(grep -rls --include='*.json' --exclude-dir=node_modules '"modules"' "$_dir")
        done | sort -u
}
if has_cmd jq; then
    mkdir -p "$_ad/mods/con" "$_ad/mods/sin"
    printf '{ "modules":\n  ["./x.js"] }' >"$_ad/mods/con/hooks.json"
    echo '{ "modules": false }' >"$_ad/mods/sin/babel.json"
    jq -n --arg d "$_ad/mods" '{plugins: {"con@otro": [{installPath: "\($d)/con"}], "sin@otro": [{installPath: "\($d)/sin"}],
        "suyo@claude-plugins-official": [{installPath: "\($d)/con"}], "ajeno@claude-plugins-official": [{installPath: "\($d)/con"}],
        "externo@claude-plugins-official": [{installPath: "\($d)/con"}], "propio@kevincharp-dotfiles": [{installPath: "\($d)/con"}]}}' >"$_ad/mods/installed.json"
    echo '{"plugins":[{"name":"suyo","source":"./plugins/suyo"},{"name":"ajeno","source":{"source":"url","url":"x"}},{"name":"externo","source":"./external_plugins/externo"}]}' >"$_ad/mods/official.json"
    _t=$(unreviewed_mods "$_ad/mods/installed.json" "$_ad/mods/official.json" || true)
    if [[ "$_t" == $'ajeno@claude-plugins-official\ncon@otro\nexterno@claude-plugins-official' ]]; then
        test_ok "aviso de mods: ve los de terceros, y no los propios ni los que escribe Anthropic"
    else
        test_fail "aviso de mods" "esperaba ajeno, con y externo, dio [$_t]"
    fi
    if ! $REPO_ONLY && [[ -f "$HOME/.claude/plugins/installed_plugins.json" ]]; then
        _t="$HOME/.claude/plugins/marketplaces/claude-plugins-official/.claude-plugin/marketplace.json"
        if jq -e .plugins "$HOME/.claude/plugins/installed_plugins.json" "$_t" >/dev/null 2>&1; then
            _t=$(unreviewed_mods "$HOME/.claude/plugins/installed_plugins.json" "$_t" || true)
        else
            test_warn "mods de terceros" "sin comprobar: no se pudo leer la lista de plugins instalados o la del marketplace oficial"
            _t=""
        fi
        [[ -z "$_t" ]] || test_warn "mods de terceros" "${_t//$'\n'/, }: revisar con /librarian y fijarlo por sha en nuestro marketplace, o desinstalarlo"
    fi
fi
[[ $_al_fail -eq 0 ]] && test_ok "alinear-proyecto: plantillas cubiertas, --apply alinea lo mecánico, opencode no pisa lo global y las skills son una sola copia"
rm -rf "$_ad"
unset _al _al_fail _t _ad _id _out

# Revisión de skills de terceros (librarian): los ataques conocidos, con skills falsas e inofensivas.
_in=$(mktemp)
if python3 -I "$_repo_root/claude-skills/librarian/tests/test_inspect_plugin.py" >/dev/null 2>"$_in"; then
    test_ok "librarian: inspect_plugin.py ve las trampas de una skill sin ejecutarla y --compare ve los cambios"
else
    test_fail "librarian: inspect_plugin.py" "$(tail -n 15 "$_in")"
fi
rm -f "$_in"
unset _in
if has_cmd jq; then
    if jq -e '.hooks.PreSkillShellCommand[] | select(.matcher == "Bash|PowerShell") | .hooks[] | select(.onFailure == "block" and (.command | endswith("/block-commands.sh")))' "$_repo_root/.claude/settings.json" >/dev/null; then
        test_ok "el control de comandos cubre lo que una skill corre al cargarse"
    else
        test_fail "settings.json" "falta block-commands.sh en PreSkillShellCommand"
    fi
    _t=$(jq -r '.extraKnownMarketplaces | to_entries[] | select(.key != "kevincharp-dotfiles" and .key != "anthropic-agent-skills" and .value.autoUpdate != false) | .key' "$_repo_root/.claude/settings.json")
    _t+=$(jq -r '.plugins[] | select((.source | type) == "object" and (.source.sha // "" | length) != 40) | .name' "$_repo_root/.claude-plugin/marketplace.json")
    if [[ -z "$_t" ]]; then
        test_ok "lo de terceros no se actualiza sin revisar: autoUpdate en false y sha fijo"
    else
        test_fail "plugins de terceros" "se actualizan sin revisar: $_t"
    fi
    unset _t
fi

# Reglas escritas que se pueden comprobar: si se rompen, falla acá y no
# depende de que el agente las recuerde.
_rf=0
# install.ps1 lo lee PowerShell 5.1 como cp1252: nada de no-ASCII fuera de comentarios.
_na=$(LC_ALL=C grep -nP '^(?!\s*#).*[\x80-\xFF]' "$_repo_root/install.ps1" || true)
[[ -z "$_na" ]] || { test_fail "install.ps1" "no-ASCII fuera de comentarios: ${_na%%$'\n'*}"; _rf=1; }
# Trampas de set -e (AGENTS.md) y backups que no vuelven.
_inc=$(grep -nE '\(\([A-Za-z_]+(\+\+|--)\)\)' "$_repo_root"/*.sh "$_repo_root"/shell/bashrc "$_repo_root"/shell/zshrc | grep -v '^[^:]*test-bootstrap.sh:' | grep -vE '^[^:]+:[0-9]+:\s*#' || true)
[[ -z "$_inc" ]] || { test_fail "set -e" "((x++)) aborta con x=0: ${_inc%%$'\n'*}"; _rf=1; }
grep -q 'BACKUP_DIR' "$_repo_root/bootstrap.sh" "$_repo_root/uninstall.sh" \
    && { test_fail "sin backups" "BACKUP_DIR volvió a bootstrap/uninstall"; _rf=1; }
# La tabla "Reglas por área" de AGENTS.md dice lo mismo que el paths: de cada regla.
while IFS= read -r _row; do
    _rule=$(grep -oE '\.claude/rules/[a-z0-9-]+\.md' <<< "$_row" | head -1)
    _tabla=$(awk -F'|' '{print $4}' <<< "$_row" | grep -oE '`[^`]+`' | tr -d '`' | sort | tr '\n' ' ')
    _front=$(awk '/^---$/{n++; next} n==1 && /^ *- /' "$_repo_root/$_rule" | grep -oE '"[^"]+"' | tr -d '"' | sort | tr '\n' ' ')
    [[ "$_tabla" == "$_front" ]] || { test_fail "tabla de áreas" "$_rule: AGENTS.md dice [$_tabla], paths: [$_front]"; _rf=1; }
done < <(grep -E '^\| .*\]\(\.claude/rules/' "$_repo_root/AGENTS.md")
# Cada plugin habilitado figura en el catálogo.
if has_cmd jq; then
    for _p in $(jq -r '.enabledPlugins | keys[] | sub("@.*"; "")' "$_repo_root/.claude/settings.json"); do
        grep -qF "\`$_p\`" "$_repo_root/docs/agent-skills-catalogo.md" \
            || { test_fail "catálogo" "$_p está habilitado y no figura en docs/agent-skills-catalogo.md"; _rf=1; }
    done
fi
# Atajos que usa Claude Code: un mod que los tome los pisa.
_keys=$(grep -nE "['\"]alt\+[fbt]['\"]" "$_repo_root"/claude-skills/*/hooks/*.tsx 2>/dev/null || true)
[[ -z "$_keys" ]] || { test_fail "atajos de mods" "alt+f/b/t son de Claude Code: ${_keys%%$'\n'*}"; _rf=1; }
# El árbol de los paneles va copiado en cada mod (cada plugin se instala solo): las copias no difieren.
for _t in "$_repo_root"/claude-skills/*/core/tree.ts; do
    cmp -s "$_t" "$_repo_root/claude-skills/status-board/core/tree.ts" \
        || { test_fail "árbol de los paneles" "${_t#"$_repo_root"/} difiere de claude-skills/status-board/core/tree.ts"; _rf=1; }
done
[[ $_rf -eq 0 ]] && test_ok "reglas del repo comprobables: ps1 ASCII, set -e, sin backups, tabla de áreas, catálogo, atajos, árbol de los paneles"
unset _rf _na _inc _row _rule _tabla _front _p _keys _t

# ==============================================================================
# 18. SCRIPTS DE NAUTILUS
# ==============================================================================

section "18. Scripts de GNOME (Nautilus, cumpleaños)"

for _ns in "$_repo_root"/gnome/nautilus-scripts/*; do
    if [[ -x "$_ns" ]] && bash -n "$_ns" 2>/dev/null; then
        test_ok "script de Nautilus ejecutable y sin errores de sintaxis: $(basename "$_ns")"
    else
        test_fail "Script de Nautilus" "$(basename "$_ns") no es ejecutable o no parsea (Nautilus no lo mostraría)"
    fi
done
# Cada atajo tiene que nombrar un script existente: si no, Nautilus lo ignora en silencio.
while read -r _key _name; do
    [[ -z "$_key" || "$_key" == \#* ]] && continue
    if [[ -f "$_repo_root/gnome/nautilus-scripts/$_name" ]]; then
        test_ok "atajo $_key apunta a un script existente ($_name)"
    else
        test_fail "Atajo de Nautilus" "$_key apunta a '$_name', que no está en gnome/nautilus-scripts/"
    fi
done <"$_repo_root/gnome/nautilus-scripts-accels"
unset _ns _key _name

# Calendario de cumpleaños: marca las libretas sin la marca o con false, no
# toca calendarios y es idempotente. Sobre fuentes de mentira, sin reiniciar EDS.
_bd=$(mktemp -d)
mkdir -p "$_bd/evolution/sources/col"
printf '[Data Source]\n[Address Book]\nBackendName=carddav\n' >"$_bd/evolution/sources/col/sin.source"
printf '[Address Book]\n[Contacts Backend]\nIncludeMe=false\n' >"$_bd/evolution/sources/col/false.source"
printf '[Calendar]\nBackendName=caldav\n' >"$_bd/evolution/sources/col/cal.source"
_bd_first=$(XDG_CACHE_HOME=$_bd bash "$_repo_root/gnome/birthdays-calendar.sh" --no-restart)
_bd_second=$(XDG_CACHE_HOME=$_bd bash "$_repo_root/gnome/birthdays-calendar.sh" --no-restart)
if [[ "$_bd_first" == *": 2" && "$_bd_second" == *": 0" ]] &&
    grep -q '^IncludeMe=true' "$_bd/evolution/sources/col/sin.source" &&
    grep -q '^IncludeMe=true' "$_bd/evolution/sources/col/false.source" &&
    ! grep -q 'Contacts Backend' "$_bd/evolution/sources/col/cal.source"; then
    test_ok "birthdays-calendar.sh marca las libretas, no toca calendarios y es idempotente"
else
    test_fail "birthdays-calendar.sh" "primera corrida '$_bd_first', segunda '$_bd_second'"
fi
rm -rf "$_bd"
unset _bd _bd_first _bd_second

unset _repo_root

# ==============================================================================
# RESUMEN
# ==============================================================================

echo ""
cyan "======================================================"
cyan "  RESUMEN"
cyan "======================================================"
echo ""
green "  PASS: $PASS"
[[ $FAIL -gt 0 ]] && red "  FAIL: $FAIL" || echo "  FAIL: $FAIL"
[[ $WARN -gt 0 ]] && yellow "  WARN: $WARN" || echo "  WARN: $WARN"
echo ""
echo "  Log: $LOG_FILE"
cyan "======================================================"

[[ $FAIL -eq 0 ]] && exit 0 || exit 1
