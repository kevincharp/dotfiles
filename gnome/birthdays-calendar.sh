#!/bin/bash
# Suma las libretas de contactos de las cuentas en línea (Google…) al calendario
# "Cumpleaños y aniversarios" de GNOME. GNOME crea esas libretas sin esa marca,
# con un nombre de archivo distinto por cuenta: por eso se marca, no se enlaza.
# Idempotente; sin cuentas conectadas no hace nada.
set -euo pipefail

sources_dir="${XDG_CACHE_HOME:-$HOME/.cache}/evolution/sources"
changed=0
for source in "$sources_dir"/*/*.source; do
    [[ -f "$source" ]] || continue
    grep -q '^\[Address Book\]' "$source" || continue
    if grep -q '^\[Contacts Backend\]' "$source"; then
        grep -A3 '^\[Contacts Backend\]' "$source" | grep -q '^IncludeMe=true' && continue
        sed -i '/^\[Contacts Backend\]/,/^\[/ s/^IncludeMe=false/IncludeMe=true/' "$source"
    else
        printf '\n[Contacts Backend]\nIncludeMe=true\n' >>"$source"
    fi
    changed=$((changed + 1))
done

# El registro de fuentes solo relee al reiniciarse.
if ((changed > 0)) && [[ "${1:-}" != --no-restart ]]; then
    systemctl --user restart evolution-source-registry evolution-addressbook-factory \
        evolution-calendar-factory 2>/dev/null || true
fi
echo "Libretas sumadas al calendario de cumpleaños: $changed"
