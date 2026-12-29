// Computed style records (engine/cascade-record.zena) read in JavaScript. A record's body is self-contained, so a
// ComputedStyle holds copies of the bodies it needs and stays valid after the document changes.
import type { Exports } from './engine.ts';
import { InputSizeError, ResourceError } from './errors.ts';
import { decodeValue, serializeValue, type CssValue, type ValueSource } from './values.ts';

const decoder = new TextDecoder();

/** The engine's property table and atom names, read once per instance. */
export class Properties {
	readonly #x: Exports;
	readonly #atoms = new Map<number, string>();
	readonly #ids = new Map<string, number>();
	readonly #initial = new Map<number, CssValue | null>();
	readonly #initialOffsets = new Map<number, number>();
	readonly names: readonly string[];
	readonly inherited: readonly boolean[];

	constructor(x: Exports) {
		this.#x = x;
		const count = x.propertyCount();
		this.names = Array.from({ length: count }, (_, p) => this.atom(x.propertyName(p)));
		this.names.forEach((name, p) => {
			if (p > 0) this.#ids.set(name, p);
		});
		this.inherited = this.names.map((_, p) => x.propertyInherited(p) === 1);
	}

	/** The instance's exports. */
	get exports(): Exports {
		return this.#x;
	}

	/** An atom's text. Atoms live as long as the instance. */
	atom(id: number): string {
		let s = this.#atoms.get(id);
		if (s === undefined) {
			const x = this.#x;
			s = decoder.decode(new Uint8Array(x.memory.buffer, x.atomAddr(id), x.atomLen(id)));
			this.#atoms.set(id, s);
		}
		return s;
	}

	/** A property's id, or undefined for a name the engine doesn't know. */
	id(name: string): number | undefined {
		return this.#ids.get(name.toLowerCase());
	}

	/** A longhand's initial value; null for a shorthand. */
	initial(p: number): CssValue | null {
		let v = this.#initial.get(p);
		if (v === undefined) {
			const x = this.#x;
			const off = this.initialOffset(p);
			v =
				off < 0
					? null
					: decodeValue(
							{ view: new DataView(x.memory.buffer, x.values()), atom: (a) => this.atom(a) },
							off,
						);
			this.#initial.set(p, v);
		}
		return v;
	}

	/**
	 * The offset from `values()` of a longhand's initial value, compiled once until `forgetOffsets()`; -1 for a
	 * shorthand.
	 */
	initialOffset(p: number): number {
		let off = this.#initialOffsets.get(p);
		if (off === undefined) {
			off = this.#x.propertyInitial(p);
			this.#initialOffsets.set(p, off);
		}
		return off;
	}

	/** Drops the offsets: removing or replacing a sheet can cut `values()` back to before them. */
	forgetOffsets(): void {
		this.#initialOffsets.clear();
	}

	/** Drops the initial values: `color`'s is `canvastext`, which computes to the color the host set. */
	forgetInitial(): void {
		this.#initial.clear();
		this.#initialOffsets.clear();
	}
}

/** One record body, copied out of the engine. */
export class RecordBody implements ValueSource {
	readonly view: DataView;
	readonly #props: Properties;
	#customs: Map<string, number> | undefined;

