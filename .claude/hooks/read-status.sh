#!/bin/bash
# Pone el STATUS.local.md del proyecto en el contexto al abrir o compactar la sesión.
# Si rompe los topes de docs/estado-trabajo.md, avisa primero (la vista previa del hook se corta).
status_file="${CLAUDE_PROJECT_DIR:-$PWD}/STATUS.local.md"
max_lines=120
max_now_items=3
[ -f "$status_file" ] || exit 0
lines=$(wc -l < "$status_file")
# Ítems de primer nivel ("- ") entre "## Ahora" y el siguiente "## ".
now_items=$(awk '/^## /{in_now = ($0 ~ /^## Ahora/); next} in_now && /^- /{n++} END{print n+0}' "$status_file")
warned=0
if [ "$lines" -gt "$max_lines" ]; then
  echo "AVISO: STATUS.local.md tiene $lines líneas (tope $max_lines)."
  warned=1
fi
if [ "$now_items" -gt "$max_now_items" ]; then
  echo "AVISO: \"Ahora\" tiene $now_items ítems (tope $max_now_items): lo que no está en curso pasa a Próximo o Te toca a vos."
  warned=1
fi
if [ "$warned" -eq 1 ]; then
  echo "Proponele al usuario podarlo según ~/.dotfiles/docs/estado-trabajo.md."
  echo
fi
cat "$status_file"
exit 0
