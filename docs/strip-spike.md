# Spike: stripping groups from a prebuilt css.wasm

Branch `spike/strip-wasm`, off `main`. Local only. The full-engine version of this spike is `spike/strip-wasm-full-engine`.

The question: can one prebuilt engine ship with a manifest, so that a consumer's build removes the features its CSS doesn't use with a plain-JS script, without Zena or binaryen? On the engine `main` ships, yes. Every group strips, and each stripped engine lands within 0.3 KB of the same cut compiled from source.

## Numbers (brotli -11, KB of 1000 bytes)

| Engine | Size |
| --- | --- |
| `css.wasm` that `main` ships (`scripts/build.sh`, Zena `-O s`) | 96.2 |
| The same, with this branch's engine changes | 96.6 (+0.4) |
| Seamed engine, nothing stripped (Zena `-O 1`) | 93.0 |
| Every group stripped (the baseline) | **50.6** |
| Every group cut in source and compiled | 50.3 |
| Baseline, wasm-opt `-Oz` run again after the strip | 47.6 |

The seamed engine is smaller than what ships because Zena `-O 1` leaves inlining to wasm-opt. The baseline is 37.9 KB of code and 10.3 KB of data (each section compressed alone). Strip leaves 407 of 1050 functions as `unreachable` and drops 18.4 KB of raw data.

## Gates

`node scripts/strip/hill.mjs` builds the seamed engine, strips every group, compiles the same cut from source, and runs `test/subset.test.ts` strictly on two pairs of engines.

1. Stripped baseline against compiled baseline: identical answers on every property value, 300 random documents, tty packing, random selectors, form states and animations, plus each group's own cases. Green. `--each 'a|b'` gates groups one at a time, each against its own compiled cut. Math functions, custom property declarations, color space conversion, `@media`, animations, form state pseudo-classes, attribute selectors and the grid longhands were run alone, and all are green. The other 64 were checked only as part of the whole set.
2. Seamed engine with nothing stripped against the `css.wasm` `main` ships: identical answers. Green. The same run checks that each group's case gives a different value in the full engine, so every case tests something.
3. `main`'s own suite stays green: 864 passed, 6 expected failures.

## What changed from the full-engine spike

- **Groups.** `scripts/strip/groups.mjs` replaces `cuts.mjs`. It holds 72 groups: math functions and their families, each color function, color space conversion, `@media` with its feature families and range syntax, `@supports`, `@container`, container query units, gradients and their forms, grid, the selector groups, custom properties, `var()` and its fallbacks, 24 shorthand families, five property families, and the animations module.
- **Dropped, because `main` deleted the feature from source.** The 22 tier-2 cuts (custom functions, the other substitution functions, trigonometric functions, `progress()` and its siblings, `calc-size()`, relative colors, wide-gamut spaces, other images, `@property`, `@scope`, `@custom-media`, `@namespace`, `style()` queries, `@supports` functions, `:lang()`/`:dir()`/`:heading`, shadow trees, pseudo-elements, SVG presentation attributes, writing modes, the shorthands whose longhands are gone, and the two interpolation cuts), the 6 property groups of the 456 removed properties, and `-webkit-` aliases. `-webkit-line-clamp` left the line-clamp group. The math group's color-function stubs now apply on their own, since relative colors are gone.
- **Reference.** `main` has no `trim.mjs`. `scripts/strip/ref.mjs` writes `engine/` with a cut applied in source: stubbed bodies, words blanked to `-` (later tables move), and property lines flagged `x`.
- **Build.** `scripts/strip/build.mjs` reads the wasm-opt flags from `scripts/build.sh`, so the seamed build can't drift from what ships. It adds Zena `-O 1`, the seam renames, `--no-inline=seam.*` and no duplicate-function elimination.
- **Data.** `PROPS` moved to the end of the value table, and `loadBytes` reads the literal's own length. `engine/values-data.zena` is maintained by hand on `main`: `scripts/gen/values.mjs` is gone, and `scripts/gen/keywords.mjs` no longer reproduces the committed `keywords.zena`, so the move was a one-off edit.

One seam (`onBase`) was dropped: it is dead on `main`, since nothing exported reaches script animations' commit path.

## Cost per group

"Saves" strips only that group from the full seamed engine. "Marginal" adds only that group back to the baseline, with the groups it needs. `node scripts/strip/costs.mjs --reopt` reruns it.

