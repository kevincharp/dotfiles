#!/bin/bash
# Pone el STATUS.local.md del proyecto en el contexto al abrir o compactar la sesión.
# Si pasa del tope de docs/estado-trabajo.md, avisa primero (la vista previa del hook se corta).
status_file="${CLAUDE_PROJECT_DIR:-$PWD}/STATUS.local.md"
max_lines=120
[ -f "$status_file" ] || exit 0
lines=$(wc -l < "$status_file")
if [ "$lines" -gt "$max_lines" ]; then
  echo "AVISO: STATUS.local.md tiene $lines líneas (tope $max_lines). Proponele al usuario podarlo según ~/.dotfiles/docs/estado-trabajo.md."
  echo
fi
cat "$status_file"
exit 0
