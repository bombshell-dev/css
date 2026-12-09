/* oxlint-disable bombshell-dev/max-params -- wasm calls keep the engine's positional signatures. */
// The engine as the CSSOM sees it: every export the CSSOM adapter and its test DOM call, declared in this one file,
// and `Engine`, which wraps them with string input and output. Today `build/probe.wasm` (the test engine) backs it;
// the shipped engine can back it once it exports the same calls (slice I owns that engine).
//
// The CSSOM never holds a record across calls. It compiles a piece (a selector, a value, a condition), reads the
// record back as text at once, and keeps the text. Compiled regions are cleared when the cascade's sheets are, and
// scratch regions (tokens, the parsed sheet) by the next tokenize.
import { readFileSync } from 'node:fs';
import type { StoreExports } from '../tree-source.ts';

/** The engine exports the CSSOM uses. Names are the test engine's (engine/probe.zena). */
export interface EngineExports extends StoreExports {
	storeSeed(a: number, b: number, c: number, d: number): number;
	memory: WebAssembly.Memory;
	region(r: number): number;
	regionLen(r: number): number;
	env(): number;
	tokenize(len: number): number;
	atomAddr(a: number): number;
	atomLen(a: number): number;

	// G: store reads the test DOM uses beyond Tree's.
	nodeLast(id: number): number;
	nodePrev(id: number): number;
	nodeSystemAddr(id: number): number;
	nodeSystemLen(id: number): number;

	// A: tokenizes and parses the input as a stylesheet into R_TOK and R_RULE; returns the node count.
	probeParse(len: number): number;
	probeParseDecls(len: number): number;

	// B: compiles the input as a top-level selector list, or as a nested rule's prelude; the list's record or -1.
	probeSelector(len: number): number;
	probeNested(len: number): number;
	probeNamespaceClear(): number;
	probeNamespace(len: number): number;
	probePropertyCheck(synLen: number, iniLen: number): number;
	// F: an @function prelude: 1 when valid, its name, return type and parameters as atoms in R_MOUT.
	probeFunctionPrelude(len: number): number;

	// G: matching against the store. `scope` is the node `:scope` stands for, -1 for `:root`.
	probeMatches(list: number, node: number, scope: number): number;
	probeClosest(list: number, node: number, scope: number): number;
	probeQueryAll(list: number, root: number): number;

	// C: a <media-query-list> record, its evaluation against ENV (K3), an @container prelude, an @supports condition.
	probeMediaList(len: number): number;
	probeEvalMedia(m: number): number;
	probeContainer(len: number): number;
	probeSupports(len: number): number;

	// D: `name: value` compiled (the record or -1), or checked as @supports does; the property table.
	probeValue(len: number): number;
	probeDeclSupported(len: number): number;
	probePropCount(): number;
	probePropName(p: number): number;
	probePropInherited(p: number): number;
	probeInitial(p: number): number;
	probeAliasCount(): number;
	probeAliasName(i: number): number;
	probeAliasTarget(i: number): number;
	// H: computed initial values.
	cascadeInitialProbe(p: number): number;
	// H: shorthands. `name: value` expanded into (property, value record or -1 for initial) pairs in R_MOUT, and each
	// shorthand's longhands.
	probeExpand(len: number): number;
	probeLonghandCount(p: number): number;
	probeLonghandAt(p: number, i: number): number;

	// H: CSS.registerProperty (0, 1 invalid, 2 already registered) and the host's env() variables.
	cascadeRegisterProperty(
		nameLen: number,
		synLen: number,
		inherits: number,
		iniLen: number,
	): number;
	cascadeEnvSet(nameLen: number, valueLen: number): number;

	// H: sheets, on-demand compute, and the records it leaves.
	cascadeSheetAdd(len: number, origin: number): number;
	cascadeSheetsClear(): number;
	cascadeComputeProbe(node: number): number;
	cascadeComputePseudoProbe(node: number, pe: number): number;
	cascadeSheetScope(sheet: number, root: number): number;
	cascadeSheetOwner(sheet: number, node: number): number;
	cascadeResetProbe(): number;
	// H: query containers: a size (two f64 at the input), a scroll state, the container ids (to R_MOUT).
	cascadeUpdateProbe(): number;
	cascadeContainerSizeProbe(node: number): number;
	cascadeContainerScrollProbe(node: number, bits: number): number;
	cascadeContainersProbe(): number;
	cascadeMatchContainerProbe(el: number, len: number): number;
	cascadeRecordOf(node: number): number;
	cascadeRecordBody(rec: number): number;
	cascadeRecordSize(rec: number): number;
	cascadeRecordValue(rec: number, prop: number): number;
	cascadeCustomCount(rec: number): number;
	cascadeCustomName(rec: number, i: number): number;
	cascadeCustomValue(rec: number, i: number): number;
}

