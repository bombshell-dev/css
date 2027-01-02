# Host API

`@bomb.sh/css` exports one stateful document class, `StyleDocument`, along with `tokenize`, `parseStyleAttribute`, `serializeDeclarations`, `PROPERTY_NAMES`, `loadTree`, `serializeValue`, `SYSTEM_COLORS`, `Dirty`, `NodeType`, `State`, and typed error classes. A `StyleDocument` owns one WebAssembly engine instance and holds everything that instance styles: the tree, the style sheets, the environment, and the computed styles.

```ts
import { Dirty, StyleDocument } from '@bomb.sh/css';

const HTML = 'http://www.w3.org/1999/xhtml';
const doc = new StyleDocument({ environment: { width: 80, height: 24 } });
doc.addStyleSheet('p { display: block }', { origin: 'user-agent' });
doc.addStyleSheet('.card { color: red; padding: 1px 2px }');

// The tree is a TreeSink<number>: @bomb.sh/html's parser can build it, and so can DOM calls.
const html = doc.tree.createElement('html', HTML, []);
doc.tree.insert(0, html, null);
const card = doc.tree.createElement('div', HTML, [
	{ name: 'class', namespace: null, prefix: null, localName: 'class', value: 'card' },
]);
doc.tree.insert(html, card, null);

for (const node of doc.update()) {
	// Rebuild node's output from doc.packedStyle(node), then:
	doc.tree.clearDirty(node, Dirty.Build);
}
doc.computedStyle(card).getPropertyValue('color'); // 'red'
doc.querySelectorAll(0, '.card'); // [card]
```

## Reference

### `new StyleDocument(options?)`

Instantiates the engine (the WebAssembly module compiles once per process), seeds the tree store's name hash from `crypto.getRandomValues`, and starts with node `0` as an empty document. `options.environment` sets the starting environment.

### Style sheets

| Member | Does |
| --- | --- |
| `addStyleSheet(css, { origin? })` | Compiles a sheet and adds it after the others. `origin` is `'user-agent'`, `'user'`, or `'author'` (the default). Returns a `StyleSheet` handle. |
| `replaceStyleSheet(sheet, css)` | Recompiles a sheet in place with the same origin and cascade position. |
| `removeStyleSheet(sheet)` | Removes a sheet. Its handle cannot be used again. |

Sheets cascade in the order they were added, within CSS Cascade 5's origin and layer order. A handle that was removed, or created by another document, throws `StyleSheetError`. Compiling never fails on bad CSS. Invalid rules and declarations are dropped, per CSS Syntax.

**Inline styles are the `style` attribute.** `doc.tree.setAttribute(el, { localName: 'style', value })` sets them, and the cascade reads them as the last normal and `!important` author declarations.

### The tree

`doc.tree` is the tree store in WebAssembly memory:

