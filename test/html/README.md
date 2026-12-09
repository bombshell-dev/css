# Vendored from @bomb.sh/html

`serialize.ts` is `src/serialize.ts` from `@bomb.sh/html` at commit `167886b08d48ed90338f82415b38be79e9eeab9b`, copied
byte for byte. It imports nothing, and serializes any tree read through a `TreeSource`. `test/tree-source.test.ts` runs
it over the tree store's `TreeSource<number>` to check that html's serializer can read the store. css doesn't depend on
html.
