#!/bin/bash
# Avisa al abrir la sesión si un plugin de un marketplace con autoUpdate apagado
# tiene versión nueva: así se actualiza a mano, después de mirar qué cambió.
# La consulta a los remotos corre en segundo plano una vez por día, para no
# demorar el arranque: la sesión lee el caché y una versión recién salida se
# avisa en la sesión siguiente.
command -v jq >/dev/null 2>&1 && command -v git >/dev/null 2>&1 || exit 0
config_dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
plugins_dir="$config_dir/plugins"
installed="$plugins_dir/installed_plugins.json"
cache="$plugins_dir/.updates-check"
[ -f "$installed" ] || exit 0

# El jq nativo de Windows escribe CRLF en Git Bash.
jqr() { jq -r "$@" | tr -d '\r'; }

# Un campo (version, scope) de la instalación: la de alcance user si hay varias.
installed_field() {
    jqr --arg id "$1" --arg f "$2" '.plugins[$id] // [] | (map(select(.scope == "user"))[0] // .[0]) | .[$f] // empty' "$installed"
}

refresh() {
    local body marketplace repo index id source dir latest fetched=0
    body=$(mktemp "$cache.XXXXXX") || return
    while read -r marketplace; do
        repo="$plugins_dir/marketplaces/$marketplace"
        [ -d "$repo/.git" ] || continue
        # Sin preguntas: una clave con passphrase o el puerto 22 cerrado fallan
        # rápido. El fetch deja el remoto en FETCH_HEAD sin mover la rama ni los
        # archivos que usa Claude Code.
        if ! GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=5" \
            timeout 20 git -C "$repo" fetch -q origin HEAD </dev/null 2>/dev/null; then
            # Sin red se conserva lo que ya se sabía de este marketplace.
            awk -F'\t' -v m="$marketplace" 'NR > 1 && $2 == m' "$cache" 2>/dev/null >>"$body"
            continue
        fi
        fetched=1
        index=$(git -C "$repo" show FETCH_HEAD:.claude-plugin/marketplace.json 2>/dev/null) || continue
        while read -r id; do
            # Solo fuentes relativas al repo del marketplace: las demás viven en otro repo.
            source=$(printf '%s' "$index" | jqr --arg n "${id%@*}" '.plugins[] | select(.name == $n) | .source | strings')
            [ -n "$source" ] || continue
            dir="${source#./}"
            latest=$(git -C "$repo" show "FETCH_HEAD:${dir:+${dir%/}/}.claude-plugin/plugin.json" 2>/dev/null | jqr '.version // empty')
            # La versión viene del remoto y termina en el aviso: solo caracteres de versión.
            [[ $latest =~ ^[0-9A-Za-z.+_-]{1,64}$ ]] && printf '%s\t%s\t%s\n' "$id" "$marketplace" "$latest" >>"$body"
        done < <(jqr --arg m "$marketplace" '.plugins | keys[] | select(endswith("@" + $m))' "$installed")
    done < <(jqr '.extraKnownMarketplaces // {} | to_entries[] | select(.value.autoUpdate == false) | .key' "$config_dir/settings.json")
    # Si ningún remoto respondió, el caché queda como estaba y se reintenta en
    # la próxima sesión.
    if [ "$fetched" -eq 1 ]; then
        { date +%F; cat "$body"; } >"$body.new" && mv "$body.new" "$cache"
    fi
    rm -f "$body" "$body.new"
}

if [ "$(head -1 "$cache" 2>/dev/null | tr -d '\r')" != "$(date +%F)" ]; then
    refresh </dev/null >/dev/null 2>&1 &
fi

# Se compara contra lo instalado en cada sesión: tras actualizar, el aviso se va.
notes=""
while IFS=$'\t' read -r id marketplace latest; do
    current=$(installed_field "$id" version)
    [ -n "$current" ] && [ "$current" != "$latest" ] || continue
    notes="$notes
- $id: $current → $latest (claude plugin marketplace update $marketplace && claude plugin update $id --scope $(installed_field "$id" scope))"
done < <(tail -n +2 "$cache" 2>/dev/null | tr -d '\r')
[ -n "$notes" ] || exit 0
jq -n --arg m "Plugins con actualización automática apagada que tienen versión nueva; pedile a /librarian que la revise antes de actualizar:$notes" '{systemMessage: $m}'
