# Spike: stripping features from a prebuilt css.wasm

Branch `spike/strip-wasm`, off `full-engine`. Local only.

The question: can one prebuilt engine ship with a manifest, so that a consumer's build removes features its CSS doesn't use with a plain-JS script, without Zena or binaryen?

Short answer: yes, and it lands close to what the compiler gets. The engine has to be written for it, though. Most of the work is making each feature's code reachable only through a few functions, and keeping the compilers from inlining those functions away.

## Headline numbers (brotli -11)

| Engine | Size |
| --- | --- |
| `full.wasm`, every feature | 134.4 KB |
| Same engine built with seams kept | 135.2 KB (+0.8 KB) |
| Shipped terminal engine, `css.wasm` (tier 2) | 96.2 KB |
| Tier 2 with seams, animations stripped by the script | **84.6 KB** |

The last row is the one that matters for a TUI with no animations or transitions. It passes every scenario in `test/subset.test.ts` that tier 2 itself passes, except the animation scenario, which is skipped on purpose.

## What I built

- `scripts/strip/wasm.mjs` is a small wasm reader and writer: sections, the name section, and an instruction walker covering MVP, GC, SIMD, bulk memory, exceptions and tail calls. It throws on any opcode it doesn't know.
- `scripts/strip/seams.mjs` is the maintainer step. It builds the engine with each seam kept as its own function, then writes `engine.wasm` (no names) and `manifest.json`. The manifest maps each feature to `{ function index, stub body bytes }`.
- `scripts/strip/strip.mjs` is the consumer step: plain JS with no dependencies, and it runs in milliseconds. It replaces seam bodies with stubs, walks the call graph from the exports, and turns every function nothing reaches into a 3-byte `unreachable` body. Indices don't change, so no instruction needs rewriting.
- `scripts/strip/scan.mjs` picks features from CSS text. It is deliberately coarse and keeps a feature whenever it's unsure.
- `scripts/strip/measure.mjs` and `scripts/strip/modules.mjs` do the measuring. `test/subset.test.ts` gained `SUBSET_SHIPS`, `SUBSET_FULL` and `SUBSET_STRICT=1`, which compare any two wasm files and want identical answers.

## Findings

### 1. There are no dispatch tables to repoint

css.wasm has no tables and no `call_indirect`. Property dispatch reads data and branches, and every call between features is direct. So a seam is just a function whose body gets replaced. That's simpler than the plan assumed.

### 2. Stripping matches compiling, within a couple of KB

The same cut, stripped from the binary vs compiled from source (`trim.mjs` with `STUBS_ONLY=1`):

| Cut | Stripped | Compiled | Gap |
| --- | --- | --- | --- |
| none | 135.1 | 134.3 | 0.8 (seam cost) |
| 6 clean cuts.mjs features | 125.0 | 123.3 | 1.7 |
| all 21 cuts.mjs features (stub parts only) | 111.7 | 106.1 | 5.7 |

Running wasm-opt again on the stripped "all" build gets 2.9 KB of that 5.7 KB gap back. That 2.9 KB is constant propagation: callers still branch on a stub's result. A plain-JS script won't do that analysis, and doesn't need to.

Correctness: under `SUBSET_STRICT=1`, the stripped and compiled clean builds give identical answers on every property value, 300 random documents, tty packing, random selectors, form states and animations. The seamed engine with nothing stripped matches `full.wasm` too. `random()` and `random-item()` draw differently in two engine instances even with the same wasm, so strict mode leaves them out.

### 3. Animations is the module worth cutting

Seven seams (`animate` returns its base style, `ownsAny` returns false, `effectsOn` returns -1, the resets become no-ops, and the `animTime`/`animRunning` exports return 0) remove 22.5 KB from the full engine and 11.6 KB from tier 2. Strict comparison against the full engine passes on documents that don't animate. A quick check confirms `@keyframes` and transitions really stop running.

`modules.mjs` estimates other modules by cutting every call into them from outside:

| Module | Saves | Entry functions / call sites |
| --- | --- | --- |
| animations | 21.2 KB | 19 / 34 |
| math functions | 7.9 KB | 31 / 262 |
| transform & shape animation | 7.5 KB | 17 / 31 |
| colors beyond named and hex | 4.6 KB | 16 / 32 |
| @property | 3.2 KB | 14 / 28 |
| images | 1.7 KB | 2 / 2 |
| container queries | 1.1 KB | 6 / 11 |
| grid | 0.8 KB | 4 / 11 |
| @scope, custom functions | 0.4 KB each | |

