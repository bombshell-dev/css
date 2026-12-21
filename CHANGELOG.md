# @bomb.sh/css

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
