/* oxlint-disable bombshell-dev/max-params -- these run per syllable or per glyph, where an options object would cost. */
/**
 * What older fonts leave to the shaper: a kern table in place of GPOS kerning, and marks that nothing says where to put.
 * Loaded when a font may need it. It works on a run whose glyphs have their places, and follows HarfBuzz.
 */
import {
	F_ADVANCE,
	F_CHAR,
	F_PROPS,
	RECORD,
	setFallback,
	T_KERN,
	type Plan,
	type ScriptFont,
} from './shape.ts';
import { CLASS_SHIFT, IGNORABLE, MARK, NONSPACING } from './unicode.ts';

const F_DX = F_ADVANCE + 1;
const F_DY = F_ADVANCE + 2;

// Bits of PROPS; engine/buffer.zena has them all.
const IS_MARK = 8;
const SUBSTITUTED = 0x10;
const LIGATURE = 4;
/** In the third byte. */
const LIG_BASE = 0x10;

setFallback((at, n, font, plan) => {
	if (plan.kern) kern(at, n, font, plan);
	if (plan.placeMarks) {
		for (let start = 0, end = 0; start < n; start = end) {
			do end++;
			while (end < n && isPassed(font.words(), at + end * RECORD));
			if (end - start > 1) placeMarks(at + start * RECORD, end - start, font, plan);
		}
	}
});

// ---- Kerning ----

/** How far apart a pair goes by the font's kern table, of which Windows and so web fonts only use the ordered lists of pairs. */
function kerning(bytes: DataView, table: number, a: number, b: number): number {
	const pair = a * 65536 + b;
	let sum = 0;
	let t = table + 4;
	for (let i = bytes.getUint16(table + 2); i > 0; i--) {
		const count = bytes.getUint16(t + 6);
		// Its format, and whether it is for horizontal text and isn't a minimum or for the other direction.
		if ((bytes.getUint16(t + 4) & 0xff07) === 1) {
			let low = 0;
			let high = count;
			while (low < high) {
				const middle = (low + high) >> 1;
				if (bytes.getUint32(t + 14 + middle * 6) < pair) low = middle + 1;
				else high = middle;
			}
			const found = t + 14 + low * 6;
			if (low < count && bytes.getUint32(found) === pair) sum += bytes.getInt16(found + 4);
		}
		t += bytes.getUint16(t + 2);
	}
	return sum;
}

function kern(at: number, n: number, font: ScriptFont, { leftward, bits }: Plan): void {
	const words = font.words();
	const bytes = new DataView(words.buffer);
	const table = font.table(T_KERN);
	const on = bits.get('kern')!;
	/** From left to right. */
	const record = (i: number) => at + (leftward ? n - 1 - i : i) * RECORD;
	const isSkipped = (r: number) => (words[r + F_PROPS]! & IS_MARK) !== 0 || isHidden(words, r);
	for (let i = 0; i < n;) {
		const a = record(i);
		let j = i + 1;
		while (j < n && isSkipped(record(j))) j++;
		if (j < n && words[a + 1]! & on && words[record(j) + 1]! & on) {
			const b = record(j);
			const by = kerning(bytes, table, words[a]!, words[b]!);
			const half = by >> 1;
			words[a + F_ADVANCE]! += half;
			words[b + F_ADVANCE]! += by - half;
			words[b + F_DX]! += by - half;
			// Marks in between stay on their letter.
			for (let k = i + 1; k < j; k++) words[record(k) + F_DX]! += leftward ? by - half : -half;
		}
		i = j;
	}
}

// ---- Marks ----

const isHidden = (words: Int32Array, r: number) =>
	(words[r + F_CHAR]! & IGNORABLE) !== 0 && (words[r + F_PROPS]! & SUBSTITUTED) === 0;
const isPassed = (words: Int32Array, r: number) =>
	(words[r + F_CHAR]! & MARK) !== 0 || isHidden(words, r);

