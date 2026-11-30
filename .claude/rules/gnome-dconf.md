---
paths:
  - "gnome/**"
  - "terminal/**"
---

# dconf NO es archivo (Ptyxis / GNOME)

Ptyxis y GNOME guardan su config en la base de datos `dconf`, no en archivos, así
que **no se symlinkean**. Se sincronizan con helpers definidos en `bashrc`:

- `ptyxis-save` / `gnome-save`: sistema → repo (volcar al `.dconf` versionado).
- `ptyxis-load` / `gnome-load`: repo → sistema.

Tras cambiar atajos/tema por la GUI, hay que correr el `*-save` para versionarlo.
Editar el `.dconf` a mano no aplica nada hasta hacer `*-load`.

**Ptyxis siempre con `--new-window`** (atajo `custom0` en
`gnome/media-keys.dconf`, y el override del `.desktop` sin `DBusActivatable`):
sin eso, la activación D-Bus reutiliza una ventana en otro escritorio y GNOME
no cambia de workspace — parece que el atajo no hace nada. Por qué:
[`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#ptyxis-por-qué---new-window-es-obligatorio).

**Abrir una carpeta en pestaña:** el "Abrir en terminal" de Nautilus usa el
mismo `.desktop` y abre ventana nueva. Para sumar una pestaña a la terminal
abierta está el script `gnome/nautilus-scripts/Abrir en pestaña` (clic derecho
→ Scripts, o `Ctrl+Shift+.` vía `gnome/nautilus-scripts-accels`, escrito `<Control>colon`
porque en el teclado latam Shift+. es «:» y GTK compara la tecla resultante). En Nautilus 51 el
submenú Scripts sale solo con algo seleccionado, no en el fondo de la carpeta. Usa `ptyxis --tab`: si
la terminal está en otro escritorio, la pestaña aparece allá. Tras cambiar los
atajos, `nautilus -q`.

**`Super+E` abre Archivos con `nautilus --new-window`** (`custom5`; la clave `home`
quedó vacía para no pisarlo): Nautilus es de instancia única y, sin eso, reutiliza
su ventana de otro escritorio.

**Cumpleaños de los contactos de Google en Calendario:** GNOME crea la libreta
de cada cuenta en línea sin la marca `[Contacts Backend] IncludeMe=true` (vive
en `~/.cache/evolution/sources/<cuenta>/<hash>.source`, nombre distinto por
cuenta), y sin ella el calendario "Cumpleaños y aniversarios" queda vacío.
`gnome/birthdays-calendar.sh` la agrega y reinicia los servicios de
evolution-data-server; lo corre el bootstrap. Tras conectar una cuenta nueva,
correrlo a mano.
