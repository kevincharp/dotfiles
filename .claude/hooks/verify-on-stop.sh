#!/bin/bash
# Hook Stop: antes de que Claude dé el turno por terminado, corre harness/verify-project.sh
# y, si falla, sale con 2 para devolverlo a trabajar con el error a la vista. Con 1 la
# tarea quedaría como completa.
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

summary=$(bash "${BASH_SOURCE[0]%/*}/../../harness/verify-project.sh" "$cwd")
rc=$?
[ $rc -eq 0 ] && exit 0
if [ "$retry" = "true" ]; then
    # Ya se devolvió una vez: avisar al usuario y dejar terminar, sin bucle.
    detail="tras un reintento"
    [ $rc -eq 3 ] && detail="y no hubo cambios"
    jq -n --arg m "La validación (.claude/verify.sh) sigue fallando $detail. Revisala antes de dar el trabajo por hecho." \
        '{systemMessage: $m}'
    exit 0
fi
[ $rc -eq 3 ] && exit 0
printf '%s\n' "$summary" >&2
exit 2
