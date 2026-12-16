# Host API

`@bomb.sh/css` exports one stateful object, `StyleDocument`, plus `tokenize`. A `StyleDocument` owns one engine
instance and holds everything that instance styles: the tree, the style sheets, the environment and the computed
styles. This page is the reference and the reasons for the shape. The engine side is `engine/main.zena`.

```ts
import { Dirty, StyleDocument } from '@bomb.sh/css';

const doc = new StyleDocument({ environment: { width: 80, height: 24 } });
doc.addStyleSheet('p { display: block }', { origin: 'user-agent' });
doc.addStyleSheet('.card { color: red; padding: 1px 2px }');

// The tree is a TreeSink<number>: @bomb.sh/html's parser can build it, and so can DOM calls.
const html = doc.tree.createElement('html', 'http://www.w3.org/1999/xhtml', []);
doc.tree.insert(0, html, null);
const card = doc.tree.createElement('div', 'http://www.w3.org/1999/xhtml', [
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

Instantiates the engine (the module compiles once per process), seeds the tree store's name hash from
`crypto.getRandomValues`, and starts with node 0 as an empty document. `options.environment` sets the starting
environment.

### Style sheets

| Member | Does |
| --- | --- |
| `addStyleSheet(css, { origin? })` | Compiles a sheet and adds it after the others. `origin` is `'user-agent'`, `'user'` or `'author'` (the default). Returns a `StyleSheet` handle. |
| `replaceStyleSheet(sheet, css)` | Recompiles a sheet in place: same origin, same place in the cascade. |
| `removeStyleSheet(sheet)` | Removes a sheet. The handle is dead afterwards. |

Sheets cascade in the order they were added, within CSS Cascade 5's origin and layer order. A handle that was removed,
or that another document made, throws `StyleSheetError`. Compiling never fails on bad CSS: invalid rules and
declarations are dropped, as CSS Syntax says.

**Inline styles are the `style` attribute.** `doc.tree.setAttribute(el, { localName: 'style', value })` sets them, and
the cascade reads them as the last normal and `!important` author declarations. There is no separate inline-style
call, because a DOM's `style` attribute and its `element.style` are the same state.

### The tree

`doc.tree` is the tree store (`docs/tree-source.md`):

- `@bomb.sh/html`'s `TreeSink<number>`: `createRoot`, `createElement`, `createText`, `createComment`,
  `createDoctype`, `createProcessingInstruction`, `templateContents`, `insert`, `remove`, `moveChildren`,
  `appendText`, `addAttributes`, `setQuirksMode`.
- the DOM's mutations: `insert` moves an attached node, `setAttribute`, `removeAttribute`, `setData`, `setState`
  (user-action, form, media, autofill and picture-in-picture state as `State` bits) and `release` (frees a detached
  subtree's ids).
- Form validity. `:valid` and `:invalid` read what the engine can compute from the tree (`required`, an e-mail
  type mismatch, `min` and `max` on number and range inputs, and the values the host gave with `setValue`).
  A validity failure it can't compute, which the host sees in `ValidityState`, is `State.ValidityFailed`:
  `customError` (`setCustomValidity`), `patternMismatch`, a URL `typeMismatch`, `stepMismatch`, `tooShort` and
  `tooLong` (only after the user edited the value), `badInput`. The host sets the bit on each control that has one
  and clears it when none is left; the engine counts it as invalid wherever the control is a candidate for
  constraint validation, so forms and fieldsets holding it are `:invalid` too. `:user-valid` and `:user-invalid`
  additionally need `State.UserInteracted`, which the host sets when HTML's user-interacted flag is set (the user
  edited the control and it lost focus, the user checked or unchecked it, or a submission attempt validated the
  form) and clears when the form resets.
- Shadow trees and custom states, which the engine that ships doesn't have: these four calls throw a `StoreError` on it.
- `setCustomStates(el, states)`: a custom element's CustomStateSet, which `:state()` reads. A state holding NUL is
  left out.
- `setSlotAssignment(root, 'named' | 'manual')` and `assignSlot(node, slot | null)`: a shadow root's slot assignment
  mode and, in manual mode, the slot a host child is assigned to (`attachShadow({ slotAssignment })` and
  `HTMLSlotElement.assign()`).
- the dirty bits of ui's rendering RFC: `dirty(node)`, `markDirty(node, bits)` and `clearDirty(node, bits)`, with
  `Dirty.Style`, `Dirty.ChildStyle` and `Dirty.Build`.
- `doc.tree.source`, a `TreeSource<number>` that html's serializer reads.

`loadTree(doc.tree, { source, root })` copies any `TreeSource` in, such as html's plain tree. Nodes are numbers: 0 is
the root, and `createRoot` resets the whole document. Tree writes that name a dead node or build a tree the store
doesn't allow throw `StoreError`.

### Selectors

| Member | Like | `:scope` is |
| --- | --- | --- |
| `matches(element, selector)` | `Element.matches` | the element |
| `closest(element, selector)` | `Element.closest` (null for none) | the element |
| `querySelector(root, selector)` | `ParentNode.querySelector` (null for none) | `root`, or `:root` for a document or fragment |
| `querySelectorAll(root, selector)` | `ParentNode.querySelectorAll` | `root`, or `:root` for a document or fragment |

Queries read the store as it is, with no `update()` first. A query never returns its root, and doesn't descend into
template contents. A selector that doesn't parse, the empty string included, throws `SelectorError`. Each call
compiles its selector and frees it, so queries leave nothing behind in the engine.

**Replacing css-select in ui.** ui's `css-select.ts` turns into these calls:

- `querySelector(root, { selector, scope })` becomes `doc.querySelector(id, selector)`. ui passes the document element
  as the scope for a document, and the engine treats a document root's `:scope` as `:root`, so the results are the
  same.
- `element.matches(selector)` becomes `doc.matches(id, selector)`.
- the `:focus`, `:focus-visible` and `:focus-within` pseudos become state bits. When focus moves, ui calls
  `doc.tree.setState(el, State.Focus | State.FocusVisible)`, and sets `State.FocusWithin` on the focused element and
  its ancestors. The store derives nothing from focus.
- css-select's errors become `SelectorError`, which ui wraps as a `SyntaxError` `DOMException`.

`test/api-selectors.test.ts` runs these cases.

### Environment

`doc.environment` is the current `Environment`, and `doc.setEnvironment(changes)` merges changes into it.

| Field | Default | Read by |
| --- | --- | --- |
| `width`, `height` | `NaN` (unknown) | viewport media features, in CSS px |
| `resolution` | `1` | `resolution`, in dots per CSS px |
| `colorScheme` | `'light'` | `prefers-color-scheme` |
| `reducedMotion` | `'no-preference'` | `prefers-reduced-motion` |
| `contrast` | `'no-preference'` | `prefers-contrast` (`'more'`, `'less'`, `'custom'`) |
| `reducedTransparency` | `'no-preference'` | `prefers-reduced-transparency` |
| `reducedData` | `'no-preference'` | `prefers-reduced-data` |
| `forcedColors` | `'none'` | `forced-colors` (`'active'`) |
| `media` | `'screen'` | the media type (`'screen'` or `'print'`) |
| `inherited` | `[]` | inheritance (below) |
| `systemColors` | `{}` | system colors (below) |

An environment change costs nothing until the next `update()`, which restyles only if some media query's result
flipped. `doc.viewportDependent` says whether any live sheet reads the viewport, as of the last update, so a host can
skip scheduling a frame on resize.

**`inherited`** names the inherited properties whose inheritance the engine resolves. For those, each record holds the
value it inherits, and a parent's change restyles its children. Every other inherited property is left out of records
for the renderer to inherit, because tty resolves inherited `color` itself. This is the RFC's "inheritance spreads
Style only for properties ui resolves". A name that isn't an inherited property throws `PropertyError`.

**`systemColors`** sets the system colors the host knows, as 0xRRGGBB numbers by lowercase name (`SYSTEM_COLORS` lists
the 19 a host can set). A terminal host sets `canvas` and `canvastext` from its OSC 11 and OSC 10 replies, so that
`color-mix(in srgb, canvastext 20%, transparent)` packs as a real color and a transition from `CanvasText` starts at the
terminal's foreground. A set color holds in both color schemes; one left out takes the engine's light or dark value.
Each `setEnvironment` that gives `systemColors` replaces the whole set, so `{}` clears them. A change restyles
everything on the next `update()` when some computed value read a system color, and nothing otherwise. A bare
`canvas` or `canvastext` still packs as tty's symbolic default color. A name that isn't one of the 19 or a value that
isn't an integer from 0 to 0xffffff throws `SystemColorError`.

The engine's environment record has a field for every other Media Queries 5 feature too (`pointer`, `hover`,
`color`, `grid`, `update`, `overflow-block`, `display-mode` and the rest; docs/contracts.md lists them). They keep
browser-like defaults until a host writes them through `env()`.

### Query containers

Container queries need layout, which the engine doesn't do, so the host reports what layout found, the way it
reports the viewport:

- Size containment applies to neither inline boxes, `display: contents`, tables and their internal boxes, nor ruby
  boxes, so such an element is no size query container for container query units: they skip it for the next ancestor
  (CSS Conditional 5 §container-lengths) and use the small viewport when there is none. The host has no size to report
  for it either.
- `doc.containers` lists the elements whose computed `container-type` makes them size or scroll-state query
  containers, in document order, as of the last `update()`. These are the elements to measure.
- `doc.setContainerSize(element, { width, height })` reports a container's content box in CSS px.
- `doc.setContainerScroll(element, state)` reports a scroll container's state for `scroll-state()` queries:
  `{ stuck, snapped, scrollable, scrolled }`, each a list of physical sides (`'top'`, `'right'`, `'bottom'`,
  `'left'`) or, for `snapped`, axes (`'x'`, `'y'`).

Size queries and container query units (`cqw`, `cqh`, `cqi`, `cqb`, `cqmin`, `cqmax`) evaluate against the nearest
eligible container's reported size. Until a container's first report its size is unknown: a size query on it is
unknown, so the rule doesn't apply, and its units fall back to the small viewport units, as CSS says for an element
with no eligible container. A report that changes a value restyles, on the next `update()`, the elements that read it.
An element's own size reported after layout can change which rules apply to its descendants and so their layout. A host
loops update → layout → report until nothing changes, bounded by a few rounds, as browsers do.

`style()` queries need nothing from the host: they read the container's computed custom properties, and any element
is a style container.

### The lifecycle

`update()` brings every computed style up to date (the RFC's `StyleClean`). It returns every element carrying the
`Build` bit, in document order: the elements whose computed style changed, and their ancestor elements, since Build
propagates to the root. The host clears `Build` on each element it rebuilds. The root node carries `Build` too but has
no style of its own, so it isn't listed. `update()` finds Build elements by walking down Build ancestors, so clear an
element's bit only together with its descendants' (or after them): an ancestor cleared while a descendant keeps
`Build` hides that descendant from the next `update()`. Restyling is incremental: the store marks `Style` on
the nodes each write touches, and the cascade walks only the `ChildStyle` branches. It escalates to the whole document
after a sheet change, after an environment change that flips a condition, or after a store change that some selector
depends on (the RFC's first, conservative policy).

`computedStyle(element)` is the synchronous `getComputedStyle`. It brings only the element and its ancestors up to
date, and doesn't hide the change from the next `update()`: an element it restyles still gets `Build`.

### Animations and transitions

CSS animations (`animation-*` and `@keyframes`) and CSS transitions (`transition-*`) run in the engine, which has no
clock: the host gives it the time.

| Member | Does |
| --- | --- |
| `setTime(ms)` | Sets the document timeline's current time, in ms (`NaN`: inactive), and runs the frame's animation step: pending plays and pauses commit, finished animations settle, and every element an animation affects is marked `Style`. Call it once per frame, before `update()`. |
| `time` | The time last set, `NaN` before the first call. |

A frame is `setTime(now)`, then `update()`, then rebuilding what it returned. Between two `setTime` calls the time
stands still, so style computed twice in one frame agrees. An animation affects only the elements it targets, so a
frame restyles those elements and whatever inherits from them; a page with no running animations costs nothing.
Transitions start when `update()` or `computedStyle()` recomputes an element whose transitioned property changed,
at the current time. The host can stop calling `setTime` while nothing runs: `animating` says whether any animation
is running or pending as of the last call.

Script animations (`Element.animate()` and the rest of Web Animations) are the CSSOM layer's
(`src/cssom/animations.ts`), over the engine calls below; `docs/contracts.md#animations-and-transitions` says how the
two divide the work.

