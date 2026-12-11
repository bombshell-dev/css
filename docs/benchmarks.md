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
`pnpm bench:frame --base-wasm build/named/css.wasm --only select --runs 1 --cpu-prof` writes a profile to
build/prof/ with engine function names. The named build has the same code as the shipping one.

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
| `progress` | one inline custom property changes | one element |
| `resize` | the viewport crosses a media query | a full restyle |

`--rows` scales the table: a local change should cost the same at `--rows 800` as at 200.

## Current state

`ac8bf62`, measured 2026-12-10 on an Apple Silicon Mac, Node 22.23.

| | Result |
| --- | --- |
| css.wasm | 427,752 B; gzip -9 159,324; brotli -11 134,555 |
| code section | 319,966 B (109,414 brotli alone), 81% of brotli |
| data section | 97,518 B (22,251 brotli alone), mostly the property table |
| import, then build + first frame (1,029 elements) | ~40 ms, then ~50 ms |

Frame p50 by tree size (ms):

| Scenario | ~280 elements | ~1,030 elements | ~4,030 elements |
| --- | --- | --- | --- |
| `idle` | | 0.02 | |
| `select` | 3.2 | 7.2 | 29 |
| `progress` | 2.4 | 4.5 | 5.1 |
| `resize` | 3.1 | 9.1 | 42 |

`select` and `resize` grow with the tree, though `select` changes about 16 elements. A profile of `select` at 4,030
elements spends 36% in animation bookkeeping (`animSample`, `ownsAny`, `runningFor`) and 13% computing sibling
positions for `:nth-child`. With both removed from the stylesheet, `select` still grows from 0.9 ms at 280 elements
to 37.7 ms at 8,030.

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
