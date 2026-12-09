// Reads a host's tree into the engine's tree store (engine/source.zena), which the matcher reads. Internal: the public
// API is slice I's. docs/tree-source.md proposes the two optional TreeSource methods below to @bomb.sh/html.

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

export type QuirksMode = 'no-quirks' | 'limited-quirks' | 'quirks';

/** Bits of `TreeSource.state`, one per user-action pseudo-class. */
export const State = {
	Hover: 1,
	Active: 2,
	Focus: 4,
	FocusVisible: 8,
	FocusWithin: 16,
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
	quirksMode?(document: N): QuirksMode;
}

/** The tree store's writers, as an engine exports them. Strings are input offsets from `inbuf`'s address. */
export interface StoreWriter {
	readonly memory: { readonly buffer: ArrayBuffer };
	inbuf(cap: number): number;
	reset(rootKind: number): number;
	quirks(mode: number): number;
	element(ns: number, atom: number, nameOff: number, nameLen: number): number;
	attribute(
		el: number,
		q: number,
		nameOff: number,
		nameLen: number,
		valueOff: number,
		valueLen: number,
	): number;
	text(dataOff: number, dataLen: number): number;
	other(): number;
	insert(child: number, parent: number, ref: number): number;
	state(node: number, bits: number): number;
}

/** The store ran out of memory, or the input buffer couldn't hold a string. */
export class StoreError extends Error {
	constructor(what: string) {
		super(`css: the tree store could not hold ${what}`);
	}
}

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const MATHML = 'http://www.w3.org/1998/Math/MathML';
const XLINK = 'http://www.w3.org/1999/xlink';
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';

// engine/source.zena's NK_* and NS_*, and html's attribute namespaces. An attribute in any other namespace gets 4,
// which html never writes.
const NK_DOCUMENT = 0;
const NK_FRAGMENT = 1;
const QUIRKS = { 'no-quirks': 0, 'limited-quirks': 1, quirks: 2 } as const;

// engine/source.zena's NS_*: html's three, NS_OTHER 3 for any other namespace and NS_NULL 4 for none.
function elementNs(uri: string | null): number {
	if (uri === HTML) return 0;
	if (uri === SVG) return 1;
	if (uri === MATHML) return 2;
	return uri === null || uri === '' ? 4 : 3;
}

function attributeName(a: SourceAttribute): [ns: number, name: string] {
	switch (a.namespace) {
		case null:
			return [0, a.localName];
		case XLINK:
			return [1, `xlink:${a.localName}`];
		case XML:
			return [2, `xml:${a.localName}`];
		case XMLNS:
			return [3, a.localName === 'xmlns' ? 'xmlns' : `xmlns:${a.localName}`];
		default:
			return [4, a.prefix === null ? a.localName : `${a.prefix}:${a.localName}`];
	}
}

const encoder = new TextEncoder();

/**
 * Replays the tree under root into the store, top-down, replacing what it held. A document or fragment root becomes
 * node 0; an element root becomes a parentless element beside an empty fragment at node 0. Template contents are not
 * part of the tree, as for selector matching in the DOM. Returns the host nodes by store id (`undefined` at 0 for an
 * element root).
 */
export function loadTree<N>(
	store: StoreWriter,
	tree: { source: TreeSource<N>; root: N },
): (N | undefined)[] {
	const { source, root } = tree;
	let cap = 0;
	// Writes strings at the input's start and returns their byte lengths. A writer call may grow memory, which
	// detaches the old buffer, so every write takes a fresh view.
	const put = (a: string, b = ''): [number, number] => {
		const need = (a.length + b.length) * 3;
		if (need > cap) {
			cap = Math.max(need, cap * 2, 256);
			if (store.inbuf(cap) === 0) throw new StoreError(`${need} bytes of input`);
		}
		const view = new Uint8Array(store.memory.buffer, store.inbuf(cap), cap);
		const n = encoder.encodeInto(a, view).written;
		return [n, b === '' ? 0 : encoder.encodeInto(b, view.subarray(n)).written];
	};
	const check = (id: number, what: string) => {
		if (id < 0) throw new StoreError(what);
		return id;
	};

	const nodes: (N | undefined)[] = [];
	const rootType = source.type(root);
	put('');
	check(store.reset(rootType === NodeType.Document ? NK_DOCUMENT : NK_FRAGMENT), 'the root');
	if (rootType === NodeType.Document) {
		nodes.push(root);
		store.quirks(QUIRKS[source.quirksMode?.(root) ?? 'no-quirks']);
	} else if (rootType === NodeType.Fragment) {
		nodes.push(root);
	} else {
		nodes.push(undefined);
	}

	const create = (node: N): number => {
		const type = source.type(node);
		if (type === NodeType.Element) {
			const [n] = put(source.name(node));
			const id = check(store.element(elementNs(source.namespace(node)), 0, 0, n), 'an element');
			const attrs = source.attributes(node);
			for (let i = 0; i < attrs.length; i++) {
				const [ns, name] = attributeName(attrs[i]!);
				const [nn, vn] = put(name, attrs[i]!.value);
				check(store.attribute(id, ns << 16, 0, nn, nn, vn), 'an attribute');
			}
			const bits = source.state?.(node) ?? 0;
			if (bits !== 0) store.state(id, bits);
			return id;
		}
		if (type === NodeType.Text) {
			const [n] = put(source.data(node));
			return check(store.text(0, n), 'a text node');
		}
		return check(store.other(), 'a node');
	};

	// Pre-order, with an explicit stack (host trees can be deeper than the JS stack), so ids follow document order.
	// Each entry is a host node and the parent id it is appended to; children go on in reverse.
	const stack: [N, number][] = [];
	const pushChildren = (host: N, parent: number) => {
		const kids = source.children(host);
		for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i]!, parent]);
	};
	if (rootType === NodeType.Document || rootType === NodeType.Fragment) {
		pushChildren(root, 0);
	} else {
		const id = create(root);
		nodes[id] = root;
		if (rootType === NodeType.Element) pushChildren(root, id);
	}
	while (stack.length > 0) {
		const [host, parent] = stack.pop()!;
		const id = create(host);
		nodes[id] = host;
		store.insert(id, parent, -1);
		if (source.type(host) === NodeType.Element) pushChildren(host, id);
	}
	return nodes;
}