### Computed styles

Computed styles come in two forms:

- **As JavaScript values**: `computedStyle(element)` returns a `ComputedStyle`. `get(property)` returns a `CssValue`
  and `getPropertyValue(property)` returns CSS text, as CSSOM's does. `ComputedStyle` is a snapshot: it copies the
  records it reads, so it stays valid after the document changes. A longhand the record leaves out takes its default
  in the snapshot (an inherited property its parent's value, any other its initial value), so every longhand has a
  value. Custom properties are read by their `--name`. Shorthands have none. Values are computed values: lengths in px,
  math simplified, percentages kept, colors as written except `color-mix()` and relative colors that resolve without
the element (docs/contracts.md) (`1em` is `16px`). `serializeValue(value)` turns a `CssValue` into
  CSS text.
- **As used lengths**: `usedLength(property, percentBasis)` on a `ComputedStyle` turns a computed `<length-percentage>`
  into px once layout knows what its percentages are of: `height: calc(100% - 1px)` with a basis of `200` is `199`.
  Every math function evaluates (`calc()`, `min()`, `max()`, `clamp()`, `round()` and the rest, and the CSS Values 5
  functions a computed value keeps because it holds a percentage: `progress()`, `calc-mix()`, `random()` with its
  `fixed` value, and `calc-size()` of a length or `any`), and the result is clamped to the longhand's range, so a
  negative padding is `0`. Font-relative, viewport and container units are already px in a computed value, so the
  basis is the only input. The result is NaN when the basis isn't enough: `auto` and other keywords, a percentage
  when `percentBasis` is NaN (the default), `calc-size()` of an intrinsic size, a value that isn't a length or a
  percentage, or an unknown property. Registered custom properties work by their `--name`.
- **As packed tty bytes**: `packedStyle(element)` returns the bytes that follow the element id in tty's
  `OP_OPEN_ELEMENT` op (the property mask, then the color, layout, background and border groups). This is the style
  IR's seam: today ui's Build copies the bytes into its op stream, and later tty can take them directly
  (`DEFINE_STYLE`).

### Errors

Every error is a class of its own, so hosts tell them apart with `instanceof`:

| Error | Cause |
| --- | --- |
| `InputSizeError` | the engine's memory can't hold a sheet, selector or string |
| `ResourceError` | memory ran out while compiling or computing |
| `StoreError` | a tree call named a dead node or built a tree the store doesn't allow, or a style was read from a node that isn't an element |
| `SelectorError` | a selector didn't parse (`selector` holds its text) |
| `StyleSheetError` | a removed or foreign style sheet handle |
| `PropertyError` | an unknown or non-inherited name in `inherited` |
| `SystemColorError` | a name in `systemColors` that isn't a system color a host can set, or a value that isn't 0xRRGGBB (`color` holds the name) |
| `RecordError` | the engine wrote a value the decoder doesn't know, which is a bug in css |

## Why this shape

**One object per engine instance.** The store, the sheets, the rule index and the records are global to a wasm
instance, and an engine with no imports can't share memory with another. One `StyleDocument` per instance makes that
ownership visible: two documents never share state, and dropping one frees all of it. Splitting the API into modules
for sheets, tree and queries would hide the fact that they all write the same memory.

**The tree is the store, exposed as html's two interfaces.** ui's DOM writes the tree, and html's parser can write it
through `TreeSink`. Anything that reads trees through html's `TreeSource` can read it back. No new tree vocabulary is
needed (`docs/tree-source.md` argues for one shared store).

**DOM-shaped selectors over node ids.** The four calls take the DOM's names and `:scope` rules, so ui's `css-select`
adapter can be replaced call for call. They take selector text, not a compiled selector, because ui's `css-select`
compiles on every call today and `compile` would add a handle with a lifetime to manage. A JavaScript-side cache can
come later if measurements ask for it.

**`update()` returns element ids instead of a callback or an event.** The RFC's frame runs Style through Emit with no
user code in between, so a plain list fits better than a callback. ui walks the list in document order or reads the
`Build` bits itself. The list holds only elements, so every id in it is valid for `packedStyle`. The engine never
clears `Build`, because the RFC gives that bit to the Build phase.

**Specified values, decoded on demand.** Records are the IR, and `ComputedStyle` decodes the record layout that
`engine/cascade-record.zena` documents. It doesn't build its own object per element per frame. ui's Build phase
should read `packedStyle`, which costs one copy. `computedStyle` is for `getComputedStyle` and tests.

**Options bags and two parameters.** The Bombshell lint rules allow two parameters, so `origin` lives in an options
object, as html's `context` and `sink` do.

### Compared with `@bomb.sh/html`

| | html | css |
| --- | --- | --- |
| Engine | compiled once, one shared instance (stateless parse) | compiled once, one instance per `StyleDocument` (stateful) |
| Entry | `parse(input, options?)`, a function | `new StyleDocument(options?)`, an object |
| Tree in | — | `TreeSink<number>`, html's interface, unchanged |
| Tree out | `TreeSink<N>` (the sink layer), `TreeSource<N>` for its serializer | `doc.tree.source`, a `TreeSource<number>` that html's serializer reads |
| Hash seed | `seed(a, b, c, d)`, the host seeds once | the same call (`storeSeed`), seeded by `StyleDocument` from `crypto.getRandomValues` |
| Errors | `LimitError`, `ResourceError`, `InputError` | `ResourceError` (same name and meaning), plus one class per cause |
| Options | two parameters at most, the rest in an options bag | the same |

Where it differs, the reason is state. html parses input into a result and keeps nothing. css keeps a document alive
across frames, so its API is an object. css takes no streams: style sheets are small, and a `TreeSink` already gives
incremental tree building.

## WIT: later, not now

html ships `wit/html.wit`, which documents its core module's i32 ABI (not a component). css doesn't ship one yet.
It will when both of these are true:

1. **The tree store's ABI is settled with html.** Most of `css.wasm`'s exports are the tree store, and
   `docs/tree-source.md` proposes that html and css share that store, possibly in one module (its "cheap parse path").
   A WIT today would write the store's ABI down in css before anyone has decided whether html, css or a merged module
   owns it.
2. **A host other than this package's TypeScript reads the wasm directly.** A Zena consumer, or tty's C side reading
   records, is the case a WIT is for. Today the only host is `src/`, and slice J's CSSOM adapter is still changing the
   export set.

Until then, `engine/main.zena` documents the ABI next to its code, as html did before its WIT. "Never" would be wrong:
the style IR is meant to cross into tty's module, and that crossing is the case for an interface file.

## The engine's exports

`engine/main.zena` exports these, all i32 (status < 0: 1 memory, 2 input, 3 node, 4 selector):

- input: `memory`, `inbuf`, `tokenize`, `tokens`
- tree store writers: `storeSeed`, `storeReset`, `storeQuirks`, `storeName`, `storeElement`, `storeElementNs`,
  `storeText`, `storeComment`, `storePI`, `storeDoctype`, `storeTemplateContents`, `storeInsert`, `storeRemove`,
  `storeMoveChildren`, `storeRelease`, `storeSetAttribute`, `storeAddAttribute`, `storeSetAttributeNs`,
  `storeRemoveAttribute`, `storeRemoveAttributeNs`, `storeSetData`, `storeAppendData`, `storeState`,
  `storeMarkDirty`, `storeClearDirty`
- tree store readers: `storeQuirksMode`, `nodeIsLive`, `nodeParent`, `nodeFirst`, `nodeNext`, `nodeKind`, `nodeQ`,
  `nodeState`, `nodeDirty`, `nodeNameAddr`, `nodeNameLen`, `nodeDataAddr`, `nodeDataLen`, `nodePrefix`, `nodeNsUri`,
  `nodeContent`, `nodeAttrCount`, `nodeAttrQ`, `nodeAttrValueAddr`, `nodeAttrValueLen`, `nodeAttrPrefix`,
  `nodeAttrUri`, `nameLookup`, `nameText`, `nameTextLen`
- selectors: `selectorMatches`, `selectorClosest`, `selectorQuery`, `selectorQueryAll`, `results`
- sheets: `sheetAdd`, `sheetReplace`, `sheetRemove`
- environment: `env`, `viewportDependent`, `resolveInherited`
- query containers: `containerSize` (a container's content box: two f64 at `inbuf`), `containerScroll` (its scroll
  state as bits), `containers` (the elements to measure, to `results()`)
- lifecycle and records: `update`, `compute`, `recordOf`, `recordAddr`, `recordSize`
- used lengths: `usedLength(frame, off, prop)`: the computed `<length-percentage>` at offset `off` from address
  `frame` (a record body at `recordAddr`, `values()` for an initial value, or a copy of either in the input), with
  percentages of the f64 basis at `inbuf` (NaN when unknown) and clamped to longhand `prop`'s range (-1: none). It
  writes the f64 px to `inbuf`, NaN when it can't be resolved, and returns 1 when it resolved, else 0
- properties and atoms: `propertyCount`, `propertyName`, `propertyInherited`, `propertyInitial`, `values`,
  `atomAddr`, `atomLen`
- packing: `pack`, `packed`
- the animation timeline: `animTime` (f64 ms at `inbuf`, NaN inactive), `animRunning` (1 when an animation is running or
  pending). CSS animations and transitions need nothing else

The store's names match `engine/probe.zena`'s, so `Tree` drives either engine. The one exception is `storeReset`,
which also forgets computed styles (the probe's `storeResetProbe` doesn't). The other names are new. Queries return a
count and write node ids to `results()`, so "none" never collides with a negative status.

### What only the CSSOM calls

`StyleDocument` never calls these, and an export keeps its code in the binary, so `css.wasm` leaves them out (2.6 KB
brotli, measured 2026-12-14). `engine/probe.zena` exports them, and `src/cssom/` runs on that engine. A CSSOM entry point
of this package would ship an engine of its own with them, so that a host that doesn't import it doesn't pay for it.

- sheets: `cascadeSheetScope` (the shadow root a sheet belongs to), `cascadeSheetOwner` (the `<style>` or `<link>` node
  that owns it, which roots its implicit `@scope` at the owner's parent element; a sheet without one is constructed, so
  its implicit scope is rooted at its shadow host or the document)
- `cascadeEnvSet` (env() variables), `cascadeRegisterProperty` (CSS.registerProperty), `cascadeComputePseudoProbe` (a
  pseudo-element's record)
- Web Animations (status 7: the operation is invalid in the animation's state, an `InvalidStateError`); f64 arguments
  and results go through `inbuf`:
  - effects: `animEffectNew`, `animEffectFree`, `animEffectTarget(e, node, pe)`, `animEffectTiming(e)` (f64 delay,
    end delay, iteration start, iterations, duration with NaN for `auto`; i32 fill, direction, easing length; the
    easing's bytes; status 2 for an invalid easing), `animEffectComposite(e, composite, iterationComposite)`,
    `animKeyframesClear(e)`, `animKeyframeAdd(e)` (f64 offset with NaN for none; i32 composite, easing length,
    declarations length; the easing's bytes, then the declaration list's), `animKeyframeOffset(e, k)` (the computed
    offset), `animKeyframeRead(e, k)` (f64 specified and computed offset; i32 composite, declaration count),
    `animKeyframeDeclRead(e, k, i)` (the R_VAL offset of declaration i's value, -1 for a shorthand's omitted longhand;
    i32 longhand id and custom property name atom at `inbuf`), `animKeyframeEasing(e, k)` (the R_VAL offset of the
    keyframe's `<easing-function>`, -1 for none; k = -1 the effect's default for its keyframes),
    `animEffectComputed(e)` (f64 local time, active duration, end time, progress, current iteration; i32 phase)
  - animations: `animNew(e, timeline)`, `animFree`, `animSetEffect`, `animSetTimeline`, `animPlay(a, autoRewind)`,
    `animPause`, `animFinish`, `animCancel`, `animReverse`, `animPersist`, `animUpdateRate` (f64), `animSetRate`
    (f64), `animSetCurrentTime` (f64), `animSetStartTime` (f64), `animRead(a)` (f64 current time, start time,
    playback rate; i32 play state, pending, replace state, kind, effect, owner, name atom or property, phase,
    current iteration); `animReplace` ("remove replaced animations", which `animTime` also runs); `animHold(a,
    delta)` and `animHoldNew(on)` (the host's holds on CSS animations: docs/contracts.md#lifetime-of-css-animations)
  - style: `animCommit(a)` (commitStyles: the effect stack of a's target up to and including a, over its base style,
    as (longhand id, custom property name atom, R_VAL offset) i32 triples in `results()`, flow-relative longhands as
    physical ones), `animBaseValue(node, p, name)` (the R_VAL offset of a base computed value)
  - lists: `animLog` (pairs of animation id and `AL_*` to `results()`, then cleared; recorded only after
    `animLogOn(1)`: docs/contracts.md#the-animation-log), `animList(node, subtree)` (the
    relevant animations targeting node, or its subtree, or every one for node 0, in composite order)

## Open questions

- **Sheet waste.** A replaced or removed sheet leaves its compiled records behind until every sheet is cleared. A
  host that swaps sheets often (hot reload) grows. The fix is a compaction step that reloads the live sheets, which
  `StyleDocument` can do itself because it can keep each sheet's text.
- **Resolved values.** Records hold computed values. `getComputedStyle` in browsers also resolves percentages,
  `auto` sizes and transforms against layout (the containing block), which the host doesn't have. A layout host
  resolves a length's percentages itself with `usedLength`; `auto` and intrinsic sizes stay its own.
- **One module with html.** If html and css share the store in one module, `StyleDocument` would take html's parse
  path as a method (`doc.parse(html)`), and the WIT question comes back for the merged module.
- **Releasing nodes.** `tree.release` is explicit. A DOM wrapper with a `FinalizationRegistry` could call it.
