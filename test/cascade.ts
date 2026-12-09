/* oxlint-disable bombshell-dev/max-params -- wasm calls keep the engine's positional signatures. */
// Slice H's test helpers: the probe's cascade, record and packing exports; an engine wrapper that loads sheets and a
// plain tree and reads records back as text; and a normal form both the engine and the reference cascade
// (test/reference-cascade.ts) reduce to, so the differential tests compare like with like.
import { loadTree, Tree } from '../src/tree-source.ts';
import type { Env } from './conditions.ts';
import { DEFAULT_ENV } from './conditions.ts';
import { refSource } from './match.ts';
import type { MatchProbe } from './match.ts';
import { atomText, input, probe } from './probe.ts';
import { reference } from './reference.ts';
import type { Origin, RefComputed } from './reference-cascade.ts';
import type { RefElement, RefNode } from './reference-match.ts';
import { css, decode } from './values.ts';
import type { Value, ValueProbe } from './values.ts';

// engine/layout.zena's slice H regions.
export const R_CREC = 24;
export const R_CPACK = 28;

export interface CascadeProbe extends MatchProbe, ValueProbe {
	cascadeSheetAdd(len: number, origin: number): number;
	cascadeSheetReplace(s: number, len: number): number;
	cascadeSheetRemove(s: number): number;
	cascadeSheetsClear(): number;
	cascadeResolveProp(prop: number, on: number): number;
	cascadeUpdateProbe(): number;
	cascadeFullProbe(): number;
	cascadeComputeProbe(node: number): number;
	cascadeResetProbe(): number;
	cascadeViewportProbe(): number;
	cascadeRecordOf(node: number): number;
	cascadeRecordBody(rec: number): number;
	cascadeRecordSize(rec: number): number;
	cascadeRecordValue(rec: number, prop: number): number;
	cascadeCustomCount(rec: number): number;
	cascadeCustomName(rec: number, i: number): number;
	cascadeCustomValue(rec: number, i: number): number;
	cascadeRecordsLive(): number;
	cascadeRecordWaste(): number;
	cascadeInitialProbe(p: number): number;
	packRecordProbe(rec: number): number;
	packBeginProbe(): number;
	packColorProbe(word: number, symbolic: number): number;
	packBgProbe(word: number, symbolic: number): number;
	packSizingProbe(
		wType: number,
		wA: number,
		wB: number,
		hType: number,
		hA: number,
		hB: number,
	): number;
	packLayoutProbe(
		left: number,
		right: number,
		top: number,
		bottom: number,
		gap: number,
		ttb: number,
		alignX: number,
		alignY: number,
	): number;
	packRadiusProbe(tl: number, tr: number, bl: number, br: number): number;
	packBorderProbe(left: number, right: number, top: number, bottom: number): number;
	packBorderSideProbe(s: number, fg: number, bg: number): number;
	packClipProbe(h: number, v: number): number;
	packFloatingProbe(
		x: number,
		y: number,
		ew: number,
		eh: number,
		parent: number,
		attach: number,
		clip: number,
	): number;
	packTransitionProbe(duration: number, pmask: number, easing: number, interactive: number): number;
	packCursorProbe(index: number): number;
	packGroupsProbe(): number;
	cascadeRegisterProperty(
		nameLen: number,
		synLen: number,
		inherits: number,
		iniLen: number,
	): number;
	cascadeEnvSet(nameLen: number, valueLen: number): number;
	cascadeContainerSizeProbe(node: number): number;
	cascadeContainerScrollProbe(node: number, bits: number): number;
	cascadeContainersProbe(): number;
}

/** An engine call failed with a status (engine/region.zena's ST_*, negated). */
export class CascadeEngineError extends Error {
	readonly status: number;
	constructor(call: string, status: number) {
		super(`${call} failed with status ${status}`);
		this.name = 'CascadeEngineError';
		this.status = status;
	}
}

const ORIGIN: Record<Origin, number> = { 'user-agent': 0, user: 1, author: 2 };

/**
 * An element's computed style in normal form: every longhand's value as CSS text, `inherit` for an inherited
 * property left to the host, and the initial value spelled out; custom properties as normalized token text.
 */
export interface Normal {
	props: Map<string, string>;
	custom: Map<string, string>;
}

