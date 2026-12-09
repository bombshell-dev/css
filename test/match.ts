/* oxlint-disable bombshell-dev/max-params -- builders keep the el(name, attrs, ...children) shape and wasm reads keep (addr, len). */
// Helpers for slice G's tests: the probe's tree store, matcher and rule index exports; a builder for plain trees (the
// reference matcher's RefNode, test/reference-match.ts); and a TreeSource over them, so every engine test loads its
// tree through src/tree-source.ts.
import { loadTree, NodeType, Tree } from '../src/tree-source.ts';
import type { SourceAttribute, StoreExports, TreeSource } from '../src/tree-source.ts';
import { input, probe } from './probe.ts';
import type { Probe } from './probe.ts';
import type { RefAttr, RefElement, RefNode, RefParent } from './reference-match.ts';
import { decode } from './selectors.ts';
import type { List } from './selectors.ts';

// engine/layout.zena's slice G regions.
export const R_NODE = 9;
export const R_MOUT = 15;

export interface MatchProbe extends Probe, Omit<StoreExports, 'memory'> {
	storeSeed(a: number, b: number, c: number, d: number): number;
	storeCompactProbe(): number;
	storeStringWaste(): number;
	storeAttrWaste(): number;
	nodeTotal(): number;
	nodeLive(): number;
	nodeLast(id: number): number;
	nodePrev(id: number): number;
	nodeSystemAddr(id: number): number;
	nodeSystemLen(id: number): number;
	nodeAttrNameAddr(id: number, i: number): number;
	nodeAttrNameLen(id: number, i: number): number;
	nameTotal(): number;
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
	probeRiDeps(): number;
	probeRiStateDeps(): number;
	probeRiDependsOnAttr(p: number, n: number): number;
}

export function matchProbe(): MatchProbe {
	const x = probe() as MatchProbe;
	// The regions are placed by the first inbuf.
	input(x, ' ');
	return x;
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

export const NS_URI = {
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

/** A plain attribute as a TreeSource reports it. */
export function sourceAttr(a: RefAttr): SourceAttribute {
	return {
		namespace: ATTR_URI[a.ns],
		prefix: a.ns === 'none' ? null : a.ns,
		localName: a.name,
		value: a.value,
	};
}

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
		attributes: (n) => (n as RefElement).attrs.map(sourceAttr),
		data: (n) => (n.kind === 'text' ? n.data : ''),
		state: (n) => (n as RefElement).state,
		mode: () => (quirks ? 'quirks' : 'no-quirks'),
	};
}

/** Loads root into a probe's store; returns the store id of each plain node, and the plain node of each id. */
export function load(
	x: MatchProbe,
	root: RefNode,
	quirks = false,
): { id: Map<RefNode, number>; node: (RefNode | undefined)[] } {
	const node = loadTree(new Tree(x), { source: refSource(quirks), root });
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

/**
 * Checks every live node's links against each other: each child's parent, prev and next agree with its parent's
 * first and last, and a released id reads as free with no links. Throws on the first mismatch.
 */
export function checkLinks(x: MatchProbe): void {
	const fail = (id: number, what: string) => {
		throw new MatchTestError(`node ${id}: ${what}`);
	};
	for (let id = 0; id < x.nodeTotal(); id++) {
		if (x.nodeIsLive(id) !== 1) {
			if (x.nodeKind(id) !== 7) fail(id, 'released but not free');
			const links = [
				x.nodeParent(id),
				x.nodeFirst(id),
				x.nodeLast(id),
				x.nodePrev(id),
				x.nodeNext(id),
			];
			if (links.some((l) => l !== -1)) fail(id, 'released with links');
			continue;
		}
		let prev = -1;
		let count = 0;
		for (let c = x.nodeFirst(id); c >= 0; c = x.nodeNext(c)) {
			if (x.nodeIsLive(c) !== 1) fail(c, 'dead child');
			if (x.nodeParent(c) !== id) fail(c, `parent ${x.nodeParent(c)}, not ${id}`);
			if (x.nodePrev(c) !== prev) fail(c, `prev ${x.nodePrev(c)}, not ${prev}`);
			prev = c;
			if (++count > x.nodeTotal()) fail(id, 'child cycle');
		}
		if (x.nodeLast(id) !== prev) fail(id, `last ${x.nodeLast(id)}, not ${prev}`);
		const p = x.nodeParent(id);
		if (p >= 0) {
			let found = false;
			for (let c = x.nodeFirst(p); c >= 0; c = x.nodeNext(c)) if (c === id) found = true;
			if (!found) fail(id, `not among parent ${p}'s children`);
		}
	}
}
