#!/bin/bash
# Validación de los dotfiles para el hook Stop (verify-on-stop.sh): sintaxis de
# los shells y la suite estructural. Sale distinto de 0 si algo falla.
set -e
bash -n shell/bashrc
zsh -n shell/zshrc
log=$(mktemp)
trap 'rm -f "$log"' EXIT
bash test-bootstrap.sh >"$log" 2>&1 || {
    grep -E 'FAIL' "$log" | tail -n 30
    exit 1
}
