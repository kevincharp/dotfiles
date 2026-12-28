---
name: alinear-proyecto
description: Compara el proyecto actual contra las convenciones vigentes del harness de dotfiles (plantillas de ginit, hooks, verify.sh, CI, STATUS, tablero, citas que ya no existen, config de opencode que pisa la global, skills que no leen todas las herramientas), muestra las diferencias por riesgo y aplica solo las que el usuario elija, en `main` local (sin PR; el push es del usuario) y con verificación; lo que no elige queda en BACKLOG.local.md. Se invoca con /alinear-proyecto.
disable-model-invocation: true
---

# Alinear el proyecto al harness

Lo que se lee desde `~/.dotfiles` (reglas globales, agentes, hooks de Claude,
`settings.json`) ya llega solo a cada proyecto. Esta skill cubre lo que se
copia a cada uno. La lista de convenciones vive en el script, versionada con
el harness: cuando una plantilla cambia, se cambia ahí.

## 1. Diagnóstico (solo lectura)

Desde la raíz del repo:

```bash
bash ~/.dotfiles/claude-skills/alinear-proyecto/scripts/check.sh
```

Usar siempre esa ruta, no la copia del plugin: así corre la versión del
harness que está en la máquina. `--list` muestra todas las convenciones con la
fecha en que entraron.

Si la carpeta no es un repo git, el script corta ("No es un repo git"): no
hay nada que alinear todavía. Decirlo y ofrecer arrancarlo siguiendo
`~/.dotfiles/docs/proyecto-nuevo.md` (`ginit <perfil>`, nunca `git init`
pelado); dónde va el remoto (GitHub o GitLab) se decide en el primer push, no
acá. Recién iniciado con `ginit` (sin commits) tampoco hay nada que alinear:
`ginit` ya copió las plantillas; falta el primer commit.

Mostrarle al usuario una tabla con lo que dio el script, de 🔴 a 🟢:

| Riesgo | Convención | Qué falta (evidencia del script) | Qué puede romper | Cómo se aplica |
|---|---|---|---|---|

"Qué puede romper" se deduce para este proyecto, mirando el repo, no se copia
de la plantilla. Por nivel:

- 🟢 **Bajo:** suma archivos que solo leen los agentes. No rompe nada.
- 🟡 **Medio:** cambia cómo se comportan las herramientas o los agentes:
  - `.gitignore`: correr `git ls-files -ci --exclude-standard` y nombrar los
    archivos versionados que quedarían ignorados.
  - `hooks`: commits frenados por un falso positivo de gitleaks.
  - `verify-sh`: si los tests fallan hoy o tardan más de un minuto, cada turno
    queda bloqueado.
  - `opencode`: al sacar la clave, el proyecto vuelve al agente, al modelo o al
    bloqueo de comandos globales; ver si alguien del equipo la necesita.
  - `skills`: al versionar una que estaba ignorada, buscar antes secretos y datos
    privados en sus archivos.
  - secciones de `AGENTS.md`/`REVIEW.md`: cambian cómo trabajan los agentes acá.
  - `tablero`: crea un Project y etiquetas visibles en el remoto; en un repo
    público, los tickets del backlog quedan públicos.
- 🔴 **Alto:** toca lo que usan la CI, producción u otras personas (CI, mover
  o borrar archivos versionados). Buscar referencias con `grep` en el código,
  `Jenkinsfile`, la CI y el README antes de proponerlo.

Si el proyecto tiene una excepción deliberada (en su `AGENTS.md` o en las
Decisiones vigentes de su STATUS), se informa y no se propone.

## 2. Elegir

Preguntar cuáles aplicar (selección múltiple). Los 🔴 se aplican de a uno y
con confirmación aparte.

Lo que no se elige queda como pendiente en `BACKLOG.local.md`, siempre local
(también con tablero: es mantenimiento del harness, no trabajo del producto),
en un solo ítem que se reemplaza en cada corrida:
`- [-] Alinear con el harness (DD/MM): <ids>`. No entran las excepciones
declaradas ni lo que dio "no se pudo consultar". Si el archivo no existe, se
crea con la primera línea `Revisado el AAAA-MM-DD`; si solo tiene este ítem,
esa fecha se actualiza. Cuando ya no queda nada por alinear, el ítem se borra
(y el archivo, si no tiene otro).

