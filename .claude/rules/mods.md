---
paths:
  - "claude-skills/*/hooks/**"
---

# Mods (`claude-skills/*/hooks/`)

- **Atajos (`ui.key`): 50 ms en total por pulsación**, llamadas a la API
  incluidas. El handler abre o cierra el panel y nada más: cargar archivos o
  correr `git` va después, sin esperarlo. Un `ui.key` sin matcher corre en
  cada tecla (también en el prompt): sin trabajo pendiente vuelve `next(e)`
  sin llamar a `$`. Por qué:
  [`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#atajos-de-los-mods-el-límite-de-50-ms-de-uikey).
- `alt+f`, `alt+b` y `alt+t` son de Claude Code (lo comprueba
  `test-bootstrap.sh`); los de los mods (`alt+s`, `alt+a`, `alt+e`) se prueban
  en Linux y Windows.
- **Textos de los paneles en inglés** (secciones, botones, KPI, avisos),
  aunque el usuario hable español, para que los tres paneles sean coherentes.
  Siguen en español lo que el mod lee de archivos del usuario (encabezados de
  `STATUS.local.md`) y los prompts que envía al agente.
- **Mods en varios archivos** (como `file-board/hooks/git.tsx`): el validador
  exige que cada archivo declare con `atom(...)` los atoms que lee o escribe
  (se comparte el valor inicial, no el atom), y que una función importada que
  recibe `$` sea una declaración (`function f($)`), no una flecha.
