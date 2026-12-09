# Implementation plan

The engine replaces the Rust/lexbor spike ([spike notes](spike/README.md), [baseline](benchmarks.md)). It has two
halves, as the spike did: compile (CSS text to a compiled stylesheet) and compute (cascade a flat node tree against
it). The tokenizer is done (`engine/tokenizer.zena`). This page orders the rest so that most of it can be built in
parallel.

## Phase 0: contracts (done)

[Contracts](contracts.md) holds the shared data shapes, each slice's entry points and the files each slice owns.
`engine/layout.zena` holds the constants, the four slice modules are stubs that compile, and `engine/probe.zena`
builds a test engine that exposes every slice. Decisions made in phase 0:

- The token buffer is the shared input: sub-parsers take token ranges, not text.
- Compiled records are self-contained (atoms and their own copies) and never point into the scratch token buffer.
- Names are interned in a local atom table. Sharing one with `@bomb.sh/html` is deferred.
- Conformance: `../ui`'s `@bomb.sh/web-platform-tests` pins a WPT checkout that includes `css-syntax`,
  `selectors`, `mediaqueries`, `css-nesting`, `css-cascade` and `css-color`. Those tests drive a DOM and CSSOM, so
  wave 1 reads them as case lists. Once a CSSOM adapter exists (wave 2), they run as written.

## Wave 1: independent slices (parallel)

Each slice owns its own `engine/<slice>.zena`, `test/<slice>.test.ts` and decoder module. It touches only its own
stub in `engine/main.zena` and `src/engine.ts`. Each slice proves itself the way the tokenizer did: hand-written
cases, a spec-derived reference written without seeing the engine, and a differential fuzz.

| Slice | Spec | Input → output | Notes |
| --- | --- | --- | --- |
| A. Stylesheet parser | CSS Syntax 3 §5, CSS Nesting parsing | tokens → parsed stylesheet | Blocks, at-rules, declarations, `!important`, nested rules, error recovery. |
| B. Selectors | Selectors 4 | token range → compiled selector + specificity | `:is` `:where` `:not` `:has` `:nth-*`, attribute matchers, `&`. Fixes the spike's `:has()` specificity of 0. |
| C. Conditions | Media Queries 4/5, Container Queries, `@supports` | token range → condition tree; evaluator | Evaluation against the environment record. `@supports` property checks wait for D. |
| D. Values | Values 4, Color 4/5 | token range → canonical value | Correctly rounded number parsing, units, colors (hex, `rgb`, `hsl`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `color-mix`, `light-dark`). |
| E. Tokenizer speed | — | — | Character-class table, SIMD scans, a cheaper host decode. Touches only `tokenizer.zena` and the token decoder. |

## Wave 2: integration (needs wave 1)

| Slice | Needs | Output |
| --- | --- | --- |
| F. Nesting expansion | A, B | Flat rules with resolved `&` and conditions attached. |
| G. Matcher and rule index | B, node layout | Matches over the flat tree, a rule index keyed on the rightmost compound. |
| H. Cascade and compute | A, D, G | Origins, `@layer`, specificity, order, `!important`, inheritance, `var()`. |
| I. Host API | F, H | A `compile` / `prepare` / `compute` shape for TypeScript, and the WIT question. |
| J. CSSOM adapter and WPT | F, G, H | Enough CSSOM for `@bomb.sh/web-platform-tests` to run the CSS suites against the engine. |

F and G can run in parallel. H needs G. I can start its API sketch in wave 1.

## Wave 3

`@keyframes`, `@layer` statements, container-query feedback from layout, and a size, speed and correctness
comparison against the spike baseline.

## Merging parallel work

- `src/wasm.ts` is generated, so every branch changes it. Merge with the other side's version, then rerun
  `pnpm build:engine`.
- Slices branch from this branch and merge back locally. There is no remote yet.
