/* oxlint-disable bombshell-dev/max-params -- Tree's methods keep @bomb.sh/html's TreeSink signatures. */
// The tree store (engine/source.zena) from JavaScript, public through StyleDocument.tree. The store is the tree:
// `Tree` writes it through calls shaped like @bomb.sh/html's TreeSink plus the DOM's mutations, `tree.source` reads
// it back as a `TreeSource<number>` over node ids, and the matcher reads it in place. `loadTree` copies any other
// TreeSource in. docs/tree-source.md proposes this to @bomb.sh/html.

/** DOM `nodeType` values, the kinds of node a TreeSource reports (as `@bomb.sh/html` defines them). */
export const NodeType = {
	Element: 1,
	Text: 3,
	ProcessingInstruction: 7,
	Comment: 8,
	Document: 9,
	Doctype: 10,
	Fragment: 11,
} as const;
export type NodeType = (typeof NodeType)[keyof typeof NodeType];

/** An attribute as a TreeSource reports it. */
export interface SourceAttribute {
	readonly namespace: string | null;
	readonly prefix: string | null;
	readonly localName: string;
	readonly value: string;
}

/** An attribute as TreeSink receives it: `@bomb.sh/html`'s Attribute, whose `name` is the qualified name. */
export interface Attribute extends SourceAttribute {
	readonly name: string;
}

export type QuirksMode = 'no-quirks' | 'limited-quirks' | 'quirks';

/**
 * Bits of `TreeSource.state` and `Tree.setState`: the element state the host owns, which pseudo-classes read. The
 * user-action ones; :target, :modal, :popover-open, :fullscreen; an open picker (:open on a select or input);
 * checkedness or selectedness when the host has set it (`CheckedSet`, then `Checked`; otherwise the `checked` or
 * `selected` attribute decides); a checkbox's :indeterminate; a custom element's definition (:defined); user
 * interaction with a form control (:user-valid, :user-invalid); a media element's playback state (:playing, :paused,
 * :seeking, :buffering, :stalled, :muted, :volume-locked); an autofilled control (:autofill); and picture-in-picture
 * (:picture-in-picture).
 */
export const State = {
	Hover: 1,
	Active: 2,
	Focus: 4,
	FocusVisible: 8,
	FocusWithin: 16,
	Target: 32,
	Modal: 64,
	PopoverOpen: 128,
	Fullscreen: 256,
	PickerOpen: 512,
	CheckedSet: 1024,
	Checked: 2048,
	Indeterminate: 4096,
	Defined: 8192,
	UserInteracted: 16384,
	Playing: 32768,
	Paused: 65536,
	Seeking: 131072,
	Buffering: 262144,
	Stalled: 524288,
	Muted: 1048576,
	VolumeLocked: 2097152,
	Autofill: 4194304,
	PictureInPicture: 8388608,
	ValidityFailed: 16777216,
} as const;

/** Invalidation bits (`Tree.dirty`): style to recompute, a descendant's style to recompute, output to rebuild. */
export const Dirty = {
	Style: 1,
	ChildStyle: 2,
	Build: 4,
} as const;

/**
 * What css reads from a host tree. Structurally compatible with `@bomb.sh/html`'s `TreeSource<N>`: the same six
 * required methods (plus its optional `content` and `prefix`), and two optional additions.
 */
export interface TreeSource<N> {
	type(node: N): NodeType;
	children(node: N): ArrayLike<N>;
	name(node: N): string;
	namespace(element: N): string | null;
	attributes(element: N): ArrayLike<SourceAttribute>;
	data(node: N): string;
	content?(template: N): N | null;
	prefix?(element: N): string | null;
	/** The element's user-action state, as `State` bits. Without it, every element has none. */
	state?(element: N): number;
	/** The document's quirks mode. Without it, a document is in no-quirks mode. */
	mode?(document: N): QuirksMode;
	/** Whether the document is an XML document, where names and attribute values don't fold case. Without it, it is an HTML document. */
	xml?(document: N): boolean;
}

