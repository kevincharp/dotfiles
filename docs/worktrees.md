<!-- Guía que se lee por puntero desde global/AGENTS.md: rige para cualquier agente. -->
# Worktrees (tickets en paralelo)

`~/repositorios/<contexto>/` tiene **una entrada por repositorio**: un worktree
nunca se crea como carpeta hermana suelta del repo. Solo hace falta cuando hay
más de un ticket en curso a la vez.

- **Uno por ticket:** `~/repositorios/<contexto>/<proyecto>-worktrees/<ticket>/`,
  en la rama `tipo/descripcion` del ticket y dentro de la misma carpeta de
  contexto (así sigue aplicando la identidad git). Sin worktrees por
  especialidad ni rama `integration`.
- **Se crea al empezar el ticket y se borra al mergearlo** (`git worktree
  remove`). Arranca sin dependencias: instalarlas desde el lock.
- **Artefactos** (AppImage, zips, binarios de prueba) en
  `<proyecto>-worktrees/artefactos/`, no en `/tmp` (es tmpfs: se vacía al
  reiniciar).
- **Efímeros** (diagnóstico, verificación): prefijo `tmp-` en la misma carpeta, y
  `git worktree remove` al terminar.
- Un worktree con una sesión de agente abierta adentro no se mueve ni se borra.
- **Peso:** cada worktree trae su propio `node_modules` y `target/`. Con muchos
  de Rust, considerar un `CARGO_TARGET_DIR` compartido. Al revisar el proyecto,
  mirar `git worktree list` y los tamaños.
