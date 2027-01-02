---
'@bomb.sh/css': patch
---

Fixes transitions and animations that skipped, restarted, or ran when they shouldn't: `currentcolor` interpolates, an ending animation starts no transition, an element transitions properly while its parent's inherited values change, the last of several keyframes at one offset wins, `transition-property` takes logical names, and removed or `display: none` elements drop their transitions. `display` and `content-visibility` only transition with `allow-discrete`
