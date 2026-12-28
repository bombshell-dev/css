/* oxlint-disable bombshell-dev/max-params -- measure() is (text, size) with options after. */
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import {
	check,
	EngineError,
	GLYPH,
	Shaper,
	untag,
	type Engine,
	type Shaped,
	type ShapeOptions,
} from './shape.ts';

export { GLYPH } from './shape.ts';
export type { Direction, Features, Shaped, ShapeOptions } from './shape.ts';

interface Exports extends Engine {
	inbuf(n: number): number;
	open(): number;
	streamAt(): number;
	streamLen(): number;
	load(n: number): number;
	metric(i: number): number;
	axes(): number;
	axis(i: number, field: number): number;
	setAxis(i: number, value: number): void;
	vary(): number;
	draw(n: number, size: number, rgb: number): number;
	bitmapWidth(): number;
	bitmapHeight(): number;
	bitmapLeft(): number;
	bitmapTop(): number;
}

/** Why a font was refused or a call failed. The codes are engine/mem.zena's statuses, in order from 1. */
const ERRORS = [
	['MEMORY', 'not enough memory'],
	['NOT_WOFF2', 'not a WOFF2 file'],
	['COLLECTION', 'font collections are not supported'],
	['CFF', 'CFF outlines are not supported; the font needs TrueType (glyf) outlines'],
	[
		'PLAIN_GLYF',
		"the font's glyf table is not transformed; re-encode it with a standard WOFF2 encoder",
	],
	['MISSING_TABLE', 'the font has no usable cmap, glyf, head, hhea or hmtx table'],
	['CORRUPT', 'the font is damaged'],
	['UNSUPPORTED', 'a glyph uses a feature that is not supported'],
] as const;

export type FontErrorCode = (typeof ERRORS)[number][0];

export class FontError extends Error {
	readonly code: FontErrorCode;
	constructor(status: number) {
		const [code, message] = ERRORS[status - 1]!;
		super(message);
		this.name = 'FontError';
		this.code = code;
	}
}

export interface FontMetrics {
	unitsPerEm: number;
	/** Distances from the baseline in font units; descent is negative. */
	ascent: number;
	descent: number;
	lineGap: number;
	/** 0 when the font doesn't say. */
	capHeight: number;
	xHeight: number;
	glyphs: number;
}

/** Something a variable font can change, like its weight. */
export interface Axis {
	tag: string;
	min: number;
	default: number;
	max: number;
}

export interface Cluster {
	/** Where the grapheme cluster starts in the text, as a UTF-16 index. */
	index: number;
	/**
	 * The pen's position before it, in pixels from the start of the line. Inside a ligature it is an estimate: the
	 * ligature's width split in proportion to what its letters take on their own.
	 */
	x: number;
	/** The font has no glyph for part of it, so it draws as the font's missing-glyph box. */
	missing: boolean;
}

export interface Line {
	/** The line's width in pixels, fractional. */
	advance: number;
	clusters: Cluster[];
}

export interface LineBitmap extends Line {
	width: number;
	height: number;
	/** The bitmap's top left from the start of the line on the baseline, y down. Ink can start left of 0. */
	left: number;
	top: number;
	/** Straight-alpha RGBA, as `Term.addAsset()` takes. */
	pixels: Uint8Array;
}

