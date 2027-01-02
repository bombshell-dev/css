# CSS support

`@bomb.sh/css` targets terminal UIs and leaves out CSS features a terminal cannot render or rarely needs, keeping the embedded WebAssembly engine at 96 KB (brotli). Unsupported CSS fails the way a browser without the feature fails: the declaration, rule, or selector is invalid and dropped, so an earlier fallback declaration still applies and `@supports` evaluates to false.

## Supported

- **Cascade and rules**: CSS Nesting, `@layer`, `revert`, `revert-layer`, `revert-rule`, inline `@import` blocks with layer and condition clauses, `@media` queries (Media Queries 4/5), size `@container` queries and container query units (`cqw`, `cqh`, `cqi`, `cqb`, `cqmin`, `cqmax`), `@supports` property checks, `@keyframes`, and `@starting-style`.
- **Selectors**: Selectors 4 including `:is()`, `:where()`, `:not()`, `:has()`, `:nth-child(... of ...)`, attribute matchers with `i`/`s` flags, user-action states (`:hover`, `:active`, `:focus`, `:focus-visible`, `:focus-within`), and form states (`:valid`, `:invalid`, `:user-valid`, `:user-invalid`, `:placeholder-shown`, `:checked`, `:indeterminate`, `:disabled`, `:read-only`, `:read-write`, `:required`, `:optional`, `:in-range`, `:out-of-range`).
- **Values and colors**: `var()` custom properties, `calc()`, `min()`, `max()`, `clamp()`, `round()`, `mod()`, `rem()`, `abs()`, `sign()`, `pow()`, `sqrt()`, `hypot()`, `log()`, `exp()`, hex/named/`rgb()`/`hsl()`/`hwb()`/`lab()`/`lch()`/`oklab()`/`oklch()` colors, `color-mix()`, relative colors (`rgb(from ...)` and the rest), `light-dark()` colors, system colors, and linear/radial/conic gradients.
- **Layout and styling**: Flexbox, CSS Grid, anchor positioning, logical properties (horizontal left-to-right), box model, borders, backgrounds, shadows, transforms, filters, and 325 total CSS properties.
- **Animations and transitions**: CSS `@keyframes` animations and CSS transitions with easing functions (`cubic-bezier()`, `steps()`, `linear()`), interpolating lengths, colors, numbers, sizes, and matching transform lists.

## Left out

| Category | Omitted |
| --- | --- |
| Values | `env()`, `inherit()`, `if()`, `ident()`, `random-item()`, custom functions (`--f()`), trigonometric functions (`sin()`, `cos()`, `tan()`, `asin()`, `acos()`, `atan()`, `atan2()`), `progress()`, `calc-mix()`, `random()`, `sibling-index()`, `sibling-count()`, `calc-size()` |
| Colors | `color()`, `alpha()`, `contrast-color()`, `color-layers()`; mixing or interpolating in spaces other than `srgb`, `srgb-linear`, `hsl`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, and `xyz` / `xyz-d65` |
| Images | `image()`, `image-set()`, `cross-fade()`, `element()`, `light-dark()` of images |
| Rules | `@function`, `@property`, `@scope`, `@custom-media`, `@namespace`, `style()` and `scroll-state()` container queries, `selector()` and other functions in `@supports` |
| Selectors | `:lang()`, `:dir()`, `:heading` |
| Properties | 455 properties outside terminal rendering: print, speech, ruby, math, SVG painting, masks, `font-variant-*` and OpenType font features, scroll snapping, scroll-driven animations, view transitions, motion paths, and writing modes |

Four areas are kept in a smaller form:

- **Animation.** Lengths, colors, numbers, sizes, and matching transforms interpolate. Shapes, shadows, filters, images, grid tracks, and transforms requiring matrix decomposition flip at the midpoint, like discrete values. Adding or accumulating them replaces the underlying value.
- **Logical properties.** Flow-relative properties (`padding-inline`, `margin-block-start`, `inset-inline`, and so on) map as horizontal, left-to-right text.
- **`attr()`.** `attr(name)` gives a string, and `attr(name unit, fallback)` a number with that unit (or `%`, or `number`). `raw-string`, `type()`, and namespaces are not supported.
- **Pseudo-elements and shadow selectors.** `::before`, `::after`, `::placeholder`, `::checkmark`, `::picker-icon`, and `::-webkit-resizer` get styles, and all but `::-webkit-resizer`, which browsers don't animate either, run animations and transitions: `::before` and `::after` when a matching rule sets `content`, the others on `input`, `textarea`, `select`, and `option`. Other pseudo-elements, a pseudo-class after a pseudo-element, `::slotted()`, `::part()`, and `:host` parse as valid so selector lists containing them are not dropped, and match nothing. SVG presentation attributes are ignored.
