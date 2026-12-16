# What ships

The engine in this package leaves out CSS that a terminal can't render or rarely needs, which takes it from 133 KB to
95 KB (brotli). It treats what it leaves out as a browser without the feature would: the declaration, rule or selector is
invalid and dropped, so an earlier declaration still applies and `@supports` says no.

[scripts/cuts.mjs](../scripts/cuts.mjs) is the list, and what this page summarizes.

## Left out

| | |
| --- | --- |
| Values | `env()`, `attr()`, `inherit()`, `if()`, `ident()`, `random-item()`, custom functions (`--f()`), trigonometric functions, `progress()`, `calc-mix()`, `random()`, `sibling-index()`, `sibling-count()`, `calc-size()`, `anchor()`, `anchor-size()` |
| Colors | `lab()`, `lch()`, `color()`, relative colors (`rgb(from …)`), `alpha()`, `contrast-color()`, `color-layers()`; mixing or interpolating in a space other than `srgb`, `srgb-linear`, `hsl`, `hwb`, `oklab`, `oklch` and `xyz` |
| Images | `image()`, `image-set()`, `cross-fade()`, `element()`, `light-dark()` of images |
| Rules | `@function`, `@property`, `@scope`, `@custom-media`, `@namespace`, `style()` and `scroll-state()` container queries, `selector()` and the other functions of `@supports` |
| Selectors | `:lang()`, `:dir()`, `:heading` |
| Properties | 464 of 779: print, speech, ruby, math, SVG painting, masks, `font-variant-*` and other font features, scroll snapping, scroll-driven animations, view transitions, anchor positioning, motion paths, writing modes |

Three parts are there in a smaller form:

- **Animation.** Lengths, colors, numbers, sizes and matching transforms interpolate. Shapes, shadows, filters, images,
  grid tracks, and transforms that need a matrix decomposed flip at the midpoint, as discrete values do. Adding or
  accumulating them replaces the underlying value.
- **Logical properties** map as in horizontal, left-to-right text.
- **Pseudo-elements and shadow trees.** Their selectors are valid and match nothing. `attachShadow`, `setCustomStates`,
  `setSlotAssignment` and `assignSlot` throw a `StoreError`. SVG presentation attributes are ignored.

Nesting, `@layer`, `revert-layer`, `@import` blocks with a layer and conditions (how a host inlines an imported sheet,
docs/contracts.md#imported-sheets), media queries, size container queries, `:has()`,
`:nth-child(… of …)`, form states such as `:invalid` and `:placeholder-shown`, `var()`, gradients, grid, `color-mix()`, `light-dark()` colors, CSS animations and transitions are
all in.

## How it is built

There is one engine source, `engine/`, and it has everything. `scripts/build.sh` builds three engines from it:

| | Source | Use |
| --- | --- | --- |
| `css.wasm` | `build/trimmed/`, which `scripts/trim.mjs` writes | ships, in `src/wasm.ts` |
| `full.wasm` | `engine/main.zena` | the same exports with every feature: the reference for `css.wasm` |
| `probe.wasm` | `engine/probe.zena` | unit tests, WPT and `src/cssom/` |

`trim.mjs` replaces the functions through which a cut feature is reached, drops its names from the parser's word lists
and the property table, and lets wasm-opt remove the code nothing reaches any more. It fails when a cut names something
that isn't in the engine.

To cut a feature, or put one back, edit `cuts.mjs`:

1. Make the syntax unknown where it is parsed. Only stubbing the code that evaluates it gives a wrong value, not an
   invalid one.
2. Check what else calls each function you stub. Ordinary values often share it: sizes without `calc-size()` interpolate
   through `combineCalcSize`.
3. Add a case to `test/subset.test.ts`, which requires an entry for every feature. It also compares `css.wasm` with
   `full.wasm` on every property that ships, random documents, random selectors and animations.
4. `SKIP='<feature>' node scripts/trim.mjs` leaves one feature in, to measure what it costs.
