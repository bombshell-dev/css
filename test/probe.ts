// Loads build/probe.wasm, the test engine (engine/probe.zena), and the helpers every slice's tests share. Each slice
// adds its own decoder in test/<slice>.ts rather than here.
import { readFileSync } from 'node:fs';
import { InputSizeError } from '../src/engine.ts';

export interface Probe {
	memory: WebAssembly.Memory;
	inbuf(cap: number): number;
	tokenize(len: number): number;
	region(r: number): number;
	regionLen(r: number): number;
	env(): number;
	atom(p: number, n: number, lower: number): number;
	atomAddr(a: number): number;
	atomLen(a: number): number;
	probeParse(len: number): number;
	probeSelector(len: number): number;
	probeSpecificity(list: number): number;
	probeMedia(len: number): number;
	probeValue(len: number): number;
}

// engine/layout.zena's R_*.
export const R_TOK = 0;
export const R_RULE = 1;
export const R_ASTR = 2;
export const R_ATOM = 3;
export const R_AIDX = 4;
export const R_SEL = 5;
export const R_COND = 6;
export const R_VAL = 7;

const bytes = readFileSync(new URL('../build/probe.wasm', import.meta.url));

/** A fresh test engine. Each call instantiates a new one, so tests don't share atoms or regions. */
export function probe(): Probe {
	return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as unknown as Probe;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Writes css as the engine's input and returns its length in bytes. */
export function input(x: Probe, css: string): number {
	const cap = css.length * 3;
	const ptr = x.inbuf(cap);
	if (ptr === 0) throw new InputSizeError(cap);
	return encoder.encodeInto(css, new Uint8Array(x.memory.buffer, ptr, cap)).written;
}

/** Region r's bytes as 32-bit words. */
export function words(x: Probe, r: number): Int32Array {
	return new Int32Array(x.memory.buffer, x.region(r), x.regionLen(r) >> 2);
}

export function atomText(x: Probe, a: number): string {
	return decoder.decode(new Uint8Array(x.memory.buffer, x.atomAddr(a), x.atomLen(a)));
}
