import { InputSizeError } from './errors.ts';
import type { Simple, StringValued, Token } from './token.ts';
import type { StoreExports } from './tree-source.ts';
import { wasmBytes } from './wasm.ts';

export { InputSizeError } from './errors.ts';

// The WebAssembly API's types live in the DOM lib, which a consumer type-checking this source for Node may not load.
declare const WebAssembly: {
	Module: new (bytes: Uint8Array<ArrayBuffer>) => object;
	Instance: new (module: object, imports: object) => { readonly exports: unknown };
};

/**
 * The shipping engine's ABI (engine/main.zena). Strings are UTF-8 at offsets from `inbuf`'s address. Calls that can
 * fail return a negative status: 1 memory, 2 input, 3 node, 4 selector.
 */
export interface Exports extends StoreExports {
	tokenize(len: number): number;
	tokens(): number;
	storeSeed(a: number, b: number, c: number, d: number): number;
	/** Sets the document timeline's time: an f64 in ms at `inbuf`, NaN for inactive. */
	animTime(): number;
	/** 1 when an animation is running or pending. */
	animRunning(): number;
	/** Moves the queued events to `results`, 24 bytes each: i32 type, element, name atom; f64 elapsed ms at 16. */
	animEvents(): number;
	// Web Animations (src/animations.ts). Numbers in and out are at `inbuf`: engine/anim-abi.zena has their layouts.
	// The calls that give a value return its offset from `values` + 1, or 0 for none.
	animEffectNew(): number;
	animEffectRelease(effect: number): number;
	animEffectTarget(effect: number, node: number): number;
	animEffectPseudo(effect: number, pseudo: number): number;
	animEffectTiming(effect: number): number;
	animEffectComposite(effect: number, composite: number, iteration: number): number;
	animEffectOverride(effect: number, bits: number): number;
	animEffectRead(effect: number): number;
	animEffectComputed(effect: number): number;
	animEffectEasing(effect: number): number;
	animKeyframeAdd(effect: number): number;
	/** Gives the keyframe added last the `name: value` in the input's first len bytes. */
	animKeyframeDecl(len: number): number;
	animPropertyRank(prop: number): number;
	/** Moves the keyframes of effect `from` to another and frees `from`. */
	animKeyframesTake(effect: number, from: number): number;
	animKeyframeRead(effect: number, keyframe: number): number;
	animKeyframeDeclRead(effect: number, keyframe: number, i: number): number;
	/** Keyframe -1's is the default of a CSS animation's keyframes. */
	animKeyframeEasing(effect: number, keyframe: number): number;
	/** A longhand's computed value without animations. */
	animBaseValue(subject: number, prop: number): number;
	/** Timeline 0 is the document's, -1 none. Effect -1 is none. */
	animNew(effect: number, timeline: number): number;
	animRelease(animation: number): number;
	/** An animation's effect + 1, or 0 for none. */
	animEffect(animation: number): number;
	animSetEffect(animation: number, effect: number): number;
	animSetTimeline(animation: number, timeline: number): number;
	animPlay(animation: number, rewind: number): number;
	animPause(animation: number): number;
	animFinish(animation: number): number;
	animCancel(animation: number): number;
	animReverse(animation: number): number;
	animPersist(animation: number): number;
	animUpdateRate(animation: number): number;
	animSetRate(animation: number): number;
	animSetCurrentTime(animation: number): number;
	animSetStartTime(animation: number): number;
	animRead(animation: number): number;
	/** Moves i32 (property, custom name atom, offset from `values`) triples to `results`. */
	animCommit(animation: number): number;
	/** Moves the changes to `results`, 16 bytes each: f64 document time, i32 animation and change. */
	animLog(): number;
	animList(node: number, subtree: number): number;
	results(): number;
	selectorMatches(len: number, node: number): number;
	selectorClosest(len: number, node: number): number;
	selectorQuery(len: number, root: number): number;
	selectorQueryAll(len: number, root: number): number;
	sheetAdd(len: number, origin: number): number;
	sheetReplace(sheet: number, len: number): number;
	sheetRemove(sheet: number): number;
	/** Parses a style attribute: entries of 5 i32 at `results`, values at offsets from `values`. */
	styleParse(len: number): number;
	env(): number;
	viewportDependent(): number;
	resolveInherited(prop: number, on: number): number;
	/**
	 * Sets system color i (`SYSTEM_COLORS`' order) to 0xRRGGBB, clears it (-1), or sets it to the palette color that
	 * the input's first n bytes name (-1 - n).
	 */
	setSystemColor(i: number, v: number): number;
	containerSize(node: number): number;
	containers(): number;
	update(): number;
	compute(node: number): number;
	recordOf(node: number): number;
	recordAddr(rec: number): number;
	recordSize(rec: number): number;
	usedLength(frame: number, off: number, prop: number): number;
	currentRecord(node: number, inherited: number): number;
	resolveCurrent(frame: number, off: number, current: number, currentOff: number): number;
	propertyCount(): number;
	propertyName(prop: number): number;
	propertyInherited(prop: number): number;
	propertyInitial(prop: number): number;
	values(): number;
	atomAddr(atom: number): number;
	atomLen(atom: number): number;
	pack(node: number): number;
	packed(): number;
}

let compiled: object | undefined;

/** A new engine instance: its own memory, tree store, sheets and environment. The module compiles once. */
export function instantiate(): Exports {
	compiled ??= new WebAssembly.Module(wasmBytes());
	return new WebAssembly.Instance(compiled, {}).exports as unknown as Exports;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let engine: Exports | undefined;

/** The instance the document-free functions share. */
export function instance(): Exports {
	engine ??= instantiate();
	return engine;
}

/** Writes css as UTF-8 at the engine's input buffer and returns the buffer's address and the length in bytes. */
export function write(
	x: Pick<Exports, 'inbuf' | 'memory'>,
	css: string,
): [ptr: number, len: number] {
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
		const flag = ((rec[r]! >> 8) & 1) === 1;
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
