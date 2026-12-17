# Benchmarks

The engine drives embedded terminal UIs, so it has two budgets: the payload it adds to a CLI, and its share of a 60 fps
frame (16.7 ms for the whole stack: `@bomb.sh/html`, `@bomb.sh/tty`, layout and the app). Three scripts measure them.
Each compares the working tree against another engine, so a change can be judged by its delta.

| Script | Measures |
| --- | --- |
| `pnpm size` (`scripts/size.ts`) | css.wasm raw, gzip -9 and brotli -11, per section; `--top N` lists the largest functions |
| `pnpm bench:frame` (`scripts/frame.ts`) | per-frame cost of TUI scenarios on a ~1,000-element tree, plus import and cold start |
| `pnpm bench` (`scripts/bench.ts`) | tokenizer throughput on `corpus/synthetic.css` |

Both `size` and `bench:frame` take `--base <git ref>` (that commit's src/ and engine) or `--base-wasm <file>` (a wasm
under the working tree's src/), and `--json` for machines. Run them on Node 22.23+ (`devEngines`).

## Workflow

1. Record the base: `pnpm size --base main` and `pnpm bench:frame --base main`.
2. Change the engine, then `./scripts/build.sh` and `node scripts/bundle.mjs`. The frame benchmark and the API tests
   load src/wasm.ts, so a stale one measures the old engine.
3. Rerun both against the base. Keep a change only if it holds its gains in brotli (raw can shrink while brotli
   grows) and does not regress frame p50.

Where the bytes are: `NAMES=1 ./scripts/build.sh` writes build/named/css.wasm, then `pnpm size --top 40` lists its
largest functions (needs [twiggy](https://github.com/rustwasm/twiggy): `cargo install twiggy`). Where the time is:
`pnpm bench:frame --base-wasm build/named/css.wasm --runs 1 --cpu-prof` writes a profile to build/prof/ with engine
function names, and `node scripts/profile.ts build/prof` lists the functions with the most self and inclusive time.
The named build has the same code as the shipping one. Profile the full scenario sequence as well as `--only`: state
left by one scenario (such as finished transitions) can slow the next.

Noise: the build is deterministic, so size is exact; brotli can still move 50 to 150 B for an unrelated edit, so watch
the code section's trend as well. Frame times are medians over runs (`--runs`, default 3) of each scenario's p50, p95
and max; p95 and max swing with GC and machine load, so compare p50 and rerun on a quiet machine. CI will run these on
CodSpeed later.

### Frame scenarios

Each frame calls `setTime`, applies one mutation, calls `update()` and reads `packedStyle()` for every element it
returns, as a renderer would.

| Scenario | Mutation | Should cost |
| --- | --- | --- |
| `idle` | none: only the spinner's animation runs | almost nothing |
| `select` | the selected row moves: two class changes, a transition starts on four cells | the rows touched, not the tree |
| `hover` | the hovered row moves: two class changes | the rows touched, not the tree |
| `pointer` | the hovered row moves as `:hover`: two state changes | the rows touched, not the tree |
| `focus` | keyboard focus moves one sidebar item: `:focus` and `:focus-visible` | the items touched, not the tree |
| `progress` | one inline custom property changes | one element |
| `widen` | the viewport grows by a column, crossing no media query | almost nothing |
| `resize` | the viewport crosses a media query | a full restyle |
| `toggle` | one row's selection toggles each frame for 1,000 frames: a transition starts or is cancelled on four cells | the row, flat over the run |

`--rows` scales the table: a local change should cost the same at `--rows 800` as at 200.

## Current state

Sizes measured 2026-12-17, frames 2026-12-10, on an Apple Silicon Mac, Node 22.23.

| | Result |
| --- | --- |
| css.wasm | 284,025 B; gzip -9 110,567; brotli -11 95,486 |
| full.wasm, with what docs/subset.md leaves out | 422,124 B; gzip -9 156,129; brotli -11 133,472 |
| code section | 221,573 B raw, about 83% of brotli |
| data section | 54,347 B, mostly the property table |
| import, then build + first frame (1,029 elements) | ~30 ms, then ~33 ms |

Frame p50 in ms (p95 within 0.2 ms of p50 except `resize`):

| Scenario | 279 elements | 1,029 elements | 4,029 elements |
| --- | --- | --- | --- |
| `idle` | 0.02 | 0.02 | 0.01 |
| `select` | 0.22 | 0.23 | 0.22 |
| `hover` | 0.07 | 0.07 | 0.09 |
| `pointer` | 0.10 | 0.07 | 0.09 |
| `focus` | 0.06 | 0.04 | 0.04 |
| `progress` | 0.07 | 0.08 | 0.08 |
| `widen` | 0.03 | 0.03 | 0.04 |
| `resize` | 1.0 | 3.3 | 13.7 |
| `toggle` | not run | 0.10 | 0.12 |

A local change costs the same at any tree size. Before restyle invalidation was scoped (`023c610`), `select` cost 2.8,
6.6 and 27 ms and `hover` 2.4, 7.7 and 36 ms at these sizes: a class change restyled the whole document whenever any
selector read `class`, every element's restyle scanned every animation in the document, and finished animations
marked their targets for restyle on every frame. Until `:hover` and `:focus` changes were scoped the same way,
`pointer` and `focus` cost 3.3 and 14 ms at the larger sizes: a state change any selector read restyled everything.
`toggle` cost 2.4 ms p50 and 8.5 ms p95 at 1,029 elements before CSS animations were freed: each cancelled
transition stayed on its cell, so every restyle of the row walked all of them
(docs/contracts.md#lifetime-of-css-animations). `resize` across a media query still restyles every element, at
about 3.4 µs each.

## Baseline: the Rust/lexbor spike

`natemoo-re/css` at `e872869`. The front-end is lexbor (C), with Rust semantics on top. The runtime is `cssparser` 0.37 plus `parcel_selectors` 0.28.3, shipped as a WIT component built with nightly `-Z build-std` and `wasm-opt -Oz`. Measured 2026-12-08 on an Apple Silicon Mac, Node 24.16, with the machine idle.

| | Result |
| --- | --- |
| artifact | 214,412 B; gzip -9 88,798; brotli -11 76,435; 0 imports |
| compile, wasm (`corpus/synthetic.css`) | 3.4–3.6 ms median of 50 |
| compile, native (`compile_time` example) | 2.74 ms median of 30 |
| compute-tree, 18 nodes against the compiled corpus | 0.076–0.084 ms per frame, 4.2–4.6 µs per node |
| memory over 2,000–5,500 frames | 0 bytes of growth |

Compile means CSS text to postcard IR: nesting expansion, typed conditions and canonical values. Compute-tree means cascade, inheritance and `var()` for every node of a flat tree in one call.
