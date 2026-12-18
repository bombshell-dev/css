# Proposal: one tree store for html, css and ui

Status: proposal to `@bomb.sh/html` and `@bomb.sh/ui`, from css slice G. Nothing in html or ui changes until they
accept it.

## Summary

One node store in wasm linear memory holds the document:

- **Writes** come through calls shaped like html's `TreeSink` (what a parse makes) plus the DOM's mutations (what
  scripts make: `appendChild`, `setAttribute`, text edits, state).
- **Reads** go through html's `TreeSource`, over numeric node ids, so html's serializer and any other `TreeSource`
  consumer read the store as they read any tree.
- **The matcher** reads the store in place, with no copy and no call back into JavaScript.
- **Invalidation** is stored per node as the dirty bits of ui's rendering RFC (bombshell-dev/ui#168).

css implements it today: `engine/source.zena` and `engine/source-names.zena` are the store, `src/tree-source.ts`'s
`Tree` is the writer and `tree.source` the reader. ui's DOM would become a view over node ids.

## Why

css matches selectors in wasm. A wasm module with no imports can't call back into JavaScript, so the matcher can't
read a host's tree through `TreeSource`; the tree has to be in its memory. Most of ui's trees are built by DOM calls,
not parsed, so a snapshot copied from a `TreeSource` would be stale after the first mutation. The store therefore is
the tree: the DOM writes into it, and nothing keeps a second copy.

## The store

### Nodes

Node ids are i32 values. 0 is the root (a document or a fragment) and -1 is none. An id is stable while its node
lives. `release(node)` frees a subtree's ids onto a free list, and new nodes take freed ids first. A released id
reads as `NK_FREE` with no links, and writers refuse it.

Every node keeps all five links (parent, first and last child, previous and next sibling) through every mutation.
Right-to-left matching walks parents and earlier siblings; `:has()` and `querySelectorAll` walk down and forward.

Kinds are css's own. Only html's atom ids are pinned, and html's op log lumps comments, doctypes and processing
instructions into one kind, which `TreeSource.type()` can't report.

| Kind | Value | DOM `nodeType` |
| --- | --- | --- |
| `NK_DOCUMENT` | 0 | 9 |
| `NK_FRAGMENT` | 1 | 11 |
| `NK_ELEMENT` | 2 | 1 |
| `NK_TEXT` | 3 | 3 |
| `NK_COMMENT` | 4 | 8 |
| `NK_DOCTYPE` | 5 | 10 |
| `NK_PI` | 6 | 7 |
| `NK_FREE` | 7 | (released) |

A template's contents are a fragment the template owns. They are released with it.

### Names

Every element, attribute, prefix and namespace name has an id below 0x10000:

- ids 1 to 559 are html's pinned atoms (vendored from html's `test/atoms.json` at `167886b`, see
  `scripts/gen/html-atoms.md`), with an SVG or MathML spelling at its lowercase name's id + 1
- every other name is interned in order, in a table hashed with SipHash-1-3 under a 128-bit seed the host passes in
  (`storeSeed`), as html's `engine/names.zena` does. Custom element names, `data-*` and `aria-*` come from documents,
  and an unseeded hash lets a document pick names that collide

An element's qualified name is `name | ns << 16`, with html's `NS_HTML` 0, `NS_SVG` 1 and `NS_MATHML` 2, plus
`NS_OTHER` 3 for any other namespace (its URI interned beside the prefix) and `NS_NULL` 4 for none. Trees built
through `createElementNS` have both, and `|div` must tell "no namespace" apart.

Names are not reclaimed when the last node using them is released. A document's names are its vocabulary, which grows
with the kinds of markup rather than the number of nodes, and reclaiming would need a count per name and tombstones in
the index. `storeReset` reclaims them all.

### Attributes and strings

An attribute record keeps html's shape but not its addressing: `name | attrNs << 16` and the value, with html's
attribute namespaces (0 none, 1 XLink, 2 XML, 3 XMLNS) and the name keeping its prefix (`xlink:href`). An attribute in
any other namespace (4) is named by its local name, with its prefix and URI interned beside it. html's offsets are
relative to one parse's input; the store's point into its own arena.

