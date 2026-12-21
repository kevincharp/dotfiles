#!/bin/bash
# Hook PostToolUse (Edit|Write): le pasa el archivo recién editado a harness/format-file.sh.
input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
bash "${BASH_SOURCE[0]%/*}/../../harness/format-file.sh" \
    "$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')"
exit 0
