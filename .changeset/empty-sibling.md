---
'@bomb.sh/css': patch
---

Fixes selectors such as `:empty + p` and `:empty p` not updating when a text change empties or fills an element
