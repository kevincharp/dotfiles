#!/bin/bash
# Hook PreToolUse (Bash) y PreSkillShellCommand (lo que una skill corre al cargarse): saca el
# comando del evento y se lo pasa a harness/check-command.sh, que decide qué está prohibido.
# Devuelve 2 para bloquear, también si la revisión no pudo correr.
check="${BASH_SOURCE[0]%/*}/../../harness/check-command.sh"
input=$(cat)
if command -v jq >/dev/null 2>&1; then
    command=$(printf '%s' "$input" | jq -r '.tool_input.command // empty') ||
        { echo "Bloqueado: jq no pudo leer el comando." >&2; exit 2; }
    printf '%s' "$command" | bash "$check"
else
    printf '%s' "$input" | bash "$check" --raw
fi || exit 2