/** What `@bomb.sh/html`'s parser drives (its `TreeSink<N>`, without the optional `setLocation`). */
export interface TreeSink<N> {
	createRoot(fragment: boolean): N;
	createElement(localName: string, namespace: string, attributes: readonly Attribute[]): N;
	createText(data: string): N;
	createComment(data: string): N;
	createDoctype(name: string, publicId: string, systemId: string): N;
	createProcessingInstruction(target: string, data: string): N;
	templateContents(template: N): N;
	insert(parent: N, child: N, ref: N | null): void;
	remove(child: N): void;
	moveChildren(from: N, to: N): void;
	appendText(text: N, data: string): void;
	addAttributes(element: N, attributes: readonly Attribute[]): void;
	setQuirksMode(mode: QuirksMode): void;
}

/**
 * The store's exports, as an engine names them. Strings are input offsets from `inbuf`'s address; writers return a
 * node id, 0, or 1/0 for yes/no, and a negated status on failure.
 */
export interface StoreExports {
	readonly memory: { readonly buffer: ArrayBuffer };
	inbuf(cap: number): number;
	storeResetProbe(rootKind: number): number;
	storeQuirks(mode: number): number;
	storeXml(on: number): number;
	storeName(off: number, len: number): number;
	storeElement(ns: number, name: number, nameOff: number, nameLen: number): number;
	storeElementNs(
		el: number,
		prefixOff: number,
		prefixLen: number,
		uriOff: number,
		uriLen: number,
	): number;
	storeText(off: number, len: number): number;
	storeComment(off: number, len: number): number;
	storePI(targetOff: number, targetLen: number, dataOff: number, dataLen: number): number;
	storeDoctype(
		nameOff: number,
		nameLen: number,
		pubOff: number,
		pubLen: number,
		sysOff: number,
		sysLen: number,
	): number;
	storeFragment(): number;
	storeTemplateContents(el: number): number;
	storeInsert(child: number, parent: number, ref: number): number;
	storeRemove(child: number): number;
	storeMoveChildren(from: number, to: number): number;
	storeRelease(node: number): number;
	storeSetAttribute(
		el: number,
		q: number,
		nameOff: number,
		nameLen: number,
		valueOff: number,
		valueLen: number,
	): number;
	storeAddAttribute(
		el: number,
		q: number,
		nameOff: number,
		nameLen: number,
		valueOff: number,
		valueLen: number,
	): number;
	storeSetAttributeNs(
		el: number,
		localOff: number,
		localLen: number,
		prefixOff: number,
		prefixLen: number,
		uriOff: number,
		uriLen: number,
		valueOff: number,
		valueLen: number,
	): number;
	storeRemoveAttribute(el: number, q: number, nameOff: number, nameLen: number): number;
	storeRemoveAttributeNs(
		el: number,
		localOff: number,
		localLen: number,
		uriOff: number,
		uriLen: number,
	): number;
	storeSetData(node: number, off: number, len: number): number;
	storeAppendData(node: number, off: number, len: number): number;
	storeState(node: number, bits: number): number;
	storeAttachShadow(host: number): number;
	storeSetValue(el: number, off: number, len: number): number;
	storeCustomStates(el: number, off: number, len: number): number;
	storeSlotAssignment(root: number, manual: number): number;
	storeManualSlot(node: number, slot: number): number;
	storeMarkDirty(node: number, bits: number): number;
	storeClearDirty(node: number, bits: number): number;
	storeQuirksMode(): number;
	storeXmlMode(): number;
	nodeIsLive(id: number): number;
	nodeParent(id: number): number;
	nodeFirst(id: number): number;
	nodeNext(id: number): number;
	nodeKind(id: number): number;
	nodeQ(id: number): number;
	nodeState(id: number): number;
	nodeDirty(id: number): number;
	nodeNameAddr(id: number): number;
	nodeNameLen(id: number): number;
	nodeDataAddr(id: number): number;
	nodeDataLen(id: number): number;
	nodePrefix(id: number): number;
	nodeNsUri(id: number): number;
	nodeContent(id: number): number;
	nodeShadowRoot(id: number): number;
	nodeHost(id: number): number;
	nodeAttrCount(id: number): number;
	nodeAttrQ(id: number, i: number): number;
	nodeAttrValueAddr(id: number, i: number): number;
	nodeAttrValueLen(id: number, i: number): number;
	nodeAttrPrefix(id: number, i: number): number;
	nodeAttrUri(id: number, i: number): number;
	nameLookup(off: number, len: number): number;
	nameText(id: number): number;
	nameTextLen(id: number): number;
}