	constructor(bytes: Uint8Array<ArrayBuffer>, props: Properties) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.#props = props;
	}

	atom(id: number): string {
		return this.#props.atom(id);
	}

	#word(i: number): number {
		return this.view.getInt32(i * 4, true);
	}

	// Words: size, property count P, longhands present N, customs C; then the presence bitmap (ceil(P / 32) words),
	// N value offsets in property id order, and C (name atom, value offset) pairs.
	#bitmapWords(): number {
		return (this.#word(1) + 31) >> 5;
	}

	/** Writes the body at address `at` of buffer. */
	copyTo(buffer: ArrayBuffer, at: number): void {
		const { byteOffset, byteLength } = this.view;
		new Uint8Array(buffer, at, byteLength).set(
			new Uint8Array(this.view.buffer, byteOffset, byteLength),
		);
	}

	/** The offset in the body of longhand p's value, or undefined when the record leaves it out. */
	offset(p: number): number | undefined {
		if (p < 0 || p >= this.#word(1)) return undefined;
		const word = this.#word(4 + (p >> 5));
		const bit = 1 << (p & 31);
		if ((word & bit) === 0) return undefined;
		let index = popcount(word & (bit - 1));
		for (let w = 0; w < p >> 5; w++) index += popcount(this.#word(4 + w));
		return this.#word(4 + this.#bitmapWords() + index);
	}

	/** Custom property name's value, or undefined when the record has none. */
	custom(name: string): CssValue | undefined {
		const off = this.customOffset(name);
		return off === undefined ? undefined : decodeValue(this, off);
	}

	/** The offset in the body of custom property name's value, or undefined when the record has none. */
	customOffset(name: string): number | undefined {
		if (this.#customs === undefined) {
			this.#customs = new Map();
			const base = 4 + this.#bitmapWords() + this.#word(2);
			for (let i = 0; i < this.#word(3); i++) {
				this.#customs.set(this.atom(this.#word(base + i * 2)), this.#word(base + i * 2 + 1));
			}
		}
		return this.#customs.get(name);
	}
}

function popcount(v: number): number {
	let n = v - ((v >>> 1) & 0x55555555);
	n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
	return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** The engine's own property holding each element's text decorations in effect. Not a CSS property. */
export const APPLIED_TEXT_DECORATIONS = '-internal-applied-text-decorations';

/** A text decoration the element's text draws, from the box that specified it (CSS Text Decoration 4 §2.1). */
export interface TextDecoration {
	/** The lines it draws, as `text-decoration-line` names them: `underline`, `overline`, `line-through`, ... */
	readonly lines: readonly string[];
	/** Its `text-decoration-style`: `solid`, `double`, `dotted`, `dashed` or `wavy`. */
	readonly style: string;
	/**
	 * Its `text-decoration-color`. `currentcolor` is the decorating box's color where an element sets one, and stays
	 * `currentcolor` when that box takes the renderer's own color.
	 */
	readonly color: CssValue;
	/** Its `text-decoration-thickness`. */
	readonly thickness: CssValue;
}

/**
 * An element's computed style at the moment it was read. Longhands the record leaves out take their default here:
 * an inherited property the parent's value, any other its initial value. Shorthands have no value.
 */
export class ComputedStyle {
	// The element's record body, then each ancestor element's, nearest first.
	readonly #chain: readonly RecordBody[];
	readonly #props: Properties;
	readonly #inherit: boolean;
	// The record that holds the color `currentcolor` stands for, `initial` when no element sets one, or undefined when
	// nothing here reads it.
	readonly #current: RecordBody | 'initial' | undefined;

	/** @internal Made by `StyleDocument.computedStyle`. */
	constructor(
		chain: readonly RecordBody[],
		{
			props,
			inherit,
			current,
		}: { props: Properties; inherit: boolean; current?: RecordBody | 'initial' | undefined },
	) {
		this.#chain = chain;
		this.#props = props;
		this.#inherit = inherit;
		this.#current = current;
	}

	/**
	 * A longhand's or custom property's value, or undefined for a shorthand, an unknown name, a custom property
	 * the element doesn't have, or an inherited property the element doesn't set when read with `inherit: false`.
	 */
	get(property: string): CssValue | undefined {
		if (property.startsWith('--')) return this.#chain[0]!.custom(property);
		const p = this.#props.id(property);
		if (p === undefined) return undefined;
		const initial = this.#props.initial(p);
		if (initial === null) return undefined;
		for (const body of this.#chain) {
			const off = body.offset(p);
			if (off !== undefined) return this.#decode(body, { off, property });
			if (!this.#props.inherited[p]) break;
		}
		return this.#inherit || !this.#props.inherited[p] ? initial : undefined;
	}

	/** The value at an offset in body, its color functions of `currentcolor` resolved. */
	#decode(body: RecordBody, { off, property }: { off: number; property: string }): CssValue {
		const current = this.#current;
		// In `color` itself, `currentcolor` is the parent's color, which the engine resolved if it could.
		if (current === undefined || property.toLowerCase() === 'color') return decodeValue(body, off);
		const atom = (id: number) => this.#props.atom(id);
		const resolve = (o: number) => {
			const x = this.#props.exports;
			const color = this.#props.id('color')!;
			const curOff =
				current === 'initial' ? this.#props.initialOffset(color) : current.offset(color)!;
			const size = body.view.byteLength;
			// Bodies are 8-byte aligned, and so are their sizes.
			const cap = size + (current === 'initial' ? 0 : current.view.byteLength);
			const at = x.inbuf(cap);
			if (at === 0) throw new InputSizeError(cap);
			body.copyTo(x.memory.buffer, at);
			// `values()` is read after inbuf, which can move the regions.
			let cur = x.values();
			if (current !== 'initial') {
				cur = at + size;
				current.copyTo(x.memory.buffer, cur);
			}
			const r = x.resolveCurrent(at, o, cur, curOff);
			if (r < -1) throw new ResourceError(`resolve ${property}`);
			if (r < 0) return undefined;
			const view = new DataView(x.memory.buffer, x.values());
			return decodeValue({ view, atom }, r);
		};
		return decodeValue({ view: body.view, atom, resolve }, off);
	}

	/**
	 * The text decorations the element's text draws, outermost decorating box first, ending with the element's own
	 * (CSS Text Decoration 4 §2.1). Decorations aren't inherited but propagate: every in-flow descendant draws its
	 * decorating ancestors', except inside an atomic inline (`inline-block` and the other `inline-*` boxes), and an
	 * absolutely positioned or floated element draws only its own. An element with `display: contents` draws its
	 * parent's. The cascade resolves them into each element's record, so they cost the same at any depth, also with
	 * `inherit: false`.
	 */
	get textDecorations(): TextDecoration[] {
		const p = this.#props.id(APPLIED_TEXT_DECORATIONS)!;
		const body = this.#chain[0];
		const off = body?.offset(p);
		const v =
			off === undefined
				? undefined
				: this.#decode(body!, { off, property: APPLIED_TEXT_DECORATIONS });
		if (v === undefined || (v.type === 'keyword' && v.value === 'none')) return [];
		const entries = v.type === 'list' && v.separator === ',' ? v.items : [v];
		return entries.map((entry) => {
			const items = entry.type === 'list' ? entry.items : [entry];
			const [style, color, thickness] = items.slice(-3);
			return {
				lines: items
					.slice(0, -3)
					.map((line) => (line.type === 'keyword' ? line.value : serializeValue(line))),
				style: style?.type === 'keyword' ? style.value : 'solid',
				color: color!,
				thickness: thickness!,
			};
		});
	}

	/** A property's value as CSS text, as CSSOM's `getPropertyValue`: `''` when `get` has none. */
	getPropertyValue(property: string): string {
		const v = this.get(property);
		return v === undefined ? '' : serializeValue(v);
	}

	/**
	 * A length's used value in px, for layout: the computed `<length-percentage>` of a longhand with its percentages
	 * taken of `percentBasis` px, math functions (`calc()`, `min()`, `clamp()`, ...) evaluated, and the result clamped
	 * to the longhand's range (a negative padding is 0). NaN when it can't be resolved from the basis alone: `auto` and
	 * other keywords, a percentage while `percentBasis` is NaN, a value that isn't a length or percentage, or an
	 * unknown property.
	 */
	usedLength(property: string, percentBasis = Number.NaN): number {
		if (property.startsWith('--')) return Number.NaN;
		let body: RecordBody | undefined;
		let off: number | undefined;
		const id = this.#props.id(property);
		if (id === undefined || this.#props.initialOffset(id) < 0) return Number.NaN;
		const p = id;
		for (const b of this.#chain) {
			off = b.offset(p);
			if (off !== undefined) {
				body = b;
				break;
			}
			if (!this.#props.inherited[p]) break;
		}
		if (body === undefined && !this.#inherit && this.#props.inherited[p]) return Number.NaN;
		const x = this.#props.exports;
		const size = body?.view.byteLength ?? 0;
		const at = x.inbuf(8 + size);
		if (at === 0) throw new InputSizeError(8 + size);
		let frame: number;
		if (body !== undefined) {
			frame = at + 8;
			body.copyTo(x.memory.buffer, frame);
		} else {
			// Taken after inbuf, which can move the regions.
			frame = x.values();
			off = this.#props.initialOffset(p);
		}
		new DataView(x.memory.buffer).setFloat64(at, percentBasis, true);
		const r = x.usedLength(frame, off!, p);
		if (r < 0) throw new ResourceError(`resolve ${property}`);
		return new DataView(x.memory.buffer).getFloat64(at, true);
	}
}
