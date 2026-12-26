# @bomb.sh/css

## 0.3.0

### Minor Changes

- 9857843: Adds an `inherit: false` option to `computedStyle()` that reads only the element's own values, leaving inherited properties it doesn't set `undefined` for a renderer that inherits them itself. Custom properties always resolve

### Patch Changes

- a5bfdfd: Fixes `option:checked` keeping its old match when `disabled`, `multiple` or `size` changes on the option, its `optgroup` or its `select`
- a5bfdfd: Fixes `:checked` in a disabled `select` without a `selected` option: it now matches the first option that is not disabled itself.
- 9857843: Fixes `computedStyle()` returning a stale style for an element outside the document. Such an element no longer runs CSS animations and transitions
- a5bfdfd: Fixes selectors such as `:empty + p` and `:empty p` not updating when a text change empties or fills an element
- 07ef210: Refactors how the engine is built from source, with no change to the published package
- 1f1e36f: Fixes a finished animation when its `animation-delay` or `animation-duration` grows: it stays finished if it still ends in the past and resumes if it doesn't, instead of replaying or freezing
- a5bfdfd: Improves updates in documents with form pseudo-classes such as `:disabled` and `:checked`: a change to text or elements outside form controls no longer restyles every element.
- 1f1e36f: Fixes `var()` in `@keyframes`, which was ignored: it now resolves against the animated element, in shorthands too
- 1f1e36f: Fixes memory growing with every animated or transitioning element that is removed
- 279b312: Fixes `addStyleSheet()`, `update()` and `computedStyle()` getting slower with every style sheet ever removed, and memory growing each time a style sheet is replaced, or removed and added again
- 1f1e36f: Fixes new elements not animating, or transitioning from another element's style, when they reuse the id of a released one
- 41c01bc: Improves the speed of first renders and full restyles when many elements have the same style, such as the cells of a table

## 0.2.0

### Minor Changes

- 183a58a: Adds `serializeDeclarations()`, which turns the output of `parseStyleAttribute()` back into CSS text. Longhands are folded into shorthands, as in a browser's `style.cssText`.
  
  ```ts
  serializeDeclarations(parseStyleAttribute('padding: 1px; padding-top: 2px')); // 'padding: 2px 1px 1px;'
  ```
- da7729b: Adds `parseStyleAttribute()`, which parses the text of a `style` attribute into typed declarations without a `StyleDocument`. Shorthands are expanded to longhands and invalid declarations are dropped.
  
  ```ts
  parseStyleAttribute('padding-top: 2px; color: red !important');
  ```

### Patch Changes

- 34cf86c: Fixes `inset-block-start`, `inset-block-end`, `inset-inline-start` and `inset-inline-end` rejecting `anchor()` and `anchor-size()`
- 4ed2af8: Fixes `inset-right`, `inset-bottom` and `inset-left` setting `top` instead of their own side
- 66a146d: Fixes `@import` blocks being applied when nested in `@media`, `@supports` or `@layer`, or placed after `@keyframes` or a false `@supports`
- dda0860: Fixes `serializeDeclarations()` losing styles for unclosed brackets, such as `width: var(--x`, and for `rgb()` colors with a `none` channel
- 183a58a: Fixes `serializeValue()` and `getPropertyValue()` returning invalid CSS for identifiers and strings that need escapes

## 0.1.0

### Minor Changes

- 30ccf33: Initial release