const module = new WebAssembly.Module(readFileSync(new URL('./font.wasm', import.meta.url)));
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export class Font {
	readonly metrics: FontMetrics;
	/** Empty when the font isn't variable. */
	readonly axes: readonly Axis[];
	readonly #x: Exports;
	readonly #shaper: Shaper;

	/** Loads a WOFF2 file, with whatever its scripts need. Rejects with a FontError when it can't be used. */
	static async load(woff2: Uint8Array): Promise<Font> {
		const font = new Font(woff2);
		await guard(() => font.#shaper.prepare());
		return font;
	}

	/** Loads a WOFF2 file right away. Text in scripts like Arabic and Devanagari only comes out right with load(). */
	constructor(woff2: Uint8Array) {
		const x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
		this.#x = x;
		const size = guard(() => {
			const file = check(x.inbuf(woff2.length));
			new Uint8Array(x.memory.buffer).set(woff2, file);
			return check(x.open());
		});
		const stream = woff2.subarray(x.streamAt(), x.streamAt() + x.streamLen());
		let tables: Uint8Array;
		try {
			tables = brotliDecompressSync(stream, { maxOutputLength: Math.max(size, 1) });
		} catch {
			throw new FontError(7);
		}
		if (tables.length !== size) throw new FontError(7);
		guard(() => {
			const at = check(x.inbuf(size));
			new Uint8Array(x.memory.buffer).set(tables, at);
			check(x.load(size));
		});
		const [unitsPerEm, ascent, descent, lineGap, capHeight, xHeight, glyphs] = [
			0, 1, 2, 3, 4, 5, 6,
		].map((i) => x.metric(i)) as [number, number, number, number, number, number, number];
		this.axes = Array.from({ length: x.axes() }, (_, i) => ({
			tag: untag(x.axis(i, 0)),
			min: x.axis(i, 1),
			default: x.axis(i, 2),
			max: x.axis(i, 3),
		}));
		this.#shaper = new Shaper(x, unitsPerEm);
		this.metrics = { unitsPerEm, ascent, descent, lineGap, capHeight, xHeight, glyphs };
	}

	/** Moves a variable font along its axes, by tag: `{ wght: 700 }`. The ones left out go to their defaults. */
	vary(settings: Readonly<Record<string, number>>): void {
		this.axes.forEach((axis, i) => this.#x.setAxis(i, settings[axis.tag] ?? axis.default));
		guard(() => check(this.#x.vary()));
		this.#shaper.reset();
	}

	/** Shapes one line of text: which glyphs it takes and where they go, in font units. */
	shape(text: string, options?: ShapeOptions): Shaped {
		return guard(() => this.#shaper.shape(text, options));
	}

	/** Lays out one line at `size` pixels per em without drawing it. */
	measure(text: string, size: number, options?: ShapeOptions): Line {
		return guard(() => this.#line(text, this.#shaper.shape(text, options), size));
	}

	/** Lays out one line at `size` pixels per em and draws it in `color` (0xRRGGBB). */
	draw(
		text: string,
		{ size, color, ...options }: { size: number; color: number } & ShapeOptions,
	): LineBitmap {
		const x = this.#x;
		return guard(() => {
			const shaped = this.#shaper.shape(text, options);
			const n = shaped.glyphs.length / GLYPH;
			const at = check(x.scratch(n * 12)) >> 2;
			const words = new Int32Array(x.memory.buffer);
			let pen = 0;
			for (let i = 0; i < n; i++) {
				const g = i * GLYPH;
				words[at + i * 3] = shaped.glyphs[g]!;
				words[at + i * 3 + 1] = pen + shaped.glyphs[g + 3]!;
				words[at + i * 3 + 2] = shaped.glyphs[g + 4]!;
				pen += shaped.glyphs[g + 2]!;
			}
			const pixels = check(x.draw(n, size, color));
			const width = x.bitmapWidth();
			const height = x.bitmapHeight();
			return {
				...this.#line(text, shaped, size),
				width,
				height,
				left: x.bitmapLeft(),
				top: x.bitmapTop(),
				pixels: new Uint8Array(x.memory.buffer, pixels, width * height * 4).slice(),
			};
		});
	}

	#line(text: string, { advance, glyphs }: Shaped, size: number): Line {
		const scale = size / this.metrics.unitsPerEm;
		/** Where each cluster's glyphs start and end, by the text index it is for. */
		const spans = new Map<number, { x: number; end: number; missing: boolean }>();
		let pen = 0;
		for (let i = 0; i < glyphs.length; i += GLYPH) {
			const index = glyphs[i + 1]!;
			const missing = glyphs[i] === 0;
			const span = spans.get(index);
			const start = pen;
			pen += glyphs[i + 2]!;
			if (span) {
				span.end = pen;
				span.missing ||= missing;
			} else spans.set(index, { x: start, end: pen, missing });
		}
		const clusters: Cluster[] = [];
		const stops = Array.from(graphemes.segment(text), (s) => s.index);
		for (let i = 0; i < stops.length;) {
			const span = spans.get(stops[i]!) ?? { x: pen, end: pen, missing: false };
			let end = i + 1;
			while (end < stops.length && !spans.has(stops[end]!)) end++;
			const sizes = stops.slice(i, end).map((from, k) => {
				const to = stops[i + k + 1] ?? text.length;
				return this.#shaper.width(text.slice(from, to));
			});
			const whole = sizes.reduce((a, b) => a + b, 0);
			let before = 0;
			for (let k = i; k < end; k++) {
				const x = span.x + (whole === 0 ? 0 : Math.round(((span.end - span.x) * before) / whole));
				clusters.push({ index: stops[k]!, x: x * scale, missing: span.missing });
				before += sizes[k - i]!;
			}
			i = end;
		}
		return { advance: advance * scale, clusters };
	}
}

/** Runs the engine, turning its failures into FontErrors. A read past the end of memory, by it or by a DataView here, means the font is damaged. */
function guard<T>(run: () => T): T {
	try {
		return run();
	} catch (e) {
		if (e instanceof EngineError) throw new FontError(e.status);
		if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) throw new FontError(7);
		throw e;
	}
}
