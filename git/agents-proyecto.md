<!-- Base de dotfiles: completá los <huecos> con lo que cuente el usuario y borrá esta línea. -->
# <Nombre del proyecto>

<Qué es y para quién, en una o dos líneas.>

## Cómo correr y probar

- Correr: `<comando>`
- Tests: `<comando>`
- Linter o chequeos: `<comando>` (si hay)
- Validación al cerrar cada turno: `.claude/verify.sh` (versionado; corre los
  tests y el linter rápidos y sale distinto de 0 si algo falla). El hook `Stop`
  de los dotfiles lo ejecuta y devuelve a Claude a trabajar si falla.

## Stack

<Lenguaje, framework, base de datos, dónde se publica. Partir de `docs/stacks.md` de los dotfiles.>

## Referencias de diseño

<De 3 a 5 sitios y de cuál sale cada decisión visual. Borrar la sección si el
proyecto no tiene interfaz.>

## Ramas y ambientes

- Ramas: <una rama corta por ticket | directo en `main`>
- Producción: <dónde corre y qué la actualiza>
- Ambiente bajo: <preview por rama | pre fijo | no hay>

## Definición de hecho

1. Cumple los criterios de aceptación del ticket.
2. Los tests pasan.
3. El cambio quedó simplificado.
4. Está commiteado y, si el proyecto ya tiene remoto, pusheado en su rama con
   el PR abierto.

## Contrato de cada ticket

Además de los criterios de aceptación, cada ticket lleva:

- **Condición de terminado:** algo que el agente pueda comprobar solo, con un
  comando o una prueba (no "que funcione bien" ni una decisión del usuario).
  Ejemplo: "los tests de `tests/auth` pasan y `npm run lint` da 0 errores".
- **Cuándo parar:** tope de turnos (30 por defecto) y "dos intentos fallidos
  del mismo paso: frenar y preguntar".

Al arrancar el ticket, el orquestador propone el `/goal` con esa condición y el
tope (`/goal <condición>, sin <lo que no se toca>; o parar tras 30 turnos`) y el
usuario lo aprueba. Lo que dependa del usuario (merge, prueba manual) queda
fuera de la condición: si no, el agente queda esperando y avisando.

## Delegación

Cada etapa de un ticket va a su subagente (`.claude/agents/`):

1. Entender: `explorer` investiga dónde vive lo que se toca. Sus hallazgos son
   pistas, no veredictos.
2. Implementar: `builder`, un ticket por vez.
3. Probar: `verifier` corre la app contra los criterios de aceptación, si el
   ticket toca código.
4. Revisar: `reviewer` siempre; `security` si toca login, permisos, pagos o
   algo expuesto.

Si una etapa no se delega, el informe final lo dice y explica por qué.

Un informe de subagente sin resultado por paso (por ejemplo "estoy
esperando…") no vale: se reanuda al subagente con SendMessage y se le pide el
informe. Los experimentos de carga y los e2e pesados se corren solos, no en
paralelo con otro verifier.

## Frontend

<Reglas propias: framework, estilos, componentes, accesibilidad. Borrar la
sección si el proyecto no tiene frontend.>

## Backend

<Reglas propias: estructura, manejo de datos, errores. Borrar la sección si el
proyecto no tiene backend.>

## Errores repetidos

<Vacío al crear el proyecto. Cuando el agente se equivoca 2 veces en lo mismo,
se anota acá en una línea: qué pasó y qué hacer en su lugar.>

## Fuera de alcance

<Lo que este proyecto NO va a hacer, para que nadie lo agregue.>

## Dónde va cada cosa

- `README.md`, `docs/` y este archivo: para quien lee el repo. Se publican.
- `STATUS.local.md`: estado actual (Ahora, Próximo, Decisiones vigentes, Dudas,
  Backlog). Leerlo entero al empezar la sesión y reescribirlo al cerrarla.
- `CHANGELOG.local.md`: diario con fecha, lo nuevo arriba (qué se hizo, qué se
  decidió y por qué, qué se descartó). Leer solo las últimas entradas.
- Las especificaciones y los planes de trabajo van en `*.local.md` (por ejemplo
  `SPEC.local.md`, `PLAN.local.md`), nunca en `docs/`.
- `BRIEF.local.md`: lo que pidió el cliente (plantilla `git/brief-cliente.md` de
  los dotfiles).
- `material-cliente/`: originales del cliente, no se commitea.
- Los archivos `*.local.md` no se commitean.
