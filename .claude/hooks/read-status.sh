#!/bin/bash
# Hook SessionStart: pone el STATUS.local.md del proyecto en el contexto al abrir o compactar.
bash "${BASH_SOURCE[0]%/*}/../../harness/status-context.sh" "${CLAUDE_PROJECT_DIR:-$PWD}"