Each element owns a run of attribute records with room to grow. A full run moves to the end at twice the capacity.
Values, text and the other strings live in an append-only arena. A string that fits its old place is overwritten
there; a longer one is appended and the old bytes count as waste. When waste passes half the arena (or half the
attribute records), the next write compacts it, keeping every id and fixing every offset.

### State and quirks mode

A word per node holds the state bits the host owns: the user-action ones (hover 1, active 2, focus 4, focus-visible 8,
focus-within 16), then target 32, modal 64, popover-open 128, fullscreen 256, picker-open 512, checked-set 1024,
checked 2048, indeterminate 4096, defined 8192, user-interacted 16384, the media states (playing 32768, paused
65536, seeking 131072, buffering 262144, stalled 524288, muted 1048576, volume-locked 2097152), autofill 4194304 and
picture-in-picture 8388608 and validity-failed 16777216 (`State` in `src/tree-source.ts`;
`docs/contracts.md` says which pseudo-classes read them). The host sets each bit as it means it; the store derives
nothing. A form control's current value is the host's too (`setValue`), and so are a custom element's states
(`setCustomStates`, for `:state()`) and a shadow root's manual slot assignment (`setSlotAssignment`, `assignSlot`).
Quirks mode and whether the document is an XML document (`setXml`) are per document. In an XML document no name folds
case: type selectors, attribute names and the attribute values HTML lists as case-insensitive match exactly, even on
elements in the HTML namespace (Selectors 4 §6.3 says the folding is for an HTML element in an HTML document).

## Writes: TreeSink and the DOM

`Tree` (`src/tree-source.ts`) implements html's `TreeSink<number>`: `createRoot`, `createElement`, `createText`,
`createComment`, `createDoctype`, `createProcessingInstruction`, `templateContents`, `insert`, `remove`,
`moveChildren`, `appendText`, `addAttributes` and `setQuirksMode`. On top of that it has the DOM's mutations:

- `insert` moves a node that is already attached
- `remove` detaches a subtree, which stays alive until `release`
- `setAttribute` replaces an existing value; `removeAttribute`
- `setData`, `setState`, `setValue` and `release`
- `attachShadow` hangs a shadow root (a fragment) off an element; `shadowRoot` and `host` link the two

Writers refuse a dead node, a cycle, a child under a text node, a document or fragment as a child, and a `ref` that
isn't the parent's child. JavaScript strings cross once: `Tree` caches name ids, so an element's name is one integer
after its first use.

## Reads: TreeSource

`tree.source` is a `TreeSource<number>` over the store, with html's six required methods and its optional `content`
and `prefix`. `test/tree-source.test.ts` runs html's own serializer (vendored in `test/html/`) over it. It adds two
optional methods. Both are optional, so a source without them behaves as before:

```ts
interface TreeSource<N> {
	// ...html's six required methods, content?, prefix?
	/** The element's user-action state, as bits: hover 1, active 2, focus 4, focus-visible 8, focus-within 16. */
	state?(element: N): number;
	/** The document's quirks mode. Without it, a document is in no-quirks mode. */
	mode?(document: N): 'no-quirks' | 'limited-quirks' | 'quirks';
	/** Whether the document is an XML document. Without it, a document is an HTML document. */
	xml?(document: N): boolean;
}
```