// engine/layout.zena's regions and records the CSSOM reads.
export const IN_BASE = 131072;
export const R_TOK = 0;
export const R_RULE = 1;
export const R_SEL = 5;
export const R_COND = 6;
export const R_VAL = 7;
export const R_MOUT = 15;
export const R_CREC = 24;
export const TOK_SIZE = 24;
export const NODE_SIZE = 32;

/** Origins of `cascadeSheetAdd`. */
export const Origin = { UserAgent: 0, User: 1, Author: 2 } as const;

/** An engine call failed with a status (engine/region.zena's ST_*, negated). */
export class EngineError extends Error {
	readonly status: number;
	constructor(call: string, status: number) {
		super(`css: ${call} failed with status ${status}`);
		this.name = 'EngineError';
		this.status = status;
	}
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let module: WebAssembly.Module | undefined;

function probeModule(): WebAssembly.Module {
	module ??= new WebAssembly.Module(
		readFileSync(new URL('../../build/probe.wasm', import.meta.url)),
	);
	return module;
}

/** One engine instance, with string input and output. */
export class Engine {
	readonly x: EngineExports;
	/** Property names by id, and ids by name. */
	readonly propNames: readonly string[];
	/** Legacy alias names (`-webkit-transform`); each resolves to its target's id. */
	readonly aliasNames: readonly string[];
	readonly #propIds = new Map<string, number>();

	constructor(
		x: EngineExports = new WebAssembly.Instance(probeModule(), {})
			.exports as unknown as EngineExports,
	) {
		this.x = x;
		// The per-document seed: it keys the name hash and the document identifier of random()'s cache names.
		const seed = globalThis.crypto.getRandomValues(new Int32Array(4));
		x.storeSeed(seed[0]!, seed[1]!, seed[2]!, seed[3]!);
		this.input(' ');
		const count = x.probePropCount();
		this.propNames = Array.from({ length: count }, (_, p) => this.atom(x.probePropName(p)));
		this.propNames.forEach((n, p) => this.#propIds.set(n, p));
		// Legacy aliases (`-webkit-transform`) name the property they alias.
		this.aliasNames = Array.from({ length: x.probeAliasCount() }, (_, i) =>
			this.atom(x.probeAliasName(i)),
		);
		this.aliasNames.forEach((n, i) => this.#propIds.set(n, x.probeAliasTarget(i)));
	}

	/** The property's id, or -1 when the engine doesn't know it. Custom properties are 0. */
	propId(name: string): number {
		if (name.startsWith('--') && name.length > 2) return 0;
		return this.#propIds.get(name) ?? -1;
	}

	/** Writes text as the engine's input and returns its length in bytes. */
	input(text: string): number {
		const cap = Math.max(text.length * 3, 1);
		const ptr = this.x.inbuf(cap);
		if (ptr === 0) throw new EngineError('inbuf', -2);
		return encoder.encodeInto(text, new Uint8Array(this.x.memory.buffer, ptr, cap)).written;
	}

	/** The input buffer's address (engine/layout.zena's IN_BASE). */
	inputAddr(): number {
		return IN_BASE;
	}

	text(addr: number, len: number): string {
		return decoder.decode(new Uint8Array(this.x.memory.buffer, addr, len));
	}

	atom(a: number): string {
		return this.text(this.x.atomAddr(a), this.x.atomLen(a));
	}

	/** Region r's bytes as 32-bit words (valid until the next engine call). */
	words(r: number): Int32Array {
		return new Int32Array(this.x.memory.buffer, this.x.region(r), this.x.regionLen(r) >> 2);
	}

	check(call: string, r: number): number {
		if (r < -1) throw new EngineError(call, r);
		return r;
	}
}
