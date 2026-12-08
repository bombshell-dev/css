import { wasmBytes } from './wasm.ts';

// The WebAssembly API's types live in the DOM lib, which a consumer type-checking this source for Node may not load.
declare const WebAssembly: {
	Module: new (bytes: Uint8Array<ArrayBuffer>) => object;
	Instance: new (module: object, imports: object) => { readonly exports: unknown };
};

interface Exports {
	memory: { readonly buffer: ArrayBuffer };
	inbuf(cap: number): number;
	blocks(len: number): number;
}

/** The engine's memory cannot hold the input. */
export class InputSizeError extends Error {
	/** The bytes the engine was asked to reserve. */
	readonly bytes: number;
	constructor(bytes: number) {
		super(`css: the engine cannot hold ${bytes} bytes of input`);
		this.bytes = bytes;
	}
}

const encoder = new TextEncoder();
let engine: Exports | undefined;

function instance(): Exports {
	engine ??= new WebAssembly.Instance(new WebAssembly.Module(wasmBytes()), {})
		.exports as unknown as Exports;
	return engine;
}

/** Writes css as UTF-8 at the engine's input buffer and returns its length in bytes. */
function write(x: Exports, css: string): number {
	// UTF-8 takes at most 3 bytes per UTF-16 code unit.
	const cap = css.length * 3;
	const ptr = x.inbuf(cap);
	if (ptr === 0) throw new InputSizeError(cap);
	return encoder.encodeInto(css, new Uint8Array(x.memory.buffer, ptr, cap)).written;
}

/** The number of `{` in css. A placeholder that exercises the engine until the tokenizer lands. */
export function blocks(css: string): number {
	const x = instance();
	return x.blocks(write(x, css));
}