`TreeSource` as it stands builds an array per `children()` call and a string per name or value. For a host that links
nodes (the store, a DOM's `firstChild`/`nextSibling`), optional `firstChild?`/`next?` methods would avoid the arrays.
Measure before adding them. `loadTree` copies any `TreeSource` into the store and needs only top-down order. It
doesn't count on html's plain tree gaining parent links.

## Invalidation

Each node has the three bits of bombshell-dev/ui#168:

- `Style` means the element needs its style recomputed
- `ChildStyle` means a descendant has `Style`; it propagates up to the root
- `Build` means the element's output must be rebuilt; it propagates up to the root

Only connected nodes (under node 0) carry bits. Writers set `Style` on what they touch and `ChildStyle` up to the
root:

| Change | Marked `Style` |
| --- | --- |
| attribute, class or id | the element |
| state | the element, when the bits change |
| text | the text node and its parent element (`:empty`) |
| insert, remove, move | the parent, the siblings either side, and every node of an inserted subtree |
| quirks mode | every node |

Removing a subtree clears its bits. `markDirty(node, bits)` sets bits with the same propagation, and `clearDirty`
clears them on one node, so a cascade walks only `ChildStyle` branches and clears as it goes. The store only stores
and propagates `Build`; the host or the cascade sets and clears it.

No write walks to the root more than it must, so a tree costs the same to build and mark however deep it is. Each node
records whether it is connected. Propagation stops at the first ancestor that already carries the bit: for `ChildStyle`
always, since only a cascade clears it and it clears top-down; for `Build` only while no `Build` bit has been cleared
since that ancestor was reached, since a host clears `Build` node by node in any order. Inserting a node checks for a
cycle only when the node has children.

Matching keeps an ancestor filter (`engine/match-filter.zena`), as browsers do: a Bloom filter of the type names, ids
and classes on the ancestors of the element being matched. A compound reached through a descendant or child combinator
that asks for a name none of them has fails without a walk. The filter is a stack that follows document order, so a
cascade or `querySelectorAll` moves it one step per element; a tree change or an attribute write empties it. It is not
used inside `:has()`, or once the store has a shadow tree.

The rule index keeps a dependency summary of every selector added to it: the attribute names any selector reads
(class and ID selectors count as `class` and `id`, `:link` as `href`, `:checked` as `checked`, `selected` and
`type`, the form pseudo-classes as the attributes they read), the state bits per pseudo-class, and the structural
features (`:nth-*`, `:first`/`:last`/`:only`, `:empty`, the `+` and `~` combinators, and `:has()`). Pseudo-classes
that read other elements (`:lang()`, `:dir()`, the form ones) add `DEP_TREE`, those that read text or a value
`DEP_TEXT`, and those that read attributes the summary can't name (`:heading()`, `::part()`) `DEP_ATTRS`. `riDeps()`
returns the flags; `riAttrReach(name)` answers for one name without interning it, and `riStateReach(bits)` for state
bits, with how far a change can reach (the element, its descendants, its parent's descendants, or anywhere). State
pseudo-classes that read other elements' state (`:target-within`, `:checked` and the form ones) reach anywhere. The
cascade's policy: an attribute or state change marks what it can reach, from the element the change log names; a tree
change marks the whole document `Style` dirty when any selector depends on that feature.
`test/match-mutation.test.ts` checks the bits against it through random mutations: every element whose match result
changes is either marked by the store or covered by the summary.

## The cheap parse path

The main argument for one shared module is parsing without crossing into JavaScript per node. html's tree
construction already writes an op log of i32s in wasm. Replaying it straight into the store, in the same module, costs
no JS↔wasm call per node and no strings. That needs one layout generator that owns every fixed address in the
module: html's addresses are compile-time constants from its `scripts/gen/layout.mjs`, and css's are in
`engine/layout.zena`.

## Open questions

- **Keyed invalidation sets.** Attribute and state changes are scoped by how far selectors reading them reach. The
  next step is keying by the rest of the compound: a hover change under `.row:hover > .cell` matters only on a
  `.row`, but now marks the descendants of any element whose hover flips (the pointer entering the document restyles
  every hovered ancestor's subtree once). Class changes could likewise key by class value. Measure each step with
  `scripts/frame.ts`.
- **Cost per call across the JS↔wasm boundary, and batching.** Each DOM mutation is one call plus string encoding. A
  host that mutates in bursts may want a command buffer that wasm replays, like the op log.
- **Releasing nodes JavaScript has dropped.** `release` is explicit. A `FinalizationRegistry` on ui's node wrappers
  could call it, at the cost of nondeterministic timing and ids that stay allocated until a collection.
- **Who owns names.** The store interns names past html's atoms at runtime. css also interns its own atoms for
  selectors (an unseeded FNV-1a table, separate from the store's) and maps them to store ids per lookup. One table for
  both would remove that mapping, and would need the seeded hash throughout.
