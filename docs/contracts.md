# Engine contracts

This page is the shared ground for the wave 1 slices in [the plan](plan.md). It defines what each slice reads,
what it writes and which files it owns. `engine/layout.zena` holds the constants. When this page and the code
disagree, the code is right and this page needs a fix.

A slice can change its own private records freely. To change anything on this page, record the change in the
slice's report so the integrator can accept it and update this page.

## Conventions

- Every module is Zena in `engine/`, built by `scripts/build.sh` into three engines. `build/css.wasm` ships and holds
  only what the public API reaches, less the features `scripts/cuts.mjs` lists (docs/subset.md). `build/full.wasm` is
  the same ABI with those features. `build/probe.wasm` is the test engine (`engine/probe.zena`), which exposes every
  slice's entry points. This page describes the full engine. No engine has imports, and the build fails if one does.
- There is no `.wat`: everything is Zena, built with `zena build` and `wasm-opt`, as in `@bomb.sh/html` after its
  PR 7. Zena gaps the engine works around: no ternary, `/` is float division (use `divU`), an imported `var` can't
  be assigned, no `memory.copy`/`memory.fill` (use `memMove`), and no data segments (see static tables below). The
  full list, with what each workaround costs, is `docs/zena-compiler-issues.md` on html's
  `natemoo-re/zena-registry-publishing-e6e952` branch (`../html/.claude/worktrees/zena-registry-publishing-e6e952`).
- All addresses stay below 2 GiB, so i32 arithmetic on them never wraps.
- Failure unwinds. Code anywhere calls `fail(status)` (`engine/region.zena`), and the entry point's `try` turns it
  into a negative return. No internal function returns an error code for running out of memory.
- Case: CSS matches property names, at-rule names, element names (in HTML) and attribute names ASCII
  case-insensitively. Intern those with `atomLower`. Classes, IDs and custom property names are case-sensitive, so
  intern them with `atom`.

## Memory

```
[1024, 1536)  REG      region table (16 bytes per region)
[1536, 1704)  ENV      environment record (host writes)
[2048, 4096)  T_TOKENIZER  slice E's static tables (engine/chartable.zena)
[4096, 118784)   T_VALUES     slice D's static tables (engine/values-data.zena)
[118784, 131072) T_ATOMS      slice G's copy of html's atom names (engine/source-atoms.zena)
131072           IN_BASE  input, then the decoded-value arena (3 bytes per input byte)
...           regions  R_TOK, R_RULE, R_ASTR, R_ATOM, R_AIDX, R_SEL, R_COND, R_VAL, R_FLAT, R_NODE, R_NATTR,
                       R_NSTR, R_AMAP, R_RENT, R_RHASH, R_MOUT, R_NREC, R_NBYTES, R_NHASH, R_RDEP, R_CRULE,
                       R_CENT, R_CDECL, R_CNODE, R_CREC, R_CHASH, R_CSCR, R_CMEMO, R_CPACK, R_AVAL, R_CBUILD
```

The static tables span two memory pages; `loadValueTables` grows memory to `T_END` (= `IN_BASE`) before it copies
them, so it runs first.

A region grows in place (`regPush`) by moving every region above it. **Hold indices and offsets, never addresses,
across a push.** An address from `regBase` or `regPush` is good only until the next push to that region or a lower
one.

| Region | Lifetime | Owner | Contents |
| --- | --- | --- | --- |
| `R_TOK` | scratch | `tokens.zena` | token records |
| `R_RULE` | scratch | A | parsed stylesheet nodes |
| `R_ASTR`, `R_ATOM`, `R_AIDX` | persistent | `atoms.zena` | atom text, records, hash index |
| `R_SEL` | compiled | B | selector records |
| `R_COND` | compiled | C | condition records |
| `R_VAL` | compiled | D | value records |
| `R_FLAT` | compiled | F | flat style rules |
| `R_NODE`, `R_NATTR`, `R_NSTR` | persistent | G (`source.zena`) | the tree store: node records, attribute runs, string arena |
| `R_AMAP` | persistent | G (`match.zena`) | per css atom: the store's name id and attribute-value case flag |
| `R_RENT`, `R_RHASH`, `R_RDEP` | persistent | G (`ruleindex.zena`) | the rule index: entries, buckets, attribute-name dependencies |
| `R_MOUT` | scratch | G | `querySelectorAll` ids and rule index lookups; the store's compaction space |
| `R_NREC`, `R_NBYTES`, `R_NHASH` | persistent | G (`source-names.zena`) | the store's interned names: records, bytes, seeded hash index |
| `R_CRULE`, `R_CENT`, `R_CDECL` | persistent | H (`cascade-sheets.zena`) | every sheet's rule records, index entry to rule, expanded declarations |
| `R_CNODE`, `R_CREC`, `R_CHASH` | persistent | H (`cascade.zena`, `cascade-record.zena`) | per node: record, flags, font size, line height, root font size and line height, font weight, writing mode; computed style records; their hash table |
| `R_CSCR`, `R_CMEMO`, `R_CBUILD` | scratch | H | var() substitution output, an element's computed custom values, the record being built |
| `R_CPACK` | scratch | H (`pack.zena`) | a record packed as tty property groups |
| `R_AVAL` | persistent | `anim-store.zena` | keyframe, easing and transition values, copies of `R_VAL` records that outlive a sheet change |

### Static tables

Zena has no data segments, so a table (a character-class table, property names, named colors) ships as a string
literal that `loadBytes` (`engine/mem.zena`) copies to a fixed address at instantiation. Write a generator in
`scripts/gen/` on top of `zenaTable` (`scripts/gen/table.mjs`). It emits a Zena module that declares
`load<Name>()` and fails when the table overruns the owner's area. Commit the generated module. Each entry module
calls the loaders it needs from its `init()` (`let READY: boolean = init();`). `engine/main.zena` loads only what
the shipping API reads, and `engine/probe.zena` loads everything. Tables can also be filled by code in `init()` when
that is smaller than storing them.

Scratch regions are cleared by the next tokenize or parse. **Compiled records must never point into scratch**: they
hold atoms and their own copies of anything else. That rule keeps a compiled stylesheet valid after its source is
gone. When compiled regions get cleared and how several stylesheets coexist is the host API's question (wave 2,
slice I). For now, a compile may assume it owns them.

## Tokens (`engine/tokens.zena`)

`fillTokens(len)` tokenizes the input into `R_TOK`, ending with an EOF record, and returns the count. Slices read
tokens by index through these accessors:

| Accessor | Returns |
| --- | --- |
| `tokCount()` | records, EOF included; index `tokCount() - 1` is EOF |
| `tokKind(i)`, `tokFlags(i)` | `K_*` and `F_*` from `engine/tokenizer.zena` |
| `tokStart(i)`, `tokEnd(i)` | source byte offsets from `IN_BASE` |
| `tokValAddr(i)`, `tokValLen(i)` | the value, escapes decoded: ident, function name (no `(`), at-keyword and hash name (no `@`/`#`), string and url contents, dimension unit |
| `tokNumAddr(i)`, `tokNumLen(i)` | a numeric token's number text, for `parseNumber` |

A **token range** `[first, end)` is two token indices. `end` is at most the EOF index. Every sub-parser takes a
range and reads only inside it. Comments are not tokens. Whitespace is, so sub-parsers skip `K_WHITESPACE` where
their grammar allows it.

## Atoms (`engine/atoms.zena`)

| Function | Returns |
| --- | --- |
| `atom(p, n)`, `atomLower(p, n)` | the atom of `n` bytes at `p`, exact or ASCII-lowercased |
| `atomTok(i)`, `atomTokLower(i)` | the atom of token `i`'s value |
| `atomAddr(a)`, `atomLen(a)` | the atom's text |
| `atomFind(p, n, lower)` | the existing atom of `n` bytes at `p`, or -1; interns nothing |

Atoms are dense i32 ids from 0 and persist for the instance's lifetime. Sharing an atom table with
`@bomb.sh/html` is deferred. Code compares atoms as integers and never assumes particular ids.

## Slice A: stylesheet parser

**Owns** `engine/parser.zena`, `test/parser.ts`, `test/parser.test.ts` and its section of `engine/probe.zena`.

`parseStylesheet(): i32` parses the whole token buffer into `R_RULE` and returns the node count. It follows CSS
Syntax 3 §5 ("parse a stylesheet", "consume a list of rules", "consume a qualified rule", "consume an at-rule",
"consume a block's contents") with CSS Nesting's rules for style rules inside style rules.

Each node is 32 bytes (`NODE_*`):

| Field | Meaning |
| --- | --- |
| `NODE_KIND` | `NK_*` in the low byte, `NF_*` flags above it |
| `NODE_PARENT`, `NODE_CHILD`, `NODE_NEXT` | node indices, -1 for none |
| `NODE_NAME` | at-rule: its at-keyword token; declaration: its ident token; otherwise -1 |
| `NODE_FIRST`, `NODE_END` | rule: prelude range, whitespace-trimmed; declaration: value range, whitespace-trimmed, `!important` removed |
| `NODE_BLOCK` | rule: its `{` token; statement at-rule (`@import ...;`): -1 |

- Node 0 is `NK_SHEET`, and its range covers every token.
- Nodes are written in document order, each parent before its children, so a pre-order walk is a scan.
- Declarations set `NF_IMPORTANT` when they ended in `!important`.
- `NK_NESTED_DECLS` wraps declarations that come after a rule in the same block (CSS Nesting's nested declarations
  rule). Its name, range and block are -1.
