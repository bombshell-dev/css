---
'@bomb.sh/css': minor
---

Runs animations and transitions on `::before`, `::after`, `::placeholder`, `::checkmark` and `::picker-icon`, `@starting-style` included

```css
.spinner::before {
	content: '◐';
	animation: spin 400ms infinite;
}
```

`takeAnimationEvents()` names the pseudo-element in `pseudoElement`. In `StyleDocument.animations`, `createEffect` takes a `pseudoElement`, `setPseudoElement` changes it, `readEffect` gives it, and `list` has the animations of pseudo-elements with `subtree`. A transition of an inherited property now starts in the same frame as the parent's when both elements restyle together, as in Chrome.
