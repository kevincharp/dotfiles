---
paths:
  - "bootstrap.sh"
  - "uninstall.sh"
---

# Chrome duplicado en "Aplicaciones predeterminadas → Web"

`bootstrap.sh` (paso 5) genera un override local de `com.google.Chrome.desktop`
en `~/.local/share/applications/` con `Hidden=true` (GIO lo trata como
borrado) y sin los `x-scheme-handler/http|https|google-chrome` del `MimeType`;
`NoDisplay` no alcanza. Lo mismo hace con `google-maps-geo-handler.desktop`
(duplica a Mapas en "Abrir con"). Se regeneran en cada bootstrap;
`uninstall.sh` los borra. Tras
reaplicar, reabrir Ajustes (el panel cachea la lista). Detalle:
[`docs/notas-tecnicas.md`](../../docs/notas-tecnicas.md#chrome-duplicado-en-aplicaciones-predeterminadas--web).
