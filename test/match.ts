/* oxlint-disable bombshell-dev/max-params -- builders keep the el(name, attrs, ...children) shape and wasm reads keep (addr, len). */
// Helpers for slice G's tests: the probe's tree store, matcher and rule index exports; a builder for plain trees (the
// reference matcher's RefNode, test/reference-match.ts); and a TreeSource over them, so every engine test loads its
// tree through src/tree-source.ts.
import { loadTree, NodeType } from '../src/tree-source.ts';
import type { SourceAttribute, StoreWriter, TreeSource } from '../src/tree-source.ts';
import { input, probe } from './probe.ts';
import type { Probe } from './probe.ts';
import type { RefAttr, RefElement, RefNode, RefParent } from './reference-match.ts';
import { decode } from './selectors.ts';
import type { List } from './selectors.ts';

// engine/layout.zena's slice G regions.
export const R_NODE = 9;
export const R_MOUT = 15;

export interface MatchProbe extends Probe {
	storeResetProbe(rootKind: number): number;
	storeQuirks(mode: number): number;
	storeElement(ns: number, atom: number, nameOff: number, nameLen: number): number;
	storeAttribute(
		el: number,
		q: number,
		nameOff: number,
		nameLen: number,
		valueOff: number,
		valueLen: number,
	): number;
	storeText(dataOff: number, dataLen: number): number;
	storeOther(): number;
	storeInsert(child: number, parent: number, ref: number): number;
	storeRemove(child: number): number;
	storeState(node: number, bits: number): number;
	nodeTotal(): number;
	nodeParent(id: number): number;
	nodeFirst(id: number): number;
	nodeLast(id: number): number;
	nodePrev(id: number): number;
	nodeNext(id: number): number;
	nodeKind(id: number): number;
	nodeQ(id: number): number;
	nodeState(id: number): number;
	storeQuirksMode(): number;
	nodeNameAddr(id: number): number;
	nodeNameLen(id: number): number;
	nodeAttrCount(id: number): number;
	nodeAttrQ(id: number, i: number): number;
	nodeAttrNameAddr(id: number, i: number): number;
	nodeAttrNameLen(id: number, i: number): number;
	nodeAttrValueAddr(id: number, i: number): number;
	nodeAttrValueLen(id: number, i: number): number;
	htmlAtom(p: number, n: number): number;
	htmlAtomText(id: number): number;
	htmlAtomTextLen(id: number): number;
	probeMatches(list: number, node: number, scope: number): number;
	probeClosest(list: number, node: number, scope: number): number;
	probeQueryAll(list: number, root: number): number;
	probeRiReset(): number;
	probeRiAdd(list: number, payload: number): number;
	probeRiCount(): number;
	probeRiComplex(e: number): number;
	probeRiPayload(e: number): number;
	probeRiCandidates(node: number): number;
	probeRiMatches(node: number, scope: number): number;
}

export function matchProbe(): MatchProbe {
	const x = probe() as MatchProbe;
	// The regions are placed by the first inbuf.
	input(x, ' ');
	return x;
}

/** The probe's store writers, under the names src/tree-source.ts expects. */
export function writer(x: MatchProbe): StoreWriter {
	return {
		memory: x.memory,
		inbuf: (cap) => x.inbuf(cap),
		reset: (kind) => x.storeResetProbe(kind),
		quirks: (mode) => x.storeQuirks(mode),
		element: (ns, atom, off, len) => x.storeElement(ns, atom, off, len),
		attribute: (el, q, no, nl, vo, vl) => x.storeAttribute(el, q, no, nl, vo, vl),
		text: (off, len) => x.storeText(off, len),
		other: () => x.storeOther(),
		insert: (child, parent, ref) => x.storeInsert(child, parent, ref),
		state: (node, bits) => x.storeState(node, bits),
	};
}

/** A test fixture that can't be set up: an invalid selector, a missing element, a failed engine call. */
export class MatchTestError extends Error {}

const decoder = new TextDecoder();

export function bytesAt(x: Probe, addr: number, len: number): string {
	return decoder.decode(new Uint8Array(x.memory.buffer, addr, len));
}

/** Compiles selector as a <selector-list>; -1 when invalid. */
export function compile(x: MatchProbe, selector: string): number {
	return x.probeSelector(input(x, selector));
}

