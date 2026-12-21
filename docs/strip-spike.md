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
- The full seamed engine is 129.5 KB. Stripping everything gives a **baseline of 84.7 KB** (90.7 KB before the data work below).
- Stripping the tier-2 set gives 97.3 KB, against 92.3 KB compiled (103.0 KB before). Its data is 15.3 KB, against 14.2 KB compiled (20.9 KB before). Most of the 5 KB that is left is code: 79.2 KB stripped against 75.6 KB compiled, which is constant folding after a stub that a plain-JS strip doesn't do.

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
| animations | 21.5 | 12.2 |
| substitution functions other than var() | 2.1 | 3.9 |
| style() and scroll-state() container queries | 0.4 | 2.1 |
| custom functions | 1.9 | 1.9 |
| progress(), calc-mix(), random() and the sibling functions | 1.8 | 1.8 |
| shorthands whose longhands are all gone | 1.4 | 1.4 |
| language, direction and heading pseudo-classes | 1.3 | 1.1 |
| shadow trees and custom states | 1.1 | 0.9 |
| @property | 1.3 | 0.8 |
| color spaces beyond the CSS Color 4 core | 0.7 | 0.8 |
| images other than url() and gradients | 0.5 | 0.6 |
| writing mode and fine typography properties | 0.5 | 0.6 |
| @scope | 0.6 | 0.5 |
| calc-size() | 1.0 | 0.5 |
| timeline, trigger, scroll snap and other properties | 0.4 | 0.4 |
| speech, paged media, ruby and math properties | 0.2 | 0.3 |
| relative colors, color(), alpha(), contrast-color(), color-layers() | 0.4 | 0.3 |
| SVG presentation attributes | 0.2 | 0.3 |
| @custom-media | 0.2 | 0.2 |
| SVG painting and mask properties | 0.2 | 0.2 |
| writing modes and direction | 0.2 | 0.1 |
| @supports functions | 0.1 | 0.1 |
| -webkit- properties | 0.1 | 0.1 |
| trigonometric functions | 0.3 | 0.1 |
| -webkit- aliases | 0.1 | 0.1 |
| @namespace | 0.2 | 0.1 |
| transforms that need a decomposed matrix | 1.0 | 0.1 |
| pseudo-elements | 0.1 | 0.0 |
| shapes, shadows, filters, images and grid tracks interpolation | 7.4 | 0.0 |
| gap rule, border, corner and intrinsic size properties | 0.1 | 0.0 |

The full engine minus the baseline is 38.8 KB. The marginals add up to 31.8 KB, and the 7 KB difference is code that two or more groups share.

## What the 84.7 KB baseline is

About 15.0 KB of it is data and 67.1 KB is code. The module table below was measured against the 90.7 KB baseline. The code is mostly systems every page uses. These are estimates from `modules.mjs`, which removes the calls into a module and counts what dies. They are not seams yet:

| system | estimated size |
|---|---:|
| selector matching | 9.2 |
| var() and custom properties | 7.7 |
| math functions (calc and friends) | 7.5 |
| shorthand expansion | 5.7 |
| colors beyond named and hex | 4.6 |
| media and @supports conditions | 3.6 |
| images and gradients | 1.7 |
| container queries | 1.1 |
| grid | 0.8 |

So "build the whole engine from a base plus feature modules" looks possible, but the base won't get much under about 70 KB. Only math, colors, images, container queries and grid could leave it, together about 15 KB, and each needs sentinel design so a page that uses it fails cleanly.

## Things to know

- Zena stores every string literal as an (offset, length) slice of one data blob, and reuses the bytes of a longer literal when one literal is a substring of another. `>`, `[`, `,`, `inf`, `||`, `!` and `calc-size()` were slices of the property table. Patching the table in place also changed those literals, and no value parsed. This was the cause of the old four-property keep list. `seams.mjs` now gives every literal that overlaps a patched byte its own copy at the end of the blob, so the list is gone.
- Strip can't constant-fold after a stub. With the data close to compiled, that is most of the gap between stripping and compiling.
- What data still differs: the 444 `;x;;;` lines (about 0.2 KB), alias pairs blanked in place rather than dropped (0.1 KB, because ALIASES has a fixed address), and the animation-type characters of removed properties (0.06 KB).
- wasm-opt's duplicate-function elimination merges seams that have the same body, so the seamed build turns it off, at a cost of 0.2 KB.