- **`TreeSink<number>` writes**, compatible with `@bomb.sh/html`'s parser: `createRoot`, `createElement`, `createText`, `createComment`, `createDoctype`, `createProcessingInstruction`, `templateContents`, `insert`, `remove`, `moveChildren`, `appendText`, `addAttributes`, `setQuirksMode`.
- **`move(parent, child, ref)`** inserts like `insert`, but an element that is in the document never leaves it, as with DOM's `moveBefore()`: its CSS animations and transitions go on. Use it for keyed reorders. Where `moveBefore()` throws, because the element or the new parent is outside the document, it is `insert`.
- **DOM mutations**: `insert` moves an attached node, `setAttribute`, `removeAttribute`, `setData`, `setXml`, `setState` (user-action, form, media, autofill, and picture-in-picture state as `State` bits), `setValue` (form control value), and `release` (frees a detached subtree's ids for reuse).
- **Form validity**: `:valid` and `:invalid` read what the engine can compute from the tree (`required`, an e-mail type mismatch, `min` and `max` on number and range inputs, and the values passed to `setValue`). Any validity failure the host tracks in `ValidityState` (`customError`, `patternMismatch`, URL `typeMismatch`, `stepMismatch`, `tooShort`, `tooLong`, `badInput`) is reported with `State.ValidityFailed`. `:user-valid` and `:user-invalid` also check `State.UserInteracted`.
- **Dirty bits**: `dirty(node)`, `markDirty(node, bits)`, and `clearDirty(node, bits)`, with `Dirty.Style`, `Dirty.ChildStyle`, and `Dirty.Build`.
- **Reads**: `doc.tree.source` exposes a `TreeSource<number>` compatible with `@bomb.sh/html`'s serializer.

`loadTree(doc.tree, { source, root })` copies any `TreeSource` into the store. Nodes are numbers: `0` is the root, and `createRoot` resets the whole document. Tree writes that name a dead node or build a tree the store does not allow throw `StoreError`.

### Selectors

| Member | Like | `:scope` is |
| --- | --- | --- |
| `matches(element, selector)` | `Element.matches` | the element |
| `closest(element, selector)` | `Element.closest` (`null` for none) | the element |
| `querySelector(root, selector)` | `ParentNode.querySelector` (`null` for none) | `root`, or `:root` for a document or fragment |
| `querySelectorAll(root, selector)` | `ParentNode.querySelectorAll` | `root`, or `:root` for a document or fragment |

Queries read the store immediately with no `update()` first. A query never returns its root, and does not descend into template contents. A selector that does not parse, including the empty string, throws `SelectorError`. Each call compiles its selector and frees it afterwards.

### Environment

`doc.environment` returns the current `Environment`, and `doc.setEnvironment(changes)` merges changes into it.

| Field | Default | Read by |
| --- | --- | --- |
| `width`, `height` | `NaN` (unknown) | viewport media features, in CSS px |
| `resolution` | `1` | `resolution`, in dots per CSS px |
| `colorScheme` | `'light'` | `prefers-color-scheme`, and `light-dark()` (below) |
| `reducedMotion` | `'no-preference'` | `prefers-reduced-motion` |
| `contrast` | `'no-preference'` | `prefers-contrast` (`'more'`, `'less'`, `'custom'`) |
| `reducedTransparency` | `'no-preference'` | `prefers-reduced-transparency` |
| `reducedData` | `'no-preference'` | `prefers-reduced-data` |
| `forcedColors` | `'none'` | `forced-colors` (`'active'`) |
| `media` | `'screen'` | the media type (`'screen'` or `'print'`) |
| `inherited` | `[]` | inherited properties resolved into records (below) |
| `systemColors` | `{}` | host system colors (below) |

An environment change costs nothing until the next `update()`, which restyles only if a media query's result flipped, or if a system color that a style reads or the `colorScheme` that a `light-dark()` read changed. `doc.viewportDependent` reports whether any live sheet reads the viewport, as of the last update, so a host can skip scheduling a frame on resize.

**`inherited`** names the inherited properties whose inheritance the engine resolves into records. For those properties, each record holds the inherited value and a parent's change restyles its children. Every other inherited property is omitted from records so the renderer can inherit it directly (for example, `@bomb.sh/tty` inherits `color` itself). Passing a name that is not an inherited property throws `PropertyError`.

**`light-dark()`** computes to its first color in the light scheme and its second in the dark one. `color-scheme: light` or `dark` on the element or an ancestor picks the scheme. `light dark` and `normal`, the initial value, take `colorScheme`: browsers read `normal` as light, but a terminal's own colors already follow its scheme.

**`currentcolor`** inside `color-mix()` or a relative color resolves when a style is read, against the element's own or inherited `color`, also with `inherit: false`. `update()` reports the elements that use it when that color changes. The function stays unresolved while the color is one the engine doesn't know, such as an unset `canvastext`. On its own, `currentcolor` stays a keyword for the renderer.

**`AccentColor`** is the element's own or inherited `accent-color`, on its own or inside a color function, a gradient or a shadow. `AccentColorText` is black or white, whichever contrasts more with it. `update()` restyles the elements below a changed `accent-color`. With `accent-color: auto`, the initial value, both are the host's `systemColors`. If the host sets `accentcolor` but not `accentcolortext`, `AccentColorText` contrasts with that `accentcolor`; for a palette color the host hasn't set, it goes by xterm's default. In `accent-color` itself, `AccentColor` is the parent's `accent-color`. With `forcedColors: 'active'` they are always the host's. The engine resolves `accent-color` into records except in forced colors, whether or not `inherited` names it.

**`systemColors`** sets the system colors the host knows, by lowercase name, as `0xRRGGBB` numbers. `SYSTEM_COLORS` lists the 35 supported names: the 19 standard ones, then the terminal palette's `-ansi-black` to `-ansi-bright-white`. A terminal host can set `canvas` and `canvastext` from its OSC 11 and OSC 10 replies, and the palette from OSC 4's. Any of the 19 can also name a palette color:

```ts
doc.setEnvironment({ systemColors: { accentcolor: '-ansi-cyan', '-ansi-cyan': 0x12b5cb } });
```

A style that uses a set color computes to it, on its own or inside `color-mix()`, a gradient or a shadow, and restyles on the next `update()` after the color changes. That includes `canvas` and `canvastext`: a background of a set `canvas` paints that color, so leave the background out, or `transparent`, to let the terminal's own show through. A set color applies in both color schemes.

An unset color on its own stays a keyword. `canvas` and `canvastext` pack as `@bomb.sh/tty`'s symbolic default colors and an `-ansi-*` keyword as its symbolic palette color, so the terminal draws them in its own colors, and so does a system color that names an unset palette color. In a `color-mix()`, an unset palette color takes xterm's default value, and any other unset system color leaves the function unresolved. Transitions use the engine's light default, or xterm's for the palette.

Passing `systemColors` replaces the entire map, so `{}` clears all overrides. A name or value the engine can't take throws `SystemColorError`.

### Query containers

Size container queries need layout sizes from the host, just as media queries need the viewport:

- `doc.containers` lists the elements whose computed `container-type` makes them size query containers, in document order, as of the last `update()`. Inline boxes, `display: contents`, tables and their internal boxes cannot be size containers, so container query units skip them for the next ancestor or fall back to small viewport units.
- `doc.setContainerSize(element, { width, height })` reports a container's content box in CSS px.

Size queries and container query units (`cqw`, `cqh`, `cqi`, `cqb`, `cqmin`, `cqmax`) evaluate against the nearest eligible container's reported size. Before a container's first report its size is unknown, so size queries on it do not match and container units fall back to small viewport units. A report that changes a container's size marks the elements reading it for restyle on the next `update()`.

For an element that enters together with its container, report the size and call `update()` again before the next `setTime`. The element then still counts as new, as in a browser, so it starts no transition from the style it had without the size, and its `@starting-style` can use container queries and units.

### The lifecycle

`update()` brings every computed style up to date and returns every element carrying the `Build` bit in document order. That list contains the elements whose computed style changed plus their ancestor elements, because `Build` propagates to the root. The host clears `Build` on each element it rebuilds (`doc.tree.clearDirty(node, Dirty.Build)`). The root node carries `Build` too, but has no style of its own and is not listed. `update()` walks down `Build` ancestors, so clear an ancestor's bit only after or together with its descendants' bits.

Restyling is incremental. Tree writes mark `Style` on touched nodes and `ChildStyle` up to the root, and the cascade walks only `ChildStyle` branches. Attribute and state changes restyle only the subtree selectors reading them can reach. Sheet changes and media query flips restyle the whole document.

`computedStyle(element)` is like a synchronous `getComputedStyle`. It brings only the element and its ancestors up to date, unless a sheet, or a `style` attribute on an element styled so far, declares animations or transitions. Then, as in browsers, reading an element in the document brings the whole document up to date when something changed, because what starts or ends on every element depends on it. Any element a read restyles still receives `Build` for the next `update()`. The others that a whole-document read restyles are in the next `update()` even if the host clears their `Build`, or their ancestors', after the read.

`computedStyle(element, { inherit: false })` reads only the element's own record. An inherited property the element doesn't set (and that `environment.inherited` doesn't resolve into records) is `undefined`, and its `usedLength` is `NaN`, for a renderer that inherits it itself. Custom properties are always in the record, and so is `text-align-all` once any element uses `text-align: match-parent`. A plain `computedStyle` copies every ancestor's record, so after `update()` this form also reads a style at the same cost however deep the element is.

An element outside the document gets a style too. It has no CSS animations or transitions, and since nothing tracks its changes, each read computes its style and its ancestors' again. Removing an element from the document ends its CSS animations and transitions, as browsers do, even when it is back before the next `update()`; `insert` on an element that is already in the document removes it first. `move` keeps them.

### Animations and transitions

CSS animations (`animation-*` and `@keyframes`) and CSS transitions (`transition-*`) run inside the engine. The engine has no clock; the host supplies the time.

| Member | Does |
| --- | --- |
| `setTime(ms)` | Sets the document timeline's current time in ms (`NaN` is inactive) and steps animations: pending plays and pauses commit, finished animations settle, and affected elements are marked `Style`. Call once per frame before `update()`. |
| `time` | The time last passed to `setTime`, or `NaN` before the first call. |
| `animating` | Whether any animation or transition is running or pending as of the last `setTime`. After a script changes one, it stays `true` until the next `setTime`, which reports what came of it. |
| `takeAnimationEvents()` | Returns the events animations and transitions fired since the last call. See [Animation events](#animation-events). |

A frame is `setTime(now)`, then `update()`, then rebuilding what `update()` returned. Between two `setTime` calls, time stands still so repeated reads in one frame agree. Transitions start during `update()` or `computedStyle()` when a transitioned property changes at the current time. What counts is a change of the element's style without its own animations and transitions, so an animation of its own running or ending starts none, a script's included. While an animation animates a property, a transition of it goes on without showing: as in Chromium, the animation adds to the style without the transition, and an `!important` declaration beats it. Below an ancestor that animates, transitions go as in Chromium, which departs from CSS Transitions there: one of a property the ancestor itself animates starts when the child restyles on a frame the ancestor's animation progresses in, which is usually the first one the inherited value moves in, and runs to the value without the ancestor's effects, and one of a length in `em` starts anew on each frame as the font size changes. An element that is new to the document (inserted again included, but not moved with `move`), or comes back from `display: none` (its own or an ancestor's), has no style to transition from, so it transitions only from its `@starting-style`. That needs a time: call `setTime` before the `update()` that should run entrances, or the elements show their final style at once. While `animating` is `false`, the host does not need to keep calling `setTime`.

An element inside a `display: none` one has no animations or transitions: the ones it has are canceled when the ancestor is hidden, and its animations start over when the ancestor is shown. That happens in `update()`, so what is hidden and shown again before it, or moved into a hidden element and back, goes on. While an ancestor's `display` transitions to `none` (`transition-behavior: allow-discrete`), its descendants keep theirs until it ends.

#### Animation events

`takeAnimationEvents()` returns what the host needs to dispatch the DOM's `AnimationEvent` and `TransitionEvent`:

```ts
doc.setTime(now);
doc.update();
for (const event of doc.takeAnimationEvents()) {
	// { type: 'animationend', element: 4, animationName: 'fade', elapsedTime: 0.3 }
	// { type: 'transitionend', element: 7, propertyName: 'color', elapsedTime: 0.15 }
}
```

- `elapsedTime` is in seconds and leaves out the delay, as in the DOM.
- Events follow CSS Animations 2 and CSS Transitions 2. Each `setTime` compares every animation's phase with the one before, so a frame that passes over several iterations fires one `animationiteration`, and one that passes over the whole animation fires `animationstart` and `animationend`. A frame's events are in order of scheduled time, then composite order, as in Firefox. Chromium goes by composite order first.
- `animationcancel` and `transitioncancel` fire when a restyle cancels (in `update()` or `computedStyle()`), or at a `setTime` that comes before the restyle for an element that was removed. Those of one element are in composite order. Take events after `update()` to get them in the same frame. An element removed and inserted again fires its cancels, and then starts over; one moved with `tree.move` fires nothing, unless it lands in a parent that is not displayed.
- A new animation or transition begins at the `setTime` after the restyle that made it, and fires `animationstart` or `transitionrun` then. An animation canceled before that fires nothing, and a transition fires `transitionrun`, `transitionstart` unless it has a delay, and `transitioncancel`.
- Take events every frame. Frames between two calls count as one long frame, so their iterations merge into one `animationiteration`, and an animation that began and was canceled between them fires nothing. A host that never takes events pays nothing for them, and the first call reports the animations already running as started.
- A script's changes through [`doc.animations`](#web-animations) fire them too. `cancel` and removing the timeline fire a cancel, and removing the effect an end.
- Releasing an element drops its events, since its id may be reused.
- An event of a pseudo-element's animation has the element in `element`, and the pseudo-element in `pseudoElement`, as `'::before'`. The DOM's `pseudoElement` is an empty string for the element's own. Between an element's events and its children's, which come after, those of `::before` come first and those of `::after` last. A `::placeholder` animates but fires no events, as in browsers.

Pseudo-elements run their own animations and transitions, and `update()` reports their element. A pseudo-element's end, and start over later, when it goes away: when no rule gives it a style, its `display` computes to `none` by more than an animation of its own, a `::before` or `::after` computes to `content: none` or `normal`, or a `::placeholder` stops showing because the control has a value (`tree.setValue`) or no `placeholder` attribute.

### Web Animations

`doc.animations` is what a DOM needs for `Element.animate()`, `getAnimations()` and the `Animation` interface. It is the same model that runs CSS animations, without any DOM objects: the host owns the `Animation` and `KeyframeEffect` classes, and their promises and events.

```ts
const effect = doc.animations.createEffect(card, {
	keyframes: [{ properties: { opacity: '0' } }, { properties: { opacity: '1' } }],
	duration: 200,
	easing: 'ease-out',
	fill: 'forwards',
});
const fade = doc.animations.create(effect);
doc.animations.play(fade);

// Each frame:
doc.setTime(now);
doc.update();
for (const { animation, type } of doc.animations.takeChanges()) {
	// 'ready' and 'finish' resolve promises, 'cancel' rejects them, and all but 'ready' fire an event.
}
```

Animations and effects are numbers, in two separate series.

| Member | Like |
| --- | --- |
| `create(effect, { timeline? })` | `new Animation(effect, timeline)`: idle until `play` |
| `play`, `pause`, `finish`, `cancel`, `reverse`, `persist` | the `Animation` methods |
| `setCurrentTime(a, ms)`, `setStartTime(a, ms)`, `setPlaybackRate(a, rate)` | setting the `Animation` attributes |
| `getEffect(a)`, `setEffect(a, effect)`, `setTimeline(a, timeline)` | `Animation.effect` and `timeline` |
| `updatePlaybackRate(a, rate)` | `Animation.updatePlaybackRate` |
| `read(a)` | the other `Animation` attributes |
| `createEffect(element, { keyframes, pseudoElement?, ...timing })` | `new KeyframeEffect(element, keyframes, { pseudoElement, ...timing })` |
| `setElement(e, element)`, `setPseudoElement(e, pseudo)`, `setKeyframes(e, keyframes)`, `setTiming(e, timing)` | `KeyframeEffect.target` and `pseudoElement`, `setKeyframes` and `updateTiming`, with `composite` and `iterationComposite` in `timing` |
| `keyframes(e)` | `getKeyframes()` of a CSS animation or transition, with computed values. Colors are written as `computedStyle` writes them: names and `currentcolor` stay |
| `readEffect(e)` | `getTiming()`, `getComputedTiming()`, `target` and `pseudoElement` in one object |
| `list(element, { subtree? })` | `Element.getAnimations()`, and `Document.getAnimations()` for node `0` with `subtree`. Empty outside the document |
| `committedStyles(a)` | `Animation.commitStyles()`: returns the `Declaration`s to write to the `style` attribute. As in Chromium, running transitions aren't part of them. Throws for a pseudo-element's |
| `takeChanges()` | what settles `ready` and `finished`, and fires `finish`, `cancel` and `remove` |
| `release(a)`, `releaseEffect(e)` | the DOM object being garbage collected |

- **Effects** belong to one animation at a time. Giving one to another animation takes it from the first, which then has none. An effect keeps its keyframes and timing without an animation, and an animation without an effect is finished or idle.
- **Keyframes** are `{ properties, offset?, easing?, composite? }`, where `properties` maps CSS property names to text. The host turns the DOM's camel-case members and property-indexed form into it. Which of two overlapping properties wins is up to Web Animations, not their order.
- **Reading keyframes.** For a CSS animation, `keyframes` gives the `@keyframes` as browsers report them: merged by offset, easing and composite, with `var()` replaced and missing 0% and 100% values filled in. After `setKeyframes` they are the ones set, with shorthands expanded and invalid values dropped. A DOM returns shorthands from `getKeyframes()` as they were given, so the host keeps what scripts pass in.
- **Time** is the document's: `play` and `pause` take effect at the next `setTime`, and `doc.animating` covers these animations too. A call shows in the next `update()` or `computedStyle()`, also between frames.
- **Changes.** A DOM settles `finished` in a microtask, and not if the animation runs again by then. Call `takeChanges` in one to get the same: a `finish` that is undone before the call isn't reported. `Animation.finish()` settles at once, so call it right after `finish`. The finishes of one frame come in the DOM's event order, and `time` is what to sort them by among other events.
- **CSS animations and transitions** are in `list`, as of the last `update()`. What the host sets on one stays set, as CSS Animations 2 says: CSS no longer changes its play state after `play` or `pause`, its keyframes after `setKeyframes`, or the timing members given to `setTiming`. A `composite` lasts only until the animation's style changes, as in Chromium. After `setEffect`, CSS changes only its play state.
- **Lifetime.** A number from `create`, `list`, `createEffect` or `getEffect` is valid until it is released. Release it when the DOM object goes away, with a `FinalizationRegistry` for example. A released animation still runs to its end, and one that fills stays until a later one replaces it or its element is released. `list` and `getEffect` can return it again. One that is never released stays in memory.
- **Elements.** Releasing an element leaves its effects without one. Taking it out of the document cancels neither its script animations nor their effect.
- **Pseudo-elements.** With `pseudoElement`, an effect animates that pseudo-element of its element whenever there is one, and does nothing while there isn't. `list` has the animations of pseudo-elements with `subtree` only, and as in Chromium it leaves out a `::placeholder`'s. Those a script puts on one that isn't there, or on a `::placeholder`, are in the document's list alone.

The document's timeline is the only one.

### Computed styles

Computed styles are available in three forms:

- **As JavaScript values**: `computedStyle(element)` returns a `ComputedStyle` snapshot. `computedStyle(element, { pseudo: '::before' })` returns a pseudo-element's, or `undefined` when no rule gives it one, and `update()` reports the element when one of its pseudo-elements changes. `content: none` still gives a style, so check `content` before making a box. `get(property)` returns a `CssValue` and `getPropertyValue(property)` returns CSS text. A snapshot copies the records it reads so it remains valid after later document mutations. Omitted longhands resolve to their inherited value or initial value. Custom properties are read by their `--name`. Shorthands return `undefined` / `''`. `serializeValue(value)` converts a `CssValue` to CSS text.
- **As text decorations in effect**: `textDecorations` on a `ComputedStyle` lists the decorations the element's text draws, outermost decorating box first and the element's own last, each as `{ lines, style, color, thickness }` (CSS Text Decoration 4 §2.1). Decorations aren't inherited but propagate to in-flow descendants, except into atomic inlines (`inline-block` and the other `inline-*` boxes); an absolutely positioned or floated element draws only its own, and `display: contents` passes its parent's on. A `currentcolor` decoration color is the decorating box's color where an element sets one. The cascade resolves them into each record (the engine's own `-internal-applied-text-decorations`, whose declarations it ignores), so they read the same with `inherit: false`, and `update()` reports the descendants of a box whose decorations change.
- **As used lengths**: `usedLength(property, percentBasis)` on a `ComputedStyle` resolves a computed `<length-percentage>` to px against `percentBasis`. Math functions (`calc()`, `min()`, `max()`, `clamp()`, `round()`, and the rest) evaluate and clamp to the longhand's valid range, so negative padding clamps to `0`. Font-relative, viewport, and container units are already in px. The result is `NaN` when the basis is not enough (`auto` and other keywords, percentages when `percentBasis` is `NaN`, non-length properties, or unknown properties).
- **As packed `@bomb.sh/tty` bytes**: `packedStyle(element)` returns the bytes that follow the element id in `@bomb.sh/tty`'s `OP_OPEN_ELEMENT` op (the property mask followed by the color, layout, background, and border groups).

### `tokenize(css)`

`tokenize(css)` tokenizes a CSS string per CSS Syntax Level 3 and returns an array of `Token` objects with UTF-16 `start` and `end` offsets. Comments and EOF are not emitted as tokens.

### `parseStyleAttribute(css)`

`parseStyleAttribute(css)` parses the text of a `style` attribute without a document and returns an array of `Declaration` objects. It is the parser the cascade uses for the `style` attribute, so both accept the same declarations.

```ts
import { parseStyleAttribute, serializeValue } from '@bomb.sh/css';

for (const { property, value, important } of parseStyleAttribute('gap: 1px; color: red !important')) {
	console.log(property, serializeValue(value), important);
}
// row-gap 1px false
// column-gap 1px false
// color red true
```

- `property` is a longhand, a custom property, or `all`. Shorthands are expanded, and a longhand the shorthand leaves out has its initial value.
- `value` is a `CssValue` as declared, not computed: `2em` stays `2em`.
- `important` is whether the declaration is `!important`.
- `shorthand` is set only when a shorthand's value holds `var()`. Its longhands can't be told apart until `var()` is substituted, so each one's `value` is the whole shorthand's text.

Invalid declarations, unknown properties, nested rules, and at-rules are dropped. Each property appears once, in the place of the declaration that won: the last `!important` one, or the last one if none is important.

### `serializeDeclarations(declarations)`

`serializeDeclarations(declarations)` turns what `parseStyleAttribute` returns back into CSS text, as a browser's `style.cssText` does: longhands are folded into the shorthands that can express them.

```ts
serializeDeclarations(parseStyleAttribute('padding: 1px; padding-top: 2px')); // 'padding: 2px 1px 1px;'
serializeDeclarations(parseStyleAttribute('color: #f00; gap: 3px')); // 'color: rgb(255, 0, 0); gap: 3px;'
```

The text is normalized, not the original. It sets the same styles, with two choices where browsers differ or lose information:

- Declarations keep their order. Some browsers move `!important` ones last.
- When a longhand overrides part of a shorthand that holds `var()`, as in `gap: var(--x); row-gap: 1px`, the shorthand is kept. Browsers write its other longhands with no value.


### `PROPERTY_NAMES`

`PROPERTY_NAMES` lists every property the engine parses, longhands and shorthands, in code point order, as a literal tuple. `PropertyName` is the union of its names. It leaves out custom properties and the engine's `-internal-` properties. A host can use it to build the property accessors of `element.style`, as `CSSStyleDeclaration` has one for each property a browser supports.

```ts
import { PROPERTY_NAMES, type PropertyName } from '@bomb.sh/css';

PROPERTY_NAMES.includes('padding-inline-start'); // true
const name: PropertyName = 'accent-color';
```

### Errors

Each failure mode throws its own error class so callers can distinguish them with `instanceof`:

| Error | Cause |
| --- | --- |
| `InputSizeError` | The engine's memory cannot hold a sheet, selector, or string (`bytes` holds the requested size). |
| `ResourceError` | WebAssembly memory ran out while compiling or computing. |
| `StoreError` | A tree call named a dead node or built a tree the store does not allow, or style was read from a non-element (`status` holds the engine status code). |
| `SelectorError` | A selector failed to parse (`selector` holds its text). |
| `StyleSheetError` | A removed or foreign `StyleSheet` handle was passed. |
| `PropertyError` | An unknown or non-inherited property name was passed in `environment.inherited` (`property` holds its name). |
| `SystemColorError` | An invalid name or value was passed in `environment.systemColors` (`color` holds its name). |
| `AnimationError` | An animation call can't be done: `reason` is `value` for an invalid argument, `state` where the DOM throws an `InvalidStateError`, and `released` for an animation that was released. |
| `RecordError` | The decoder encountered an unknown internal value record kind. |
