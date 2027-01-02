---
'@bomb.sh/css': minor
---

Adds `StyleDocument.animations`, for a DOM to build `Element.animate()`, `getAnimations()`, `Animation` and `KeyframeEffect` on. It creates effects and animations, plays, pauses, seeks, reverses and cancels them, and lists them along with CSS's, whose keyframes and timing it reads as browsers report them. `takeChanges()` reports what settles an animation's promises and fires its events. A CSS animation is now canceled when its `@keyframes` is removed, and shows when a transition of the same property is already running
