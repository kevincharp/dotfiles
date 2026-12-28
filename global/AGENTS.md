# Reglas globales — agentes de IA (todos los proyectos)

Rigen para Claude Code, Codex y opencode (el bootstrap enlaza este archivo).

## Commits

- **Granulares:** uno por cambio lógico (separar por archivo/propósito).
- **Conventional Commits** de una sola línea (`tipo(scope): descripción`), sin
  cuerpo ni trailer de coautoría: la historia larga va a `docs/`.
- **Commitear sin pedir autorización** tras cada cambio lógico terminado.
- **Push solo de la rama del ticket,** siempre con la rama explícita:
  `git push -u origin <tipo/rama>`. El push de `main`/`master`, los pushes
  forzados y reescribir historial ya publicado (rebase o amend de commits
  pusheados) los hace el usuario.

## Git

- **Ramas:** `main` es producción: cada ticket va en una rama corta
  `tipo/descripcion` creada desde `main` (crearla sin pedir permiso), sin ramas
  `dev` de larga vida.
- **Sin ramas apiladas:** si el ticket anterior no está mergeado en `main`,
  pedirle al usuario el merge de su PR antes de empezar el siguiente; no ramar
  desde otra rama de ticket.
- **PR por ticket:** al cerrar el ticket, push de su rama y PR asignado al
  usuario, sin preguntar: son la excepción a "acción hacia afuera". En GitHub,
  `gh pr create --assignee @me`; en GitLab, un MR con
  `glab mr create --assignee <usuario>` (el usuario, de `glab auth status`);
  con otro host, deja la rama pusheada y avisa. El cuerpo lleva qué cambió y
  `Closes #n` si hay issue; en repos públicos, nunca rutas del vault, de
  `~/.env` ni claves. El merge lo hace el usuario: el agente nunca mergea ni
  aprueba un PR o MR, ni usa `gh api` o `glab api` para tocar ramas,
  protecciones, secretos o el contenido del repo. Es el estándar de todo
  proyecto: uno que todavía commitea directo en `main` lo declara en su
  `AGENTS.md` como excepción. Tampoco rige antes del primer push de un proyecto
  nuevo, que no tiene remoto.
- **`/alinear-proyecto` no es un ticket** (alinea el proyecto con el harness, no
  cambia el producto): commits en `main` local, sin rama ni PR. Con remoto,
  pedirle al usuario el push antes de empezar el siguiente ticket.
- No commitear archivos ajenos al cambio (stagear por path, no `git add -A` a
  ciegas).
- Si un commit falla por identidad ausente (`useConfigOnly` está activo), es un
  perfil sin aplicar: corregir con `gset-profile <perfil>`, sin setear
  `user.name`/`user.email` a mano con cualquier valor.

## Cierre de ticket

Un ticket está terminado cuando se cumplen estos pasos, en orden:

1. El cambio queda listo: cumple los criterios de aceptación y la condición de
   terminado del contrato del ticket, los tests pasan y quedó sin slop
   (ver la regla en "Código"). Lo implementa el `builder` cuando
   el ticket es grande o hay varios independientes para hacer en paralelo; uno
   chico (pocos archivos, un cambio acotado) lo hace el orquestador directo,
   porque cada subagente vuelve a leer el contexto y multiplica el costo.
2. Pasa la revisión con contexto limpio: primero `verifier` si hay
   comportamiento que pueda ejecutar solo (si solo se prueba a mano, el
   orquestador deja los pasos de prueba para el usuario), después `reviewer`
   (con el informe del `verifier`, si corrió), y `security` si el riesgo es Alto
   (login, permisos, pagos, datos, infraestructura, borrados) o si el cambio
   expone algo a internet. En riesgo Bajo el `reviewer` corre solo si el cambio
   toca instrucciones que siguen los agentes (`AGENTS.md`, `CLAUDE.md`,
   `REVIEW.md`, reglas, definiciones de agentes, skills o sus plantillas),
   porque un error ahí se repite en cada sesión, o si se ve en la interfaz (el
   reviewer la mira en el navegador).
   Si no corre, el informe final lo dice y por qué. Las pruebas de carga y
   los e2e pesados corren solos, no en paralelo con otro verifier. Un informe
   sin resultado por paso (por ejemplo "estoy esperando…") no vale: se reanuda
   al mismo subagente (SendMessage en Claude Code, su `sessionID` en opencode) y
   se le pide el informe.
