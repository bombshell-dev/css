---
'@bomb.sh/css': patch
---

Fixes animations and transitions that kept running inside a `display: none` element. Hiding an element now cancels those of its descendants, so they no longer keep `animating` true, and showing it starts their animations over
