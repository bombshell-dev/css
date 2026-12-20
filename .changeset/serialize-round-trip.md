---
'@bomb.sh/css': patch
---
Fixes `serializeDeclarations()` losing styles for unclosed brackets, such as `width: var(--x`, and for `rgb()` colors with a `none` channel
