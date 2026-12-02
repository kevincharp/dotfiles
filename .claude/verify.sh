#!/bin/bash
# Validación de los dotfiles para el hook Stop (verify-on-stop.sh): sintaxis de
# los shells y la suite estructural. Sale distinto de 0 si algo falla.
set -e
bash -n shell/bashrc
command -v zsh >/dev/null && zsh -n shell/zshrc
# En Windows (Git Bash) la suite da falsos FAIL (permisos Unix, rutas con ~):
# ahí alcanza con la sintaxis.
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) exit 0 ;; esac
log=$(mktemp)
trap 'rm -f "$log"' EXIT
bash test-bootstrap.sh >"$log" 2>&1 || {
    grep -E 'FAIL' "$log" | tail -n 30
    exit 1
}