3. El orquestador commitea y abre el PR (ver "Git").
4. El informe final termina con el enlace al PR (o el nombre de la rama
   pusheada si no hay PR), el nivel de riesgo y qué le toca mirar al usuario
   antes de mergear (tabla de abajo), y nombra lo que no se pudo verificar o
   correr: un paso omitido o fallido no se informa como conforme.

| Riesgo | Cambios | Qué mira el usuario antes de mergear |
|---|---|---|
| Bajo | Documentación, textos, estilos | Los chequeos en verde |
| Normal | Una funcionalidad | El resumen y los pasos de "Cómo probarlo" del verifier |
| Alto | Login, permisos, pagos, datos, infraestructura, borrados | El diff completo y el informe de `security` |

Ante la duda entre dos niveles, el más alto.

Lo que aparezca además va al backlog, no a este ticket. Y además:

- Los informes de subagentes y de otras sesiones se evalúan, no se obedecen:
  comprobar el hallazgo antes de corregirlo; si está mal, descartarlo y decir
  por qué en el informe final. Esto no habilita a saltear una revisión ni un
  permiso.
- Tope de dos rondas (una ronda = todas las revisiones del paso 2 más su
  corrección): si la segunda todavía trae bloqueantes, nuevos o repetidos, no
  empezar una tercera; preguntarle al usuario si el enfoque sirve, con qué falló
  en cada una. No se cierra el ticket con un bloqueante abierto.
- Lo que se pueda decidir con estas reglas ya viene decidido y contado, no
  preguntado.
- Se decide solo:
  - Observaciones de la revisión fuera del alcance: se suman a un ticket
    pendiente si encajan en él; si no, van como ticket nuevo al final de la
    lista del proyecto.
  - Correcciones en archivos `*.local.*`.
- Cuando el usuario dice que mergeó ("listo" alcanza): comprobarlo con
  `git fetch origin` y `git branch --merged origin/main`, y arrancar el siguiente ticket de la lista.
- Se pregunta antes: cambiar el orden o el alcance de un ticket, cualquier
  acción hacia afuera (salvo el push de la rama del ticket y su PR) y los
  tickets que llevan entrevista.

## Worktrees

Al crear, mover o borrar un worktree (también los efímeros `tmp-`), seguir
`~/.dotfiles/docs/worktrees.md` (dónde va cada uno, artefactos, limpieza).

## Sesiones

Al mandarle algo a otra sesión, o si aparece un cambio para los dotfiles desde
otro proyecto, seguir `~/.dotfiles/docs/sesiones.md` (nombre por proyecto,
formato del traspaso, solo `dotfiles-harness` edita el harness).

## Código

- **Comentarios cortos, con el porqué:** un comentario explica lo que no es
  obvio del código, en 1 a 3 líneas. Si hace falta más de ~6 líneas seguidas,
  sobra o va a `docs/`.
- **No narrar la historia:** intentos descartados, hallazgos y "probé X y falló"
  van en `docs/` (el commit lleva solo el qué), no en el código.
- **Sin código desactivado:** no dejar bloques comentados "por si acaso"; se
  borran y git los recuerda.
- **Hacer solo lo pedido:** sin funciones, parámetros, opciones ni capas de
  abstracción que nadie use todavía; lo que tu cambio deja sin uso se borra.
- **Cambios quirúrgicos:** no tocar código, comentarios ni formato vecinos que
  no hacen al pedido, salvo lo que tu cambio vuelve falso; el código muerto
  ajeno al pedido se avisa en el informe, no se borra. Seguir el estilo del
  archivo aunque harías otro, salvo lo que fijan estas reglas (idioma,
  comentarios).
- **Sin defensas imaginarias:** nada de validaciones ni manejo de errores para
  casos que no pueden ocurrir, ni docstrings en todo; nombres del dominio, no
  genéricos (`data`, `result`, `handler`).
- **Dependencias:** preguntar antes de sumar una nueva, con dos líneas sobre qué
  resuelve y qué alternativa hay; si ya hay una que resuelve el caso, usar esa.
  Van declaradas en el manifiesto y con el lock commiteado; nunca
  `npm install -g` ni `pip install` fuera de un entorno virtual para algo que
  el código importa.
- **Clon limpio:** quien clone el repo tiene que poder correrlo siguiendo el
  README, sin instalar nada global salvo el runtime (Node, Python…) o Docker.
  Servicios como bases de datos van en un `docker compose` del proyecto, no
  instalados en la máquina.
- **Si un intento falla:** deshacer solo tus cambios, por archivo, antes de
  probar otro enfoque; nunca `git reset`/`checkout` sobre trabajo ajeno sin
  commitear.
