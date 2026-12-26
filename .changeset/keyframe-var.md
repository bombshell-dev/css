---
'@bomb.sh/css': patch
---

Fixes `var()` in `@keyframes`, which was ignored: it now resolves against the animated element, in shorthands too
