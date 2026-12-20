---
'@bomb.sh/css': patch
---
Fixes `@import` blocks being applied when nested in `@media`, `@supports` or `@layer`, or placed after `@keyframes` or a false `@supports`
