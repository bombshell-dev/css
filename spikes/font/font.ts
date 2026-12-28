import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

interface Exports {
	readonly memory: WebAssembly.Memory;
	inbuf(n: number): number;
	open(n: number): number;
	streamAt(): number;
	streamLen(): number;
	load(n: number): number;
	metric(i: number): number;
	textbuf(n: number): number;
	shape(n: number): number;
	advance(): number;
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
	readonly #x: Exports;

	/** Loads a WOFF2 file. Throws a FontError when it can't be used. */
	constructor(woff2: Uint8Array) {
		const x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
		this.#x = x;
		const file = check(x.inbuf(woff2.length));
		new Uint8Array(x.memory.buffer).set(woff2, file);
		const size = check(x.open(woff2.length));
		const stream = woff2.subarray(x.streamAt(), x.streamAt() + x.streamLen());
		let tables: Uint8Array;
		try {
			tables = brotliDecompressSync(stream, { maxOutputLength: Math.max(size, 1) });
		} catch {
			throw new FontError(7);
		}
		if (tables.length !== size) throw new FontError(7);
		const at = check(x.inbuf(size));
		new Uint8Array(x.memory.buffer).set(tables, at);
		check(x.load(size));
		const [unitsPerEm, ascent, descent, lineGap, capHeight, xHeight, glyphs] = [
			0, 1, 2, 3, 4, 5, 6,
		].map((i) => x.metric(i)) as [number, number, number, number, number, number, number];
		this.metrics = { unitsPerEm, ascent, descent, lineGap, capHeight, xHeight, glyphs };
	}

	/** Lays out one line at `size` pixels per em without drawing it. */
	measure(text: string, size: number): Line {
		return this.#shape(text, size).line;
	}

	/** Lays out one line at `size` pixels per em and draws it in `color` (0xRRGGBB). */
	draw(text: string, { size, color }: { size: number; color: number }): LineBitmap {
		const x = this.#x;
		const { line, count } = this.#shape(text, size);
		const at = check(x.draw(count, size, color));
		const width = x.bitmapWidth();
		const height = x.bitmapHeight();
		return {
			...line,
			width,
			height,
			left: x.bitmapLeft(),
			top: x.bitmapTop(),
			pixels: new Uint8Array(x.memory.buffer, at, width * height * 4).slice(),
		};
	}

	#shape(text: string, size: number): { line: Line; count: number } {
		const x = this.#x;
		// Composed per cluster: there is no mark positioning, so "e" + U+0301 has to become the font's own "é".
		const codes: number[] = [];
		const starts: { index: number; first: number }[] = [];
		for (const { segment, index } of graphemes.segment(text)) {
			starts.push({ index, first: codes.length });
			for (const c of segment.normalize('NFC')) codes.push(c.codePointAt(0)!);
		}
		const count = codes.length;
		const at = check(x.textbuf(count));
		const run = new Int32Array(x.memory.buffer, at, count * 4);
		codes.forEach((c, i) => (run[i * 4] = c));
		check(x.shape(count));
		const scale = size / this.metrics.unitsPerEm;
		const clusters = starts.map(({ index, first }, i) => {
			let missing = false;
			const end = starts[i + 1]?.first ?? count;
			for (let k = first; k < end; k++) if (run[k * 4] === 0) missing = true;
			return { index, x: run[first * 4 + 1]! * scale, missing };
		});
		return { line: { advance: x.advance() * scale, clusters }, count };
	}
}

function check(result: number): number {
	if (result < 0) throw new FontError(-result);
	return result;
}
