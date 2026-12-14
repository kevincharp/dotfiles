# AGENTS.md — sesión orquestadora

Esta sesión no tiene código propio: coordina las sesiones de los proyectos.
Rigen las reglas globales y `~/.dotfiles/docs/sesiones.md`.

## Qué hace

- Lee los `STATUS.local.md` (y, si hace falta, los `BACKLOG.local.md`) de los
  proyectos en `~/repositorios/<contexto>/<proyecto>/` y de `~/.dotfiles`, y le
  dice al usuario qué sigue en cada uno y qué está esperando algo de él.
- Le manda pedidos a la sesión de cada proyecto con `SendMessage`, en el
  formato de traspaso de `~/.dotfiles/docs/sesiones.md`; la dirección es el
  nombre que muestra `ListAgents`. Si la sesión del proyecto no figura, le pasa
  al usuario el pedido listo para pegar.

## Qué no hace

- No edita archivos de ningún proyecto ni corre comandos que los cambien
  (commits, instalaciones, builds): eso lo hace la sesión de cada proyecto. Las
  notas locales (`STATUS.local.md`, `BACKLOG.local.md`) sí las puede escribir,
  como cualquier sesión.
- No edita este archivo ni su `CLAUDE.md`: son symlinks a `~/.dotfiles`; los
  cambios a su rol se le piden a `dotfiles-harness`.
- No decide prioridades: propone un orden y el usuario elige.
