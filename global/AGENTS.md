# Reglas globales — agentes de IA (todos los proyectos)

Archivo único de reglas para cualquier agente: Claude Code lo lee como
`~/.claude/CLAUDE.md`; Codex y opencode lo leen como `AGENTS.md` (symlinks que
crea el bootstrap). Editar acá rige para todos.

## Commits

- **Granulares:** uno por cambio lógico (separar por archivo/propósito).
- **Conventional Commits:** `tipo(scope): descripción` (`feat`, `fix`, `docs`,
  `refactor`, `chore`…).
- **Mensaje breve:** una sola línea que diga el qué, sin cuerpo explicativo; la
  historia larga va a `docs/`.
- Sin línea `Co-Authored-By` ni trailer de coautoría.
- **Commitear sin pedir autorización** tras cada cambio lógico terminado.
- **Push solo de la rama del ticket:** `git push -u origin <rama>`; nunca a
  `main`/`master`, ni con `--force`, ni sin rama explícita. El push de `main` y
  los pushes forzados los hace el usuario.

## Git

- **Ramas:** `main` es producción: cada ticket va en una rama corta
  `tipo/descripcion` creada desde `main` (crearla sin pedir permiso), sin ramas
  `dev` de larga vida.
- **Sin ramas apiladas:** si el ticket anterior no está mergeado en `main`,
  pedirle al usuario el merge de su PR antes de empezar el siguiente; no ramar desde otra
  rama de ticket.
- **PR por ticket:** al cerrar el ticket, push de su rama (`tipo/descripcion`) y
  PR con `gh pr create`, sin preguntar: son la excepción a "acción hacia
  afuera". El cuerpo lleva qué cambió y `Closes #n` si hay issue; en repos
  públicos, nunca rutas del vault, de `~/.env` ni claves. El merge lo hace el
  usuario, desde GitHub o el celular: el agente nunca mergea ni aprueba un PR,
  ni escribe en el repo con `gh api`. Si el remoto no es GitHub, deja la rama
  pusheada y avisa. Antes del primer push de un proyecto nuevo no hay remoto:
  no rige.
- No reescribir historial ya publicado (rebase/amend de commits pusheados) ni
  forzar el push: si hiciera falta, lo hace el usuario.
- No commitear archivos ajenos al cambio (stagear por path, no `git add -A` a
  ciegas).
- Si un commit falla por identidad ausente (`useConfigOnly` está activo), es un
  perfil sin aplicar: corregir con `gset-profile <perfil>`, sin setear
  `user.name`/`user.email` a mano con cualquier valor.

## Cierre de ticket

Un ticket está terminado cuando se cumplen estos pasos, en orden:

1. El cambio queda listo: cumple los criterios de aceptación y la condición de
   terminado del contrato del ticket, los tests pasan y quedó simplificado
   (`/simplify`, ver la regla en "Código"). Lo implementa el `builder` cuando
   el ticket es grande o hay varios independientes para hacer en paralelo; uno
   chico (pocos archivos, un cambio acotado) lo hace el orquestador directo,
   porque cada subagente vuelve a leer el contexto y multiplica el costo. El
   builder no commitea.
