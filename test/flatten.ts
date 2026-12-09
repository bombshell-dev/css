// Slice F's test helpers: drives the nesting expansion probe in build/probe.wasm and decodes R_FLAT (the layout at the
// top of engine/flatten.zena) into plain rules in a canonical form that the reference (test/reference-flatten.ts)
// also produces.
import { Decoder as CondDecoder } from './conditions.ts';
import type { CondProbe } from './conditions.ts';
import { atomText, input, probe } from './probe.ts';
import type { Probe } from './probe.ts';
import { decode as decodeSelectors, serialize } from './selectors.ts';
import type { SelectorProbe } from './selectors.ts';
import { css, decode as decodeValue } from './values.ts';

export interface FlattenProbe extends Probe, SelectorProbe, CondProbe {
	probeFlatten(len: number): number;
	probeClearScratch(): number;
}

// engine/layout.zena's R_FLAT.
export const R_FLAT = 8;

// engine/flatten.zena's constants.
const FH_FIRST = 0;
const FH_COUNT = 1;
const FH_LAYERS = 2;
const FH_LAYER_COUNT = 3;
const FR_NEXT = 0;
const FR_SEL = 1;
const FR_COND = 2;
const FR_LAYER = 3;
const FR_FLAGS = 4;
const FR_COUNT = 5;
const FR_SIZE = 6;
const FRF_NESTED = 1;
const FRF_SCOPE_SHIFT = 8;
const SCR_START = 0;
const SCR_END = 1;
const SCR_PARENT = 2;
const FD_PROP = 0;
const FD_VALUE = 1;
const FD_NAME = 2;
const FD_FLAGS = 3;
const FD_SIZE = 4;
const FDF_IMPORTANT = 1;
const FC_KIND = 0;
const FC_REC = 1;
const FC_PARENT = 2;
const FCK_MEDIA = 0;
const FCK_CONTAINER = 1;
const LY_NEXT = 0;
const LY_PARENT = 1;
const LY_NAME = 2;
const LY_ORDER = 3;

/** A declaration: its property name (lowercased unless custom), its value serialized by test/values.ts's css(). */
export interface FlatDecl {
	name: string;
	value: string;
	important: boolean;
}

/**
 * An enclosing condition. media: the query list as test/conditions.ts's mediaText prints it; container: each
 * <container-condition> as that file's container() prints its text, joined with ', '.
 */
export interface FlatCondition {
	kind: 'media' | 'container';
	text: string;
}

/** One flat style rule. */
export interface FlatRule {
	/**
	 * The selector list as test/selectors.ts's serialize prints it (implied `&` not printed), or '&' for a rule made
	 * from a nested declarations rule or a group rule's own declarations.
	 */
	selector: string;
	/** Packed specificity (a << 20 | b << 10 | c) of each complex selector, in order; one entry when nested. */
	specificity: number[];
	/** Made from a nested declarations rule or from the declarations directly in a group rule nested in a style rule. */
	nested: boolean;
	/** Enclosing @media and @container rules, outermost first. */
	conditions: FlatCondition[];
	/**
	 * The layer path joined with '.', or null when unlayered. An anonymous layer's segment is `<anon:k>`, k counting
	 * anonymous layers from 1 in the order they were created.
	 */
	layer: string | null;
	decls: FlatDecl[];
	/**
	 * Enclosing @scope rules, outermost first, joined with ' / ': each `(start) to (end)`, a part left out when absent
	 * (start printed as the enclosing style rule's selector when it is implied by one). Absent when unscoped.
	 */
	scope?: string;
}

/** A probe returned a negative status (engine/region.zena's ST_*). */
export class FlattenStatusError extends Error {
	readonly status: number;
	constructor(status: number) {
		super(`probeFlatten failed with status ${status}`);
		this.status = status;
	}
}

/** R_FLAT's records break an invariant of the layout. */
export class FlatLayoutError extends Error {}

export function flattenProbe(): FlattenProbe {
	return probe() as FlattenProbe;
}

/** Tokenizes, parses and flattens css. Returns the rule count. */
export function runFlatten(x: FlattenProbe, source: string): number {
	const n = x.probeFlatten(input(x, source));
	if (n < 0) throw new FlattenStatusError(n);
	return n;
}

function flatWords(x: Probe): Int32Array {
	return new Int32Array(x.memory.buffer, x.region(R_FLAT), x.regionLen(R_FLAT) >> 2);
}

