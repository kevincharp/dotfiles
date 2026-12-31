#!/bin/bash
# Hook PreToolUse (Bash y PowerShell) y PreSkillShellCommand (lo que una skill corre al
# cargarse): saca el comando del evento y se lo pasa a harness/check-command.sh, que decide
# qué está prohibido.
# Devuelve 2 para bloquear, también si la revisión no pudo correr.
check="${BASH_SOURCE[0]%/*}/../../harness/check-command.sh"
input=$(cat)
folders=
if command -v jq >/dev/null 2>&1; then
    # Herramienta y comando en una sola llamada, separados por un espacio: el jq de Windows cambia los saltos.
    command=$(printf '%s' "$input" | jq -r '(.tool_name // "") + " " + (.tool_input.command // empty)') ||
        { echo "Bloqueado: jq no pudo leer el comando." >&2; exit 2; }
    [[ "$command" != "PowerShell "* ]] || folders=--folders
    printf '%s' "${command#* }" | bash "$check" $folders
else
    [[ "$input" != *'"PowerShell"'* ]] || folders=--folders
    printf '%s' "$input" | bash "$check" --raw $folders
fi || exit 2
