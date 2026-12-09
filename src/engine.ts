import type { Simple, StringValued, Token } from './token.ts';
import { wasmBytes } from './wasm.ts';

// The WebAssembly API's types live in the DOM lib, which a consumer type-checking this source for Node may not load.
declare const WebAssembly: {
	Module: new (bytes: Uint8Array<ArrayBuffer>) => object;
	Instance: new (module: object, imports: object) => { readonly exports: unknown };
};

interface Exports {
	memory: { readonly buffer: ArrayBuffer };
	inbuf(cap: number): number;
	tokenize(len: number): number;
	tokens(): number;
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
const decoder = new TextDecoder();
let engine: Exports | undefined;

function instance(): Exports {
	engine ??= new WebAssembly.Instance(new WebAssembly.Module(wasmBytes()), {})
		.exports as unknown as Exports;
	return engine;
}

/** Writes css as UTF-8 at the engine's input buffer and returns the buffer's address and the length in bytes. */
function write(x: Exports, css: string): [ptr: number, len: number] {
	// UTF-8 takes at most 3 bytes per UTF-16 code unit.
	const cap = css.length * 3;
	const ptr = x.inbuf(cap);
	if (ptr === 0) throw new InputSizeError(cap);
	return [ptr, encoder.encodeInto(css, new Uint8Array(x.memory.buffer, ptr, cap)).written];
}

/** Maps each UTF-8 byte offset of css to its UTF-16 index; null when they coincide (ASCII input). */
function indexMap(css: string, bytes: number): Uint32Array | null {
	if (bytes === css.length) return null;
	const map = new Uint32Array(bytes + 1);
	let b = 0;
	for (let i = 0; i < css.length; i++) {
		const c = css.charCodeAt(i);
		let n = 1;
		if (c >= 0xd800 && c <= 0xdbff && i + 1 < css.length) {
			const d = css.charCodeAt(i + 1);
			if (d >= 0xdc00 && d <= 0xdfff) {
				map[b] = map[b + 1] = map[b + 2] = map[b + 3] = i;
				b += 4;
				i++;
				continue;
			}
		}
		if (c >= 0x800) n = 3;
		else if (c >= 0x80) n = 2;
		for (let k = 0; k < n; k++) map[b + k] = i;
		b += n;
	}
	map[bytes] = css.length;
	return map;
}

// Record kinds, in engine/tokenizer.zena's K_* order, and the kinds the decoder treats apart.
const K_IDENT = 2;
const K_FUNCTION = 3;
const K_AT_KEYWORD = 4;
const K_HASH = 5;
const K_STRING = 6;
const K_URL = 8;
const K_DELIM = 10;
const K_NUMBER = 11;
const K_PERCENTAGE = 12;
const K_DIMENSION = 13;
const KINDS = [
	'EOF',
	'whitespace',
	'ident',
	'function',
	'at-keyword',
	'hash',
	'string',
	'bad-string',
	'url',
	'bad-url',
	'delim',
	'number',
	'percentage',
	'dimension',
	'CDO',
	'CDC',
	'colon',
	'semicolon',
	'comma',
	'[',
	']',
	'(',
	')',
	'{',
	'}',
] as const;

/**
 * The number whose ASCII text is the length bytes of input at offset, and css from index start. Integers of up to 15
 * digits are exact as doubles, so summing their digits gives what Number() would without making a string.
 */
function numberAt(
	input: Uint8Array,
	{ css, start, offset, length }: { css: string; start: number; offset: number; length: number },
): number {
	if (length <= 15) {
		const end = offset + length;
		let i = offset;
		let c = input[i]!;
		const negative = c === 45;
		if (negative || c === 43) c = input[++i]!;
		let value = 0;
		while (i < end && c >= 48 && c <= 57) {
			value = value * 10 + c - 48;
			c = input[++i]!;
		}
		if (i === end) return negative ? -value : value;
	}
	return Number(css.slice(start, start + length));
}

/** The tokens of css, per CSS Syntax Level 3. Comments and EOF are not tokens. */
export function tokenize(css: string): Token[] {
	const x = instance();
	const [ptr, len] = write(x, css);
	// A negative count is a status: memory ran out holding the records.
	const count = x.tokenize(len);
	if (count < 0) throw new InputSizeError(len);
	const memory = x.memory.buffer;
	const rec = new Int32Array(memory, x.tokens(), count * 6);
	const input = new Uint8Array(memory, ptr);
	const map = indexMap(css, len);
	const at = (offset: number) => (map === null ? offset : map[offset]!);
	// ASCII values below len are spans of the source. Otherwise read the engine's UTF-8, where encodeInto has already
	// replaced lone surrogates with U+FFFD, as preprocessing requires.
	const text = (offset: number, length: number) =>
		map === null && offset < len
			? css.slice(offset, offset + length)
			: decoder.decode(input.subarray(offset, offset + length));

	// Every record but EOF is a token, so the array starts at its final length.
	const tokens: Token[] = [];
	tokens.length = count - 1;
	let n = 0;
	for (let r = 0; r < (count - 1) * 6; r += 6) {
		const kind = rec[r]! & 0xff;
		const flag = rec[r]! >> 8 === 1;
		const start = at(rec[r + 1]!);
		const end = at(rec[r + 2]!);
		switch (kind) {
			case K_IDENT:
			case K_FUNCTION:
			case K_AT_KEYWORD:
			case K_STRING:
			case K_URL:
				tokens[n++] = {
					type: KINDS[kind] as StringValued['type'],
					start,
					end,
					value: text(rec[r + 3]!, rec[r + 4]!),
				};
				break;
			case K_HASH:
				tokens[n++] = { type: 'hash', start, end, value: text(rec[r + 3]!, rec[r + 4]!), id: flag };
				break;
			case K_DELIM:
				tokens[n++] = { type: 'delim', start, end, value: css[start]! };
				break;
			case K_NUMBER:
				tokens[n++] = {
					type: 'number',
					start,
					end,
					value: numberAt(input, {
						css,
						start,
						offset: rec[r + 1]!,
						length: rec[r + 2]! - rec[r + 1]!,
					}),
					integer: !flag,
				};
				break;
			case K_PERCENTAGE:
				tokens[n++] = {
					type: 'percentage',
					start,
					end,
					value: numberAt(input, {
						css,
						start,
						offset: rec[r + 1]!,
						length: rec[r + 2]! - rec[r + 1]! - 1,
					}),
				};
				break;
			case K_DIMENSION:
				tokens[n++] = {
					type: 'dimension',
					start,
					end,
					value: numberAt(input, { css, start, offset: rec[r + 1]!, length: rec[r + 5]! }),
					integer: !flag,
					unit: text(rec[r + 3]!, rec[r + 4]!),
				};
				break;
			default:
				tokens[n++] = { type: KINDS[kind] as Simple['type'], start, end };
		}
	}
	return tokens;
}
