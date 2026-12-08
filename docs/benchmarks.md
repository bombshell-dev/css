# Benchmarks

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
