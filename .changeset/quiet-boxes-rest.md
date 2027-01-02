---
'@bomb.sh/css': patch
---

Fixes animations and transitions that kept running inside a `display: none` element. Hiding an element now cancels those of its descendants, so they no longer keep `animating` true, and showing it starts their animations over

In a document that declares animations or transitions, `computedStyle()` and `packedStyle()` now bring the whole document up to date when something changed since the last read or update, as in browsers