/** Where on a letter marks go, by Unicode's numbers for it. */
const ATTACHED_ABOVE = 214;
const BELOW = 220;
const BELOW_RIGHT = 222;
const ABOVE_LEFT = 228;
const ABOVE = 230;
const ABOVE_RIGHT = 232;
const DOUBLE_BELOW = 233;
const DOUBLE_ABOVE = 234;
/** The same for marks whose classes, as unicode.ts numbers them, only say what script they are from. */
const PLACES = new Map([
	...[15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 30, 33, 118, 129, 131].map(
		(c) => [c, BELOW] as const,
	),
	...[26, 27, 28, 29, 31, 32, 34, 35, 36, 122, 132].map((c) => [c, ABOVE] as const),
	[13, ATTACHED_ABOVE],
	[10, ABOVE_RIGHT],
	[11, ABOVE_LEFT],
	[14, ABOVE_LEFT],
	[3, BELOW_RIGHT],
	[107, ABOVE_RIGHT],
]);
const LEFT_ALIGNED = [200, 218, ABOVE_LEFT];
const RIGHT_ALIGNED = [216, BELOW_RIGHT, ABOVE_RIGHT];
const GOES_BELOW = [200, 202, 218, BELOW, BELOW_RIGHT, DOUBLE_BELOW];
const GOES_ABOVE = [ATTACHED_ABOVE, 216, ABOVE_LEFT, ABOVE, ABOVE_RIGHT, DOUBLE_ABOVE];
/** These touch the letter. */
const ATTACHED = [200, 202, ATTACHED_ABOVE, 216];

interface Box {
	left: number;
	width: number;
	top: number;
	/** From the top, so negative. */
	height: number;
}

/** Puts marks above, below and through the letter they follow, by the outlines of both. The records start at `at`. */
function placeMarks(at: number, n: number, font: ScriptFont, { leftward }: Plan): void {
	let words = font.words();
	/** The sides of a glyph. Finding them may move the engine's memory. */
	const measure = (g: number): Box => {
		const [left, width, top, height] = [0, 1, 2, 3].map((side) => font.extent(g, side)) as [
			number,
			number,
			number,
			number,
		];
		words = font.words();
		return { left, width, top, height };
	};
	if (words[at + F_CHAR]! & MARK) return;
	const gap = Math.trunc(font.unitsPerEm / 16);
	const place = (r: number) => {
		const c = (words[r + F_CHAR]! >> CLASS_SHIFT) & 0xff;
		return words[r + F_CHAR]! & NONSPACING ? (PLACES.get(c) ?? c) : c;
	};
	const lig = (words[at + F_PROPS]! >> 16) & 0xff;
	const parts = words[at + F_PROPS]! & LIGATURE && lig & LIG_BASE ? lig & 15 : 1;
	const whole = {
		...measure(words[at]!),
		left: 0,
		width: font.advance(words[at]!),
	};
	whole.top += words[at + F_DY]!;
	let pen = leftward ? 0 : -words[at + F_ADVANCE]!;
	let part = -1;
	let last = -1;
	let component = whole;
	let box = { ...whole };
	for (let r = at + RECORD; r < at + n * RECORD; r += RECORD) {
		const where = place(r);
		if (where === 0) {
			pen += leftward ? words[r + F_ADVANCE]! : -words[r + F_ADVANCE]!;
			continue;
		}
		if (parts > 1) {
			const own = (words[r + F_PROPS]! >> 16) & 0xff;
			let on = (own & LIG_BASE ? 0 : own & 15) - 1;
			if (lig >> 5 === 0 || lig >> 5 !== own >> 5 || on >= parts) on = parts - 1;
			if (part !== on) {
				part = on;
				last = -1;
				component = {
					...whole,
					left: Math.trunc(((leftward ? parts - 1 - on : on) * whole.width) / parts),
					width: Math.trunc(whole.width / parts),
				};
			}
		}
		if (last !== where) {
			last = where;
			box = { ...component };
		}
		const { left, width, top, height } = measure(words[r]!);
		let x = box.left + Math.trunc((box.width - width) / 2);
		if (where === DOUBLE_BELOW || where === DOUBLE_ABOVE) {
			x = box.left + (leftward ? 0 : box.width) - Math.trunc(width / 2);
		} else if (LEFT_ALIGNED.includes(where)) x = box.left;
		else if (RIGHT_ALIGNED.includes(where)) x = box.left + box.width - width;
		let y = 0;
		const space = ATTACHED.includes(where) ? 0 : gap;
		if (GOES_BELOW.includes(where)) {
			box.height -= space;
			y = box.top + box.height - top;
			// They only move down.
			if (y > 0) {
				box.height -= y;
				y = 0;
			}
			box.height += height;
		} else if (GOES_ABOVE.includes(where)) {
			box.top += space;
			box.height -= space;
			y = box.top - top - height;
			// Over a low letter they move down only half as far.
			if (y <= 0) {
				const up = -Math.trunc(y / 2);
				box.top += up;
				box.height -= up;
				y += up;
			}
			box.top -= height;
			box.height += height;
		}
		words[r + F_DX] = x - left + pen;
		words[r + F_DY] = y;
		words[r + F_ADVANCE] = 0;
	}
}