- Every block, an at-rule's included, is parsed the same way, as the spec's "consume a block's contents": rules and
  declarations, whatever the at-rule. Which children an at-rule may hold (`@font-face` only declarations, an unknown
  at-rule none) is its grammar's question, for the integration step.
- The parser doesn't validate preludes or values. A qualified rule whose prelude later fails selector compilation
  is dropped by the integration step (wave 2, slice F), not here.

**Test oracle:** a TypeScript reference written straight from the spec without reading the engine
(`test/reference-parser.ts`), compared with the engine in a differential fuzz.

## Slice B: selectors

**Owns** `engine/selectors.zena`, `test/selectors.ts`, `test/selectors.test.ts` and its probe section.

The functions in `engine/selectors.zena` are the contract: `compileSelectorList`, `compileNestedSelectorList`,
`compileSupportsSelector` (for `@supports selector()`, where `:is()` and `:where()` don't forgive), `resolveNesting`,
`selFirst`, `selNext` and `specificity`. B defines and documents the record layout in
`engine/selectors.zena`, aimed at a matcher that walks right to left (wave 2, slice G). It should cover:

- type, universal, class, ID and attribute selectors (all matchers, plus `i`/`s` flags)
- the combinators ` `, `>`, `+`, `~`
- `:is`, `:where`, `:not`, `:has` (with `:has` getting real specificity), `:nth-child`, `:nth-last-child`,
  `:nth-of-type`, `:nth-last-of-type` (An+B, plus `of S`)
- `&`
- the user-action and tree-structural pseudo-classes as one kind with an atom
- pseudo-elements, parsed and kept: the cascade computes one on demand (`cascadeComputePseudo(el, pe)`) with only the
  properties CSS Pseudo 4 lets it take (`engine/match-pseudo.zena`)
- Selectors 4 and 5 and the HTML pseudo-classes: `:lang()` with wildcards, `:dir()`, `:heading()`, the form, link and
  state pseudo-classes, `:has-slotted`, `:host()` and `:host-context()`, view transition and highlight
  pseudo-elements with their arguments, and which pseudo-classes may follow which pseudo-element

`:is` and `:where` take forgiving lists.

**Test sources:** hand-written cases, then `wpt/css/selectors/parsing/` in `../ui`'s `@bomb.sh/web-platform-tests`
checkout, read as a case list (it runs through CSSOM, which the engine doesn't have yet).

## Slice C: conditions

**Owns** `engine/conditions.zena`, `test/conditions.ts`, `test/conditions.test.ts` and its probe section.

The functions in `engine/conditions.zena` are the contract: `compileMediaQueryList`, `evalMedia`,
`compileContainer`, `containerName`, `evalContainer` and `evalSupports`. Evaluation is Kleene (`K3_*`). The
environment record at `ENV`:

| Field | Type | Meaning |
| --- | --- | --- |
| `ENV_WIDTH`, `ENV_HEIGHT` | f64 | viewport in CSS px, NaN when unknown |
| `ENV_DPPX` | f64 | resolution |
| `ENV_SCHEME` | i32 | 0 light, 1 dark |
| `ENV_REDUCED_MOTION` | i32 | 0 no-preference, 1 reduce |
| `ENV_MEDIA` | i32 | the media type: 0 screen, 1 print |
| `ENV_CONTRAST` .. `ENV_RESIZABLE` | i32 | one per Media Queries 5 feature, offsets 36 to 148 (`engine/layout.zena`) |
| `ENV_DEVICE_WIDTH`, `ENV_DEVICE_HEIGHT` | f64 | the output device, NaN: the viewport's |

`ENV_SIZE` is 168. `envDefaults` writes the non-zero defaults (NaN sizes, resolution 1, 8 bits of color, a fine
pointer present, one viewport segment, resizable) when an instance starts. C may add fields after these. Report each
addition.

Every Media Queries 5 feature parses and evaluates: range features as ranges, discrete ones by keyword, and the legacy
device features. Lengths keep their units in the compiled record and resolve when evaluated: `em` and `rem` at
16px for media queries, and against the container's font metrics for container queries. `@custom-media`
(`compileCustomMedia`, `customMediaSet`, `customMediaClear`) defines `(--name)` references; an undefined name is
unknown, and a cycle is false.

Container queries (`compileContainer`) compile a list of `<container-condition>`s, each a name and a condition of
size features, `style()` queries and `scroll-state()` queries. `containerNeeds` gives the axes and kinds a condition
reads (`NEED_*`), from which the cascade picks each condition's container. `containerContext` and `containerUnits` set
the container's size, writing mode, scroll state and font metrics before `evalContainer`; a `style()` query's result
is set by the cascade (`containerStyleFirst/Next/Result`) before evaluation.

Length units in queries resolve against fixed values until computed values exist: `em` and `rem` at 16px. Range
syntax, `not`, `and`, `or`, `only` and the legacy `min-`/`max-` forms are in scope. `@supports` uses
`declSupported` from slice D for declaration tests, and `selector()` uses slice B's `compileSelectorList`. With the
other slice still a stub, those tests read false.

## Slice D: values

**Owns** `engine/values.zena` (and any `engine/values-*.zena` it splits into, including `engine/values-data.zena`
for its tables at `T_VALUES`), the generator that writes it (`scripts/gen/values.mjs`, with
`scripts/gen/values-props.txt`), `test/values.ts`, `test/values.test.ts` and its probe section.

The functions in `engine/values.zena` are the contract: `propertyId`, `compileValue`, `declSupported` and
`parseNumber`. D owns the property table: ids, names, whether each property is inherited, and initial values. Start
with the properties the corpus and `@clack/ui` use. Canonical values in scope:

- numbers, correctly rounded
- percentages
- lengths with absolute and font-relative units
- colors: hex, named, system, `rgb`/`hsl`/`hwb`, `lab`/`lch`/`oklab`/`oklch`, `color()`, relative colors, `alpha()`,
  `color-mix`, `light-dark`, `contrast-color`, `currentcolor`; `engine/values-color-compute.zena` resolves them
- keywords as atoms
- strings and urls
- comma- and space-separated lists
- math functions as trees (CSS Values 4 and 5: `calc()`, `min()` to `exp()`, `progress()`, `calc-mix()`, `random()`,
  `sibling-index()`, `sibling-count()`, `calc-size()`), type-checked and simplified at parse time
  (`engine/values-math.zena`, `engine/values-math-simplify.zena`)

A value with `var()`, `env()` or `attr()` is stored unparsed, as its own copy of the text.

D also exports `propCount`, `propName`, `propInherited` and `initialValue` for the cascade (slice H).
`engine/values.zena` documents the records.

The property table is generated from `@webref/css` (pinned in `package.json`) with local overrides in
`scripts/gen/values-overrides.txt`, each with its reason. Every property the specs define has an id; `P_CUSTOM` stays
0. A legacy alias (`-webkit-transform`, `font-stretch`) has no id of its own: `propertyId` returns its target's, and
`aliasCount`, `aliasName` and `aliasTarget` list them. `values-props.txt` lines are
`name;inherited;initial;expansion;grammar`. A shorthand has an empty initial value and an expansion: a kind byte and
its longhands (`engine/cascade-expand.zena` reads it). An initial value compiles against its property's grammar, so
`initialValue` gives the record a declaration of it would. Grammars the engine can't match yet are listed in
`docs/gaps.md`; a property whose grammar needs one of them matches only what the rest allows.

## Slice E: tokenizer speed

**Owns** `engine/tokenizer.zena`, `engine/tokens.zena`, `engine/chartable.zena` (its tables at `T_TOKENIZER`)
and the decode loop in `src/engine.ts`. The token records'
layout and meaning are fixed. The tokenizer fuzz (`test/differential.test.ts`) must stay green. Measure with
`node scripts/bench.ts`, and report engine time apart from JS object building.

## Slice F: nesting expansion

**Owns** `engine/flatten.zena` (and any `engine/flatten-*.zena`), `test/flatten.ts`, `test/flatten.test.ts`,
`test/flatten-wpt.ts`, `test/reference-flatten.ts`, its probe section and the `R_FLAT` line in `engine/layout.zena`.

`flatten(): i32` runs after `parseStylesheet` and turns `R_RULE` into a flat list of compiled style rules in `R_FLAT`,
in document order, and returns the rule count. It compiles selector lists, conditions and values into `R_SEL`,
`R_COND` and `R_VAL`. Its records never point into `R_TOK` or `R_RULE`, so both can be cleared afterwards.
`engine/flatten.zena` documents the records and exports accessors for the cascade and the CSSOM adapter
(`flatFirst`, `flatNext`, `ruleSelectors`, `ruleCondition`, `ruleLayer`, `ruleNested`, `ruleDecl`, `decl*`, `cond*`,
`layer*`).

- A style rule becomes a flat rule with its own leading declarations and its selector list, compiled with
  `compileSelectorList` at top level, or with `compileNestedSelectorList` and `resolveNesting` against the nearest
  enclosing style rule's list, parent first. It is kept even without declarations. A prelude that doesn't compile drops
  the rule with everything in it. Every nested rule, kept or dropped, ends a run of declarations (CSS Syntax's consume a
  block's contents), so when a style rule has no valid declarations of its own and only dropped rules come before a
  nested declarations rule, that rule's declarations are the style rule's own.
- A nested declarations rule, and the declarations directly in a group rule nested in a style rule, become a flat rule
  flagged nested. Its selector list is one implied `&` resolved against the enclosing style rule, so it matches and has
  specificity as `&` does. It is kept only when it holds a valid declaration. Outside a style rule, such declarations
  are dropped.
- Declarations compile with `propertyId` and `compileValue`. Invalid ones are dropped. `!important` and order are kept,
  and each declaration holds its name's atom, which tells custom properties apart.
- `@media` and `@container` add a condition, a reference to their `R_COND` record. A rule carries every enclosing one,
  as a chain from the innermost out, and all of them must match. `@supports` is evaluated here: a false or invalid
  block is dropped. An invalid `@container` prelude drops its block.
- `@layer` blocks give each rule its innermost layer: a tree of layer records, named (found again by parent and name)
  or anonymous (new each time), numbered in creation order. Ordering layers and `@layer` statements are the cascade's.
- An `@import` with a block is an imported sheet the host inlined ([Imported sheets](#imported-sheets)): its rules
  take its media query list and layer, and `supports()` drops it. `@namespace` rules apply within their own sheet.
- A top-level `@function` (also inside `@media`, `@supports` and `@layer`) becomes a function record
  (`engine/flatten-function.zena`, linked from the header's `FH_FUNCS`) when its prelude is valid: its name, return
  type and parameters (name, type, default), its enclosing condition and layer, and its body's local variables and
  `result` declarations in order, each with the chain of `@media` and `@container` rules around it in the body.
  `@supports` in the body is evaluated here; `!important` declarations, unknown descriptors and other rules are dropped.
- Every other at-rule, and every at-rule without a block, is skipped with its contents. `flattenAt` is where a later
  wave adds one.

**Test oracle:** `test/reference-flatten.ts`, written from CSS Nesting and CSS Syntax 3 without reading the engine,
compared with it in a differential fuzz, and `wpt/css/css-nesting` read as a case list (`test/flatten-wpt.ts`).

## Slice G: tree store, matcher and rule index

**Owns** `engine/source.zena`, `engine/source-names.zena`, `engine/source-atoms.zena` (generated by
`scripts/gen/atoms.mjs` from the vendored `scripts/gen/html-atoms.json`), `engine/match.zena`, `engine/ruleindex.zena`,
`src/tree-source.ts`, `docs/tree-source.md`, `test/match*`, `test/source*`, `test/tree-source*`,
`test/reference-match.ts`, `test/ruleindex*`, `test/wpt/`, `test/html/` and its probe section.

**The tree store** (`engine/source.zena`) is the tree: hosts build and mutate it, and matching reads it in place.
`docs/tree-source.md` describes it. In short: i32 node ids, 0 the root and -1 none, stable while alive and reused
after `release`; kinds `NK_DOCUMENT` 0, `NK_FRAGMENT` 1, `NK_ELEMENT` 2, `NK_TEXT` 3, `NK_COMMENT` 4, `NK_DOCTYPE` 5,
`NK_PI` 6 and `NK_FREE` 7; an element's qualified name `name | ns << 16` (`NS_HTML` 0, `NS_SVG` 1, `NS_MATHML` 2,
`NS_OTHER` 3, `NS_NULL` 4); attribute records of `name | attrNs << 16` and value. Every name has an id
(`engine/source-names.zena`): html's 559 pinned atoms, then names interned under a seeded SipHash, so names compare by
id.

| Writers | Reads |
| --- | --- |
| `storeReset(rootKind)`, `setQuirks(mode)`, `nameSeed(a, b, c, d)` | `nodeCount`, `liveCount`, `isLive`, `quirksMode` |
| `createElement(ns, name, nameOff, nameLen)`, `setElementNs` | `parentOf`, `firstChild`, `lastChild`, `prevSibling`, `nextSibling` |
| `createText`, `createComment`, `createPI`, `createDoctype`, `createFragment`, `templateContents` | `kindOf`, `qOf`, `stateOf`, `dirtyOf`, `contentOf`, `prefixOf`, `nsUriOf` |
| `insertAt(child, parent, ref)`, `remove`, `moveChildren`, `release` | `nameAddr`/`Len`, `dataAddr`/`Len`, `systemAddr`/`Len` |
| `setAttribute`, `addAttribute`, `setAttributeNs`, `removeAttribute`, `removeAttributeNs` | `attrCount`, `attrQ`, `attrNameAddr`/`Len`, `attrValueAddr`/`Len`, `attrPrefix`, `attrUri` |
| `setData`, `appendData`, `setState`, `markDirty`, `clearDirty`, `storeCompact` | `nameFind`, `nameIntern`, `nameAddrOf`/`LenOf`, `nameHasUpper` |

Writers take input offsets (from `inbuf`'s address) and copy the bytes. A writer given a dead node or a tree the store
doesn't allow fails with `ST_NODE` 3. Dirty bits are
`D_STYLE` 1, `D_CHILD` 2 and `D_BUILD` 4; only connected nodes carry them. `src/tree-source.ts`'s `Tree` drives the
writers with `TreeSink`'s calls and the DOM's mutations, `tree.source` reads the store as a `TreeSource<number>`, and
`loadTree` copies any `TreeSource` in.

**Element state is the host's.** The store doesn't know what has focus, what the pointer is over, or what the user
has checked; the host does, and tells it with `setState(el, bits)` (`Tree.setState`, `State` in `src/tree-source.ts`):

| Bit | Name | Pseudo-classes |
| --- | --- | --- |
| 1, 2 | `ST_HOVER`, `ST_ACTIVE` | `:hover`, `:active` |
| 4, 8, 16 | `ST_FOCUS`, `ST_FOCUS_VISIBLE`, `ST_FOCUS_WITHIN` | `:focus`, `:focus-visible`, `:focus-within` |
| 32 | `ST_TARGET` | `:target` (and `:target-within` through descendants) |
| 64, 128, 256 | `ST_MODAL`, `ST_POPOVER_OPEN`, `ST_FULLSCREEN` | `:modal`, `:popover-open`, `:fullscreen` |
| 512 | `ST_PICKER_OPEN` | `:open` on `select` and `input` |
| 1024, 2048 | `ST_CHECKED_SET`, `ST_CHECKED` | `:checked`: once set, `ST_CHECKED` replaces the `checked`/`selected` attribute |
| 4096 | `ST_INDETERMINATE` | `:indeterminate` on a checkbox |
| 8192 | `ST_DEFINED` | `:defined` on a custom element |
| 16384 | `ST_USER_INTERACTED` | `:user-valid`, `:user-invalid` |
| 32768, 65536, 131072 | `ST_PLAYING`, `ST_PAUSED`, `ST_SEEKING` | `:playing`, `:paused`, `:seeking` |
| 262144, 524288 | `ST_BUFFERING`, `ST_STALLED` | `:buffering`, `:stalled` |
| 1048576, 2097152 | `ST_MUTED`, `ST_VOLUME_LOCKED` | `:muted`, `:volume-locked` |
| 4194304, 8388608 | `ST_AUTOFILL`, `ST_PICTURE_IN_PICTURE` | `:autofill`, `:picture-in-picture` |
| 16777216 | `ST_VALIDITY_FAILED` | `:valid`, `:invalid`, `:user-valid`, `:user-invalid`: a validity failure the engine can't compute |

The host sets each bit where the pseudo-class holds, ancestors included: `:focus-within` on every shadow-including
ancestor of the focused element, `:focus` on a shadow host whose tree holds the focus. A change is logged like an
attribute change (`stateChangesOf()` holds the bits that flipped, `changedStateEl(i)` and `changedStateBitsOf(i)`
the bits per element), and the cascade restyles what reads them: `riStateDeps()` is the state bits some rule reads,
`riStateReach(bits)` how far a change of them can reach. A custom element's states (`:state()`, CustomStateSet) are a
separate run, `setCustomStates(el, off, len)`: the states' bytes, NUL-separated. A change logs `CHG_CUSTOM_STATE`,
and rules with `:state()` set `DEP_CUSTOM_STATE`. `setValue(el, off, len)` sets a form control's current value (`len < 0` drops it, so
the `value` attribute or a `textarea`'s text applies); `:placeholder-shown`, `:dir(auto)` on controls and the validity
pseudo-classes read it, and it logs `CHG_TEXT`. Everything else (`:disabled`, `:read-write`, `:required`, `:lang()`,
`:dir()`, `:heading()`, `:open` on `details`/`dialog`, `:default`, `:in-range`, `:valid`) the matcher derives from the
tree and its attributes.

**Shadow trees.** `attachShadow(host)` returns a new shadow root (an `NK_FRAGMENT` linked to its host:
`shadowRootOf(host)`, `hostOf(root)`; the host's DOM children stay light children). Matching knows the tree it runs
for: `matchesIn(c, node, scope, tree)` evaluates `:host`, `:host()`, `:host-context()` (featureless: only these match
the host from inside its tree), `::slotted()` against the slot an element is assigned to, and `::part()` against the
`part` attribute and the `exportparts` of the hosts in between (CSS Shadow Parts 1 §4.2, the part element map).
Slots assign by name unless `setSlotAssignment(root, 1)` makes the shadow root's assignment manual; then
`setManualSlot(node, slot)` assigns a host child to a slot (-1 clears it), as `HTMLSlotElement.assign()` does. The cascade scopes a sheet with `sheetScope(s, root)` and orders contexts by CSS Cascade
5 §6.1 (an outer tree's normal declarations win over an inner's, its important ones lose); elements inherit through the
flat tree.

**The matcher** (`engine/match.zena`): `matches(list, node, scope)`, `matchesComplex(c, node, scope)`,
`closest(list, node, scope)` and `querySelectorAll(list, root)`, which writes ids to `R_MOUT` in document order.
`scope` is the node `:scope` and a top-level `&` stand for; -1 makes them `:root`. Engines that match call
`loadHtmlAtoms()` from `init()`.

**The rule index** (`engine/ruleindex.zena`): `riReset()`, `riAdd(list, payload)` (returns the first entry; entries
are numbered in insertion order), `riComplex(e)`, `riPayload(e)`, and `riCandidates(node)` / `riMatches(node, scope)`,
which write entry indices to `R_MOUT` in insertion order. Each complex selector is bucketed by its subject compound:
ID, else class, else type, else universal; keys are lowercased, and lookups from a node's attributes intern nothing.
`riDeps()`, `riAttrReach(p, n)` and `riStateReach(bits)` are the dependency summary for invalidation: `DEP_*` flags,
and for each attribute name and state bit how far a change of it can reach (`REACH_SELF` the element, `REACH_DESC` its descendants, `REACH_SIB`
its parent's descendants, `REACH_ALL` anywhere).

**Slice B records:** `SK_TYPE`'s `SS_B` and `SK_ATTR`'s `SS_C` hold the name as written (`atom`), for elements outside
the HTML namespace, which match names case-sensitively.

## Slice H: cascade and computed styles

**Owns** `engine/cascade*.zena`, `engine/pack*.zena`, `test/cascade*`, `test/pack*`, `test/reference-cascade.ts`,
`test/tty/`, its probe section and the region lines after `R_RDEP` in `engine/layout.zena`.

**Sheets** (`engine/cascade-sheets.zena`): `sheetAdd(len, origin)` parses and flattens the input as a stylesheet of
origin `O_UA` 0, `O_USER` 1 or `O_AUTHOR` 2 and returns its id; `sheetReplace(s, len)` keeps its place,
`sheetRemove(s)`, `sheetsClear()`. The cascade's order is the list's. Removed and replaced sheets leave waste in the
compiled regions until `sheetsClear`.

**The cascade** (CSS Cascade 5, CSS Variables 1 and 2, CSS Values 5's arbitrary substitution): origin and importance
(important reverses origins and layers), the `style` attribute as the last normal and important author entry, layer
order from F's layer tree by first appearance (sublayers before their layer, unlayered last), specificity, then order
of appearance. `initial`, `inherit`, `unset`, `revert`, `revert-layer`; `all` (except `direction` and
`unicode-bidi`); `color: currentcolor` inherits. Custom properties with `var()` (fallbacks, cycles, names that are
themselves substitutions, escapes), `env()` (always its fallback) and `attr()` (as a string). A value with `var()` is
substituted when it wins and recompiled with `compileValue`. `@media` conditions are evaluated against `ENV`, with
`@custom-media` names defined from every live sheet in order (a later definition wins). Candidates come from the rule
index (payload: the flat rule) and `riCandidates`, confirmed with `matchesComplex`. Flow-relative longhands cascade
together with the physical longhands they map to by the element's computed writing-mode, direction and
text-orientation (CSS Logical 1 §4, `engine/cascade-logical.zena`), and a record holds a group's physical values under
both names.

**Container queries** (`engine/cascade-container.zena`): a rule inside `@container` holds for an element when each
enclosing `@container` has a condition that holds. Each condition picks its container: the nearest ancestor with a
matching `container-name` whose `container-type` supports what the condition reads (`size` both axes, `inline-size` the
inline axis by the container's writing mode, `scroll-state` scroll-state queries; any element for `style()` alone).
Size and scroll state come from the host: `cascadeContainerSize(n, w, h)` and `cascadeContainerScroll(n, bits)` store
them per node (NaN and 0 until reported) and mark the elements that read that container for restyle (`F_READS_ANC`).
An unknown size makes a size feature unknown, so the rule doesn't apply. `style()` queries evaluate through
`engine/cascade-var.zena`'s `styleQueryOn`, against the container's computed custom properties and registrations, with
the guaranteed-invalid value matching an absent property. Container units read the nearest container per axis
(`size` for both, `inline-size` for the inline one) and fall back to small viewport units. `containerList()` writes the
elements the host should measure to `R_MOUT`.

**@scope** (`engine/cascade-scope.zena`): a scoped rule matches an element through its nearest scoping root: an
inclusive ancestor matching `<scope-start>` (a nested scope's roots must be in the outer scope), with the element not
at or under a limit (an inclusive descendant of the root matching `<scope-end>`). The selector matches with `:scope`
standing for the root. Scope proximity (generations from the root) orders candidates after specificity, the nearer
first; unscoped rules are farthest. An implicit top-level scope is rooted at the document.

**Custom functions** (CSS Functions and Mixins, `engine/cascade-function.zena`, `engine/cascade-var.zena`): each
rebuild offers every `@function` whose `@media` conditions apply, with its sheet's tree scope, layer key and
position. A `<dashed-function>` is an arbitrary substitution function. Its name is a tree-scoped reference: it is
looked up in the tree of the declaration's sheet (the element's own tree for the style attribute and user-agent or
user sheets), then each shadow host's tree out to the document's. Within a tree the stronger origin and layer wins,
then the later rule. A missing function, more arguments than parameters, or a cycle (the function reached again
through its own evaluation) gives the guaranteed-invalid value. Evaluation follows §3.1 in two phases: each parameter
is first-valid(argument, default), checked against its type, and then the body's declarations whose conditions hold,
the last per name winning, are computed, every local before the result. `var()` in a body reads the locals, then the
calling context (outer frame, then the element), except the calling context's own property, which reads as the
guaranteed-invalid value. On locals `initial` is the parameter's value, `inherit` the calling context's value, and
the other CSS-wide keywords are guaranteed-invalid. On the result, keywords pass through unless there is a return
type. Typed values compute like a registered custom property's, in the calling element's context, with `random()`
keyed on the function and descriptor names, and an element-scoped one also on the call (its hypothetical element).
`@container` in a body is evaluated for the calling element (`functionContainers`, after `containerFilter`); for a
pseudo-element both start the container search at the originating element. Typed values and the font metrics they
use make the cascade decide font-size and line-height first, as registered custom properties do, so a font-relative
unit resolves in the calling property's context. `ident()` substitutes its argument, parses it as `<ident-arg>+` and
serializes the concatenation as one identifier.

Shorthands expand into longhands as `engine/cascade-expand.zena` says; the CSSOM expands
through the probe's `probeExpand`, `probeLonghandCount` and `probeLonghandAt`.

Gaps: `@layer` statements (wave 3); an `@layer` block inside an `@media` that doesn't apply still takes its place in
layer order; a scoped rule matches in its sheet's tree and styles pseudo-elements, and an implicit `@scope` is rooted
at the parent of the sheet's owner node (`cascadeSheetOwner`), else at the shadow host or the document (`:scope`
matches no element there); a scoping root's attributes aren't in the rule index's dependency summary; typed
`attr()`, `inherit()` and `if()` are invalid. Values are computed values (`engine/cascade-compute.zena`): lengths in px
against the element's font size, line height and the root's (each node keeps them in `R_CNODE`) and the viewport
(`ENV`), math simplified by CSS Values 4 §10.10 with percentages kept, integers rounded and values clamped to the
property's range, `random()` keyed per CSS Values 5 §9.4 and `sibling-index()` read from the tree, `<position>` as a
horizontal and vertical pair, font-size, line-height, font-weight, border widths and spacing keywords computed. A record that
reads a viewport unit makes the next viewport change restyle everything. Colors are as written, except `color-mix()`
and relative colors whose every input is an absolute color or a system color the host set: those compute to the
color they resolve to (CSS Color 5 §10.1 and §10.2), in the mixing or relative color space. A function with
`currentcolor`, `light-dark()`, `contrast-color()` or a system color the host didn't set in it stays as written:
currentcolor waits on the element's color, the others on its color scheme, which engine elements don't have.

**System colors** (`setSystemColor(i, rgb)`, `engine/values-color-compute.zena`): the host sets system color `i`, in
`SYSTEM`'s order (0 `canvas`, 1 `canvastext`, up to 18 `accentcolortext`), to `rgb` (0xRRGGBB); `rgb < 0` clears it.
A set color replaces the light and dark tables in both color schemes, since a terminal has one foreground and
background, and the deprecated system colors that alias it follow it. Every resolution reads it: computed mixes and
relative colors, and transitions and animations as they combine. A change restyles everything on
the next update when a computed value read a system color since the last such restyle (`systemColorsDirty()` in
`escalate()`, as an `ENV` change that flips a condition does); otherwise it restyles nothing. Running transitions and
animations need no restyle: every frame restyles them and reads the new color.

**Records** (`engine/cascade-record.zena` documents the layout): one per element, shared by every element whose record
has the same bytes. The body is self-contained: a header (size, property count, longhands present, custom count), a
presence bitmap, value offsets, sorted `(atom, offset)` custom pairs, then the value records, all offsets relative to
the body. An absent longhand inherits (inherited properties, which the host resolves from the parent, unless
`cascadeResolve(prop, 1)` asked the cascade to copy it in) or takes its initial value. Reads: `recOf(node)`,
`recBody(rec)` (an offset into `R_CREC`), `recSize`, `recValue(rec, prop)`, `recCustomCount`/`Name`/`Value`.

**Invalidation** (`engine/cascade.zena`, `@bomb.sh/ui`'s style RFC): `cascadeUpdate()` walks ChildStyle branches from
the root and recomputes Style elements, children of an element whose inheritable part changed (custom properties and
resolved properties), and children reading a changed parent through `inherit`. It clears Style and ChildStyle and sets
Build, up the ancestors, on every element whose record changed. Everything is recomputed after a sheet change, an
`ENV` change that flips a condition, a change to the resolved set, and a store change some selector depends on (the
store's change log against `riDeps()`). An attribute or state change instead restyles what `riAttrReach` or
`riStateReach` says it can reach, from the element the change log names, unless that is `REACH_ALL`. `cascadeCompute(node)` brings one element and its
ancestors up to date (getComputedStyle). `cascadeFull()` recomputes everything. `cascadeViewport()` says whether any
rule's conditions read the viewport. Call `cascadeReset()` after `storeReset`.

**Packing** (`engine/pack.zena`): `packRecord(rec)` writes the bytes after an `OP_OPEN_ELEMENT` id in
`@bomb.sh/tty`'s encoding (mask, then color, layout, bg and border groups) to `R_CPACK`, mapped as `@bomb.sh/ui`'s
`ttyContainerOptions` does; `cursor` maps to tty's pointer shapes. Corner radius, clip, floating and transition have no
CSS mapping and are never written from records; `packSet*` and `packGroups` write any group. Absolute colors in any
space are converted to sRGB, and so are the computed `color-mix()` and relative colors above. `canvas` and `canvastext`
pack as tty's symbolic default colors even when the host set them, so tty draws the terminal's own. What a record
keeps unresolved is left out: `light-dark()`, `contrast-color()`, system colors other than `canvas`, `canvastext` and
`-ansi-*`, and a function with one of those, `currentcolor` or an unset system color in it.

**Test oracle:** `test/reference-cascade.ts`, written from the specs without reading the engine, compared in a
differential fuzz (`test/cascade-differential.test.ts`); an invalidation fuzz (`test/cascade-invalidation.test.ts`);
`wpt/css/css-cascade` and `wpt/css/css-variables` as a case list (`test/cascade-wpt.ts`); and tty's own encoder,
vendored in `test/tty/` (`test/pack.test.ts`).

## Slice I: host API

**Owns** `engine/main.zena`, `src/` except `src/cssom/`, `docs/host-api.md`, `README.md` and `test/api*`.

`engine/main.zena` is the shipping ABI and `src/` is the TypeScript over it; [the host API](host-api.md) is the
reference. In short:

- `StyleDocument` owns one engine instance: the tree store (`doc.tree`, G's `Tree`), the sheets, the environment and
  the records. `src/engine.ts` compiles the module once and instantiates it per document.
- The store's exports keep the probe's names, so `Tree` drives either engine. `storeReset` also calls
  `cascadeReset`.
- Selector calls (`selectorMatches`, `selectorClosest`, `selectorQuery`, `selectorQueryAll`) compile their input,
  run, and truncate `R_SEL` back (`regTruncate` in `engine/region.zena`), so queries leave no records behind. They
  return a count and write ids to `R_MOUT` (`results()`). An invalid selector is status `ST_SELECTOR` 4.
- `update()` runs `cascadeUpdate` and writes every element carrying `D_BUILD` to `R_MOUT`, in document order.
  `compute(node)` is `ST_NODE` for a node that isn't a live element.
- Records are read by the host from their body (`recordAddr`, `recordSize`), as `engine/cascade-record.zena`
  documents it.
- `usedLength(frame, off, prop)` is a computed `<length-percentage>`'s used value in px for a layout host, which knows
  the percentage basis (an f64 at `inbuf`) once it has the containing block. `engine/values-color-compute.zena`'s
  `evalLength` evaluates the record in place, writing nothing: percentages of the basis, the same math function
  evaluator colors use with absolute lengths in px, and the CSS Values 5 functions a computed value can keep
  (`progress()`, `calc-mix()`, a `fixed` `random()`, `calc-size()` of a length or `any`) folded as
  `engine/values-math-simplify.zena` folds them. The result is censored as a top-level calculation, then clamped to
  `prop`'s length range (`cascade-compute.zena`'s `fitLength`). Font-relative, viewport and container units never
  reach it: computed values hold them in px, and a viewport unit before the viewport is known stays as written and
  makes the result NaN. NaN is "can't resolve": a keyword, a NaN basis under a percentage, `calc-size()` of an
  intrinsic size, sibling-index() or an element-scoped random() not folded, a type other than length or percentage.
  The frame is an address rather than a region, so the host can hand back a record body it copied
  (`ComputedStyle.usedLength` copies its snapshot into the input).
- `init()` calls `inbuf(0)`, so the regions are placed before any entry point runs. Before, an entry point called
  ahead of the first `inbuf` wrote at address 0.

**Changes to other slices:** `engine/region.zena` gains `regTruncate(r, len)`. `engine/match.zena`'s `:scope` with a
scoping root that isn't an element (a document or fragment) now matches `:root`, as Selectors 4 says. G's reference
(`test/reference-match.ts`) is changed to match.

## Slice J: CSSOM adapter and WPT runner

**Owns** `src/cssom/`, `test/wpt-run/` (the test DOM, the harness config, the runner and
`test/wpt-run/expected-failures.json`), `test/cssom*` and this section. Nothing in `src/cssom/` is exported from
`src/index.ts`.

**The CSSOM** (`src/cssom/`): `CSSStyleSheet` (constructed sheets, `replace`/`replaceSync`, `insertRule`/`deleteRule`,
`addRule`/`removeRule`), `CSSRuleList`, `CSSStyleRule` (selectorText, nested `cssRules`), `CSSNestedDeclarations`,
`CSSMediaRule`, `CSSSupportsRule`, `CSSContainerRule`, `CSSLayerBlockRule`, `CSSLayerStatementRule`, `CSSImportRule`,
`CSSNamespaceRule`, `CSSFunctionRule`, `CSSFunctionDeclarations` and `CSSFunctionDescriptors` (the prelude is checked
by the engine's `probeFunctionPrelude`), `MediaList`, `CSSStyleDeclaration` (with camelCase and dashed accessors from the engine's property
table), `CSS.supports` and `CSS.escape`, and a computed style over H's records. Serialization follows CSSOM from B's
selector records, C's condition records and D's value records; media query text is serialized from tokens, since C's
records normalize lengths.

The rule tree lives alongside F, not in it: each sheet keeps its rules as objects, parsed from A's `R_RULE` tree,
and hands the cascade its source text, or its serialization once a script changed it. The CSSOM never holds a record
id across calls: it compiles a piece, serializes it at once, and keeps the string, because `cascadeSheetsClear`
clears the compiled regions.

Computed values: H's records give computed values, and `src/cssom/computed.ts` serializes them as resolved values:
colors to `rgb()`, `currentcolor` to the color, a line-height number to px, a letter-spacing of 0 to `normal`. It
leaves inheritance to the host (it never calls `cascadeResolveProp`): an absent inherited property takes the parent's
computed value. Initial values come from `cascadeInitialProbe`, already computed.

**The engine interface** is `src/cssom/engine.ts`, backed by `build/probe.wasm`. It uses `memory`, `inbuf`, `region`,
`regionLen`, `env`, `tokenize`, `atomAddr`/`atomLen`; A's `probeParse`; B's `probeSelector`, `probeNested`; C's
`probeMediaList`, `probeEvalMedia`, `probeContainer`, `probeSupports`; D's `probeValue`, `probeDeclSupported`,
`probePropCount`, `probePropName`, `probePropInherited`, `probeInitial`; H's `cascadeInitialProbe`; G's store through `Tree`, `probeMatches`,
`probeClosest`, `probeQueryAll`; and H's `cascadeSheetAdd`, `cascadeSheetsClear`, `cascadeComputeProbe`,
`cascadeResetProbe`, `cascadeRecordOf`, `cascadeRecordBody`, `cascadeRecordValue` and
`cascadeCustomCount`/`Name`/`Value`; and F's `probeFunctionPrelude`.

**The WPT runner** (`pnpm test:wpt`) runs upstream files from `css/css-syntax`, `css/selectors`, `css/css-nesting`,
`css/mediaqueries`, `css/css-conditional`, `css/css-cascade`, `css/css-variables`, `css/css-color` and a subset of
`css/cssom` with `@bomb.sh/web-platform-tests`, which isn't published. Set `WPT_HARNESS` to a checkout of it (ui's
`packages/web-platform-tests`, with `dist` built and the `wpt` submodule checked out); without it the script says so
and exits 1. Each file runs in the test DOM (`test/wpt-run/dom.ts`): a Document over G's `Tree`, parsed by
`@bomb.sh/html`, with `<style>` sheets in `document.styleSheets`, the `style` attribute, `getComputedStyle` and
`matchMedia` on an 800x600 viewport. A failure missing from `test/wpt-run/expected-failures.json` fails the run; a
listed failure that passes is reported, and `--update` rewrites the list. Arguments filter files by path.

## Imported sheets

An `@import` feeds the cascade by inlining: the host hands the engine one text per top-level sheet, with each
`@import` replaced by its sheet in a block where the rule stands, `@import <prelude> { <imported sheet> }`
(`src/cssom/rules.ts`'s `sheetText`, read by the test DOM's flush). The prelude is the rule's serialization, so its
media list, `supports()` and `layer`/`layer()` go along, and the engine applies them (`engine/flatten.zena`'s
`importBlock`): the block's rules are under the media query list, inside the import's layer (a new anonymous one for
bare `layer`), and dropped when `supports()` is false. The layer is declared under the media query list, as if by an
`@layer` rule inside an `@media` one, so it takes its place in layer order even when the sheet is empty (CSS Cascade
5 §2.1, §6.4.3). Imported rules then sort where the `@import` stands (Cascade 5 §2), after `@layer` statements before
it, and an imported sheet's own imports nest the same way.

Why inlining, rather than handing imported sheets to the engine as sheets of their own: an anonymous layer and its
nested imports must be one layer, and layer order must follow `@layer` statements written before the `@import`. One
sheet keeps both without new cross-sheet identity.

The block is a container, as the sheet is: within it, an `@import` (statement or block) is valid only before every
other rule but `@layer` statements, `@namespace` rules and `@charset`, and `@namespace` only before every other rule
but those and imports. An `@import` block anywhere else is dropped with its contents, so the form means nothing in an
author's sheet outside the import zone. `@namespace` rules apply within their own block or sheet: the selector
namespace table is emptied when flattening moves to another container.

The host leaves an import's block empty when it has no sheet: the load failed, `supports()` is false (the sheet then
isn't fetched, and `CSSImportRule.styleSheet` is null), the sheet is one of the sheets importing it (a cycle), or
imports nest deeper than 32. A sheet without imports is passed as its source text; one with imports is serialized
from its rules, as any sheet is once a script changes it. Each `@import` of the same URL inlines its own copy.

`scope()` on `@import` (CSS Cascade 6) isn't read.

## Animations and transitions

Web Animations 1 and 2, CSS Animations 1 and 2, CSS Transitions 1 and 2, CSS Easing 2 and CSS Values 4 §3
("Combining Values"), as their Editor's Drafts say. Everything that is value or cascade semantics is in the engine,
so a host without JavaScript (tty) runs CSS animations and transitions with the same results. The JavaScript objects
(`Animation`, `KeyframeEffect`, `CSSAnimation`, `CSSTransition`, `document.timeline`, `getAnimations`, promises and
events) are a CSSOM-layer API over engine state (`src/cssom/animations.ts`).

**Owns** `engine/anim-*.zena` (except per-type modules), `engine/cascade-anim.zena`, `engine/flatten-keyframes.zena`,
`scripts/gen/anim-types.mjs` with `scripts/gen/anim-types-overrides.txt`, `src/cssom/animations.ts`, `test/anim*` and
its probe section. A per-type combine module (`engine/anim-type-<name>.zena`) belongs to whoever writes it.

| File | Holds |
| --- | --- |
| `engine/anim-easing.zena` | easing functions: compiling an `<easing-function>` record and evaluating it (CSS Easing 2) |
| `engine/anim-timing.zena` | the timing model (Web Animations 1 §4 "Timing model"): pure functions of a timing and a local time |
| `engine/anim-store.zena` | the effect and animation tables, keyframes, the animation procedures, the log |
| `engine/anim-interp.zena` | `combine`, the entry point |
| `engine/anim-values.zena` | the core value types, which `combine` and per-type modules build on |
| `engine/anim-types.zena` | animation type ids, `animType(p)`, the dispatch to per-type modules |
| `engine/anim-types-data.zena` | the generated per-property animation type table |
| `engine/cascade-anim.zena` | sampling effects, the effect stack, the two origins, CSS animations, CSS transitions |
| `engine/flatten-keyframes.zena` | `@keyframes` rules, compiled with their sheet |

### Time comes from the host

The engine has no imports, so it can't read a clock, and it shouldn't: tests need deterministic time, and tty
already owns a frame loop. There is one timeline per engine instance, the document timeline. The host writes its
current time with `animTime` (an f64 in ms at `inbuf`, NaN for an inactive timeline) once per frame, as HTML's
"update animations and send events" step. The call:

1. sets the timeline's current time (the host keeps it monotonic);
2. commits every pending play and pause task, with that time as the ready time (Web Animations 1 §4.5.8 "Playing an
   animation", §4.5.9 "Pausing an animation");
3. runs "updating the finished state" (§4.5.12) for every animation, without did-seek, which logs finish
   notifications;
4. marks `D_STYLE` on the target of every animation whose effect is current or in effect, and on the target of every
   animation that step 2 or 3 changed.

The timeline's time is constant between two `animTime` calls, so style computed twice in one frame agrees. Timing and
easing are in the engine, not in JavaScript, so tty needs no script to run a CSS animation.

### The animation model

`anim-store.zena` keeps two tables, each with i32 ids from 0, stable while alive and reused after free:

- **Effects** (keyframe effects): target element and pseudo-element (`PS_*`, -1 for the element), timing (delay, end
  delay, fill, iteration start, iteration count, duration with NaN for `auto`, direction, easing), composite
  operation, iteration composite operation and keyframes. An effect exists apart from any animation (`new
  KeyframeEffect`) and belongs to at most one.
- **Animations**: kind (`AK_SCRIPT`, `AK_CSS_ANIMATION`, `AK_CSS_TRANSITION`), effect (or -1), timeline (0 the
  document timeline, -1 none), start time, hold time (NaN for unresolved), playback rate, pending playback rate,
  pending task (none, play, pause), replace state, the previous current time, and its place in the global animation
  list. A CSS animation also holds its owning element, its name, its index in `animation-name`, and which
  `animation-*` properties a script overrode (CSS Animations 2 §2: after `play()` or `pause()`, a change to
  `animation-play-state` no longer applies; after `updateTiming()`, nor does one to the matching property). A CSS
  transition holds its owning element, its property, its start and end values, its reversing-adjusted start value,
  its reversing shortening factor and its generation.

The animation procedures of Web Animations 1 §4.5 are engine calls (`animPlay`, `animPause`, `animFinish`,
`animCancel`, `animReverse`, `animUpdateRate`, and setting the current time, start time and playback rate), each
returning 0, or `ST_ANIM_STATE` 7 where the spec throws an `InvalidStateError`. The engine runs the same procedures
itself for `animation-play-state` and for transitions, so script and style can't disagree. Promises, events and
object identity are JavaScript's: the engine writes a log of what happened (`animLog`), and JavaScript resolves and
dispatches from it.

| Log record | Written when |
| --- | --- |
| `AL_CREATED` | style created a CSS animation or a CSS transition |
| `AL_CANCELLED` | style or the engine cancelled an animation: its owner left the tree or has `display: none`, its name went away, a new transition replaced it |
| `AL_READY` | a pending task committed: resolve `ready` |
| `AL_FINISHED` | the finish notification steps ran: resolve `finished`, queue `finish` |
| `AL_REMOVED` | the animation was removed as replaced (§5.5 "Replacing animations"): queue `remove` |

**Replacing.** After `animSetTime` (and on `animReplace`, which a host calls once style is current, since a
flow-relative property maps to a physical one by the writing mode style last computed) the engine runs "remove
replaced animations" (Web Animations 1 §5.5): a script animation, or a CSS one no longer tied to its owner, that is
finished, on a timeline, active and in effect with a target, is removed (`RS_REMOVED`, `AL_REMOVED`) when every
property of its effect is named by a later such animation on the same target and pseudo-element. A removed animation
stops applying and is no longer relevant, until `animPersist`.

**Committing and reading keyframes.** `animCommit(a)` runs the effect stack of a's target up to and including a over
the base style (removed animations count; at the exact boundary of its active interval a's own effect counts as
filling) and gives each property of a's effect, with flow-relative longhands as physical ones, its value in the stack
or else its underlying one. `animKeyframeRead`, `animKeyframeDeclRead` and `animKeyframeEasing` read an effect's
keyframes, with a CSS animation's `animation-timing-function` kept as the easing record of each keyframe, and
`animBaseValue` a base computed value: what `getKeyframes()` of a CSS animation or transition is made of.

CSS animation and transition events (`animationstart`, `transitionrun` and the rest) are computed by JavaScript from
each animation's phase and current iteration before and after a frame, which the engine reports per animation (CSS
Animations 2 and CSS Transitions 2 define the events by phase).

### Lifetime of CSS animations

Style creates CSS animations and transitions, so the engine frees them too. It frees one, with its effect, when all of
these hold:

- style has let go of it: a transition ended or was replaced, or an animation's name went away (no owning element);
- nothing outside the engine holds its id (`animHold`);
- it has no value now or later: idle, or finished, with no pending task and no active time.

The engine checks when style lets go of the animation and when its last hold is released. A freed id is reused by the
next animation or effect created, so freeing must wait until nothing outside the engine can still name the id.

Holds are counts. With `animHoldNew(1)` each CSS animation created from then on starts with one hold, for the host's
use. `animHold(a, delta)` adds to the count or takes from it.

- `StyleDocument` (tty) holds nothing. Each animation is freed as soon as style lets go of it, so an element that
  toggles a transitioned class keeps at most one transition per property.
- The CSSOM layer (`src/cssom/animations.ts`) calls `animHoldNew(1)`. The starting hold covers the track it keeps for
  CSS animation and transition events. It releases that hold when the track ends: once the animation has no owning
  element, is not pending, and is idle or past its end, because no event can follow. Each wrapper it makes
  (`CSSAnimation`, `CSSTransition`, `Animation`) adds a hold that is never released. The wrapper tables are strong
  maps, so a wrapper lives as long as the host.
- An effect has no holds of its own. Script reaches an effect only through an animation it holds, so freeing an
  unheld animation's effect can't alias a `KeyframeEffect`.

Decision (2026-12-10). The alternatives were a `FinalizationRegistry` on the wrappers and generation-tagged ids.

- Generation tags would only turn aliasing into an error. A disowned CSS animation is still a working `Animation`
  for script: CSS Transitions 2 lets script play a cancelled transition again. So the engine must not free an id
  while a wrapper exists, tagged or not.
- A `FinalizationRegistry` only helps a host that has wrappers, and tty has none. In the CSSOM layer it would make the
  bound depend on when the GC runs. It would also need a strong reference for as long as an animation can still send
  events or settle promises, because script can drop the object and keep its `onfinish`. It can still come later,
  to release a wrapper's hold.

Limit: the CSSOM layer makes a wrapper for each CSS animation it sends an event for (`event.animation`). That wrapper
holds the id, so under that layer such ids stay, as they did before this rule. To release them, the wrapper table
would need weak references plus the strong reference above.

### The animation log

The engine writes the log (`animLog`) only while a host has asked for it with `animLogOn(1)`. `animLogOn(0)` stops it
and drops what it held. Off is the default.

- `StyleDocument` (tty) never reads the log, and its engine (`css.wasm`) doesn't export `animLogOn`, so it stays off. A
  TUI that runs transitions for hours keeps an empty log.
- The CSSOM layer calls `animLogOn(1)` in its constructor, next to `animHoldNew(1)`, before any frame runs. The WPT
  runner makes that layer when it makes the document, so no event comes before it. It drains the log each frame and
  after script acts on an animation, in the order the engine wrote it.

Decision (2026-12-11). The log is a list of what JavaScript has to act on, so an engine with no reader has nothing to
record. The alternatives were a cap on the log's length and clearing it in `animSetTime`.

- A cap drops events from a host that reads the log but reads late, and which ones it drops depends on load.
- Clearing on each frame would drop the events script causes between frames, such as `AL_READY` after `play()`,
  before the CSSOM layer reads them.
- Reusing `animHoldNew` for both would tie two contracts together. A host could want holds without events.

### Keyframes

A script effect's keyframes are what JavaScript processed (Web Animations 1 §6.6.3 "Processing a keyframes
argument"): each keyframe is an offset (NaN when it has none), an easing, a composite (`KC_AUTO`, replace, add,
accumulate) and a declaration list. `animKeyframeAdd` parses the declaration list as a style attribute's: values
compile against their property, shorthands expand into longhands, custom properties keep their text, and invalid
declarations are dropped. The engine computes missing offsets. Values are kept in the effect, outside `R_VAL`, so a
sheet change doesn't drop them.

A CSS animation's keyframes are its `@keyframes` rule, looked up by name each time its element is styled, so a change
to the rule reaches a running animation. `flatten-keyframes.zena` compiles each rule with its sheet: the name, then
each keyframe's offsets, its `animation-timing-function` and `animation-composition`, and its declarations, expanded,
with `!important` ones dropped (CSS Animations 1). The last rule of a name wins, and keyframes with equal offsets
merge, the later one winning per property.

### Timing and easing

`anim-timing.zena` is Web Animations 1 §4 as pure functions: from a timing and a local time it gives the phase
(before, active, after), active time, overall progress, simple iteration progress, current iteration, directed
progress and transformed progress, and the end time and active duration. `anim-easing.zena` compiles an
`<easing-function>` record (`linear`, the `ease` keywords, `cubic-bezier()`, `steps()` with every step position,
`linear()` with its points and stops: CSS Easing 2 §2.1 to §2.3) and evaluates it at an input progress, with the
before flag `steps()` needs. Easings extrapolate: `cubic-bezier()` outside [0, 1] along the tangents at its ends
(§2.2.2), `linear()` along its end segments.

### Animation types

Each longhand has an animation type (`AT_*`, `anim-types.zena`), generated from `@webref/css`'s "Animation type"
lines by `scripts/gen/anim-types.mjs`, with corrections in `scripts/gen/anim-types-overrides.txt`, each with its
reason:

| Id | Spec line | Combined by |
| --- | --- | --- |
| `AT_NONE` | not animatable | nothing: keyframes and transitions ignore the property |
| `AT_DISCRETE` | discrete | flipping at 50%; addition and accumulation replace |
| `AT_COMPUTED` | by computed value (type) | `combineValue`, by record kind |
| `AT_REPEATABLE` | repeatable list | lists repeated to their least common multiple length, then `combineValue` per item |
| `AT_SHADOW`, `AT_TRANSFORM`, `AT_FILTER`, `AT_SHAPE`, `AT_IMAGE`, `AT_GRID`, `AT_FIT_CONTENT`, `AT_VISUAL_BOX`, `AT_CORNER_SHAPE`, `AT_ROTATE`, `AT_SCALE`, `AT_TRANSLATE`, `AT_FONT_STYLE`, `AT_VISIBILITY`, `AT_DISPLAY`, `AT_CONTENT_VISIBILITY`, `AT_CALC_SIZE`, `AT_DASHARRAY`, `AT_DYNAMIC_RANGE` | a rule of the property's own | a per-type module; discrete until it exists |

A registered custom property's type follows its syntax: `*` is discrete; a data type component combines by computed
value; `+` and `#` lists combine item by item when their lengths match; `<transform-list>` and
`<transform-function>` combine as transforms. An unregistered custom property is discrete. `combine` takes a
longhand, so custom properties go through `anim-interp.zena`'s `combineCustom(name, op, a, b, t)`: it parses both
computed texts against the registration (`cascade-property.zena`'s `animParse`), requires the same syntax
component, combines (`<ident>`, `<custom-ident>`, `<string>`, `<url>` and `<image>` components don't), and writes the
result back as computed-value text (`animText`), a `V_UNPARSED` record.

### Combining values

One entry point, in `engine/anim-interp.zena`:

```zena
export let OP_INTERP: i32 = 0; // a · (1 − t) + b · t; t is any real, so results extrapolate
export let OP_ADD: i32 = 1;    // a + b · t (t is 1 for composite add)
export let OP_ACCUM: i32 = 2;  // a + b · t (t is 1 for composite accumulate, the iteration for iteration composite)

// Combines computed values a and b (R_VAL records) of longhand p. Returns a new R_VAL record, or -1 when the pair
// doesn't combine: interpolation then flips at t = 0.5, addition and accumulation take b.
export function combine(p: i32, op: i32, a: i32, b: i32, t: f64): i32
```

`combine` reads `animType(p)`: `AT_DISCRETE` returns -1, `AT_COMPUTED` and `AT_REPEATABLE` go to `combineValue`,
and every other type goes to `combineSpecial(at, p, op, a, b, t)` in `anim-types.zena`. **A per-type worker adds one
case there**, calling its own module's

```zena
// engine/anim-type-<name>.zena
export function combine<Name>(p: i32, op: i32, a: i32, b: i32, t: f64): i32
```

with the same contract, and touches nothing else in the core. A type without a case is discrete, except the ones
whose rule is "by computed value" plus a special case (`AT_FIT_CONTENT`, `AT_VISUAL_BOX`, `AT_SCALE`,
`AT_TRANSLATE`, `AT_FONT_STYLE`, `AT_DASHARRAY`), which combine by computed value until their module handles the
special case. `combine` then fits the result to the property: a
value outside its range is clamped (CSS Values 4 §3.1 "Range Checking"), and an `<integer>` rounds to the nearest
integer, halves towards positive infinity. Per-type modules build on the core's pieces in `engine/anim-values.zena`
(which also holds `OP_*`; import from it, not from `anim-interp.zena`, so modules don't import in a cycle):

| Function | Combines |
| --- | --- |
| `combineValue(op, a, b, t)` | any two records, by kind: the recursion a per-type module uses for its components |
| `combineNum(op, a, b, t)` | two `V_NUM`s of one unit: `<number>`, `<integer>`, `<percentage>`, `<length>`, `<angle>`, `<time>`, `<resolution>`, `<flex>` |
| `combineCalc(op, a, b, t)` | numbers of one type in different units, or with a percentage: a `V_MATH` sum, "as a calc()" (CSS Values 4 §3.1) |
| `combineColor(op, a, b, t)` | two colors (CSS Color 4 §13 "Color Interpolation"): premultiplied, in Oklab, but two legacy sRGB colors in gamma-encoded sRGB; addition and accumulation per premultiplied component |
| `combineList(op, a, b, t, repeat)` | two `V_LIST`s item by item: equal lengths only, or with `repeat` repeated to their least common multiple length |

Records are computed values as `engine/cascade-compute.zena` writes them: lengths in px, a `<length-percentage>` with
both parts as a `V_MATH` sum, numbers bare, keywords as atoms. Colors are resolved before they are combined
(`currentcolor` to the element's color, `light-dark()` and system colors to their value), since combining needs
absolute channels. Two equal keywords combine to that keyword; a pair that `combineValue` doesn't know returns -1.

**The combining context.** A type whose rule reads the element's other computed values (`calc-size()` reads
`interpolate-size`, CSS Sizing 4) reads them through `anim-values.zena`. While `cascade-anim.zena` samples an
element's effects, before every `combine` for it, it sets (`combineSetContext`) the element, its pseudo-element and
the record of its **base style** (pass 1 below: no animation or transition origin). Outside sampling, in the probe for
one, all three are -1.

| Function | Gives |
| --- | --- |
| `combineElement()` | the element being sampled |
| `combinePseudo()` | its pseudo-element (`PS_*`), -1 for the element itself |
| `combineRecord()` | its base style's record (`engine/cascade-record.zena`'s id) |
| `combineComputed(p)` | longhand `p`'s computed value there, as a new `R_VAL` record: the base style's, the nearest ancestor's for an inherited property the record leaves out, else the initial value |

The base style is complete before anything is sampled, so every property is computed by then; a property that isn't
animatable (`interpolate-size` is not, CSS Sizing 4) has its final value there, since no animation can change it.

**Scratch buffers.** `combine` may overwrite the input buffer and the token buffer (a per-type module may compile a
word with `compileWord`, as `cascade-expand.zena` does). Callers hold nothing in either across a `combine` call:
`cascade-anim.zena` keeps keyframe values in `R_AVAL`, the animation store's region, and loads them into `R_VAL` before
combining.

**Extrapolated colors.** When `t` is outside [0, 1], an interpolated alpha is clamped to [0, 1] before the
components are un-premultiplied by it, and a clamped alpha of 0 gives transparent black. CSS Color 4 §12.3 doesn't say
which alpha divides; this matches browsers and web-platform-tests.

### Sampling and the effect stack

`cascade-anim.zena` samples an element's effects when the cascade computes it. For each property the effects target,
in composite order, the result of the effects below is the next one's underlying value (Web Animations 1 §5.4.2 "The
effect stack", §5.4.3 "Calculating the result of an effect stack"); the lowest one's underlying value is the
element's value without the animation origin. Composite order is CSS animations first, by their owning element's tree
order and then their place in `animation-name`, then script animations by their place in the global animation list.
Within an effect (§5.3.4 "The effect value of a keyframe effect"): the property-specific keyframes, the interval
around the transformed progress, that keyframe's easing, each endpoint composited with the underlying value by its
composite operation (a missing 0% or 100% keyframe is a neutral keyframe: the underlying value, added), interpolation,
then the iteration composite (`OP_ACCUM` with the last keyframe's value, the current iteration times). Keyframe values
compute in the element's context before they combine: `var()` substitutes, `em` resolves against the element's font
size, and `initial`, `inherit` and `unset` take the value they give there.

Transitions sample the same way, one property each, between their start and end values.

### Cascade origins

The candidate key's origin bits (`engine/cascade-order.zena`) become CSS Cascade 5 §6.1's eight ranks:

| Rank | Origin |
| --- | --- |
| 0 to 2 | normal user-agent, user and author declarations (presentation hints within author, as now) |
| 3 | **animations** |
| 4 to 6 | important author, user and user-agent declarations (`6 − origin`) |
| 7 | **transitions** |

An element with effects is computed in up to three passes, each a full cascade:

1. **Base style**: no animation or transition candidates. Its values are the effects' underlying values.
2. **After-change style**: the animation origin's values join as candidates of rank 3, one declaration per animated
   longhand or custom property. Each is a computed value, so computing it again changes nothing, and whatever depends
   on it (`em` against an animated `font-size`, `currentcolor` against an animated `color`) sees it.
3. **Final style**: when the element has transitions, their current values join as candidates of rank 7.

An important declaration outranks the animation origin and so hides an animation; only a transition outranks a
transition. For `revert` the animation origin is part of the author origin (CSS Cascade 5 §7.3.4), so it rolls back
to the user origin; for `revert-layer` it is an origin of its own (§7.3.5), so it rolls back to author declarations.
An element without effects takes one pass, as before.

### CSS Animations

When the cascade computes an element, after pass 1 it reads the computed `animation-*` lists, every list but
`animation-name` repeated or truncated to its length. Each name that isn't `none` and has a `@keyframes` rule is one
CSS animation. Existing animations are matched by name in order (the k-th occurrence of a name matches the k-th
existing animation of that name); a matched one takes the new timing, except what a script overrode, and an
unmatched name creates one and plays it. An animation whose name went away is cancelled. An element whose computed
`display` is `none`, or that has a `display: none` ancestor, has no CSS animations, so the cascade cancels them; a
released node's are dropped. `animation-play-state: paused` runs the pause procedure and `running` the play
procedure, unless a script took over.

### CSS Transitions

When the cascade recomputes an element that already has a record, that record is the **before-change style**, except
that a property with a running transition takes the transition's current value. Pass 2 gives the **after-change
style**. For each longhand that `transition-property` names (`all`: every animatable longhand; a shorthand: its
longhands; the last matching item wins; custom properties only by name), with the matching `transition-duration`,
`transition-delay`, `transition-timing-function` and `transition-behavior`, CSS Transitions 1 §3's rules run in order:

1. start a transition when the two values differ and can be interpolated (or `allow-discrete` holds, CSS Transitions
   2 §2.5), the combined duration is positive, and none runs for the property;
2. cancel a running transition when the property isn't transitioned any more;
3. replace a running transition whose end value differs, reversing it when the new end value is its
   reversing-adjusted start value, shortened by the reversing shortening factor;
4. drop a completed transition.

A discrete property with `allow-discrete` transitions as one step at 50%. An element with no before-change style (its
first style, or coming out of `display: none`) starts no transitions: `@starting-style` (CSS Transitions 2 §3.3) would
give it one, and is a gap.

### The JavaScript API

| JavaScript | Engine |
| --- | --- |
| `new KeyframeEffect(target, keyframes, options)` | `animEffectNew`, `animEffectTarget`, `animEffectTiming`, `animEffectComposite`, one `animKeyframeAdd` per keyframe |
| `effect.getComputedTiming()` | `animEffectComputed`: phase, local time, active duration, end time, progress, current iteration |
| `effect.getKeyframes()` | what JavaScript passed, with the computed offsets from `animKeyframeOffset` |
| `new Animation(effect, timeline)`, setting `effect` and `timeline` | `animNew`, `animSetEffect`, `animSetTimeline` |
| `play()`, `pause()`, `finish()`, `cancel()`, `reverse()`, `updatePlaybackRate()`, `persist()` | `animPlay`, `animPause`, `animFinish`, `animCancel`, `animReverse`, `animUpdateRate`, `animPersist` |
| `currentTime`, `startTime`, `playbackRate` (both ways), `playState`, `pending`, `replaceState` | `animSetCurrentTime`, `animSetStartTime`, `animSetRate`, `animRead` |
| `ready`, `finished`, the `finish`, `cancel` and `remove` events | the log (`animLog`) |
| `Element.animate()` | a `KeyframeEffect`, an `Animation`, then `play()` |
| `getAnimations()` (an element's, with `subtree`, the document's) | `animList`: relevant animations in composite order |
| `CSSAnimation`, `CSSTransition` | wrappers made from `AL_CREATED`; `animationName` and `transitionProperty` from `animRead` |
| `document.timeline.currentTime` | the time the host last passed to `animTime` |

A JavaScript object holds an id and caches no engine state, except what it passed in (keyframe objects and timing as
given, for `getKeyframes()` and `getTiming()`).

### Invalidation

Animated values are recomputed through the existing model (`docs/tree-source.md`'s dirty bits and the cascade's
restyle walk), not beside it:

- `animTime` marks `D_STYLE` as above; `update()` recomputes those elements and sets `D_BUILD` where a record
  changed, as for any style change.
- Every writer that can change an effect's output (a procedure, keyframes, timing, target, a new or freed effect or
  animation) marks its target `D_STYLE`, and the old target when the target moves.
- Recomputing an element can create, update and cancel its CSS animations and transitions. That changes only its own
  animated values, so it needs no further marking.
- What already restyles everything (a sheet change, an environment change that flips a condition) re-resolves
  `@keyframes` too, since rules are looked up when an element is styled.
- A released node's CSS animations and transitions are dropped and logged `AL_CANCELLED`; a script effect targeting
  it keeps its id and loses its target.

### Gaps

Scroll and view timelines (`animation-timeline`, `animation-range`), `animation-trigger`, `@starting-style`, CSS
animations and transitions on pseudo-elements (a script effect may target one), `revert`, `revert-layer` and `var()`
inside keyframes (the declaration is dropped from the effect, so `commitStyles()` and `getKeyframes()` skip it),
transitions of custom properties, transitions of an inherited value an element doesn't set (records leave inherited
values out, so a change that comes only from an ancestor isn't seen), cancelling CSS animations under a `display: none`
ancestor or of a released node, and more than one timeline when replacing animations (§5.5 compares against the one
document timeline).

## Probes and tests

`engine/probe.zena` has one section per slice. Change only your own section. `test/probe.ts` loads
`build/probe.wasm` and gives `probe()` (a fresh instance per call), `input()`, `words(region)` and `atomText()`.
Write your decoder from records to plain objects in `test/<slice>.ts`.

`pnpm test` builds both engines and runs every test. A slice is done when its own tests and every existing test
pass, and `pnpm lint`, `pnpm format:check` and `pnpm check:engine` are green.

## Merging

`src/wasm.ts` is generated, so every branch changes it. Resolve the conflict by taking either side, then run
`pnpm build:engine`. Conflicts elsewhere mean a slice wrote outside what it owns.
