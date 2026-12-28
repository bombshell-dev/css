---
'@bomb.sh/css': minor
---

Sets the terminal palette through `systemColors`, and computes system colors to the colors the host set. `systemColors` takes the 16 `-ansi-*` names, and another system color can name one of them (`accentcolor: '-ansi-cyan'`). A bare `AccentColor`, `CanvasText` or `-ansi-cyan` computes to its set color instead of its keyword, and `color-mix()` takes `-ansi-*` colors, with xterm's defaults for the ones that aren't set.
