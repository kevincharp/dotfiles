// En .tsx aunque no dibuje: opencode solo resuelve `solid-js` en los archivos que compila con Solid.
import type { Context } from "@opencode/plugin/tui/context"
import { createSignal, onCleanup } from "solid-js"

// Emojis de una columna que se dibujan en dos: ☁️ (con U+FE0F) y 🛠 (del plano de emojis, sin ella).
// Quedan afuera los que ya son anchos (✅) y los símbolos que se dibujan angostos (▶, ✳).
const OVERFLOWING = /(?!\p{Emoji_Presentation})\p{Extended_Pictographic}(?:\uFE0F(?!\u200D)|(?<=[\u{1F000}-\u{1FAFF}])(?![\uFE0E\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]))/gu

// VTE (Ptyxis, GNOME Terminal) avanza una sola columna con esos emojis y su dibujo pisa lo que sigue.
// OpenTUI lo sabe (`widthMethod` "wcwidth") y mide igual: ahí llevan un espacio más. Con las que avanzan
// dos (kitty, Ghostty, tmux) no cambia nada. Se llama dentro de un componente.
export function createEmojiFit(context: Context) {
  const isNarrow = () => context.renderer.widthMethod === "wcwidth"
  const [narrow, setNarrow] = createSignal(isNarrow())
  // La terminal contesta sus capacidades después de arrancar.
  const update = () => setNarrow(isNarrow())
  context.renderer.on("capabilities", update)
  onCleanup(() => context.renderer.off("capabilities", update))
  return (text: string) => (narrow() ? text.replace(OVERFLOWING, "$& ") : text)
}
