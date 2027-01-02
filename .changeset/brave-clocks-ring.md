---
'@bomb.sh/css': minor
---

Adds `takeAnimationEvents()`, which returns the CSS animation and transition events fired since the last call (`animationstart`, `animationiteration`, `animationend`, `animationcancel`, `transitionrun`, `transitionstart`, `transitionend` and `transitioncancel`), for a host to dispatch. Turn it on with `new StyleDocument({ animationEvents: true })`. Animations and transitions of an element that is out of the document at a `setTime` are now canceled, so they no longer keep `animating` true, and start over if it is inserted again
