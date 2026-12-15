<!-- Guía que se lee por puntero desde global/AGENTS.md: rige para cualquier agente. -->
# Proyectos nuevos

- Crearlos bajo la **carpeta de contexto** que corresponda en `~/repositorios/`
  (la carpeta define qué identidad git aplica). Si el contexto no se deduce del
  pedido, preguntar antes de crear nada.
- **Stack:** primero una entrevista corta (quién lo usa, dónde se publica, si
  guarda datos, si hay login y de quién); el stack sale de
  `~/.dotfiles/docs/stacks.md` y, si no encaja, se proponen dos opciones con su
  motivo. Nada que el usuario no conozca entra sin explicárselo antes. Antes de
  diseñar, la entrevista de contenido y de 3 a 5 sitios de referencia
  (`~/.dotfiles/docs/playbook-desarrollo.md`).
- Inicializar con **`ginit <perfil>`** — nunca `git init` pelado: aplica la
  identidad del vault y deja un `.gitignore` base (plantilla
  `git/gitignore-proyecto` de los dotfiles), un `AGENTS.md`, un `CLAUDE.md`
  de una línea que lo importa (`@AGENTS.md`) y un `REVIEW.md`
  (criterios de revisión que leen `/code-review` y el agente `reviewer`; se
  completan los `<…>` con lo propio del proyecto y se commitea). Un proyecto
  ya creado se pone al día con `/alinear-proyecto`. Cuando el
  proyecto ya tiene historial, las reglas propias se rehacen a partir de sus
  bugs reales, no de una lista genérica. El agente `reviewer` lo aplica en
  cuanto está en el árbol; `/code-review` local recién cuando está mergeado,
  porque lo lee de la rama por defecto de `origin` (último fetch). Mientras el
  proyecto no tiene remoto, solo lo aplica el `reviewer`. Al clonar: `gclone <url> [dir]`
  (deduce el perfil; `-p <perfil>` lo fuerza).
  Si el shell no tiene esas funciones, los perfiles están en
  `~/.config/git-identities.sh` (o `.ps1`) para aplicar con
  `git config --local`.
- **Primer push:** el proyecto vive en local hasta el MVP y se publica con el
  historial aplanado en un solo commit, cuando cumple la lista de "Antes del
  primer push" de `~/.dotfiles/docs/playbook-desarrollo.md`. El respaldo lo
  hace el usuario a mano (`backup-repos` en Windows): no va en el informe
  final.
- Los remotes se dan de alta con el **host alias SSH** del perfil
  (`gremote <alias> <namespace/repo>`), nunca `github.com`/`gitlab.com`
  pelados (no enganchan la clave correcta).
- Completar el `.gitignore` con lo específico del stack y crear un README
  mínimo (qué es, cómo correr, cómo probar): corto y concreto, sin emojis ni
  listas de "características" infladas.
- Si el proyecto tiene lógica, llevar **tests y un workflow de CI** que los corra
  desde el primer commit; no darlo por terminado si fallan. El CI parte de la
  plantilla de dotfiles: `~/.dotfiles/git/ci-github.yml` o `ci-gitlab.yml`. Una
  landing sin lógica propia no lleva pruebas, solo el trabajo de secretos
  (`~/.dotfiles/docs/stacks.md`).
- Con interfaz o API, definir también **cómo la prueba un agente como usuario**
  (paso 8 de "Arrancar un proyecto" del playbook) y anotarlo en "Probar como
  usuario" del `AGENTS.md`.
