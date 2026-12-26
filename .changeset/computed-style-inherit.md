---
'@bomb.sh/css': minor
---

Adds an `inherit: false` option to `computedStyle()` that reads only the element's own values, leaving inherited properties it doesn't set `undefined` for a renderer that inherits them itself. Custom properties always resolve
