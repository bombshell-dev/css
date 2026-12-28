/**
 * What the shaper needs to know about characters, asked of the JavaScript engine's own Unicode data so that none of it
 * ships here.
 */

// The low byte is engine/buffer.zena's CHAR flags.
export const MARK = 1;
export const NONSPACING = 2;
export const IGNORABLE = 4;
export const ZWJ = 8;
export const ZWNJ = 16;
export const HIDDEN = 32;
export const DIGIT = 64;
/** Continues the grapheme before it. */
export const EXTENDS = 128;
// Then the combining class in the second byte, and the kind of space in the third.
export const CLASS_SHIFT = 8;
export const SPACE_SHIFT = 16;

const char = String.fromCodePoint;

/** Remembers what f says about the characters seen lately. */
export function memo<T>(f: (c: number) => T): (c: number) => T {
	const known = new Map<number, T>();
	return (c) => {
		let value = known.get(c);
		if (value === undefined) {
			// Text decides what goes in here, so it has to have an end.
			if (known.size > 9999) known.clear();
			known.set(c, (value = f(c)));
		}
		return value;
	};
}

/**
 * A mark of each combining class, in the canonical order. JavaScript doesn't expose the classes, but it does sort marks by
 * them when it normalizes. The numbers are HarfBuzz's, which put Hebrew, Arabic and some other marks in an order that suits
 * fonts better.
 */
const CLASSES: readonly number[] = [
	1, 0x334, 6, 0x16ff0, 7, 0x93c, 8, 0x3099, 9, 0x94d, 22, 0x5b0, 15, 0x5b1, 16, 0x5b2, 17, 0x5b3,
	23, 0x5b4, 18, 0x5b5, 19, 0x5b6, 20, 0x5b7, 21, 0x5b8, 14, 0x5b9, 24, 0x5bb, 12, 0x5bc, 25, 0x5bd,
	13, 0x5bf, 10, 0x5c1, 11, 0x5c2, 26, 0xfb1e, 28, 0x64b, 29, 0x64c, 30, 0x64d, 31, 0x64e, 32,
	0x64f, 33, 0x650, 27, 0x651, 34, 0x652, 35, 0x670, 36, 0x711, 4, 0xc55, 5, 0xc56, 3, 0xe38, 107,
	0xe48, 118, 0xeb8, 122, 0xec8, 129, 0xf71, 132, 0xf72, 131, 0xf74, 202, 0x321, 214, 0x1dce, 216,
	0x31b, 218, 0x302a, 220, 0x316, 222, 0x59a, 224, 0x302e, 226, 0x1d16d, 228, 0x5ae, 230, 0x300,
	232, 0x315, 233, 0x35c, 234, 0x35d, 240, 0x345,
];

function sortsBefore(a: string, b: string): boolean {
	return (b + a).normalize('NFD') === a + b;
}

/** A mark's combining class. */
export function combiningClass(c: number): number {
	// Sakot and padma go after everything else, tsa-phru before any vowel.
	if (c === 0x1a60 || c === 0xfc6) return 254;
	if (c === 0xf39) return 127;
	// Some of these come apart, so they don't sort.
	if (c >= 0x340 && c <= 0x344) return 230;
	const mark = char(c);
	for (let i = 0; i < CLASSES.length; i += 2) {
		if (c === CLASSES[i + 1]) return CLASSES[i]!;
		if (sortsBefore(mark, char(CLASSES[i + 1]!))) {
			// The first class it sorts before is the one after its own.
			return CLASSES[i - 2] ?? 0;
		}
	}
	return sortsBefore(char(0x334), mark) ? 240 : 0;
}

const isMark = /\p{M}/u;
const isNonspacing = /\p{Mn}/u;
const isDigit = /\p{Nd}/u;
// oxlint-disable no-misleading-character-class -- these are ranges of code points, not text.
// Default_Ignorable_Code_Point, less the ones that have to show or shape as letters.
const isIgnorable =
	/[\xad\u034f\u061c\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\ufff0-\ufff8\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/u;
const isPlainExtender = /[\uff9e\uff9f\u{e0020}-\u{e007f}\u{1f3fb}-\u{1f3ff}]/u;

/** Everything about c that the shaper uses, packed as above. */
export function properties(c: number): number {
	const s = char(c);
	let p = 0;
	if (isDigit.test(s)) p |= DIGIT;
	if (isPlainExtender.test(s)) p |= EXTENDS;
	if (isMark.test(s)) {
		p |= MARK | EXTENDS | (combiningClass(c) << CLASS_SHIFT);
		if (isNonspacing.test(s)) p |= NONSPACING;
	}
	if (isIgnorable.test(s)) {
		p |= IGNORABLE;
		if (c === 0x200c) p |= ZWNJ;
		else if (c === 0x200d) p |= ZWJ | EXTENDS;
		else if (
			c === 0x34f ||
			(c >= 0x180b && c <= 0x180f && c !== 0x180e) ||
			(c >= 0xe0020 && c <= 0xe007f)
		)
			p |= HIDDEN;
	}
	return p;
}

const parts = memo((c): readonly [number, number] | null => {
	const s = char(c);
	const parts = [...s.normalize('NFD')];
	if (parts.length === 1) return parts[0] === s ? null : [parts[0]!.codePointAt(0)!, 0];
	const last = parts.pop()!;
	// Hangul syllables come apart into two jamo and then a third, which this does too.
	const rest = [...parts.join('').normalize('NFC')];
	return rest.length === 1 ? [rest[0]!.codePointAt(0)!, last.codePointAt(0)!] : null;
});

/** Undoes the last step of c's canonical composition: [what it was made from, the mark added], or undefined. */
export const decompose = (c: number) => parts(c) ?? undefined;

const composed = memo((pair) => {
	const a = pair % 0x200000;
	const b = Math.floor(pair / 0x200000);
	const c = (char(a) + char(b)).normalize('NFC').codePointAt(0)!;
	const parts = c === a ? undefined : decompose(c);
	return parts?.[0] === a && parts[1] === b ? c : 0;
});

/** The character that comes apart into just a and b, or 0. */
export const compose = (a: number, b: number) => composed(b * 0x200000 + a);