These are upper bounds, and no sentinels were checked. Grid is nearly free to keep, because tty does the grid layout. Math is spread across the cascade, so it isn't a module. Animations and color spaces have narrow boundaries.

### 4. Zena inlines seams away, so seams have to be declared

Zena inlines single-caller functions and very small functions, even with `-g`. The spike works around this. It gives every seam a second caller through a generated export that the first wasm-opt run removes, and passes `--no-inline=seam.*` to wasm-opt. Even so, 18 of 156 seams were inlined everywhere (small helpers like `regInherits`, `functionsBegin`, `defaultNs`), and wasm-opt removed 3 more. This needs a Zena attribute (something like `@noinline` or `@seam`) before it's dependable. The spike also needs a `-g` build to find functions by name.

### 5. Only function-shaped cuts can be stripped

Of the 22 features in `cuts.mjs`, only 6 are pure function stubs whose seams all survive. The rest edit inside functions (`off`, `edit`, `body`), blank words in data (`words`), drop grammar rules (`rules`) or rename pseudo-classes (`names`). A binary rewrite can't do any of that. Each one needs refactoring so the feature is rejected at parse time by a function of its own.

### 6. Data is one blob

All literals live in a single 97.5 KB passive segment, loaded whole into a GC array at start-up. Stripping can't drop the literals of a removed feature without rewriting every literal offset. Per-feature data differences are small (about 1.5 KB raw). The large data cut in tier 2, dropping 456 properties and 145 keywords, renumbers `PID_*` constants compiled into code, so it stays a compile-time decision. That's why the useful result is tier 2 plus stripping, not full plus stripping.

### 7. Shared code and ownership

Helpers that several files define (`kwIs`, `push`, `grow`, `init`) get merged by wasm-opt. Attributing functions by name alone credited them to the first file alphabetically, which put animations at 30.7 KB instead of 21. Ownership has to come from the seams, not from file names. Some cut features also rely on functions that ordinary CSS calls too (the earlier trim work hit this with `combineCalcSize` and `inherited`). So a seam must sit where only the feature's syntax arrives.

### 8. The scanner is the weak link

The closed-world rule holds: every stylesheet, style attribute and `setProperty` value has to be visible to the scan. Some features can't be judged from CSS at all. SVG presentation attributes come from markup, so the scanner always keeps them. The scanner keeps a feature whenever it's unsure, and its regexes are crude: `flex-direction` first counted as a use of `direction`. A dev build that traps on a stripped seam would make a missed feature loud. Stubbing with `unreachable` instead of the sentinel does that, and the trap message names the seam whenever names are kept.

## If this goes further

1. Make animations a real module in source, with its seams named and documented, on tier 2.
2. Ask for a Zena no-inline attribute, or settle on exported seams.
3. Rewrite the `off` / `edit` / `body` cuts as function-shaped seams, starting with color spaces and relative colors, which have narrow boundaries.
4. Ship `engine.wasm` + `manifest.json` + `strip.mjs` together, with the manifest keyed by the wasm's hash so a mismatched pair fails loudly.

# Hillclimb: every cut strippable, and what each group costs

Branch `spike/strip-wasm`, local only. The decision log is `.audit/strip-hillclimb.tsv`. `node scripts/strip/hill.mjs` reruns the gates and `node scripts/strip/costs.mjs --reopt` reruns the table. Sizes are brotli -11 in KB of 1000 bytes.

## Results

- All 22 cuts in `cuts.mjs`, the 6 property groups, the `-webkit-` aliases and the animations module strip from one prebuilt engine. Each stripped engine answers exactly like the engine compiled without that feature. The check is the strict `subset.test.ts` differential.
- Building at Zena `-O 1` keeps every seam and makes the engine smaller. The full engine drops from 134.4 to 128.8 KB, and the compiled tier 2 drops from 96.2 to 92.3 KB, with identical behaviour. This holds without stripping, so it is worth taking on `main` on its own.
- The full seamed engine is 130.0 KB. Stripping everything gives a **baseline of 53.3 KB**, or 48.8 KB rebuilt from source. It was 70.3 KB before selectors, var() and shorthands became groups (R28 to R32), 84.7 KB before the core systems did, and 90.7 KB before the data work.
- Stripping the tier-2 set gives 94.6 KB, against 92.3 KB compiled (103.0 KB before). It was 97.7 KB before R29, whose new seams for the other substitution functions and custom functions are stubbed by tier 2's cuts. The core-system seams added 0.4 KB; it was 97.3 KB without them. When it was measured at 97.3 KB, its data was 15.3 KB against 14.2 KB compiled (20.9 KB before), and most of the 5 KB that is left is code: 79.2 KB stripped against 75.6 KB compiled, which is constant folding after a stub that a plain-JS strip doesn't do.

