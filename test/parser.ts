// Decodes the parsed stylesheet (R_RULE nodes, engine/layout.zena's NODE_*) into the reference parser's shape, and
// checks the record invariants on the way: document order, parent before children, and consistent links.
import { input, probe, R_RULE, words } from './probe.ts';
import type { Probe } from './probe.ts';
import type { RefNode, RefSheet } from './reference-parser.ts';

/** The records in R_RULE break an invariant of docs/contracts.md. */
export class LayoutError extends Error {
	/** The node at fault, or -1 for the region as a whole. */
	readonly node: number;
	constructor(node: number, problem: string) {
		super(node < 0 ? problem : `node ${node} ${problem}`);
		this.node = node;
	}
}

/** probeParse returned a negative status (engine/region.zena's ST_*). */
export class ParseStatusError extends Error {
	readonly status: number;
	constructor(status: number) {
		super(`probeParse failed with status ${status}`);
		this.status = status;
	}
}

const NODE_WORDS = 8;
const NK_SHEET = 0;
const NK_QUALIFIED = 1;
const NK_AT = 2;
const NK_DECL = 3;
const NK_NESTED_DECLS = 4;
const NF_IMPORTANT = 1;

interface Record {
	kind: number;
	flags: number;
	parent: number;
	child: number;
	next: number;
	name: number;
	first: number;
	end: number;
	block: number;
}

function record(w: Int32Array, n: number): Record {
	const o = n * NODE_WORDS;
	return {
		kind: w[o]! & 0xff,
		flags: w[o]! >> 8,
		parent: w[o + 1]!,
		child: w[o + 2]!,
		next: w[o + 3]!,
		name: w[o + 4]!,
		first: w[o + 5]!,
		end: w[o + 6]!,
		block: w[o + 7]!,
	};
}

/** The nodes in R_RULE as a tree. Throws when the records break an invariant of docs/contracts.md. */
export function decodeSheet(x: Probe, count: number): RefSheet {
	const w = words(x, R_RULE);
	if (w.length !== count * NODE_WORDS)
		throw new LayoutError(-1, `R_RULE holds ${w.length} words for ${count} nodes`);
	const records = Array.from({ length: count }, (_, n) => record(w, n));
	const sheet = records[0]!;
	if (sheet.kind !== NK_SHEET || sheet.parent !== -1 || sheet.next !== -1)
		throw new LayoutError(0, 'is not the sheet');
	// A pre-order walk visits the nodes in index order: a node's first child is the next node, and its next sibling
	// follows its last descendant. Checked from the back, where each node's last descendant is known.
	const lastDescendant = new Int32Array(count);
	for (let n = count - 1; n >= 0; n--) {
		const r = records[n]!;
		let tail = n;
		if (r.child !== -1) {
			if (r.child !== n + 1) throw new LayoutError(n, `has first child ${r.child}`);
			let c = r.child;
			while (records[c]!.next !== -1) c = records[c]!.next;
			tail = lastDescendant[c]!;
		}
		lastDescendant[n] = tail;
		if (r.next !== -1 && r.next !== tail + 1)
			throw new LayoutError(n, `has next sibling ${r.next}`);
	}
	if (lastDescendant[0] !== count - 1)
		throw new LayoutError(lastDescendant[0]! + 1, 'is unreachable');
	const nodes: { children: RefNode[] }[] = [{ children: [] }];
	for (let n = 1; n < count; n++) {
		const r = records[n]!;
		if (r.parent < 0 || r.parent >= n) throw new LayoutError(n, `has parent ${r.parent}`);
		const node = shape(n, r);
		nodes[n] = node as { children: RefNode[] };
		nodes[r.parent]!.children.push(node);
	}
	for (let n = 0; n < count; n++) {
		for (let c = records[n]!.child; c !== -1; c = records[c]!.next) {
			if (records[c]!.parent !== n)
				throw new LayoutError(c, `is in node ${n}'s children but not its child`);
		}
	}
	return { type: 'sheet', children: nodes[0]!.children };
}

function shape(n: number, r: Record): RefNode {
	if (r.kind !== NK_DECL && r.flags !== 0) throw new LayoutError(n, `has flags ${r.flags}`);
	switch (r.kind) {
		case NK_QUALIFIED:
			if (r.name !== -1) throw new LayoutError(n, 'is a qualified rule with a name');
			return { type: 'qualified', prelude: [r.first, r.end], block: r.block, children: [] };
		case NK_AT:
			return { type: 'at', name: r.name, prelude: [r.first, r.end], block: r.block, children: [] };
		case NK_DECL:
			if (r.child !== -1 || r.block !== -1)
				throw new LayoutError(n, 'is a declaration with children or a block');
			return {
				type: 'decl',
				name: r.name,
				value: [r.first, r.end],
				important: r.flags === NF_IMPORTANT,
			};
		case NK_NESTED_DECLS:
			if (r.name !== -1 || r.first !== -1 || r.end !== -1 || r.block !== -1) {
				throw new LayoutError(n, 'is nested declarations with a name, range or block');
			}
			return { type: 'nested-decls', children: [] };
		default:
			throw new LayoutError(n, `has kind ${r.kind}`);
	}
}

/** Parses css in a fresh test engine. Returns the tree and the sheet node's range end (the EOF token's index). */
export function parse(css: string, x: Probe = probe()): { sheet: RefSheet; eof: number } {
	const count = x.probeParse(input(x, css));
	if (count < 0) throw new ParseStatusError(-count);
	const eof = words(x, R_RULE)[6]!;
	return { sheet: decodeSheet(x, count), eof };
}