const STATUS: Record<number, string> = {
	1: 'out of memory',
	2: 'input too large',
	3: 'no such node or tree',
	5: 'this engine has no shadow trees or custom states',
};

/** A store call failed: memory ran out, or a writer was given a dead node or a tree the store doesn't allow. */
export class StoreError extends Error {
	/** The engine's status: 1 memory, 2 input, 3 node, 5 unsupported. */
	readonly status: number;
	constructor(status: number, what: string) {
		super(`css: the tree store could not ${what} (${STATUS[status] ?? `status ${status}`})`);
		this.name = 'StoreError';
		this.status = status;
	}
}

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const MATHML = 'http://www.w3.org/1998/Math/MathML';
const XLINK = 'http://www.w3.org/1999/xlink';
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';

// engine/source.zena's NK_* in order, as DOM node types.
const NODE_TYPE: readonly NodeType[] = [
	NodeType.Document,
	NodeType.Fragment,
	NodeType.Element,
	NodeType.Text,
	NodeType.Comment,
	NodeType.Doctype,
	NodeType.ProcessingInstruction,
];
const NK_DOCUMENT = 0;
const NK_FRAGMENT = 1;
const NK_ELEMENT = 2;
const NS_OTHER = 3;
const ANS_OTHER = 4;
const ELEMENT_NS: readonly (string | null)[] = [HTML, SVG, MATHML];
const ATTR_PREFIX = ['', 'xlink', 'xml', 'xmlns'];
const QUIRKS = { 'no-quirks': 0, 'limited-quirks': 1, quirks: 2 } as const;
const QUIRKS_MODE: readonly QuirksMode[] = ['no-quirks', 'limited-quirks', 'quirks'];

// engine/source.zena's NS_*: html's three, NS_OTHER for any other namespace and NS_NULL 4 for none.
function elementNs(uri: string | null): number {
	const i = ELEMENT_NS.indexOf(uri);
	if (i >= 0) return i;
	return uri === null || uri === '' ? 4 : NS_OTHER;
}

// An attribute's store namespace and the name its record keeps: html's qualified name for its three namespaces, the
// local name for any other.
function attributeName(a: {
	readonly namespace?: string | null;
	readonly localName: string;
}): [ns: number, name: string] {
	switch (a.namespace ?? null) {
		case null:
			return [0, a.localName];
		case XLINK:
			return [1, `xlink:${a.localName}`];
		case XML:
			return [2, `xml:${a.localName}`];
		case XMLNS:
			return [3, a.localName === 'xmlns' ? 'xmlns' : `xmlns:${a.localName}`];
		default:
			return [ANS_OTHER, a.localName];
	}
}

// Where #put wrote up to four strings: (offset, length) each, zeros past the last.
type Spans = [number, number, number, number, number, number, number, number];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The store as a tree: TreeSink's writes, the DOM's mutations, and `source`, a TreeSource over node ids. */
export class Tree implements TreeSink<number> {
	readonly #x: StoreExports;
	// Name ids by string, so a name crosses into wasm once; and name strings by id, so it decodes once.
	#ids = new Map<string, number>();
	#names = new Map<number, string>();
	#cap = 0;
	readonly source: TreeSource<number>;

