<!-- Guía que se lee por puntero desde global/AGENTS.md: rige para cualquier agente. -->
# Estado de trabajo (`STATUS.local.md`)

Responde "¿dónde quedé y qué necesito para seguir?". Es local (no se commitea),
se imprime entero al abrir la sesión y por eso tiene que ser corto.

## Estructura

Secciones por **estado**, no por tema ni por fecha:

1. **Ahora** (1 a 3 ítems): lo que está en curso y el paso exacto que sigue.
2. **Te toca a vos:** lo que espera algo del usuario (merge, prueba manual,
   decisión).
3. **Próximo:** lista ordenada; el orden es la prioridad.
4. **Decisiones vigentes:** solo lo que no se deduce del código ni de
   `AGENTS.md` y `docs/`.

Sin tablero, el backlog va aparte, en `BACKLOG.local.md` (ver abajo): el STATUS
no lo lleva.

## Reglas

- **Solo lo vivo.** Lo hecho se borra en el mismo turno; lo descartado también
  (una línea en Decisiones solo si evita volver a evaluarlo). El archivo no
  está en git: lo borrado no se recupera.
- **Un ítem es un título y hasta 3 líneas.** El detalle va en un archivo
  enlazado.
- **Cambiar de estado es mover el ítem de sección**, no anotar al lado.
- **Tope de unas 120 líneas y 8.000 caracteres.** Si se pasa, se poda antes
  de agregar. Claude Code corta la salida del hook a 10.000 caracteres y
  muestra solo una vista previa.
- Al empezar la sesión se lee. Al cerrar un tema se actualiza en ese mismo
  turno, sin esperar al final de la sesión: las sesiones se compactan y casi
  nunca se cierran.
- `harness/status-context.sh` avisa al abrir o compactar si se pasa de esos topes
  o si "Ahora" tiene más de 3 ítems.

## Con tablero (proyectos publicados en GitHub o GitLab)

- **El tablero manda** sobre qué trabajo existe y en qué estado; el STATUS,
  sobre dónde quedé. Si no coinciden, gana el tablero.
- **Ideas, mejoras y bugs son tickets en la columna To do**, no líneas del
  STATUS. Al evaluarlos llevan prioridad (sin prioridad = sin evaluar); si no
  avanzan, se **cierran con una línea de motivo**: el ticket cerrado es el
  registro de que ya se evaluó. "La lista" de tickets es To do ordenado por
  prioridad.
- **El STATUS queda en 20 a 40 líneas:** dónde quedé (ticket, rama y paso),
  lo privado (trabajo, clientes: un issue de un repo público es público),
  y las decisiones y salvedades del proyecto o de la máquina. "Te toca a vos"
  lleva solo lo que no es un ticket (una acción en la máquina, algo privado);
  lo de un ticket está en In review.
- Sin tablero (los dotfiles, o un proyecto antes de su primer push), el
  backlog vive en `BACKLOG.local.md` y se evalúa igual: pasa a Próximo o se
  borra.
- **En el primer push**, el agente propone los tickets que salen de
  `BACKLOG.local.md` y de Próximo (las marcas `[!]`, `[~]` y `[-]` pasan a
  High, Medium y Low), crea el tablero y los tickets tras la confirmación del
  usuario, borra el archivo y saca Próximo del STATUS. La excepción es el
  ítem "Alinear con el harness" de `/alinear-proyecto`: queda en
  `BACKLOG.local.md` también con tablero, y la revisión no lo propone borrar.

### Plantilla del tablero de proyecto

Cada repo publicado tiene su tablero, igual en GitHub y en GitLab. No aplica a
`dashboard-clients`, que es el CRM de clientes (`playbook-desarrollo.md`,
"Trabajo con clientes"). El tablero se llama como el repo, en minúsculas
y con guiones (`la-casita-yoga`); el CRM también sigue esa regla.

- **Columnas y quién las mueve** (el agente, salvo Done):
  - **To do:** lo pendiente.
  - **In progress:** al crear la rama del ticket.
  - **In review:** todo lo que espera al usuario: el PR o MR para probar y
    mergear, o una decisión que el agente deja escrita en un comentario del
    issue.
  - **Done:** el issue se cierra al mergear el PR o MR (`Closes #n`).
- **Prioridad:** High (rojo), Medium (amarillo) y Low (verde); un ticket nuevo
  entra en Low, salvo que el usuario diga otra.
- **Tipo:** Bug, Feature, Task e Incident (algo roto en producción).
- **Asignación:** todo issue y todo PR o MR, al usuario: `--assignee @me` en
  `gh`; en `glab`, su nombre de usuario.

| | GitHub | GitLab |
|---|---|---|
| Columnas | Campo Status del Project | Listas Open (To do) y Closed (Done) del Issue Board, más las etiquetas `In progress` e `In review` como listas |
| Prioridad | Campo Priority | Etiquetas `priority: high`, `priority: medium` y `priority: low` |
| Tipo | Tipo de issue nativo (`gh issue create --type Bug`), de la cuenta o la organización dueña; un tipo que falta se crea una vez en su configuración web (Issue types) y sirve para todos sus repos. Las etiquetas `bug` y `enhancement` que trae el repo se borran, con confirmación y después de pasar sus issues al tipo (`gh issue edit --type`) | Etiquetas `bug`, `feature`, `task` e `incident` |
| Armado | `gh project copy 4 --source-owner kevincharp` (el Project modelo privado `project-template`: campos, vistas y flujos, sin ítems) y `gh project link --repo`; el token necesita el permiso `project`. El flujo "Auto-add to project" no se copia: se activa en la web, en Workflows, con el filtro `is:issue,pr is:open` (GitHub propone `label:bug` de más). En Settings del Project, "Default repository" = el repo (donde se crean los issues desde el tablero) | `glab label create` para todas las etiquetas; las listas del board, con `glab api` |
| Cada issue | `gh project item-add` y Status/Priority con `gh project item-edit` | Etiquetas al crearlo; al cambiar de estado o prioridad se saca la anterior (`glab issue update --unlabel`) |

Las etiquetas con `::` de GitLab (una sola por issue) son de los planes
pagos: en Free es el agente el que evita que un issue quede con dos estados o
dos prioridades.

## Backlog sin tablero (`BACKLOG.local.md`)

Lo que se cargue en cada sesión tiene que ser chico, con el detalle a demanda
([Components of agent memory](https://www.anthropic.com/research/components-of-agent-memory)).
Por eso el backlog no se inyecta: el hook solo dice cuántos ítems tiene y
cuándo se revisó.

- **Formato:** primera línea `Revisado el AAAA-MM-DD`; después una lista, un
  ítem por idea con su fecha, un título y hasta 3 líneas. La prioridad la da
  pasarlo a Próximo; el panel `status-board` además lee una marca opcional al
  inicio del ítem: `[!]` alta, `[~]` media, `[-]` baja (no reordena Próximo).
- **Cuándo se lee:** al cerrar un tema o un ticket, cuando Próximo queda vacío,
  cuando el usuario pregunta qué sigue y antes de anotar una idea (para no
  duplicarla). Las ideas nuevas van ahí, nunca al STATUS.
- **Revisión:** al repasarlo se actualiza la fecha. Si pasan más de 21 días, el
  hook avisa; un ítem que no se movió en varias revisiones se propone borrar.
