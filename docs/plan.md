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
| G. Matcher and rule index | B | A tree store that JS mutates (TreeSink writes, TreeSource reads, per-node dirty bits), matching against it, and a rule index keyed on the rightmost compound with a dependency summary. |
| H. Cascade and compute | A, D, F, G | Origins, `@layer`, specificity, order, `!important`, inheritance, `var()`, recomputing only dirty elements. |
| I. Host API | F, H | A `compile` / `prepare` / `compute` shape for TypeScript that fits ui's document lifecycle, and the WIT question. |
| J. CSSOM adapter and WPT | F, G, H | Enough CSSOM for `@bomb.sh/web-platform-tests` to run the CSS suites against the engine. |

F and G can run in parallel. H needs G. I can start its API sketch in wave 1.

### Invalidation

ui's rendering RFC ([bombshell-dev/ui#168](https://github.com/bombshell-dev/ui/issues/168)) puts this engine in its
Style phase and gives each node three dirty bits: `Style`, `ChildStyle` (propagates to the root) and `Build`
(propagates to the root). The tree store (G) holds the bits and sets `Style` on attribute, class, state, tree and
text changes. A subtree connecting to the document is marked dirty throughout, and disconnected nodes carry no bits.
The rule index (G) reports which features any selector depends on.

- H recomputes only `Style` elements, found by walking `ChildStyle` branches, and sets `Build` where a computed
  style changed. It can also compute one element and its ancestors on demand, for a synchronous `getComputedStyle()`.
  Inheritance spreads `Style` only for properties ui resolves; tty resolves inherited color itself.
- A stylesheet change dirties the whole document, and so does a state or tree change that some selector depends
  on. An attribute change (class and id included) dirties only what selectors reading it can reach: the element, its
  descendants, or its parent's. Keying by class value and by pseudo-class comes later, measured with
  `scripts/frame.ts`.
- A compiled stylesheet says whether any condition depends on the viewport, so a resize dirties nothing otherwise.

### Output: the style IR

Styling and layout are meant to end up in tty, the render layer. tty is C compiled to its own wasm module. H's
computed styles are therefore an IR of packed, self-contained style records rather than JS objects. That IR is the
seam that lets style ownership move between ui and tty: today ui's Build turns records into tty ops, later tty reads
the records directly, and in the end tty takes CSS-shaped input itself. Records hold no pointers into this engine's
memory, so a host can copy their bytes into tty's memory. The engine has no imports and can't share memory with tty.

Prior decisions (the 2026-08-27 `@clack/css` design in the ui repo) shape what H should build:

- tty owns the wire format. A packed style record is a property mask plus words, byte-compatible with tty's element
  property groups (`CLAYTERM_PROP_*` in tty's `src/clayterm.h`, packed by `OP_OPEN_ELEMENT` in `ops.ts`).
  `DEFINE_STYLE`, which hands tty a style record once rather than repeating it per element, is a future tty spec
  change.
- Turning declarations into packed words is a pure function at the boundary, so the binary form can slot in without
  changing the cascade. H keeps two layers: computed values for every CSS property, and the packing into the subset
  tty expresses.

## Wave 3

`@keyframes`, `@layer` statements, container-query feedback from layout, and a size, speed and correctness
comparison against the spike baseline.

## Merging parallel work

- `src/wasm.ts` is generated, so every branch changes it. Merge with the other side's version, then rerun
  `pnpm build:engine`.
- Slices branch from this branch and merge back locally. There is no remote yet.
