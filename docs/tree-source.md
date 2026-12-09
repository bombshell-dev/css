# Proposal: a tree store html and css share

Status: proposal to `@bomb.sh/html`, from css slice G. Nothing in html changes until html accepts it.

## Why

css matches selectors in wasm. A wasm module with no imports can't call back into JavaScript, so the matcher can't
read a host's tree through `TreeSource`. It reads a store in its own linear memory instead, laid out like html's
per-parse mirror (`engine/oplog.zena` there). Today a host fills that store by walking its tree once
(`src/tree-source.ts`'s `loadTree`), so every document exists twice: once as host objects, once in css's store.

The goal is one node store that html's parser writes, css's matcher reads and `@clack/ui`'s DOM keeps, with no
duplicated information. This page describes css's store as the candidate, and the two small `TreeSource` additions
css needs until then.

## 1. Optional `TreeSource` additions

css declares its own `TreeSource<N>` (`src/tree-source.ts`), structurally compatible with html's: the same six
required methods and the same optional `content` and `prefix`. It adds two optional methods. Following
`docs/decisions.md`'s rule that the required methods stay minimal, both are optional, and a source without them
behaves as before.

```ts
interface TreeSource<N> {
	// ...html's six required methods, content?, prefix?
	/** The element's user-action state, as bits: hover 1, active 2, focus 4, focus-visible 8, focus-within 16. */
	state?(element: N): number;
	/** The document's quirks mode. Without it, a document is in no-quirks mode. */
	quirksMode?(document: N): 'no-quirks' | 'limited-quirks' | 'quirks';
}
```

- `state` drives `:hover`, `:active`, `:focus`, `:focus-visible` and `:focus-within`. The host sets each bit as it
  means it: the store derives nothing, so a host that wants `:focus-within` on a focused element's ancestors sets it
  there, as `@clack/ui`'s css-select adapter computes it from the active element today.
- `quirksMode` makes class and ID selectors ASCII case-insensitive in quirks mode. html's plain tree already keeps
  `Document.mode`, so its source would return `n.mode`.

## 2. The store as the shared store

`engine/source.zena` keeps html's encodings, so html's ids and names would carry over unchanged:

- node ids are i32 values, 0 is the root (a document or fragment) and -1 is none
- node kinds are `NK_DOCUMENT` 0, `NK_FRAGMENT` 1, `NK_ELEMENT` 2, `NK_TEXT` 3 and `NK_OTHER` 4
- an element's qualified atom is `atom | ns << 16`, with html's 559 pinned atom ids (vendored from `test/atoms.json` at
  `167886b`, see `scripts/gen/html-atoms.md`)
- an attribute record is 20 bytes: `atom | attrNs << 16`, then the name's and the value's offset and length

It adds four things to html's mirror:

| Addition | Why |
| --- | --- |
| **Persistence.** The store owns copies of every name, value and text, rather than offsets into the input, and lives until reset. | Matching and the cascade run long after a parse, and against trees that never came from html. |
| **All five links on every path.** Every node keeps parent, first and last child, and previous and next sibling. html's fast path writes a slim mirror without sibling links. | Right-to-left matching walks parents and earlier siblings; `:has()` and `querySelectorAll` walk down and forward. |
| **State.** A word per node for the user-action pseudo-classes. | The matcher can't ask the host. |
| **Two namespaces html never writes:** `NS_OTHER` 3 for any namespace besides HTML, SVG and MathML, and `NS_NULL` 4 for none. An attribute namespace outside html's four is 4. | Trees built through the DOM (`createElementNS`) have them; `\|div` must tell "no namespace" apart. |

One invariant makes names cheap: a name's atom is nonzero exactly when its bytes spell one of html's atom names.
Writers given atom 0 look the name up, so readers compare atoms first and bytes only when both are 0.

The writers mirror html's op-log writers: `createElement(ns, atom, nameOff, nameLen)`, `addAttribute`, `createText`,
`createOther`, `insertAt(child, parent, ref)`, `remove(child)`, plus `setState`, `setQuirks` and `storeReset`. html's
tree construction could drive them directly in place of its mirror, and then the copy disappears for html-parsed
trees.

## Open questions

- **Mutation.** The store supports insert, remove and adding attributes. Removing or replacing an attribute, changing
  text, and reclaiming the bytes and records that mutation leaves behind are not designed. `@clack/ui` mutates its DOM
  constantly, so a shared store needs a story for garbage (compaction, or free lists per record size) and for telling
  css which nodes changed, so a cascade can be incremental.
- **Who owns names.** html gives hosts strings (`Element.name`) and keeps atoms inside the engine; css interns its own
  atoms for selectors and maps them to html's ids through a per-atom cache. A shared store could make html's atom ids
  the one name space for both, but css also needs names outside html's set (custom elements, unknown attributes) to
  compare quickly. Either the shared table grows at runtime, which reopens the SipHash question below, or byte
  comparison stays the fallback.
- **`children()` arrays or first/next iteration.** `TreeSource.children` returns an `ArrayLike`, which suits JS hosts
  and costs an array per element for hosts that link nodes (the store, a DOM's `firstChild`/`nextSibling`). Optional
  `firstChild?`/`nextSibling?` methods would let a linked host skip the arrays; the loader only needs top-down order
  either way.
- **Hashing.** css's own atom table hashes with unseeded FNV-1a, while html uses seeded SipHash for anything keyed by
  untrusted input. The store's html-atom lookup is over a fixed set of 559 names, so its probe lengths are bounded at
  build time, but a shared, growing table would need html's hardening.
