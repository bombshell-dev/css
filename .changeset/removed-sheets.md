---
'@bomb.sh/css': patch
---

Fixes `addStyleSheet()`, `update()` and `computedStyle()` getting slower with every style sheet ever removed, and removed or replaced sheets holding on to memory