## How the data drops out

Four changes do it. They are R14 to R19 in the log.

- **A patch names the features it needs.** Each data patch has a `when` list and applies when every feature in it is cut. `seams.mjs` works out what reads each piece of the property table. A removed property loses its initial value and expansion. Its name and grammar go once every grammar that names it as `<'name'>` is gone too. A grammar rule goes once every grammar that names it is gone. Property names, rules, alias pairs and keywords drop out this way, including the ones two groups share.
- **PROPS is the last section of the value table, and strip shortens it.** Blank runs between kept lines still cost about 4.5 bytes each in brotli, about 2.2 KB in total. So PROPS now comes after the word lists, which have fixed addresses. `loadBytes` reads the literal's own length, and the engine finds property lines by scanning. A patch inside PROPS can then drop its bytes. Strip rewrites the `get_string_literal` offsets and the blob length to match. Removed property lines stay as `;x;;;`, so property ids don't move.
- **Literals only dead code reads go.** The manifest records which functions read each literal and which globals hold it. Strip drops a literal when none of those functions are live, keeping any bytes it shares with a live literal.
- **Keywords only cut code names go.** A keyword's `when` comes from the same word-level reachability `trim.mjs` uses for keywords, with seams replaced by their stubs. A removed keyword stays as one DEL. `loadKeywords` gives it its atom id without indexing it, so every other id holds.

## Cost per group

"Saves" strips only that group from the full engine. "Marginal" adds only that group back to the baseline. The two differ when groups share code. For example, shape and transform interpolation saves 7.4 KB alone but adds 0 KB to the baseline, because it is dead once animations are gone.

