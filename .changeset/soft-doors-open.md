---
'@bomb.sh/css': minor
---

Adds support for `@starting-style`, so an element can transition in when it is added to the document or comes back from `display: none`

```css
.toast {
	opacity: 1;
	transition: opacity 150ms;

	@starting-style {
		opacity: 0;
	}
}
```
