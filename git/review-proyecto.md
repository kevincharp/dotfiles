# Instrucciones de revisión

Solo lo que cambia cómo se revisa este proyecto. Lo leen `/code-review` y el
agente `reviewer`. La revisión de código documenta que lee `CLAUDE.md`, no
`AGENTS.md`: lo que haga falta para revisar va acá, autocontenido.

## Qué es importante acá

- Un error que rompe un criterio de aceptación, pierde o expone datos, o deja
  sin probar un camino nuevo.
- Secretos, URLs internas o datos personales en el código o en los logs.
- <Lo propio del proyecto, sacado de bugs reales del historial: por ejemplo,
  "un proceso hijo que no limpia el entorno heredado (ya rompió Abrir
  carpeta)".>

## Detalles menores

Como mucho cinco por revisión; si hay más, decir cuántos quedaron afuera.

## No reportar

- Archivos generados, `*.lock`, `dist/`, `build/` y los `*.local.md`.
- Lo que ya corre la CI (tipos, linter, formateador).
- <Rutas o categorías propias que no valen la pena.>

## Revisar siempre

- Que lo nuevo tenga su test y que los tests existentes sigan pasando.
- Que el cambio no se salga del alcance del ticket.
- <Chequeos propios: por ejemplo, "cada ruta nueva de la API tiene un test de
  integración" o "los textos de la interfaz están en español".>

## Severidad y evidencia

- Un patrón que ya existe en el código no es hallazgo del cambio, salvo que
  el cambio lo empeore.
- Cada hallazgo cita `archivo:línea` del código que lo causa, no una
  inferencia por el nombre.
