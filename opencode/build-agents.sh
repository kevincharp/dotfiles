#!/bin/bash
# Uso: build-agents.sh [--check]. Genera opencode/agents/ desde .claude/agents/, la única fuente: copia
# la descripción y las instrucciones, y traduce `tools` a permisos de opencode. Con --check no escribe:
# sale con 1 si algo quedó viejo. El modelo no va acá: es de cada máquina (docs/harness-portable.md).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
src=.claude/agents
dst=opencode/agents

rule() { printf '  - { action: %s, resource: "%s", effect: %s }\n' "$1" "$2" "$3"; }

permissions() {
    local tool
    if [[ -n "$1" ]]; then
        rule '"*"' '*' deny
        rule external_directory '*' allow
        for tool in ${1//,/ }; do
            case "$tool" in
                Read) rule read '*' allow
                    # El "*" de arriba tapa la confirmación que opencode trae para los .env.
                    rule read '*.env' ask; rule read '*.env.*' ask; rule read '*.env.example' allow ;;
                Grep) rule grep '*' allow ;;
                Glob) rule glob '*' allow ;;
                Bash) rule shell '*' allow ;;
                *) echo "build-agents: herramienta sin traducción: $tool" >&2; return 1 ;;
            esac
        done
    fi
    # Como en Claude Code: un subagente no lanza otros ni le pregunta al usuario.
    rule subagent '*' deny
    rule question '*' deny
}

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
for file in "$src"/*.md; do
    # Sin esto, una forma que no se traduce daría todos los permisos.
    if sed -n '2,/^---$/p' "$file" | grep -qE '^(disallowedTools:|tools:[[:space:]]*$)'; then
        echo "build-agents: $file: solo se traduce \`tools: A, B\`" >&2
        exit 1
    fi
    tools=$(sed -n '2,/^---$/s/^tools: //p' "$file")
    rules=$(permissions "$tools")
    {
        echo '---'
        echo "# Generado por opencode/build-agents.sh desde $file: editar ese."
        # Entre comillas simples: una descripción con ": " no es YAML válido sin ellas.
        sed -n "2,/^---\$/{/^description: /{s///;s/'/''/g;s/.*/description: '&'/p}}" "$file"
        echo 'mode: subagent'
        echo 'permissions:'
        echo "$rules"
        echo '---'
        awk 'fences >= 2; /^---$/ { fences++ }' "$file"
    } > "$out/$(basename "$file")"
done

if [[ "${1:-}" == --check ]]; then
    diff -r "$out" "$dst"
else
    mkdir -p "$dst"
    rm -f "$dst"/*.md
    cp "$out"/*.md "$dst"/
fi
