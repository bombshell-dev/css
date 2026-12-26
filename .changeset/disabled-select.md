---
'@bomb.sh/css': patch
---

Fixes `:checked` in a disabled `select` without a `selected` option: it now matches the first option that is not disabled itself.
