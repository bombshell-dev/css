# Benchmark corpus

`synthetic.css` is a deterministic 46,389-byte stylesheet with 1,151 top-level class rules, mixed with nesting, `@media`, `@container`, `@keyframes` and `@supports` blocks.

It is committed as-is so tokenizer benchmarks (`pnpm bench`) stay reproducible. `.prettierignore` keeps the formatter away from it.

It is synthetic, so it does not cover `:has()`, deep nesting or large real-world stylesheets.
