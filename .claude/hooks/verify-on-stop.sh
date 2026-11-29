#!/bin/bash
# Hook Stop: antes de que Claude dé el turno por terminado, corre la validación
# del proyecto (.claude/verify.sh) y, si falla, sale con 2 para devolverlo a
# trabajar con el error a la vista. Con 1 la tarea quedaría como completa.
# Opt-in: sin .claude/verify.sh versionado en el repo, no hace nada.
input=$(cat)
if ! command -v jq >/dev/null 2>&1; then
    # Sin jq no se puede leer el evento: avisar solo si este repo pide validar.
    if [ -f "$(git rev-parse --show-toplevel 2>/dev/null)/.claude/verify.sh" ]; then
        printf '{"systemMessage":"verify-on-stop: falta jq en el PATH del hook; no se corrió .claude/verify.sh."}\n'
    fi
    exit 0
fi
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)
retry=$(printf '%s' "$input" | jq -r '.stop_hook_active // false' 2>/dev/null)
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
# también corre su verify.sh. CLAUDE_VERIFY_ROOTS se separa con ";" si lo
# tiene (rutas de Windows con letra de unidad) y si no con ":".
roots=${CLAUDE_VERIFY_ROOTS:-"$HOME/repositorios:$HOME/.dotfiles"}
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
cache="$(git -C "$root" rev-parse --absolute-git-dir)/claude-verify-last"
[ -f "$cache" ] && read -r last_fp last_result <"$cache"
if [ "$last_fp" = "$(fingerprint)" ]; then
    if [ "$last_result" = "fail" ] && [ "$retry" = "true" ]; then
        jq -n --arg m "La validación ($verify) sigue fallando y no hubo cambios. Revisala antes de dar el trabajo por hecho." \
            '{systemMessage: $m}'
    fi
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
if [ "$retry" = "true" ]; then
    # Ya se devolvió una vez: avisar al usuario y dejar terminar, sin bucle.
    jq -n --arg m "La validación ($verify) sigue fallando tras un reintento. Revisala antes de dar el trabajo por hecho." \
        '{systemMessage: $m}'
    exit 0
fi
printf 'La validación del proyecto (%s) falló. Corregilo antes de terminar:\n%s\n' "$verify" "$summary" >&2
exit 2
