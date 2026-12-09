# Vendored from @bomb.sh/tty

`ops.ts`, `color.ts` and `pointer-shape.ts` are copied byte for byte from `@bomb.sh/tty` at commit
`df5139d7a7751f5468f8a5ab318a715b023d8fe4` (MIT, Copyright 2025-2026 The Frontside Software, Inc). `test/pack.test.ts`
packs directives with them and checks that `engine/pack.zena` writes the same property group bytes. They are excluded
from formatting and linting so they stay identical; `color.ts` needs `hueful`, a dev dependency for that reason.
