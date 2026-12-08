# Benchmark corpus

`synthetic.css` is the deterministic stylesheet that the Rust/lexbor CSS spike (`natemoo-re/css` at `e872869`) generates in `demo/bench.mjs`: 46,389 bytes and 1,151 top-level class rules, mixed with nesting, `@media`, `@container`, `@keyframes` and `@supports` blocks.

It is committed byte for byte, so results compare directly with the spike's. `.prettierignore` keeps the formatter away from it.

It is synthetic, so it does not cover `:has()`, deep nesting or large real-world stylesheets.
