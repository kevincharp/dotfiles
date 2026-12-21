# Molde de agente y equipo estándar

Cómo se define un agente y qué equipo uso. Es **proceso, no herramienta**: vale
igual con Claude Code, Codex u opencode. El archivo concreto de cada
herramienta es un adaptador fino que copia estos campos (ver al final).

**Estado:** en uso desde noviembre de 2026 (portal y knivchit); se ajusta con lo
que pase en los proyectos.

## Cuándo vale la pena un agente aparte

Solo si se cumplen **las dos**:

1. Necesita permisos, herramientas o contexto distintos (p. ej. un reviewer que
   **no puede editar** y arranca con contexto limpio).
2. Un error se repitió 3 veces y ni una línea de checklist ni un chequeo
   automático (linter, test, hook) lo habría evitado.

Si no, es una sección de un checklist. Saber de frontend o de backend es
**conocimiento**, no un permiso: va como sección del `AGENTS.md` del proyecto.

## Molde

Todo agente se escribe con estos campos, en este orden:

- **Nombre y para qué:** una línea.
- **Cuándo se usa / cuándo no.**
- **Recibe:** un ticket (historia, criterios de aceptación, fuera de alcance).
- **Puede / no puede:** herramientas y permisos.
- **Nunca hace:** los límites duros.
- **Devuelve:** formato fijo y corto.
- **Hecho cuando:** la definición de hecho.

El traspaso entre agentes es siempre el mismo: entra un ticket, sale un
resumen. Es lo que evita que se pierda información entre agentes.

## Equipo estándar

| Agente | Qué lo distingue | Edita |
|---|---|---|
| Orchestrator | Conversa conmigo y delega; lee resúmenes, no diffs; commitea lo aprobado | No |
| Explorer | Contexto aparte; investiga y resume | No |
| Builder | Implementa un ticket con TDD | Código |
| Verifier | Corre la app y compara contra el plan (`*.local.md`) o los criterios; nunca arregla | No |
| Reviewer | Contexto limpio; checklist | No |
| DevOps | Acciones hacia afuera; confirma antes de cada una | Solo infra y deploy |
| Security | Auditoría profunda, a demanda en cambios de riesgo | No |
| Documenter (opcional) | Solo `docs/` y `.md`; por hito, no por ticket | Solo documentación |

El Documenter entra únicamente si al cerrar hitos nadie documenta. Mientras
tanto lo hace el Builder como última tarea del hito.

Frontend y backend **no son agentes**: son secciones del `AGENTS.md` del
proyecto. Se separan solo si un mismo proyecto tiene ambos con stacks muy
distintos y el contexto se llena con las dos cosas.

## Ejemplo: Builder

- **Para qué:** implementar un ticket.
- **Se usa:** hay un ticket con criterios de aceptación. **No:** idea sin
  ticket, o refactor que no está en el ticket.
- **Recibe:** el ticket y las reglas del `AGENTS.md` del proyecto.
- **Puede:** leer y editar código, correr tests. **No puede:** commitear (lo hace
  el Orchestrator tras la revisión), tocar `docs/` salvo el README.
- **Nunca:** agrega lo que no está en el ticket, cambia un test para que pase,
  hace refactor mezclado con funcionalidad, escribe documentación nueva.
- **Devuelve:** qué cambió (archivos), qué decidió por su cuenta, qué dejó
  fuera. Máximo 10 líneas.
- **Hecho cuando:** cumple los criterios, los tests pasan, releyó el diff y
  sacó el slop, y el cambio está listo para la revisión (si es grande, en
  Claude Code el Orchestrator corre `/simplify` antes del verifier y el
  reviewer).

## Adaptadores por herramienta

| Herramienta | Dónde vive | Formato | Campos |
|---|---|---|---|
| Claude Code | `~/.claude/agents/` | Markdown + frontmatter | `name`, `description` (obligatorios), `tools`/`disallowedTools`, `model`, `effort` (`low` a `max`; sin él, un agente con otro modelo que la sesión no hereda el nivel) |
| opencode | `~/.config/opencode/agents/` | Markdown + frontmatter | `description` (obligatorio), `mode: subagent`, `model`, `permissions` (el nombre es el del archivo). Se generan: [`harness-portable.md`](harness-portable.md#opencode-agentes-y-modelos) |
| Codex | `~/.codex/agents/` | TOML | `name`, `description`, `developer_instructions` (obligatorios), `model` |

En las tres, el cuerpo del agente (sus instrucciones) es texto libre y es lo
único que se copia tal cual; lo que cambia es el encabezado. Verificado en la
documentación de cada una.

- **Modelo por agente (Claude Code):** explorer `haiku`; verifier y devops
  `sonnet`; builder, reviewer y security `inherit`, el de la sesión. Nunca `opus`
  fijo: con `claude-smg` la cuenta de la empresa no lo tiene (el tope es
  Sonnet), y `inherit` da Opus en casa y Sonnet allá. Los alias `haiku` y
  `sonnet` los resuelve `claude-smg` a los modelos de Bedrock.
- **Los permisos no se traducen igual.** Claude Code los impone con `tools` y
  opencode con `permissions` (con `tools`, todo negado salvo lo que lista), pero en Codex `sandbox_mode` no se
  puede fijar por agente: "no editar" queda como instrucción, no como bloqueo.
- **Un mismo archivo no sirve para las tres:** `tools` significa cosas
  distintas en Claude Code y opencode, y Codex usa TOML.
