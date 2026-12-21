#!/bin/bash
# Uso: status-context.sh <carpeta>. Imprime el STATUS.local.md del proyecto para el contexto de la sesión.
# Si rompe los topes de docs/estado-trabajo.md, avisa primero (la salida puede llegar cortada).
project_dir="${1:-$PWD}"
status_file="$project_dir/STATUS.local.md"
backlog_file="$project_dir/BACKLOG.local.md"
max_lines=120
# Margen para el tope más chico conocido: Claude Code corta la salida de un hook a 10.000 caracteres.
max_chars=8000
max_now_items=3
max_backlog_days=21
[ -f "$status_file" ] || exit 0
lines=$(wc -l < "$status_file")
chars=$(wc -m < "$status_file")
# Ítems de primer nivel ("- ") entre "## Ahora" y el siguiente "## ".
now_items=$(awk '/^## /{in_now = ($0 ~ /^## Ahora/); next} in_now && /^- /{n++} END{print n+0}' "$status_file")
warned=0
if [ "$lines" -gt "$max_lines" ] || [ "$chars" -gt "$max_chars" ]; then
  echo "AVISO: STATUS.local.md tiene $lines líneas y $chars caracteres (topes $max_lines y $max_chars)."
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

# El backlog no se inyecta: solo su tamaño y cuándo se revisó, para leerlo a demanda.
if [ -f "$backlog_file" ]; then
  backlog_items=$(awk '/^- /{n++} END{print n+0}' "$backlog_file")
  reviewed=$(sed -n 's/^Revisado el \([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\).*/\1/p' "$backlog_file" | head -n 1)
  echo
  echo "BACKLOG.local.md: $backlog_items ítems, revisado el ${reviewed:-sin fecha}."
  if [ -n "$reviewed" ]; then
    reviewed_epoch=$(date -d "$reviewed" +%s 2>/dev/null)
    age_days=$(( ($(date +%s) - ${reviewed_epoch:-$(date +%s)}) / 86400 ))
    if [ "$age_days" -gt "$max_backlog_days" ]; then
      echo "AVISO: el backlog lleva $age_days días sin revisar: proponele al usuario repasarlo."
    fi
  fi
fi
exit 0