/** Decodes every flat rule in R_FLAT, checking the record links on the way. */
export function decodeFlat(x: FlattenProbe): FlatRule[] {
	const w = flatWords(x);
	const at = (i: number) => {
		if (i < 0 || i >= w.length)
			throw new FlatLayoutError(`word ${i} is outside R_FLAT (${w.length} words)`);
		return w[i]!;
	};
	const cond = new CondDecoder(x);

	// Layers: the chain from the header, in creation order.
	const layers = new Map<number, string>();
	let anon = 0;
	let order = 0;
	for (let l = at(FH_LAYERS); l >= 0; l = at(l + LY_NEXT)) {
		if (at(l + LY_ORDER) !== order)
			throw new FlatLayoutError(`layer ${l} has order ${at(l + LY_ORDER)}, want ${order}`);
		order++;
		const parent = at(l + LY_PARENT);
		const name = at(l + LY_NAME);
		const segment = name < 0 ? `<anon:${++anon}>` : atomText(x, name);
		if (parent >= 0 && !layers.has(parent))
			throw new FlatLayoutError(`layer ${l}'s parent ${parent} comes later`);
		layers.set(l, parent < 0 ? segment : `${layers.get(parent)}.${segment}`);
	}
	if (order !== at(FH_LAYER_COUNT))
		throw new FlatLayoutError(`header counts ${at(FH_LAYER_COUNT)} layers, chain ${order}`);

	const rules: FlatRule[] = [];
	for (let r = at(FH_FIRST); r >= 0; r = at(r + FR_NEXT)) {
		const nested = (at(r + FR_FLAGS) & FRF_NESTED) !== 0;
		const list = at(r + FR_SEL);
		const specificity: number[] = [];
		for (let c = x.probeSelFirst(list); c >= 0; c = x.probeSelNext(c))
			specificity.push(x.probeComplexSpecificity(c));
		const conditions: FlatCondition[] = [];
		for (let c = at(r + FR_COND); c >= 0; c = at(c + FC_PARENT)) {
			const kind = at(c + FC_KIND);
			const rec = at(c + FC_REC);
			if (kind === FCK_MEDIA) conditions.unshift({ kind: 'media', text: cond.list(rec) });
			else if (kind === FCK_CONTAINER) {
				const parts: string[] = [];
				for (let k = rec; k >= 0; k = x.probeContainerNext(k)) parts.push(cond.container(k));
				conditions.unshift({ kind: 'container', text: parts.join(', ') });
			} else throw new FlatLayoutError(`condition ${c} has kind ${kind}`);
		}
		const layer = at(r + FR_LAYER);
		if (layer >= 0 && !layers.has(layer))
			throw new FlatLayoutError(`rule ${r} names layer ${layer}, not in the chain`);
		const decls: FlatDecl[] = [];
		const count = at(r + FR_COUNT);
		for (let i = 0; i < count; i++) {
			const d = r + FR_SIZE + i * FD_SIZE;
			at(d + FD_PROP);
			decls.push({
				name: atomText(x, at(d + FD_NAME)),
				value: css(decodeValue(x, at(d + FD_VALUE))),
				important: (at(d + FD_FLAGS) & FDF_IMPORTANT) !== 0,
			});
		}
		const scopes: string[] = [];
		for (let s = (at(r + FR_FLAGS) >> FRF_SCOPE_SHIFT) - 1; s >= 0; s = at(s + SCR_PARENT)) {
			const start = at(s + SCR_START);
			const end = at(s + SCR_END);
			const parts: string[] = [];
			if (start >= 0) parts.push(`(${serialize(decodeSelectors(x, start))})`);
			if (end >= 0) parts.push(`to (${serialize(decodeSelectors(x, end))})`);
			scopes.unshift(parts.join(' '));
		}
		rules.push({
			selector: nested ? '&' : serialize(decodeSelectors(x, list)),
			specificity,
			nested,
			conditions,
			layer: layer < 0 ? null : layers.get(layer)!,
			decls,
			...(scopes.length > 0 ? { scope: scopes.join(' / ') } : {}),
		});
	}
	if (rules.length !== at(FH_COUNT))
		throw new FlatLayoutError(`header counts ${at(FH_COUNT)} rules, chain ${rules.length}`);
	return rules;
}

/** Flattens css in a fresh engine and decodes the result. */
export function flatten(source: string, x: FlattenProbe = flattenProbe()): FlatRule[] {
	runFlatten(x, source);
	return decodeFlat(x);
}

const triple = (s: number) => `${s >> 20},${(s >> 10) & 1023},${s & 1023}`;

/**
 * One line per rule, for compact expectations: `@layer L @media M @container C @scope S selector { name: value; ... }`,
 * with ` /* a,b,c ... *\/` after the selector when specificity is asked for.
 */
export function render(r: FlatRule, o: { specificity?: boolean } = {}): string {
	const head: string[] = [];
	if (r.layer !== null) head.push(`@layer ${r.layer}`);
	for (const c of r.conditions) head.push(`@${c.kind} ${c.text}`);
	if (r.scope !== undefined) head.push(`@scope ${r.scope}`.trim());
	head.push(r.selector);
	if (o.specificity) head.push(`/* ${r.specificity.map(triple).join(' ')} */`);
	const body = r.decls
		.map((d) => `${d.name}: ${d.value}${d.important ? ' !important' : ''}`)
		.join('; ');
	return `${head.join(' ')} { ${body} }`.replace('{  }', '{ }');
}