/** One probe instance driving the cascade. */
export class CascadeEngine {
	readonly x: CascadeProbe;
	readonly tree: Tree;
	readonly names: string[];
	readonly inherited: boolean[];
	/** The initial value's text per property id ('' for shorthands and custom properties). */
	readonly initial: string[];
	/** The longhand ids. */
	readonly longhands: number[];
	#id = new Map<string, number>();

	constructor() {
		this.x = probe() as CascadeProbe;
		input(this.x, ' ');
		this.tree = new Tree(this.x);
		const count = this.x.probePropCount();
		this.names = Array.from({ length: count }, (_, p) => atomText(this.x, this.x.probePropName(p)));
		this.names.forEach((n, p) => this.#id.set(n, p));
		this.inherited = this.names.map((_, p) => this.x.probePropInherited(p) === 1);
		this.longhands = [];
		this.initial = this.names.map((_, p) => {
			if (p === 0) return '';
			const r = this.x.cascadeInitialProbe(p);
			if (r === -1) return '';
			this.longhands.push(p);
			return css(decode(this.x, r));
		});
	}

	id(name: string): number {
		const p = this.#id.get(name);
		if (p === undefined) throw new CascadeEngineError(`no property ${name}`, -1);
		return p;
	}

	#check(call: string, r: number): number {
		if (r < 0) throw new CascadeEngineError(call, r);
		return r;
	}

