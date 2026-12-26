#!/bin/bash
# Hook SessionStart (resume): avisa si la sesión se retomó desde una carpeta que no es la suya. Las reglas,
# la memoria, los paneles y la validación salen de la carpeta donde se abre, no de la sesión.
command -v jq >/dev/null 2>&1 || exit 0
input=$(cat)
field() { printf '%s' "$input" | jq -r --arg k "$1" '.[$k] // empty' | tr -d '\r'; }
session_id=$(field session_id)
cwd=$(field cwd)
[ -n "$session_id" ] && [ -n "$cwd" ] || exit 0
# El cwd se mueve con los `cd` de la sesión: manda la carpeta del proyecto.
folder="${CLAUDE_PROJECT_DIR:-$cwd}"

# Claude Code guarda cada historial en projects/<carpeta con todo lo no alfanumérico como "-">.
projects="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"
for transcript in "$projects"/*/"$session_id.jsonl"; do
    [ -f "$transcript" ] || exit 0
    origin=$(grep -m1 '"cwd":' "$transcript" | jq -r '.cwd // empty' | tr -d '\r')
    saved_in=$(basename "${transcript%/*}")
    # Las dos: en Windows, la del proyecto puede venir con otro formato que la del historial.
    for current in "$folder" "$cwd"; do
        [ "$origin" = "$current" ] || [ "$saved_in" = "${current//[^a-zA-Z0-9]/-}" ] && exit 0
    done
done
[ -n "$origin" ] || exit 0

launcher=claude
[ "${CLAUDE_CODE_USE_BEDROCK:-}" = 1 ] && launcher=claude-smg
printf -v command 'cd %q && %s --resume %q' "$origin" "$launcher" "$session_id"
jq -n --arg user "Esta sesión es de $origin y la abriste en $folder: usa las reglas, la memoria y los paneles de esta última. Para pasarla a su carpeta escribí /cd $origin o, si no, salí y corré: $command" \
    --arg agent "La sesión se retomó en $folder, pero su historial es de $origin. Antes de editar, commitear o validar, confirmá en qué repo va el cambio y usá rutas completas." \
    '{systemMessage: $user, hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $agent}}'
