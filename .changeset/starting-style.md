---
'@bomb.sh/css': minor
---

Adds support for `@starting-style`, so elements can transition in when they are inserted or come back from `display: none`

```css
.toast {
	opacity: 1;
	transition: opacity 150ms;

	@starting-style {
		opacity: 0;
	}
}
```
