# Vendored html atoms

`html-atoms.json` is `test/atoms.json` from `@bomb.sh/html` at commit
`167886b08d48ed90338f82415b38be79e9eeab9b`, byte for byte. It lists html's pinned atom ids in order: the name at index
`i` has id `i + 1`, and 0 means "not an atom". A name with uppercase letters is the SVG or MathML spelling of the
lowercase name just before it, so its id is that name's id plus one.

html only ever appends to the list, so a newer copy must keep this one as a prefix. To update, copy the file from
html, record the new commit here, and run `node scripts/gen/atoms.mjs`.
