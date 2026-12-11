# Plantilla de `AGENTS.md` de proyecto

Base del `AGENTS.md` de cada proyecto nuevo. Lo leen Claude Code, Codex y
opencode, así que no hay que mantener un archivo por herramienta. Las reglas
generales (commits, comentarios, secretos) ya viven en el archivo global; este
lleva solo lo propio del proyecto.

Lo usan sobre todo el Builder y el Reviewer ([`molde-agente.md`](molde-agente.md)):
sin los comandos de test, el Builder adivina cómo probar el código.
La sección "Delegación" le dice al orquestador qué subagente hace cada etapa del
ticket: la delegación automática no está garantizada y hay que pedirla.

**Verificado:** Claude Code lee un `AGENTS.md` de proyecto aunque exista el
`~/.claude/CLAUDE.md` global, pero **no** si el proyecto tiene un `CLAUDE.md`,
`.claude/CLAUDE.md` o `CLAUDE.local.md`. Por eso cada proyecto lleva un
`CLAUDE.md` de una línea con `@AGENTS.md` (lo crea `ginit`), sin que se cargue
dos veces ([memory](https://code.claude.com/docs/en/memory)). La revisión de
código documenta leer solo `CLAUDE.md`
([code-review-customize](https://code.claude.com/docs/en/code-review-customize));
que siga el import está sin verificar en la de GitHub. Lo que sea solo para
Claude va debajo de esa línea, y nada privado: el archivo se commitea.

## Plantilla

Vive en [`git/agents-proyecto.md`](../git/agents-proyecto.md) (el archivo que
copia `ginit`), junto a `git/gitignore-proyecto`. Editarla ahí cambia los
proyectos nuevos; los ya creados no se tocan.

## Cómo usarla

1. `ginit` la copia como `AGENTS.md` al crear el proyecto (nunca pisa uno
   existente).
2. El agente la completa en la primera sesión, con lo que cuentes del proyecto;
   lo que no se sabe se deja para cuando aparezca. La primera línea avisa que
   falta completarlo y se borra al terminar.
3. Dejar el archivo corto: si una regla es general, va al archivo global.

## Qué se publica y qué no

El `AGENTS.md` se publica con el repo, así que lleva solo lo útil para quien lo
lee. El estado de trabajo y el diario (`STATUS.local.md`, `CHANGELOG.local.md`;
el backlog vive en `BACKLOG.local.md` hasta el primer push y después en el tablero), las especificaciones y planes de trabajo y el brief del
cliente (`BRIEF.local.md`) son del agente y de quien trabaja con él: el
`.gitignore` base ignora todo `*.local.md`. La sección "Dónde va cada cosa" de la
plantilla se lo indica al agente. Nada de eso se crea solo: lo escribe el agente
la primera vez que lo necesita.