	constructor(store: StoreExports) {
		this.#x = store;
		this.source = this.#reader();
	}

	// ---- TreeSink ----

	createRoot(fragment: boolean): number {
		this.#ids.clear();
		this.#names.clear();
		this.#check(this.#x.storeResetProbe(fragment ? NK_FRAGMENT : NK_DOCUMENT), 'reset');
		return 0;
	}

	createElement(
		localName: string,
		namespace: string | null,
		attributes: ArrayLike<SourceAttribute> = [],
	): number {
		const ns = elementNs(namespace);
		const id = this.#check(
			this.#x.storeElement(ns, this.#name(localName), 0, 0),
			'create an element',
		);
		if (ns === NS_OTHER) {
			const [uo, un] = this.#put(namespace!);
			this.#check(this.#x.storeElementNs(id, 0, 0, uo, un), 'set a namespace');
		}
		for (let i = 0; i < attributes.length; i++) this.setAttribute(id, attributes[i]!);
		return id;
	}

	createText(data: string): number {
		const [o, n] = this.#put(data);
		return this.#check(this.#x.storeText(o, n), 'create a text node');
	}

	createComment(data: string): number {
		const [o, n] = this.#put(data);
		return this.#check(this.#x.storeComment(o, n), 'create a comment');
	}

	createDoctype(name: string, publicId: string, systemId: string): number {
		const [no, nn, po, pn, so, sn] = this.#put(name, publicId, systemId);
		return this.#check(this.#x.storeDoctype(no, nn, po, pn, so, sn), 'create a doctype');
	}

	createProcessingInstruction(target: string, data: string): number {
		const [to, tn, d, dn] = this.#put(target, data);
		return this.#check(this.#x.storePI(to, tn, d, dn), 'create a processing instruction');
	}

	templateContents(template: number): number {
		return this.#check(this.#x.storeTemplateContents(template), 'make template contents');
	}

	insert(parent: number, child: number, ref: number | null): void {
		this.#check(this.#x.storeInsert(child, parent, ref ?? -1), 'insert a node');
	}

	remove(child: number): void {
		this.#check(this.#x.storeRemove(child), 'remove a node');
	}

	moveChildren(from: number, to: number): void {
		this.#check(this.#x.storeMoveChildren(from, to), 'move children');
	}

	appendText(text: number, data: string): void {
		const [o, n] = this.#put(data);
		this.#check(this.#x.storeAppendData(text, o, n), 'append text');
	}

	addAttributes(element: number, attributes: readonly SourceAttribute[]): void {
		for (const a of attributes) {
			const [ns, name] = attributeName(a);
			if (ns === ANS_OTHER) {
				if (!this.#hasNs(element, a)) this.setAttribute(element, a);
				continue;
			}
			const q = this.#name(name) | (ns << 16);
			const [o, n] = this.#put(a.value);
			this.#check(this.#x.storeAddAttribute(element, q, 0, 0, o, n), 'add an attribute');
		}
	}

	setQuirksMode(mode: QuirksMode): void {
		this.#check(this.#x.storeQuirks(QUIRKS[mode]), 'set quirks mode');
	}

	/** Sets whether the document is an XML document (otherwise an HTML document). */
	setXml(on: boolean): void {
		this.#check(this.#x.storeXml(on ? 1 : 0), 'set the document type');
	}

	// ---- Mutations ----

	/** Sets an attribute, replacing the value of one with the same namespace and name. */
	setAttribute(
		element: number,
		attribute: Omit<SourceAttribute, 'namespace' | 'prefix'> & Partial<SourceAttribute>,
	): void {
		const [ns, name] = attributeName(attribute);
		if (ns === ANS_OTHER) {
			const [lo, ln, po, pn, uo, un, vo, vn] = this.#put(
				name,
				attribute.prefix ?? '',
				attribute.namespace!,
				attribute.value,
			);
			this.#check(
				this.#x.storeSetAttributeNs(element, lo, ln, po, pn, uo, un, vo, vn),
				'set an attribute',
			);
			return;
		}
		// Intern the name first: #name writes to the input too.
		const q = this.#name(name) | (ns << 16);
		const [o, n] = this.#put(attribute.value);
		this.#check(this.#x.storeSetAttribute(element, q, 0, 0, o, n), 'set an attribute');
	}

	/** Removes the attribute with this namespace and local name. Whether there was one. */
	removeAttribute(
		element: number,
		attribute: { localName: string; namespace?: string | null },
	): boolean {
		const [ns, name] = attributeName(attribute);
		if (ns === ANS_OTHER) {
			const [lo, ln, uo, un] = this.#put(name, attribute.namespace!);
			return (
				this.#check(
					this.#x.storeRemoveAttributeNs(element, lo, ln, uo, un),
					'remove an attribute',
				) === 1
			);
		}
		const [o, n] = this.#put(name);
		return (
			this.#check(this.#x.storeRemoveAttribute(element, ns << 16, o, n), 'remove an attribute') ===
			1
		);
	}

	/** Replaces a text, comment or processing instruction node's data. */
	setData(node: number, data: string): void {
		const [o, n] = this.#put(data);
		this.#check(this.#x.storeSetData(node, o, n), 'set data');
	}

	/** Sets an element's user-action state, as `State` bits. */
	setState(element: number, bits: number): void {
		this.#check(this.#x.storeState(element, bits), 'set state');
	}

	/** Attaches a shadow root to element host and returns its id. */
	attachShadow(host: number): number {
		return this.#check(this.#x.storeAttachShadow(host), 'attach a shadow root');
	}

	/** An element's shadow root, or -1. */
	shadowRoot(element: number): number {
		return this.#x.nodeShadowRoot(element);
	}

	/** A shadow root's host, or -1. */
	host(root: number): number {
		return this.#x.nodeHost(root);
	}

	/** Sets a form control's current value; null drops it, so its default value (attribute or text) applies. */
	setValue(element: number, value: string | null): void {
		if (value === null) {
			this.#check(this.#x.storeSetValue(element, 0, -1), 'set a value');
			return;
		}
		const [o, n] = this.#put(value);
		this.#check(this.#x.storeSetValue(element, o, n), 'set a value');
	}

	/**
	 * Sets an element's custom states, its `CustomStateSet`, which `:state()` matches. A state with a NUL in it can't be
	 * named by an identifier, so it is left out.
	 */
	setCustomStates(element: number, states: Iterable<string>): void {
		let text = '';
		for (const state of states) if (!state.includes('\0')) text += `${state}\0`;
		const [o, n] = this.#put(text);
		this.#check(this.#x.storeCustomStates(element, o, n), 'set custom states');
	}

	/** Sets a shadow root's slot assignment, `'named'` (the default) or `'manual'` (`assignSlot` decides). */
	setSlotAssignment(root: number, mode: 'named' | 'manual'): void {
		this.#check(
			this.#x.storeSlotAssignment(root, mode === 'manual' ? 1 : 0),
			'set slot assignment',
		);
	}

	/**
	 * Assigns a slottable (an element or text node) to a slot, or to none with -1, as `slot.assign()` does: it counts
	 * while the node is a child of a host whose shadow root's slot assignment is manual and the slot is in that shadow
	 * tree. Release a slot only after unassigning the nodes assigned to it.
	 */
	assignSlot(node: number, slot: number): void {
		this.#check(this.#x.storeManualSlot(node, slot), 'assign a slot');
	}

	/** Detaches node and frees its subtree's ids for reuse. */
	release(node: number): void {
		this.#check(this.#x.storeRelease(node), 'release a node');
	}

	// ---- Invalidation ----

	/** A node's `Dirty` bits. */
	dirty(node: number): number {
		return this.#x.nodeDirty(node);
	}

	/** Sets `Dirty` bits on a connected node, propagating them up as the store does. */
	markDirty(node: number, bits: number): void {
		this.#check(this.#x.storeMarkDirty(node, bits), 'mark a node');
	}

	/** Clears `Dirty` bits on one node. */
	clearDirty(node: number, bits: number): void {
		this.#check(this.#x.storeClearDirty(node, bits), 'clear a node');
	}

	// ---- Internals ----

	#check(r: number, what: string): number {
		if (r < 0) throw new StoreError(-r, what);
		return r;
	}

	// Writes strings one after another at the input's start; returns each one's (offset, length). A writer call may
	// grow memory, which detaches the old buffer, so every write takes a fresh view.
	#put(...strings: string[]): Spans {
		let need = 0;
		for (const s of strings) need += s.length * 3;
		if (need > this.#cap) {
			this.#cap = Math.max(need, this.#cap * 2, 256);
			if (this.#x.inbuf(this.#cap) === 0) throw new StoreError(2, `take ${need} bytes of input`);
		}
		const view = new Uint8Array(this.#x.memory.buffer, this.#x.inbuf(this.#cap), this.#cap);
		const out: Spans = [0, 0, 0, 0, 0, 0, 0, 0];
		let at = 0;
		strings.forEach((s, i) => {
			const n = encoder.encodeInto(s, view.subarray(at)).written;
			out[i * 2] = at;
			out[i * 2 + 1] = n;
			at += n;
		});
		return out;
	}

	// The store's id for a name, interned on first use.
	#name(s: string): number {
		let id = this.#ids.get(s);
		if (id === undefined) {
			const [o, n] = this.#put(s);
			id = this.#check(this.#x.storeName(o, n), `intern ${JSON.stringify(s)}`);
			this.#ids.set(s, id);
		}
		return id;
	}

	#text(id: number): string {
		let s = this.#names.get(id);
		if (s === undefined) {
			s = this.#decode(this.#x.nameText(id), this.#x.nameTextLen(id));
			this.#names.set(id, s);
		}
		return s;
	}

	#decode(addr: number, len: number): string {
		return decoder.decode(new Uint8Array(this.#x.memory.buffer, addr, len));
	}

	#hasNs(element: number, a: SourceAttribute): boolean {
		const attrs = this.source.attributes(element);
		for (let i = 0; i < attrs.length; i++) {
			const b = attrs[i]!;
			if (b.namespace === a.namespace && b.localName === a.localName) return true;
		}
		return false;
	}

	#reader(): TreeSource<number> {
		const x = this.#x;
		const kind = (n: number): number => {
			if (x.nodeIsLive(n) !== 1) throw new StoreError(3, `read node ${n}`);
			return x.nodeKind(n);
		};
		const optional = (id: number): string | null => (id === 0 ? null : this.#text(id));
		return {
			type: (n) => NODE_TYPE[kind(n)]!,
			children: (n) => {
				const out: number[] = [];
				for (let c = x.nodeFirst(n); c >= 0; c = x.nodeNext(c)) out.push(c);
				return out;
			},
			name: (n) =>
				kind(n) === NK_ELEMENT
					? this.#text(x.nodeQ(n) & 0xffff)
					: this.#decode(x.nodeNameAddr(n), x.nodeNameLen(n)),
			namespace: (n) => {
				const ns = x.nodeQ(n) >> 16;
				if (ns < NS_OTHER) return ELEMENT_NS[ns]!;
				return ns === NS_OTHER ? optional(x.nodeNsUri(n)) : null;
			},
			attributes: (n) => {
				const out: SourceAttribute[] = [];
				const count = x.nodeAttrCount(n);
				for (let i = 0; i < count; i++) {
					const q = x.nodeAttrQ(n, i);
					const ns = q >> 16;
					const name = this.#text(q & 0xffff);
					const value = this.#decode(x.nodeAttrValueAddr(n, i), x.nodeAttrValueLen(n, i));
					if (ns === 0) {
						out.push({ namespace: null, prefix: null, localName: name, value });
					} else if (ns === ANS_OTHER) {
						const namespace = optional(x.nodeAttrUri(n, i));
						out.push({
							namespace,
							prefix: optional(x.nodeAttrPrefix(n, i)),
							localName: name,
							value,
						});
					} else {
						const colon = name.indexOf(':');
						const namespace = [null, XLINK, XML, XMLNS][ns]!;
						out.push(
							colon < 0
								? { namespace, prefix: null, localName: name, value }
								: { namespace, prefix: ATTR_PREFIX[ns]!, localName: name.slice(colon + 1), value },
						);
					}
				}
				return out;
			},
			data: (n) =>
				kind(n) === NK_ELEMENT ? '' : this.#decode(x.nodeDataAddr(n), x.nodeDataLen(n)),
			content: (n) => {
				const c = x.nodeContent(n);
				return c < 0 ? null : c;
			},
			prefix: (n) => optional(x.nodePrefix(n)),
			state: (n) => x.nodeState(n),
			mode: () => QUIRKS_MODE[x.storeQuirksMode()]!,
			xml: () => x.storeXmlMode() !== 0,
		};
	}
}

