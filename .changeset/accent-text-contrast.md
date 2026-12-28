---
'@bomb.sh/css': patch
---

Computes `AccentColorText` as black or white, whichever contrasts more, when the host sets `accentcolor` in `systemColors` but not `accentcolortext`. It follows the palette color `accentcolor` names, such as `-ansi-cyan`