| group | saves | marginal |
|---|---:|---:|
| animations | 21.6 | 13.6 |
| substitution functions other than var() | 2.4 | 7.2 |
| style() and scroll-state() container queries | 0.5 | 6.2 |
| custom functions | 2.2 | 5.1 |
| math functions | 7.0 | 4.5 |
| @container | 1.0 | 4.1 |
| @property | 1.2 | 3.6 |
| @media | 0.5 | 3.5 |
| @supports | 0.3 | 3.0 |
| timeline, trigger, scroll snap and other properties | 1.6 | 2.5 |
| shorthands whose longhands are all gone | 1.3 | 2.5 |
| relative colors, color(), alpha(), contrast-color() and color-layers() | 0.4 | 2.0 |
| color space conversion | 3.7 | 2.0 |
| var() | 5.4 | 2.0 |
| progress(), calc-mix(), random() and the sibling functions | 1.7 | 1.9 |
| writing mode and fine typography properties | 1.5 | 1.8 |
| gap rule, border, corner and intrinsic size properties | 1.2 | 1.6 |
| form state pseudo-classes | 1.4 | 1.6 |
| SVG painting and mask properties | 1.0 | 1.6 |
| language, direction and heading pseudo-classes | 1.3 | 1.5 |
| lab() and lch() | 0.3 | 1.3 |
| hsl() and hwb() | 0.5 | 1.3 |
| oklab() and oklch() | 0.9 | 1.3 |
| custom property declarations | 14.0 | 1.2 |
| background shorthand | 0.3 | 1.2 |
| color-mix() | 0.4 | 1.1 |
| speech, paged media, ruby and math properties | 0.7 | 1.1 |
| shadow trees and custom states | 0.9 | 1.0 |
| rgb() and rgba() | 0.1 | 0.9 |
| color spaces other than srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch and xyz | 0.7 | 0.9 |
| images other than url() and gradients | 0.6 | 0.8 |
| animation shorthand | 0.2 | 0.8 |
| pow(), sqrt(), hypot(), log() and exp() | 0.2 | 0.8 |
| font shorthand | 0.5 | 0.8 |
| An+B pseudo-classes | 0.4 | 0.7 |
| background-position shorthand | 0.1 | 0.7 |
| @scope | 0.5 | 0.7 |
| grid and grid-template shorthands | 0.6 | 0.6 |
| attribute selectors | 0.6 | 0.6 |
| gradients | 0.7 | 0.5 |
| transition shorthand | 0.1 | 0.5 |
| container query units | -0.0 | 0.5 |
| border shorthands | 0.2 | 0.5 |
| line-clamp shorthands | 0.2 | 0.5 |
| trigonometric functions | 0.2 | 0.4 |
| clip-path and shape-outside | 0.0 | 0.4 |
| calc-size() | 0.9 | 0.4 |
| anchor positioning | 0.1 | 0.4 |
| min(), max() and clamp() | 0.4 | 0.4 |
| white-space shorthand | 0.1 | 0.4 |
| place-content, place-items and place-self shorthands | 0.1 | 0.4 |
| grid track and placement longhands | 1.1 | 0.4 |
| list-style shorthand | 0.1 | 0.3 |
| transforms | 0.1 | 0.3 |
| flex and flex-flow shorthands | 0.1 | 0.3 |
| writing modes and direction | 0.2 | 0.3 |
| generated content | 0.2 | 0.3 |
| grid-area, grid-row and grid-column shorthands | 0.0 | 0.3 |
| @namespace | 0.2 | 0.3 |
| SVG presentation attributes | 0.2 | 0.3 |
| @supports functions | 0.0 | 0.3 |
| text-align shorthand | 0.0 | 0.2 |
| filters | 0.2 | 0.2 |
| interpolation of shapes, shadows, filters, images and grid tracks | 7.5 | 0.2 |
| :first-of-type, :last-of-type and :only-of-type | 0.1 | 0.2 |
| :has() | 0.1 | 0.2 |
| attribute selector operators other than = | 0.1 | 0.2 |
| -webkit- properties | 0.1 | 0.2 |
| inset shorthands | 0.1 | 0.2 |
| -webkit- aliases | 0.2 | 0.2 |
| @custom-media | 0.2 | 0.2 |
| round(), mod() and rem() | 0.1 | 0.2 |
| class prefix selectors | 0.1 | 0.2 |
| light-dark() | 0.0 | 0.2 |
| border-radius shorthand | 0.0 | 0.2 |
| pseudo-elements | 0.1 | 0.1 |
| gradient interpolation methods | 0.2 | 0.1 |
| radial gradients | 0.0 | 0.1 |
| border-image shorthand | 0.0 | 0.1 |
| outline shorthand | 0.1 | 0.1 |
| :is(), :where() and :not() | 0.1 | 0.1 |
| margin and padding shorthands | -0.0 | 0.1 |
| interpolation of transforms that need a matrix decomposed | 0.9 | 0.1 |
| columns shorthand | -0.0 | 0.1 |
| text-decoration shorthand | 0.0 | 0.1 |
| caret shorthand | 0.0 | 0.1 |
| container shorthand | -0.0 | 0.1 |
| sibling combinators | 0.0 | 0.1 |
| grid template areas | 0.5 | 0.1 |
| system colors | 0.0 | 0.1 |
| overflow shorthand | 0.0 | 0.0 |
| gap shorthand | -0.0 | 0.0 |
| conic gradients | -0.1 | 0.0 |
| linear gradients | 0.0 | 0.0 |
| pointer and hover media features | -0.1 | 0.0 |
| var() fallbacks | 0.1 | 0.0 |
| range syntax in queries | 0.2 | 0.0 |
| device and window media features | -0.0 | -0.0 |
| user preference media features | -0.1 | -0.0 |
| repeating gradients | 0.1 | -0.1 |
| display media features | 0.1 | -0.1 |

The full engine minus the baseline is 76.7 KB. The marginals add up to 102.3 KB. They add up to more now, because a root's marginal is measured without its parts and each part's with its root kept, so `custom property declarations` is 1.2 KB while `var()` and the functions built on it add more on top. A sub-group's marginal is measured with the groups it needs kept: `min(), max() and clamp()` is added back to a baseline that has math functions.

## What the 53.3 KB baseline is

10.9 KB of it is data and 39.6 KB is code (brotli of each section alone). Rebuilt from source after the strip (`costs.mjs --reopt`), the baseline is **48.8 KB**. What is left is what every page needs to style anything:

- **Data, 42.6 KB raw.** The HTML tag-name table is 4.7 KB raw. It is the tree store's pinned name table, and class and id matching use its ids, so it can't go with type selectors. A keyword list is 2.2 KB, named colors 1.5 KB, the system color list 0.7 KB (`-ansi-` colors share its lookup), and the rest is the grammars of the properties that stay (display, font-family, float, mix-blend-mode, cursor, `<box-size>` and so on).
- **Code, 105 KB raw.** The cascade (`computePass`, `sheetsRebuild`, `computedValue`, the rule index and ordering) is about 17 KB. The generic value grammar matcher is about 7 KB. The selector core is about 7 KB: `complex()` is 2.8 KB and `simpleMatches` 2 KB, which still has the user-action and media state bits inlined, and `compileArg` 1.1 KB stays because pseudo-element and shadow selectors are kept valid. Engine set-up (`__start`) is 6.6 KB. Then come number, color and unit parsing (`parseNumber`, `parseColor`, `toCanon`), the box and side shorthand expander, tokenizing, and `pack`, which hands computed values to tty.

Not yet looked at: which state-bit checks in `simpleMatches` could move into the groups that set them, and what in engine set-up only stripped features read.

## Selectors, var() and shorthands as groups

R28 to R32 in the log. The baseline went from 70.3 to 53.3 KB.

- **Selectors** (R28). The core is type, universal, class and id selectors, the descendant and child combinators, and every pseudo-class not named here. Attribute selectors, operators other than `=`, the sibling combinators, An+B pseudo-classes, the `-of-type` pseudo-classes, `:is()`/`:where()`/`:not()`, `:has()`, form state pseudo-classes and class prefix selectors (`.foo-*`) are groups. Each one's parse seam returns -1 when it is stripped, so the selector is invalid and its rule is dropped, and its matcher is a seam too. `:is()` costs nothing: the forgiving parser it uses is shared with `:has()` and pseudo-element arguments. Form states are the biggest (1.6 KB), because they bring the form-control code in `match-dom` with them.
- **Custom properties and var()** (R29). `custom property declarations` is the root: a `--x` declaration is unknown, and no element has a custom property. `var()` needs it. Without var(), no value is pending substitution, so a declaration that calls it is invalid, and a custom property's value is its text as written. That leaves `subst` and everything it calls dead. `var() fallbacks` makes `var(--x, y)` invalid. It costs nothing, because the fallback path is the same substitution code. The substitution functions other than var() and custom functions now need var(), and their checks in `namesOk` moved into seams of their own. Cycle detection doesn't split: without it, `--a: var(--a)` recurses until the stack overflows. var() inside shorthands doesn't split either: its own code is `expandPick`, about 100 bytes, and the rest is the expansion every shorthand uses.
- **Shorthands** (R30). One group per family: margin and padding, inset, border, border-radius, border-image, outline, gap, overflow, flex and flex-flow, the place-* shorthands, columns, container, background, background-position, animation, transition, font, white-space, text-align, text-decoration, list-style, line-clamp and caret. A stripped shorthand is an unknown property, the way grid's are, so its declaration is ignored and its longhands keep their values. Families with a hand-written expander lose it too. No engine change was needed. The box shorthands share one expander, so margin and padding cost only their table lines.
- **Color space conversion** (R31). With only sRGB colors left, `convert()` is always a copy, but it still reached the XYZ round trip and `pow`, `log`, `exp` and `atan` for every pair of spaces, because tty's `pack` converts every color. The cross-space and polar paths are now seams. Every color function and space other than named, hex and `rgb()` needs this group, and `scan.mjs` keeps it for animations, which interpolate in Oklab.
- **Property families** (R32). transforms, filters, anchor positioning, `clip-path` and `shape-outside`, and generated content (`content`, `quotes`, `counter-*`) are property groups like grid. Their grammars were the largest lines left in the data. `cursor` can't be one: tty passes it to `setEnvironment` as an inherited property, and `src/document.ts` throws for a property the engine doesn't know.

The mechanism notes:

- A group whose name ends in " properties" would join hill's tier-2 cut. R29 first named its root `custom properties`, which stripped var() from tier 2 and failed its gate. `cuts.mjs` now throws on such a name.
- A group that other groups need must be kept whenever they are. `scan.mjs` does that through `REQUIRES`. Putting a module such as `animations` into `REQUIRES` makes `closeCut` strip the module too, which hill's compiled reference does not do, so animations keep color conversion through the scan rule instead.

## Core systems as groups