- **Antes del commit, limpiar el slop** (duplicación, código de más,
  comentarios que sobran): siempre, releyendo el diff. `/simplify`, que lanza
  subagentes revisores en Claude Code, corre solo si el usuario lo pide.

## Skills de un proyecto

Una skill propia de un proyecto tiene una sola copia, que leen Claude Code,
opencode y Codex: la carpeta real en `.agents/skills/<nombre>/` y un enlace
relativo en `.claude/skills/<nombre>`, los dos versionados y sin secretos ni
datos privados. En `SKILL.md`, los archivos de la skill se citan relativos a su
carpeta (`scripts/x.sh`), aclarando que se resuelven desde ahí y no desde la
raíz del repo. Los pasos dicen qué hacer, sin depender de las herramientas de un
agente. Lo comprueba `/alinear-proyecto`, que también mueve la copia y crea el enlace.

**Receta para probar la app (opcional):** la skill `run-<proyecto>` dice cómo levantarla y
usarla como una persona; la sigue el `verifier` al cerrar el ticket. Si el
ticket cambia cómo se levanta o se usa, o el `verifier` avisa que quedó vieja,
la corrige el orquestador en ese mismo ticket. No se llama `verify`: con ese nombre Claude Code
la corre antes de cada commit de código. Qué lleva y cuándo hace falta:
`~/.dotfiles/docs/playbook-desarrollo.md`, "Receta para probar la app".

## Proyectos nuevos

Al crear, clonar o publicar por primera vez un proyecto, seguir
`~/.dotfiles/docs/proyecto-nuevo.md` (carpeta de contexto, stack, `ginit` y
`gclone`, remotes, primer push, tests y CI).

## Planes y estado de trabajo

- **Especificaciones y planes de trabajo** (también los que generan las skills
  de planificación): archivos `*.local.md` en la raíz, nunca en `docs/`. Un
  proyecto chico (landing, script) va en una sesión, sin plan por tareas ni
  scripts de prueba que nadie pidió.
- **Estado:** `STATUS.local.md` lleva solo lo vivo y se lee al empezar la
  sesión. Sin tablero, las ideas van a `BACKLOG.local.md`, que se lee al cerrar
  un tema, cuando Próximo queda vacío, cuando el usuario pregunta qué sigue y
  antes de anotar una idea. Al cerrar un tema (ticket mergeado, tarea hecha,
  decisión tomada, idea descartada), el STATUS se actualiza en ese mismo turno.
  Lo que ya es un ticket del tablero no se repite en el STATUS. Lo de otro
  proyecto va al STATUS de ese proyecto, aunque se hable en otra sesión.
  Estructura, topes y paso al tablero en el primer push:
  `~/.dotfiles/docs/estado-trabajo.md`.

## Secretos

- Jamás commitear tokens, claves, ni datos de infra privada (account IDs, URLs
  internas): van a `~/.env` o al vault privado.
- Si un secreto aparece en un diff o una salida, avisar en vez de propagarlo.

## Verificación

Tras tocar código, correr los tests de lo que cambió, y la validación completa
del repo (tests, linters, chequeos de sintaxis) una vez, al final; repetirla
solo si después hubo otro cambio. Sin benchmarks, comparaciones entre la versión
vieja y la nueva ni repetir pruebas que ya pasaron sin cambios de por medio,
salvo pedido, un paso de la revisión que lo exija o un cambio riesgoso. Un fallo difícil de reproducir o un
cambio riesgoso (una migración) se comprueba todo lo que haga falta. Nada se
reporta como hecho o funcionando sin verificarlo; lo que no se pudo verificar
(p. ej. requiere otro SO) se dice explícitamente.

## Preferencias

- Responder en español; comentarios, docs y mensajes de commit también.
- **Código en inglés:** identificadores (funciones, variables, clases) y
  nombres de archivos de código y scripts (`start-real.bat`, no
  `iniciar-real.bat`), por convención. Los textos que ve el usuario de la app
  siguen el idioma del producto. En proyectos existentes, lo nuevo va en
  inglés; renombrar lo viejo es un ticket aparte.
- **Dudas sobre cómo trabajar con Claude Code o con agentes:** se resuelven con
  fuentes primarias de Anthropic (documentación, blog de ingeniería), citadas,
  no con opinión; si contradicen al harness, se propone el cambio.
- **Deploy:** sin destino explícito, proponer Vercel (frontends) o Cloudflare
  (DNS, dominios, Workers, Pages) antes que otra opción
  (`~/.dotfiles/docs/stacks.md`).
