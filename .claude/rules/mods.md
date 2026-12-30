---
paths:
  - "claude-skills/*/hooks/**"
  - "claude-skills/*/core/**"
  - "opencode/plugins/status-board/**"
  - "opencode/plugins/agent-board/**"
  - "opencode/plugins/file-board/**"
  - "opencode/lib/**"
---

# Mods (`claude-skills/*/hooks/`, `core/` y sus adaptadores de opencode)

- **Un panel, dos herramientas:** la lógica y el dibujo van en
  `claude-skills/<mod>/core/` (dentro del plugin: Claude Code copia solo esa
  carpeta), sin `$` ni Solid; la E/S pasa por la interfaz `Host`. El dibujo es
  un árbol neutro (`core/tree.ts`): un cambio visual se hace en `core/view.ts`
  y se ve en las dos. `hooks/register.tsx` (Claude Code) y
  `opencode/plugins/<mod>/tui.tsx` (opencode) son adaptadores finos; en opencode
  el árbol lo dibuja `opencode/lib/board-ui.tsx`, común a los plugins. Algo nuevo
  en el vocabulario del árbol se suma a `register.tsx` y a `board-ui.tsx`, y va
  en todas las copias de `core/tree.ts` (son iguales: lo comprueba
  `test-bootstrap.sh`).
- **Excepción:** `terminal-board` es solo de Claude Code y no lleva `core/`: opencode
  trae su propia terminal.
- **Pestañas de opencode** (Subagents, Status, Files y la ×): las dibuja
  `board-ui.tsx`, no el árbol; en Claude Code son nativas. Un panel nuevo se suma
  a `TABS` y su comando se llama `<panel>.toggle`.
- **Emojis en opencode:** un texto con emojis pasa por `opencode/lib/emoji-fit.tsx`
  (`board-ui.tsx` ya lo hace), sin espacios de más en `core/`. En `opencode/lib/`,
  lo que importa `solid-js` va en `.tsx`: en un `.ts` opencode no lo resuelve.
- **Atajos (`ui.key`): 50 ms en total por pulsación**, llamadas a la API
  incluidas. El handler abre o cierra el panel, o cambia un atom, y nada más: cargar archivos o
  correr `git` va después, sin esperarlo. Un `ui.key` sin matcher corre en
  cada tecla (también en el prompt): sin trabajo pendiente vuelve `next(e)`
  sin llamar a `$`. Por qué:
  [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#atajos-de-los-mods-el-límite-de-50-ms-de-uikey).
- `alt+f`, `alt+b` y `alt+t` son de Claude Code (lo comprueba
  `test-bootstrap.sh`); los de los mods (`alt+s`, `alt+a`, `alt+e`, `alt+x`) se prueban
  en Linux y Windows.
- **Foco en un panel con campo de texto:** va por posición en el árbol, no por `key`.
  Si aparece un botón antes del campo, le saca el foco y lo que se escribe va al
  chat. El campo va primero (`column-reverse` lo deja abajo), como en `terminal-board`.
  Ctrl+C no llega al panel (se lo queda Claude Code): ahí se corta con `alt+c`.
- **Líneas pegadas en un `Input` de una fila:** se ven juntas, pero el valor llega con `\r` entre ellas.
  Pasarlas a `\n` y darle entonces `rows` de 2 o más.
- **Un `Input` no tiene colores ni deja sacar su ayuda** (`⏎`): se dibuja encima con
  `position="absolute"`; el cursor es el de la terminal y se ve igual. La línea se corta antes del
  borde aunque su `Box` sea más ancho: 4 columnas con una fila, 18 con más (`⏎ · \⏎ new line`).
- **El `value` de un `Input`, solo para poner un texto:** devolverle lo que se escribe hace perder letras con
  teclas rápidas. Solo toma uno distinto del último que se le dio, y deja el cursor donde estaba: vaciarlo y
  escribirlo 40 ms después. Al recargar el mod, el campo conserva lo escrito.
- **Textos de los paneles en inglés** (secciones, botones, KPI, avisos),
  aunque el usuario hable español, para que los paneles sean coherentes.
  Siguen en español lo que el mod lee de archivos del usuario (encabezados de
  `STATUS.local.md`) y los prompts que envía al agente.
- **Mods en varios archivos** (como `file-board/hooks/git.tsx`): el validador
  exige que cada archivo declare con `atom(...)` los atoms que lee o escribe
  (se comparte el valor inicial, no el atom), y que una función importada que
  recibe `$` sea una declaración (`function f($)`), no una flecha.
