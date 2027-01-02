# @bomb.sh/css

## 0.5.0

### Minor Changes

- dc7c36f: Adds `takeAnimationEvents()`, which returns the CSS animation and transition events fired since the last call (`animationstart`, `animationiteration`, `animationend`, `animationcancel`, `transitionrun`, `transitionstart`, `transitionend` and `transitioncancel`), for a host to dispatch
- 5cf2b1e: Adds `StyleDocument.animations`, for a DOM to build `Element.animate()`, `getAnimations()`, `Animation` and `KeyframeEffect` on. It creates effects and animations, plays, pauses, seeks, reverses and cancels them, and lists them along with CSS's, whose keyframes and timing it reads as browsers report them. `takeChanges()` reports what settles an animation's promises and fires its events. A CSS animation is now canceled when its `@keyframes` is removed, and shows when a transition of the same property is already running
- 14fec07: Adds support for `@starting-style`, so an element can transition in when it is added to the document or comes back from `display: none`
  
  ```css
  .toast {
  	opacity: 1;
  	transition: opacity 150ms;
  
  	@starting-style {
  		opacity: 0;
  	}
  }
  ```

### Patch Changes

- 9db4b07: Fixes transitions and animations that skipped, restarted, or ran when they shouldn't: `currentcolor` interpolates, an ending animation starts no transition, an element below one that animates transitions as in Chromium, the last of several keyframes at one offset wins, `transition-property` takes logical names, and removed or `display: none` elements drop their transitions. `display` and `content-visibility` only transition with `allow-discrete`
- d72e6f9: Fixes animations and transitions that kept running inside a `display: none` element. Hiding an element now cancels those of its descendants, so they no longer keep `animating` true, and showing it starts their animations over
  
  In a document that declares animations or transitions, `computedStyle()` and `packedStyle()` now bring the whole document up to date when something changed since the last read or update, as in browsers
- 9db4b07: Adds `doc.tree.move(parent, child, ref)`, which moves an element within the document and keeps its animations and transitions, like `moveBefore()`. Removing and inserting one ends them, like browsers do

## 0.4.3

### Patch Changes

- b456ada: Exports `PROPERTY_NAMES`, every property the engine parses as a literal tuple, and its `PropertyName` union, so a host can build `element.style` accessors without copying the table

## 0.4.2

### Patch Changes

- 892587b: Adds `ComputedStyle.textDecorations`: the text decorations an element's text draws, propagated from its decorating ancestors as CSS Text Decoration 4 §2.1 says, outermost first. Each is `{ lines, style, color, thickness }`, with `currentcolor` taken as the decorating box's color where an element sets one. The cascade resolves them into each element's own style, so a renderer can read them with `inherit: false` at no cost per ancestor

## 0.4.1

### Patch Changes

- a3e1df3: Resolves `AccentColor` to the element's own or inherited `accent-color`, and `AccentColorText` to black or white, whichever contrasts more with it. With `accent-color: auto` or forced colors, both are still the colors set through `systemColors`. An inherited `accent-color` is now part of each element's own style, so `computedStyle(element, { inherit: false })` returns it
- 0587b6c: Computes `AccentColorText` as black or white, whichever contrasts more, when the host sets `accentcolor` in `systemColors` but not `accentcolortext`. It follows the palette color `accentcolor` names, such as `-ansi-cyan`

## 0.4.0

### Minor Changes

- 1f4dce0: Adds `attr()`: `attr(name)` gives an attribute's value as a string, and `attr(name unit, fallback)` as a number with a unit, such as `width: attr(size ch, 20ch)`
- ff4ec9d: Adds the `field-sizing` and `-webkit-text-security` properties, for sizing form controls to their content and masking passwords
- 4346420: Resolves `currentcolor` inside `color-mix()` and relative colors when a style is read, by `computedStyle()` and `packedStyle()`. `update()` now reports the elements that use it this way when the color they inherit changes
- 3a14b34: Computes `light-dark()` to one of its two colors instead of leaving it for the host to resolve. An element's `color-scheme` picks the color, and `environment.colorScheme` does when that is `normal` or allows both schemes
- 26c04db: Sets the terminal palette through `systemColors`, and computes system colors to the colors the host set. `systemColors` takes the 16 `-ansi-*` names, and another system color can name one of them (`accentcolor: '-ansi-cyan'`). A bare `AccentColor`, `CanvasText` or `-ansi-cyan` computes to its set color instead of its keyword, and `color-mix()` takes `-ansi-*` colors, with xterm's defaults for the ones that aren't set.
- 9b58990: Adds styles for the `::before`, `::after`, `::placeholder`, `::checkmark`, `::picker-icon` and `::-webkit-resizer` pseudo-elements. `computedStyle(element, { pseudo: '::before' })` returns one's style, including its `content`, and `update()` reports an element when one of its pseudo-elements changes
- 9bd1638: Adds relative colors, such as `rgb(from var(--accent) r g b / 50%)`, for `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()` and `oklch()`. One made from a system color the host hasn't set computes to a `color-function` value with an `origin`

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
