# Benchmarks

The engine drives embedded terminal UIs, so it tracks two budgets: the WebAssembly payload size, and per-frame restyle time on a 60 fps budget (16.7 ms for the whole stack). Three scripts measure them, each supporting `--base <git ref>` or `--base-wasm <file>` to compare against another build.

| Script | Measures |
| --- | --- |
| `pnpm size` (`scripts/size.ts`) | `css.wasm` raw, gzip -9, and brotli -11 bytes per section; `--top N` lists the largest functions |
| `pnpm bench:frame` (`scripts/frame.ts`) | per-frame cost of TUI scenarios on a ~1,000-element tree, plus import and cold start |
| `pnpm bench` (`scripts/bench.ts`) | tokenizer throughput on `corpus/synthetic.css` |

Run them on Node 22.23+ (`devEngines`). Pass `--json` for machine-readable output.

## Workflow

1. Run `pnpm build:engine`, then record the base: `pnpm size --base main` and `pnpm bench:frame --base main`. The first run against a commit builds its engine into `build/base/`.
2. Edit the engine, then run `pnpm build:engine` (which compiles `build/css.wasm` and `src/wasm.ts`).
3. Rerun both against the base. Keep a change only if it holds its gains in brotli and does not regress frame p50.

To inspect binary size by function, run `NAMES=1 ./scripts/build.sh` (writes `build/named/css.wasm`) and then `pnpm size --top 40` (requires [twiggy](https://github.com/rustwasm/twiggy)). To profile CPU time with function names, run `pnpm bench:frame --base-wasm build/named/css.wasm --runs 1 --cpu-prof`, then `node scripts/profile.ts build/prof`.

### Frame scenarios

Each frame calls `setTime`, applies one mutation, calls `update()`, and reads `packedStyle()` for every element `update()` returned.

| Scenario | Mutation | Target cost |
| --- | --- | --- |
| `idle` | none; only a spinner animation ticks | near zero |
| `select` | selected row moves: two class changes, transition starts on four cells | rows touched, independent of tree size |
| `hover` | hovered row moves: two class changes | rows touched, independent of tree size |
| `pointer` | hovered row moves via `:hover` state bits | rows touched, independent of tree size |
| `focus` | keyboard focus moves one sidebar item (`:focus`, `:focus-visible`) | items touched, independent of tree size |
| `progress` | one inline custom property changes | one element |
| `widen` | viewport grows by a column, crossing no media query | near zero |
| `resize` | viewport crosses a media query | full restyle |
| `toggle` | one row's selection toggles every frame for 1,000 frames | flat over the run |

`--rows` scales the table size so you can check that local mutations stay constant as the tree grows.

## Current numbers

Sizes measured on Apple Silicon (Node 22.23):

| Metric | Result |
| --- | --- |
| `css.wasm` | 286,328 B raw; 111,339 B gzip -9; 96,133 B brotli -11 |
| `code` section | 223,970 B raw (~83% of brotli) |
| `data` section | 54,347 B raw |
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
| `toggle` | — | 0.10 | 0.12 |