R21 to R26 in the log. Each system is a root group, and its parts are groups that need it, so a page pays only for the parts it uses. A declaration that uses a stripped part is invalid, or a rule that needs it never applies. The baseline went from 84.7 to 70.3 KB.

- **Math functions** (R21, R22). The root stubs `mathOp` and `parseMath`, so calc() and every other math function is invalid. It also stubs simplification, computation and interpolation of math values, and the media query value reader. min()/max()/clamp(), round()/mod()/rem() and the exponential functions are sub-groups: their names leave the FNS word list, and their fold and compute helpers are seams. abs() and sign() stay in the root, because they are two lines of the scalar fold.
- **Colors** (R23). Named colors, hex and `currentcolor` always stay. rgb(), hsl()/hwb(), lab()/lch(), oklab()/oklch(), color-mix(), system colors and light-dark() are each a parse seam, plus their conversions in `values-color-space`. color-mix() needs oklab(), because a mix without `in` uses Oklab. Gradient `in <space>` keywords stay accepted, because only keywords would go and no code dies. A system color keeps its index seam returning an i32, because `-ansi-` colors reach the same lookup.
- **Conditions** (R24). @media, @supports and @container each enter through one or two functions. Stripping all three leaves the shared condition parser dead. Media features are in four families: user preference, pointer and hover, display, and device and window. A feature of a stripped family is unknown, so its query is false. Width, height, aspect-ratio, orientation and the `device-` features stay with @media. Range syntax (`width > 1px`) is its own group. Container query units are a group, because their units leave the UNITS list.
- **Gradients** (R25). `gradient()` is the root. Linear, radial and conic are each a geometry seam. The repeating forms and `in <space>` are one function each. Linear costs nothing alone, because its geometry is position and angle parsing that the other forms share.
- **Grid** (R26). A stripped grid property is unknown, so its declaration is ignored. Its line in the property table is flagged `x`, as the property groups do it. The groups are the track and placement longhands, `grid-template-areas`, `grid` and `grid-template`, and `grid-area`, `grid-row` and `grid-column`. The shorthands also lose their expanders. `display: grid` stays. repeat(), minmax(), line names and subgrid don't split. They are alternatives in the `<track-list>` grammar, which the generic grammar engine matches, so no code dies, and the only track-specific code is interpolation, which tier 2 already cuts.

The mechanisms these needed:

- `cuts.mjs` `SYSTEMS` lists groups that are cut only when a strip names them. They are not part of tier 2. `REQUIRES` says which groups need which, and `closeCut` cuts the groups that need a cut one. `strip.mjs`, `trim.mjs`, `scan.mjs` and `costs.mjs` all use it.
- A `with` stub applies only when another group is cut too. An example is the color-function half of math, which applies only with relative colors.
- A seam that returns a reference strips to `unreachable`. That is only safe where nothing reaches it at runtime, which is why system colors return an index instead.
- A system can list `properties`. `trim.mjs` flags them in place, the way a strip does. A group name ending in " properties" would join the tier-2 cut through hill's `tier2Cut` match, so the grid longhands group is not named that way.
- `subset.test.ts` gets `SUBSET_CUT` and a case list per group. Each case checks a value that differs from the full engine's, and every case was checked to fail on the unstripped engine.
- A module-level string can't drop out, even when only stripped code reads it. A function-local literal can. Zena doesn't fold `+` between literals, so a list split across lines is rebuilt on every call. R27 tried this for the system color list and was reverted: brotli already stored the three copies as one, so it saved nothing.

## Things to know

- Zena stores every string literal as an (offset, length) slice of one data blob, and reuses the bytes of a longer literal when one literal is a substring of another. `>`, `[`, `,`, `inf`, `||`, `!` and `calc-size()` were slices of the property table. Patching the table in place also changed those literals, and no value parsed. This was the cause of the old four-property keep list. `seams.mjs` now gives every literal that overlaps a patched byte its own copy at the end of the blob, so the list is gone.
- Strip can't constant-fold after a stub. With the data close to compiled, that is most of the gap between stripping and compiling.
- What data still differs: the 444 `;x;;;` lines (about 0.2 KB), alias pairs blanked in place rather than dropped (0.1 KB, because ALIASES has a fixed address), and the animation-type characters of removed properties (0.06 KB).
- wasm-opt's duplicate-function elimination merges seams that have the same body, so the seamed build turns it off, at a cost of 0.2 KB.