/**
 * Copies the tree under root into the store, top-down, replacing what it held. A document or fragment root becomes
 * node 0; an element root becomes a parentless element beside an empty fragment at node 0. A template's contents are
 * copied into its contents fragment. Returns the host nodes by store id (`undefined` at 0 for an element root and
 * for each template's contents).
 */
export function loadTree<N>(
	tree: Tree,
	from: { source: TreeSource<N>; root: N },
): (N | undefined)[] {
	const { source, root } = from;
	const nodes: (N | undefined)[] = [];
	const rootType = source.type(root);
	tree.createRoot(rootType !== NodeType.Document);
	nodes[0] = rootType === NodeType.Element ? undefined : root;
	if (rootType === NodeType.Document) {
		tree.setQuirksMode(source.mode?.(root) ?? 'no-quirks');
		tree.setXml(source.xml?.(root) ?? false);
	}

	const create = (node: N): number => {
		switch (source.type(node)) {
			case NodeType.Element: {
				const id = tree.createElement(
					source.name(node),
					source.namespace(node),
					source.attributes(node),
				);
				const bits = source.state?.(node) ?? 0;
				if (bits !== 0) tree.setState(id, bits);
				return id;
			}
			case NodeType.Text:
				return tree.createText(source.data(node));
			case NodeType.Comment:
				return tree.createComment(source.data(node));
			case NodeType.ProcessingInstruction:
				return tree.createProcessingInstruction(source.name(node), source.data(node));
			case NodeType.Doctype:
				return tree.createDoctype(source.name(node), '', '');
			default:
				throw new StoreError(3, `copy a node of type ${source.type(node)}`);
		}
	};

	// Pre-order, with an explicit stack (host trees can be deeper than the JS stack), so ids follow document order.
	// Each entry is a host node and the parent id it is appended to; children go on in reverse.
	const stack: [N, number][] = [];
	const pushChildren = (host: N, parent: number) => {
		const kids = source.children(host);
		for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i]!, parent]);
	};
	const visit = (host: N, id: number) => {
		nodes[id] = host;
		if (source.type(host) !== NodeType.Element) return;
		pushChildren(host, id);
		const content = source.content?.(host);
		if (content != null) pushChildren(content, tree.templateContents(id));
	};
	if (rootType === NodeType.Document || rootType === NodeType.Fragment) {
		pushChildren(root, 0);
	} else {
		visit(root, create(root));
	}
	while (stack.length > 0) {
		const [host, parent] = stack.pop()!;
		const id = create(host);
		tree.insert(parent, id, null);
		visit(host, id);
	}
	return nodes;
}
