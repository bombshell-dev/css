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
- The full seamed engine is 129.8 KB. Stripping everything gives a **baseline of 70.3 KB**, or 66.1 KB rebuilt from source. It was 84.7 KB before the core systems became groups (below) and 90.7 KB before the data work.
- Stripping the tier-2 set gives 97.7 KB, against 92.3 KB compiled (103.0 KB before). The core-system seams added 0.4 KB of that; it was 97.3 KB without them. When it was measured at 97.3 KB, its data was 15.3 KB against 14.2 KB compiled (20.9 KB before), and most of the 5 KB that is left is code: 79.2 KB stripped against 75.6 KB compiled, which is constant folding after a stub that a plain-JS strip doesn't do.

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
| animations | 21.7 | 12.9 |
| math functions | 7.0 | 4.1 |
| substitution functions other than var() | 2.2 | 4.1 |
| @container | 1.0 | 4.0 |
| @media | 0.7 | 3.3 |
| @supports | 0.2 | 2.9 |
| style() and scroll-state() container queries | 0.4 | 2.2 |
| custom functions | 1.7 | 2.0 |
| relative colors, color(), alpha(), contrast-color() and color-layers() | 0.3 | 2.0 |
| progress(), calc-mix(), random() and the sibling functions | 1.8 | 1.9 |
| timeline, trigger, scroll snap and other properties | 1.6 | 1.7 |
| writing mode and fine typography properties | 1.4 | 1.6 |
| shorthands whose longhands are all gone | 1.5 | 1.5 |
| hsl() and hwb() | 0.5 | 1.3 |
| lab() and lch() | 0.2 | 1.3 |
| oklab() and oklch() | 0.8 | 1.2 |
| language, direction and heading pseudo-classes | 1.2 | 1.2 |
| SVG painting and mask properties | 1.0 | 1.1 |
| color-mix() | 0.5 | 1.1 |
| gap rule, border, corner and intrinsic size properties | 1.1 | 1.1 |
| shadow trees and custom states | 0.8 | 0.9 |
| @property | 1.2 | 0.9 |
| color spaces other than srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch and xyz | 0.6 | 0.8 |
| speech, paged media, ruby and math properties | 0.6 | 0.8 |
| rgb() and rgba() | 0.2 | 0.8 |
| images other than url() and gradients | 0.6 | 0.7 |
| grid and grid-template shorthands | 0.4 | 0.7 |
| @scope | 0.5 | 0.5 |
| container query units | 0.0 | 0.5 |
| gradients | 0.6 | 0.4 |
| calc-size() | 1.0 | 0.4 |
| min(), max() and clamp() | 0.4 | 0.3 |
| radial gradients | 0.2 | 0.3 |
| grid-area, grid-row and grid-column shorthands | 0.1 | 0.3 |
| grid track and placement longhands | 1.0 | 0.3 |
| @supports functions | 0.1 | 0.2 |
| writing modes and direction | 0.2 | 0.2 |
| @custom-media | 0.3 | 0.2 |
| trigonometric functions | 0.1 | 0.2 |
| round(), mod() and rem() | 0.1 | 0.2 |
| pseudo-elements | -0.0 | 0.1 |
| @namespace | 0.2 | 0.1 |
| SVG presentation attributes | 0.2 | 0.1 |
| gradient interpolation methods | 0.1 | 0.1 |
| pow(), sqrt(), hypot(), log() and exp() | 0.1 | 0.1 |
| -webkit- properties | 0.0 | 0.1 |
| device and window media features | -0.0 | 0.1 |
| -webkit- aliases | 0.3 | 0.1 |
| interpolation of shapes, shadows, filters, images and grid tracks | 7.5 | 0.1 |
| light-dark() | -0.1 | 0.1 |
| grid template areas | 0.6 | 0.1 |
| pointer and hover media features | 0.0 | 0.0 |
| repeating gradients | -0.1 | 0.0 |
| linear gradients | -0.0 | 0.0 |
| user preference media features | 0.1 | 0.0 |
| display media features | 0.1 | 0.0 |
| conic gradients | 0.0 | 0.0 |
| range syntax in queries | 0.2 | 0.0 |
| system colors | 0.0 | -0.0 |
| interpolation of transforms that need a matrix decomposed | 1.0 | -0.2 |

The full engine minus the baseline is 59.5 KB. The marginals add up to 63.1 KB. A sub-group's marginal is measured with the groups it needs kept: `min(), max() and clamp()` is added back to a baseline that has math functions.

## What the 70.3 KB baseline is

About 13.9 KB of it is data and 53.5 KB is code. Rebuilt from source after the strip (`costs.mjs --reopt`), the baseline is **66.1 KB**. What is left is mostly what every page uses: the cascade, the value grammar, selector matching and var(), shorthand expansion, and the property and named-color tables. Selector matching and var() are the next climb.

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