export function compileDecoded(
	x: MatchProbe,
	selector: string,
): { index: number; list: List | null } {
	const index = compile(x, selector);
	return { index, list: index < 0 ? null : decode(x, index) };
}

/** The ids the last querySelectorAll or rule index lookup wrote, count of them. */
export function out(x: MatchProbe, count: number): number[] {
	if (count < 0) throw new MatchTestError(`engine failed with status ${-count}`);
	return Array.from(new Int32Array(x.memory.buffer, x.region(R_MOUT), count));
}

// ---- Plain trees ----

export type Attrs = Record<string, string> | RefAttr[];

function toAttrs(a: Attrs): RefAttr[] {
	return Array.isArray(a)
		? a
		: Object.entries(a).map(([name, value]) => ({ ns: 'none', name, value }));
}

function adopt<P extends RefParent | RefElement>(parent: P, children: RefNode[]): P {
	for (const c of children) {
		c.parent = parent;
		parent.children.push(c);
	}
	return parent;
}

export function doc(...children: RefNode[]): RefParent {
	return adopt({ kind: 'document', parent: null, children: [] }, children);
}

export function frag(...children: RefNode[]): RefParent {
	return adopt({ kind: 'fragment', parent: null, children: [] }, children);
}

/** An element: `el('div', { class: 'a' }, ...children)`, or `el('svg:rect', ...)` for another namespace. */
export function el(qname: string, attrs: Attrs = {}, ...children: RefNode[]): RefElement {
	const colon = qname.indexOf(':');
	const ns = colon < 0 ? 'html' : (qname.slice(0, colon) as RefElement['ns']);
	const name = colon < 0 ? qname : qname.slice(colon + 1);
	return adopt(
		{ kind: 'element', ns, name, attrs: toAttrs(attrs), state: 0, parent: null, children: [] },
		children,
	);
}

export function text(data: string): RefNode {
	return { kind: 'text', data, parent: null };
}

export function comment(): RefNode {
	return { kind: 'other', parent: null };
}

const NS_URI = {
	html: 'http://www.w3.org/1999/xhtml',
	svg: 'http://www.w3.org/2000/svg',
	mathml: 'http://www.w3.org/1998/Math/MathML',
	other: 'http://example.org/ns',
	null: null,
} as const;
const ATTR_URI = {
	none: null,
	xlink: 'http://www.w3.org/1999/xlink',
	xml: 'http://www.w3.org/XML/1998/namespace',
	xmlns: 'http://www.w3.org/2000/xmlns/',
} as const;

/** A TreeSource over plain trees. quirks applies to documents. */
export function refSource(quirks = false): TreeSource<RefNode> {
	return {
		type: (n) =>
			n.kind === 'element'
				? NodeType.Element
				: n.kind === 'text'
					? NodeType.Text
					: n.kind === 'document'
						? NodeType.Document
						: n.kind === 'fragment'
							? NodeType.Fragment
							: NodeType.Comment,
		children: (n) => (n.kind === 'text' || n.kind === 'other' ? [] : n.children),
		name: (n) => (n as RefElement).name,
		namespace: (n) => NS_URI[(n as RefElement).ns],
		attributes: (n) =>
			(n as RefElement).attrs.map((a): SourceAttribute => ({
				namespace: ATTR_URI[a.ns],
				prefix: a.ns === 'none' ? null : a.ns,
				localName: a.name,
				value: a.value,
			})),
		data: (n) => (n.kind === 'text' ? n.data : ''),
		state: (n) => (n as RefElement).state,
		quirksMode: () => (quirks ? 'quirks' : 'no-quirks'),
	};
}

/** Loads root into a probe's store; returns the store id of each plain node, and the plain node of each id. */
export function load(
	x: MatchProbe,
	root: RefNode,
	quirks = false,
): { id: Map<RefNode, number>; node: (RefNode | undefined)[] } {
	const node = loadTree(writer(x), { source: refSource(quirks), root });
	const id = new Map<RefNode, number>();
	node.forEach((n, i) => {
		if (n) id.set(n, i);
	});
	return { id, node };
}

/** Every element under root (root excluded) in document order. */
export function elements(root: RefNode): RefElement[] {
	const all: RefElement[] = [];
	const walk = (n: RefNode) => {
		if (n.kind === 'text' || n.kind === 'other') return;
		for (const c of n.children) {
			if (c.kind === 'element') all.push(c);
			walk(c);
		}
	};
	walk(root);
	return all;
}
