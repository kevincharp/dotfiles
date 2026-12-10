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
5. **Backlog:** solo si el proyecto no tiene tablero.

## Reglas

- **Solo lo vivo.** Lo hecho se borra en el mismo turno; lo descartado también
  (una línea en Decisiones solo si evita volver a evaluarlo). El archivo no
  está en git: lo borrado no se recupera.
- **Un ítem es un título y hasta 3 líneas.** El detalle va en un archivo
  enlazado.
- **Cambiar de estado es mover el ítem de sección**, no anotar al lado.
- **Tope de unas 120 líneas.** Si se pasa, se poda antes de agregar.
- Al empezar la sesión se lee. Al cerrar un tema se actualiza en ese mismo
  turno, sin esperar al final de la sesión: las sesiones se compactan y casi
  nunca se cierran.
- El hook `read-status.sh` avisa al abrir o compactar si se pasa de 120 líneas
  o si "Ahora" tiene más de 3 ítems.

## Con tablero (proyectos publicados en GitHub)

- **El tablero manda** sobre qué trabajo existe y en qué estado; el STATUS,
  sobre dónde quedé. Si no coinciden, gana el tablero.
- **Ideas, mejoras y bugs son tickets en la columna Backlog**, no líneas del
  STATUS. Si avanza, pasa a Listo; si no avanza, se **cierra con una línea de
  motivo**: el ticket cerrado es el registro de que ya se evaluó.
- **El STATUS queda en 20 a 40 líneas:** dónde quedé (ticket, rama y paso),
  lo privado (trabajo, clientes: un issue de un repo público es público),
  y las decisiones y salvedades del proyecto o de la máquina.
- **En el primer push**, el agente propone los tickets que salen de Backlog y
  Próximo, los crea tras la confirmación del usuario y saca esas secciones del
  STATUS.
- Sin tablero (los dotfiles, o un proyecto antes de su primer push), el
  Backlog vive en el STATUS y se evalúa igual: pasa a Próximo o se borra.
