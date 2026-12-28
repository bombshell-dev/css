---
'@bomb.sh/css': minor
---

Resolves `AccentColor` to the element's own or inherited `accent-color`, and `AccentColorText` to black or white, whichever contrasts more with it. With `accent-color: auto` or forced colors, both are still the colors set through `systemColors`. An inherited `accent-color` is now part of each element's own style, so `computedStyle(element, { inherit: false })` returns it
