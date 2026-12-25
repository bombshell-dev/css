---
'@bomb.sh/css': patch
---

Fixes transitions running on elements that are not rendered, or that were just moved or shown. Moving an element with `tree.insert()` now also restarts its CSS animations, as in a browser.