	/** Appends a stylesheet; returns its id. */
	sheet(origin: Origin, text: string): number {
		return this.#check(
			'cascadeSheetAdd',
			this.x.cascadeSheetAdd(input(this.x, text), ORIGIN[origin]),
		);
	}

	replace(s: number, text: string): void {
		this.#check('cascadeSheetReplace', this.x.cascadeSheetReplace(s, input(this.x, text)));
	}

	/** CSS.registerProperty: 0 registered, 1 invalid, 2 already registered. */
	register(name: string, syntax: string, inherits: boolean, initial: string | null): number {
		const len = (t: string) => new TextEncoder().encode(t).length;
		input(this.x, name + syntax + (initial ?? ''));
		return this.x.cascadeRegisterProperty(
			len(name),
			len(syntax),
			inherits ? 1 : 0,
			initial === null ? -1 : len(initial),
		);
	}

	/** Sets env(name) to value, or drops it back to its default when value is null. */
	envSet(name: string, value: string | null): void {
		const len = (t: string) => new TextEncoder().encode(t).length;
		input(this.x, name + (value ?? ''));
		this.x.cascadeEnvSet(len(name), value === null ? -1 : len(value));
	}

	remove(s: number): void {
		this.x.cascadeSheetRemove(s);
	}

	env(env: Env): void {
		const e = { ...DEFAULT_ENV, ...env };
		const v = new DataView(this.x.memory.buffer, this.x.env(), 64);
		v.setFloat64(0, e.width, true);
		v.setFloat64(8, e.height, true);
		v.setFloat64(16, e.dppx, true);
		v.setInt32(24, e.scheme === 'dark' ? 1 : 0, true);
		v.setInt32(28, e.reducedMotion ? 1 : 0, true);
		v.setInt32(32, e.media === 'print' ? 1 : 0, true);
	}

	resolve(property: string, on = true): void {
		this.x.cascadeResolveProp(this.id(property), on ? 1 : 0);
	}

	/** Loads a plain tree into the store; returns each plain node's id and each id's plain node. */
	load(root: RefNode, quirks = false): { id: Map<RefNode, number>; node: (RefNode | undefined)[] } {
		const node = loadTree(this.tree, { source: refSource(quirks), root });
		const id = new Map<RefNode, number>();
		node.forEach((n, i) => {
			if (n) id.set(n, i);
		});
		return { id, node };
	}

	update(): number {
		return this.#check('cascadeUpdate', this.x.cascadeUpdateProbe());
	}

	full(): number {
		return this.#check('cascadeFull', this.x.cascadeFullProbe());
	}

	compute(node: number): number {
		return this.#check('cascadeCompute', this.x.cascadeComputeProbe(node));
	}

	record(node: number): number {
		return this.x.cascadeRecordOf(node);
	}

	#body(rec: number): { base: number; len: number } {
		return {
			base: this.x.region(R_CREC) + this.x.cascadeRecordBody(rec),
			len: this.x.cascadeRecordSize(rec),
		};
	}

	/** The record's value for property, or null when it's absent. */
	value(rec: number, property: string): Value | null {
		const off = this.x.cascadeRecordValue(rec, this.id(property));
		return off < 0 ? null : decode(this.x, off, this.#body(rec));
	}

	/** The record's value for property as CSS text, or null when it's absent. */
	text(rec: number, property: string): string | null {
		const v = this.value(rec, property);
		return v === null ? null : css(v);
	}

	customs(rec: number): Map<string, string> {
		const out = new Map<string, string>();
		const n = this.x.cascadeCustomCount(rec);
		for (let i = 0; i < n; i++) {
			const name = atomText(this.x, this.x.cascadeCustomName(rec, i));
			const v = decode(this.x, this.x.cascadeCustomValue(rec, i), this.#body(rec));
			if (v.kind !== 'unparsed') throw new CascadeEngineError(`custom ${name} is a ${v.kind}`, -1);
			out.set(name, v.text);
		}
		return out;
	}

	/** The record's body bytes. */
	bytes(rec: number): Uint8Array {
		const b = this.#body(rec);
		return new Uint8Array(this.x.memory.buffer, b.base, b.len).slice();
	}

	/** The record in normal form. */
	normal(rec: number): Normal {
		const props = new Map<string, string>();
		for (const p of this.longhands) {
			const off = this.x.cascadeRecordValue(rec, p);
			const name = this.names[p]!;
			if (off >= 0) props.set(name, css(decode(this.x, off, this.#body(rec))));
			else props.set(name, this.inherited[p] ? 'inherit' : this.initial[p]!);
		}
		const custom = new Map<string, string>();
		for (const [k, v] of this.customs(rec)) custom.set(k, tokenText(v));
		return { props, custom };
	}

	/** The reference's result for one element in normal form. */
	normalRef(c: RefComputed): Normal {
		const props = new Map<string, string>();
		for (const p of this.longhands) {
			const name = this.names[p]!;
			const v = c.props.get(name);
			if (!v) throw new CascadeEngineError(`reference has no ${name}`, -1);
			props.set(
				name,
				v.kind === 'initial' ? this.initial[p]! : v.kind === 'inherit' ? 'inherit' : v.text,
			);
		}
		const custom = new Map<string, string>();
		for (const [k, v] of c.custom) custom.set(k, tokenText(v));
		return { props, custom };
	}

	/** Packs the record as tty property groups. */
	pack(rec: number): Uint8Array {
		const n = this.#check('packRecord', this.x.packRecordProbe(rec));
		return new Uint8Array(this.x.memory.buffer, this.x.region(R_CPACK), n).slice();
	}

	/** The packed bytes of the groups set through the pack*Probe calls since packBeginProbe. */
	packed(): Uint8Array {
		const n = this.#check('packGroups', this.x.packGroupsProbe());
		return new Uint8Array(this.x.memory.buffer, this.x.region(R_CPACK), n).slice();
	}
}

/**
 * Token text: the value re-tokenized, comments gone, whitespace runs as one space, trimmed. Two serializations of
 * one token sequence (engine and reference join tokens with different separators) agree here.
 */
export function tokenText(text: string): string {
	const cps = Array.from(text);
	const out: string[] = [];
	for (const t of reference(text)) {
		if (t.type === 'whitespace') {
			if (out.length > 0 && out[out.length - 1] !== ' ') out.push(' ');
			continue;
		}
		out.push(`${cps.slice(t.start, t.end).join('')}\u0000`);
	}
	if (out[out.length - 1] === ' ') out.pop();
	return out.join('');
}

/** Every element under root in document order. */
export function elementsOf(root: RefNode): RefElement[] {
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

/** The first difference between two normal forms, or null. */
export function diff(a: Normal, b: Normal): string | null {
	for (const [k, v] of b.props) {
		if (a.props.get(k) !== v) return `${k}: engine ${a.props.get(k)} reference ${v}`;
	}
	const names = new Set([...a.custom.keys(), ...b.custom.keys()]);
	for (const k of names) {
		if (a.custom.get(k) !== b.custom.get(k))
			return `${k}: engine ${JSON.stringify(a.custom.get(k))} reference ${JSON.stringify(b.custom.get(k))}`;
	}
	return null;
}