Si el usuario no elige ninguno, terminar acá, con el ítem anotado.

## 3. Aplicar

- Árbol de trabajo limpio y la sesión en `main`, al día con el remoto; si no
  (cambios sin commitear, un ticket abierto en otra rama), frenar y avisar.
- Directo en `main` local, sin rama ni PR: alinear es mantenimiento del flujo
  de trabajo, no un cambio del producto, y no va al historial de PRs. El push
  de `main` lo hace el usuario. Antes de aplicar, mirar si el remoto exige PR
  para `main`, solo con lecturas: en GitHub, una regla `pull_request` en
  `gh api repos/<o>/<r>/rules/branches/main` (rulesets) o la protección
  clásica en `.../branches/main/protection` (404 = sin proteger); en GitLab,
  `glab api projects/<id>/protected_branches/main`. Si lo exige, el push va a
  fallar: decirlo y que el usuario elija antes de commitear.
- Lo mecánico: `check.sh --apply <id>`. El resto, a mano, partiendo de la
  plantilla de `~/.dotfiles/git/` que nombra el script y completándola con lo
  del proyecto (los `<huecos>` se completan con el usuario, no se inventan).
- Un commit por convención (`chore: …`, en español). `hooks`, `status` y
  `tablero` no dejan nada que commitear: son configuración, archivos locales y
  cosas del remoto.
- `tablero` crea cosas en GitHub o GitLab (Project, etiquetas): se confirma
  aparte y sigue "Plantilla del tablero de proyecto" de
  `~/.dotfiles/docs/estado-trabajo.md`. Después, los ítems de
  `BACKLOG.local.md` se proponen como tickets y se crean tras la confirmación;
  con todos creados, se borran del archivo (confirmarlo: un `*.local` no se
  recupera), como dice "En el primer push" del mismo doc. El ítem "Alinear
  con el harness" se queda en el archivo.

## 4. Verificar

1. `check.sh` otra vez: las convenciones elegidas ya no aparecen.
2. Los tests del proyecto y `.claude/verify.sh` si existe: pasan como antes.
3. Si se tocó `.gitignore`, `git ls-files -ci --exclude-standard` no muestra
   archivos nuevos.
4. `reviewer` si se tocó `AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, `verify.sh`
   o la CI; `security` además si se tocó la CI (es infraestructura). Sin PR,
   es el único filtro antes del push: revisa los commits de la alineación
   (`git diff origin/main..main`; sin remoto, desde el commit anterior al
   primero), y lo que corrija va como commit nuevo, antes del push.

El cierre es el informe: qué se aplicó (con los commits), el riesgo y, con
remoto, que el push de `main` le toca al usuario antes de empezar el ticket
siguiente (si no, sus commits entrarían en el PR de ese ticket). En riesgo
Alto (la CI), el usuario mira el diff completo y el informe de `security`
antes del push. Sin remoto,
el informe dice además qué espera al primer push (tablero, CI en el remoto),
con el puntero a "Antes del primer push" de
`~/.dotfiles/docs/playbook-desarrollo.md`. Los colores de
arriba son por convención; el riesgo del informe final usa la tabla global
(con CI, Alto). Lo que no se aplicó queda nombrado en el informe y en el ítem
"Alinear con el harness", que se reescribe con lo que quedó (paso 2).

## Lo que no hace

- No edita `~/.dotfiles`. Si una convención está mal o falta una, se le pide a
  la sesión `dotfiles-harness` (`~/.dotfiles/docs/sesiones.md`).
- No pisa archivos existentes: `--apply` crea lo que falta o suma líneas; solo
  `skills` mueve algo (la skill, de `.claude/skills` a `.agents/skills`, y deja
  el enlace).
- No mueve contenido de un `CLAUDE.md` ignorado por git a `AGENTS.md`: son
  notas privadas y `AGENTS.md` se publica.
