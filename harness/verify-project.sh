#!/bin/bash
# Uso: verify-project.sh <carpeta>. Corre la validación del proyecto (.claude/verify.sh) si el
# repo cambió desde la última corrida. Qué hacer con el resultado lo decide cada adaptador:
#   0  pasa, o no hay nada que validar
#   1  falla (el resumen va por stdout)
#   3  ya fallaba y el repo no cambió desde entonces
# Opt-in: sin .claude/verify.sh versionado en el repo, no hace nada.
cwd=${1:-}
[ -n "$cwd" ] || exit 0

# Ruta en forma POSIX: en Git Bash, git devuelve C:/Users/... y $HOME vale
# /c/Users/..., y sin normalizar nunca coinciden.
posix_path() { (cd "$1" 2>/dev/null && pwd -P) || printf '%s' "$1"; }

root=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) || exit 0
root=$(posix_path "$root")
verify=".claude/verify.sh"
[ -f "$root/$verify" ] || exit 0
git -C "$root" ls-files --error-unmatch "$verify" >/dev/null 2>&1 || exit 0

# Solo repos dentro de las carpetas de trabajo; ojo: un repo ajeno clonado ahí
# también corre su verify.sh. HARNESS_VERIFY_ROOTS se separa con ";" si lo
# tiene (rutas de Windows con letra de unidad) y si no con ":".
roots=${HARNESS_VERIFY_ROOTS:-"$HOME/repositorios:$HOME/.dotfiles"}
sep=:
case "$roots" in *";"*) sep=";" ;; esac
allowed=false
IFS=$sep read -ra dirs <<<"$roots"
for d in "${dirs[@]}"; do
    [ -n "$d" ] || continue
    d=$(posix_path "$d")
    case "$root/" in "$d"/*) allowed=true ;; esac
done
$allowed || exit 0

# Huella del estado del repo (commit, cambios en el índice y en el árbol, y
# nombre y contenido de los archivos sin seguimiento).
fingerprint() {
    (
        cd "$root" || exit
        git rev-parse HEAD 2>/dev/null
        git diff --cached
        git diff
        git ls-files --others --exclude-standard -z |
            while IFS= read -r -d '' f; do
                printf '%s\n' "$f"
                [ -f "$f" ] && git hash-object -- "$f"
            done
    ) | sha1sum | cut -d' ' -f1
}

# Si el repo no cambió desde la última corrida, no se repite: una pregunta
# suelta no dispara los tests, y un repo ya roto no bloquea cada turno.
cache="$(git -C "$root" rev-parse --absolute-git-dir)/harness-verify-last"
[ -f "$cache" ] && read -r last_fp last_result <"$cache"
if [ "$last_fp" = "$(fingerprint)" ]; then
    [ "$last_result" = "fail" ] && exit 3
    exit 0
fi

output=$(cd "$root" && timeout 540 bash "$verify" </dev/null 2>&1)
rc=$?
# La huella se toma después: lo que genera verify.sh no cuenta como cambio.
if [ $rc -eq 0 ]; then
    printf '%s pass\n' "$(fingerprint)" >"$cache"
    exit 0
fi
printf '%s fail\n' "$(fingerprint)" >"$cache"

if [ $rc -eq 124 ]; then
    summary="Se cortó por tiempo: tardó más de 540 s."
else
    summary=$(printf '%s\n' "$output" | tail -n 40)
    [ -n "$summary" ] || summary="(sin salida; código $rc)"
fi
printf 'La validación del proyecto (%s) falló. Corregilo antes de terminar:\n%s\n' "$verify" "$summary"
exit 1