2. Pasa la revisión con contexto limpio: primero `verifier` si hay
   comportamiento que pueda ejecutar solo (si solo se prueba a mano, el
   orquestador deja los pasos de prueba para el usuario), después `reviewer`,
   y `security` si el riesgo es Alto (login, permisos, pagos, datos,
   infraestructura, borrados) o si el cambio expone algo a internet. En riesgo
   Bajo el `reviewer` corre solo si el cambio toca instrucciones que siguen los
   agentes (`AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, reglas, definiciones de
   agentes, skills o sus plantillas), porque un error ahí se repite en cada
   sesión, o si se ve en la interfaz (el reviewer la mira en el navegador).
   Si no corre, el informe final lo dice. Un informe sin resultado por paso
   (por ejemplo "estoy esperando…") no vale: se reanuda al subagente con
   SendMessage y se le pide el informe.
3. El orquestador commitea y, si el proyecto ya tiene remoto, pushea la rama y
   abre el PR (ver "Git"). El merge lo hace el usuario.
4. El informe final termina con el enlace al PR (o el nombre de la rama
   pusheada si no hay PR), el nivel de riesgo y qué le toca mirar al usuario
   antes de mergear (tabla de abajo), y nombra lo que no se pudo verificar o
   correr: un paso omitido o fallido no se informa como conforme.

| Riesgo | Cambios | Qué mira el usuario antes de mergear |
|---|---|---|
| Bajo | Documentación, textos, estilos | Los chequeos en verde |
| Normal | Una funcionalidad | El resumen y los pasos de "Cómo probarlo" del verifier |
| Alto | Login, permisos, pagos, datos, infraestructura, borrados | El diff completo y el informe de `security` |

Ante la duda entre dos niveles, el más alto. El merge siempre lo hace el
usuario, en cualquier nivel.

Lo que aparezca además va al backlog, no a este ticket. Y además:

- Lo que se pueda decidir con estas reglas ya viene decidido y contado, no
  preguntado.
- Se decide solo:
  - Observaciones de la revisión fuera del alcance: se suman a un ticket
    pendiente si encajan en él; si no, van como ticket nuevo al final de la
    lista del proyecto.
  - Correcciones en archivos `*.local.*`.
- Cuando el usuario dice que mergeó ("listo" alcanza): comprobarlo con
  `git fetch origin` y `git branch --merged origin/main`, y arrancar el siguiente ticket de la lista.
- Se pregunta antes: cambiar el orden o el alcance de un ticket, sumar
  dependencias, cualquier acción hacia afuera (salvo el push de la rama del
  ticket y su PR) y los tickets que llevan entrevista.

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
  archivo (formato, patrones) aunque harías otro, salvo lo que fijan estas
  reglas (idioma, comentarios).
- **Sin defensas imaginarias:** nada de validaciones ni manejo de errores para
  casos que no pueden ocurrir, ni docstrings en todo; nombres del dominio, no
  genéricos (`data`, `result`, `handler`).
- **Dependencias:** preguntar antes de sumar una nueva, con dos líneas sobre qué
  resuelve y qué alternativa hay; si ya hay una que resuelve el caso, usar esa.
- **Dependencias dentro del proyecto:** declaradas en el manifiesto y con el
  lock commiteado; nunca `npm install -g` ni `pip install` fuera de un entorno
  virtual para algo que el código importa.
- **Clon limpio:** quien clone el repo tiene que poder correrlo siguiendo el
  README, sin instalar nada global salvo el runtime (Node, Python…) o Docker.
  Servicios como bases de datos van en un `docker compose` del proyecto, no
  instalados en la máquina.
- **Si un intento falla:** deshacer solo tus cambios, por archivo, antes de
  probar otro enfoque; nunca `git reset`/`checkout` sobre trabajo ajeno sin
  commitear.
- **Antes del commit, pasar `/simplify`** sobre el cambio (Claude Code); en otros
  agentes, releer el diff buscando lo mismo: duplicación, código de más y
  comentarios que sobran. Con agentes solo si el cambio es grande por criterio
  (varios archivos, una función o módulo nuevo, lógica delicada), no por número
  de líneas.

## Proyectos nuevos

Al crear, clonar o publicar por primera vez un proyecto, seguir
`~/.dotfiles/docs/proyecto-nuevo.md` (carpeta de contexto, stack, `ginit` y
`gclone`, remotes, primer push, tests y CI).

## Planes y especificaciones

- **Especificaciones y planes de trabajo** (también los que generan las skills de
  planificación): archivos `*.local.md` en la raíz, nunca en `docs/` ni
  commiteados. Un proyecto chico (landing, script) va en una sesión, sin plan por
  tareas ni scripts de prueba que nadie pidió.

## Estado de trabajo

`STATUS.local.md` lleva solo lo vivo, por secciones (Ahora, Te toca a vos,
Próximo, Decisiones vigentes). Sin tablero, el backlog va en
`BACKLOG.local.md`: las ideas nuevas van ahí, y se lee a demanda (al cerrar
un tema, cuando Próximo queda vacío, cuando el usuario pregunta qué sigue y
antes de anotar una idea). Estructura y reglas, incluido el
paso del backlog al tablero: `~/.dotfiles/docs/estado-trabajo.md`.

Al cerrar un tema en el turno (ticket mergeado, tarea hecha, decisión tomada,
idea descartada), el STATUS se actualiza en ese mismo turno: se borra o se
mueve el ítem. Lo que ya es un ticket del tablero no se repite en el STATUS.
Lo de otro proyecto va al STATUS de ese proyecto, aunque se hable en otra
sesión.

## Secretos

- Jamás commitear tokens, claves, ni datos de infra privada (account IDs, URLs
  internas): van a `~/.env` o al vault privado.
- Si un secreto aparece en un diff o una salida, avisar en vez de propagarlo.

## Verificación

- Tras tocar código, correr la validación que el repo ya tenga (tests, linters,
  chequeos de sintaxis) antes de dar el cambio por terminado.
- No reportar algo como hecho/funcionando sin haberlo verificado; si no se pudo
  verificar (p. ej. requiere otro SO), decirlo explícitamente.

## Preferencias

- Responder en español.
- **Dudas sobre cómo trabajar con Claude Code o con agentes:** se resuelven con
  fuentes primarias de Anthropic (documentación, blog de ingeniería), citadas,
  no con opinión; si contradicen al harness, se propone el cambio.
- Comentarios, docs y mensajes de commit **en español**.
- **Código en inglés:** identificadores (funciones, variables, clases) y
  nombres de archivos de código y scripts (`start-real.bat`, no
  `iniciar-real.bat`), por convención. Los textos que ve el usuario de la app
  siguen el idioma del producto. En proyectos existentes, lo nuevo va en
  inglés; renombrar lo viejo es un ticket aparte.
- **Deploy: Vercel y Cloudflare son mis plataformas por defecto** (Cloudflare
  para DNS/dominios/Workers/Pages, Vercel para frontends). Ante un despliegue
  nuevo sin destino explícito, proponer una de estas dos antes que otra opción
  (Railway, Docker+VPS, etc.).
