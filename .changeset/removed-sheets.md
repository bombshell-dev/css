---
'@bomb.sh/css': patch
---

Fixes `addStyleSheet()`, `update()` and `computedStyle()` getting slower with every style sheet ever removed, and memory growing each time a style sheet is replaced, or removed and added again
