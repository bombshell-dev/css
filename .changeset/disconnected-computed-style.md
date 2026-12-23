---
'@bomb.sh/css': patch
---

Fixes `computedStyle()` returning a stale style for an element outside the document. Such an element no longer runs CSS animations and transitions
