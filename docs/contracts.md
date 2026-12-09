# Engine contracts

This page is the shared ground for the wave 1 slices in [the plan](plan.md). It defines what each slice reads,
what it writes and which files it owns. `engine/layout.zena` holds the constants. When this page and the code
disagree, the code is right and this page needs a fix.

A slice can change its own private records freely. To change anything on this page, record the change in the
slice's report so the integrator can accept it and update this page.

## Conventions

- Every module is Zena in `engine/`, built by `scripts/build.sh` into two engines. `build/css.wasm` ships and holds
  only what the public API reaches. `build/probe.wasm` is the test engine (`engine/probe.zena`), which exposes every
  slice's entry points. Neither engine has imports, and the build fails if one does.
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
                       R_CENT, R_CDECL, R_CNODE, R_CREC, R_CHASH, R_CSCR, R_CMEMO, R_CPACK, R_CBUILD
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
attribute change (`stateChangesOf()` holds the bits that flipped), and the cascade restyles what reads
them: `riStateDeps()` is the state bits some rule reads. A custom element's states (`:state()`, CustomStateSet) are a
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
`riDeps()` and `riDependsOnAttr(p, n)` are the dependency summary for invalidation (`DEP_*` flags, and attribute
names).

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
at the parent of the sheet's owner node (`sheetSetOwner`), else at the shadow host or the document (`:scope` matches no
element there); a scoping root's attributes aren't in the rule index's dependency summary; typed
`attr()`, `inherit()` and `if()` are invalid. Values are computed values (`engine/cascade-compute.zena`): lengths in px
against the element's font size, line height and the root's (each node keeps them in `R_CNODE`) and the viewport
(`ENV`), math simplified by CSS Values 4 §10.10 with percentages kept, integers rounded and values clamped to the
property's range, `random()` keyed per CSS Values 5 §9.4 and `sibling-index()` read from the tree, `<position>` as a
horizontal and vertical pair, font-size, line-height, font-weight, border widths and spacing keywords computed. A record that
reads a viewport unit makes the next viewport change restyle everything. Colors are as written.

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
store's change log against `riDeps()` and `riDependsOnAttr`). `cascadeCompute(node)` brings one element and its
ancestors up to date (getComputedStyle). `cascadeFull()` recomputes everything. `cascadeViewport()` says whether any
rule's conditions read the viewport. Call `cascadeReset()` after `storeReset`.

**Packing** (`engine/pack.zena`): `packRecord(rec)` writes the bytes after an `OP_OPEN_ELEMENT` id in
`@bomb.sh/tty`'s encoding (mask, then color, layout, bg and border groups) to `R_CPACK`, mapped as `@bomb.sh/ui`'s
`ttyContainerOptions` does; `cursor` maps to tty's pointer shapes. Corner radius, clip, floating and transition have no
CSS mapping and are never written from records; `packSet*` and `packGroups` write any group. Absolute colors in any
space are converted to sRGB; relative colors, color-mix(), light-dark(), contrast-color() and system colors other than
`canvas`, `canvastext` and `-ansi-*` are left out.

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

## Probes and tests

`engine/probe.zena` has one section per slice. Change only your own section. `test/probe.ts` loads
`build/probe.wasm` and gives `probe()` (a fresh instance per call), `input()`, `words(region)` and `atomText()`.
Write your decoder from records to plain objects in `test/<slice>.ts`.

`pnpm test` builds both engines and runs every test. A slice is done when its own tests and every existing test
pass, and `pnpm lint`, `pnpm format:check` and `pnpm check:engine` are green.

## Merging

`src/wasm.ts` is generated, so every branch changes it. Resolve the conflict by taking either side, then run
`pnpm build:engine`. Conflicts elsewhere mean a slice wrote outside what it owns.
