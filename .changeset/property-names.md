---
'@bomb.sh/css': patch
---

Exports `PROPERTY_NAMES`, every property the engine parses as a literal tuple, and its `PropertyName` union, so a host can build `element.style` accessors without copying the table