| group | saves | marginal |
|---|---:|---:|
| animations | 11.6 | 12.6 |
| custom property declarations | 6.1 | 5.1 |
| math functions | 4.4 | 4.2 |
| @container | 0.4 | 3.8 |
| @media | 0.5 | 3.2 |
| @supports | 0.1 | 2.8 |
| color space conversion | 2.5 | 2.0 |
| form state pseudo-classes | 1.5 | 1.5 |
| hsl() and hwb() | 0.4 | 1.2 |
| color-mix() | 0.7 | 1.2 |
| lab() and lch() | 0.3 | 1.1 |
| oklab() and oklch() | 1.1 | 1.1 |
| background shorthand | 0.6 | 1.0 |
| pow(), sqrt(), hypot(), log() and exp() | 0.2 | 0.8 |
| var() | 0.8 | 0.8 |
| animation shorthand | 0.2 | 0.7 |
| font shorthand | 0.4 | 0.7 |
| rgb() and rgba() | 0.1 | 0.7 |
| grid and grid-template shorthands | 0.4 | 0.7 |
| An+B pseudo-classes | 0.4 | 0.6 |
| transition shorthand | 0.1 | 0.5 |
| background-position shorthand | 0.1 | 0.5 |
| border shorthands | 0.3 | 0.5 |
| attribute selectors | 0.5 | 0.5 |
| container query units | 0.1 | 0.4 |
| gradients | 0.8 | 0.4 |
| clip-path and shape-outside | 0.4 | 0.4 |
| line-clamp shorthands | 0.3 | 0.4 |
| min(), max() and clamp() | 0.3 | 0.4 |
| anchor positioning | 0.3 | 0.3 |
| grid track and placement longhands | 1.0 | 0.3 |
| transforms | 0.4 | 0.3 |
| list-style shorthand | 0.1 | 0.3 |
| radial gradients | 0.2 | 0.3 |
| place-content, place-items and place-self shorthands | 0.2 | 0.3 |
| white-space shorthand | 0.0 | 0.2 |
| generated content | 0.2 | 0.2 |
| attribute selector operators other than = | 0.1 | 0.2 |
| round(), mod() and rem() | 0.1 | 0.2 |
| :first-of-type, :last-of-type and :only-of-type | 0.1 | 0.2 |
| grid-area, grid-row and grid-column shorthands | 0.2 | 0.2 |
| text-align shorthand | 0.0 | 0.2 |
| :has() | 0.1 | 0.2 |
| gradient interpolation methods | 0.2 | 0.2 |
| border-radius shorthand | -0.0 | 0.1 |
| flex and flex-flow shorthands | 0.1 | 0.1 |
| user preference media features | -0.1 | 0.1 |
| text-decoration shorthand | -0.0 | 0.1 |
| :is(), :where() and :not() | 0.0 | 0.1 |
| repeating gradients | 0.0 | 0.1 |
| margin and padding shorthands | 0.0 | 0.1 |
| system colors | 0.1 | 0.1 |
| filters | 0.1 | 0.1 |
| light-dark() | 0.1 | 0.1 |
| inset shorthands | 0.0 | 0.1 |
| display media features | -0.1 | 0.1 |
| linear gradients | 0.0 | 0.1 |
| pointer and hover media features | 0.1 | 0.1 |
| conic gradients | -0.0 | 0.1 |
| caret shorthand | -0.0 | 0.0 |
| device and window media features | 0.1 | 0.0 |
| var() fallbacks | 0.0 | 0.0 |
| container shorthand | -0.0 | 0.0 |
| border-image shorthand | -0.0 | 0.0 |
| class prefix selectors | -0.2 | 0.0 |
| overflow shorthand | 0.0 | 0.0 |
| gap shorthand | 0.0 | 0.0 |
| sibling combinators | -0.0 | 0.0 |
| grid template areas | 0.5 | 0.0 |
| range syntax in queries | 0.2 | 0.0 |
| outline shorthand | -0.1 | -0.0 |
| columns shorthand | -0.0 | -0.1 |

Full minus baseline is 42.4 KB; the marginals sum to 54.9 KB, because a root's marginal is measured without its parts. Values under 0.2 KB are within brotli's noise.

## Things to know

- The engine changes cost the shipped `css.wasm` 1.3 KB raw and 0.4 KB brotli. The data layout is 0.1 KB of that, and the seam functions are the rest, spread over `selectors`, `ruleindex`, `cascade-var` and `conditions` (about 0.2 to 0.3 KB raw each).
- `scan.mjs` counted `color:` in any declaration as the `color` media feature. It now looks for display media features only in a query's prelude.
- The scanner is still the weak link: every stylesheet, style attribute and `setProperty` value has to be visible to it.
