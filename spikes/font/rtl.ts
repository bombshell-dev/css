/* oxlint-disable bombshell-dev/max-params -- these run per syllable or per glyph, where an options object would cost. */
/**
 * Arabic, Hebrew, Syriac and Thaana: the parts of shaping they need that others don't. Loaded when a font has one of them.
 */
import {
	addShapers,
	F_PROPS,
	F_SEE_ZWJ,
	GLYPH,
	mirror,
	RECORD,
	RIGHT_TO_LEFT,
	SCRIPTS,
	type Char,
	type Plan,
	type ScriptFont,
	type ScriptShaper,
	type Shaped,
	classOf,
} from './shape.ts';
import { JOINING, MIRRORED } from './tables.ts';
import { CLASS_SHIFT, compose, decompose, IGNORABLE, memo } from './unicode.ts';

/** The numbers in a packed table: a digit from ( to [ ends one, and those from ] to ~ come before it, the lowest first. */
function* numbers(packed: string): Generator<number> {
	let n = 0;
	let unit = 1;
	for (let i = 0; i < packed.length; i++) {
		const digit = packed.charCodeAt(i);
		if (digit >= 93) {
			n += (digit - 93) * unit;
			unit *= 34;
			continue;
		}
		yield n + (digit - 40) * unit;
		n = 0;
		unit = 1;
	}
}

/** Unpacks runs of characters with the same value into a lookup. Characters in none of them get `none`. */
export function table(packed: string, none: number): (c: number) => number {
	/** First, last and value of each run. */
	const runs = [...numbers(packed)];
	let at = 0;
	for (let i = 0; i < runs.length; i += 3) {
		runs[i] = at += runs[i]!;
		runs[i + 1] = at += runs[i + 1]!;
		at++;
	}
	return memo((c) => {
		let low = 0;
		let high = runs.length / 3;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (runs[middle * 3 + 1]! < c) low = middle + 1;
			else high = middle;
		}
		return runs[low * 3]! <= c ? runs[low * 3 + 2]! : none;
	});
}

const pairs = [...numbers(MIRRORED)];
for (let i = 0, at = 0; i < pairs.length; i += 3) {
	at += pairs[i]!;
	for (let n = pairs[i + 2]!; ; n--, at += 2) {
		mirror(at, at + pairs[i + 1]!);
		if (n === 0) break;
	}
}

/**
 * Gives the characters from start to end, and any that share a cluster with the first or last, the lowest cluster. `rest` is
 * what follows chars, if they aren't all yet: it is searched from `at` on.
 */
export function mergeChars(
	chars: readonly Char[],
	start: number,
	end: number,
	rest?: readonly Char[],
	at = 0,
): void {
	if (end - start < 2) return;
	const cluster = Math.min(...chars.slice(start, end).map((c) => c.cluster));
	const last = chars[end - 1]!.cluster;
	if (last === cluster) rest = undefined;
	else while (chars[end]?.cluster === last) end++;
	if (chars[start]!.cluster !== cluster)
		while (chars[start - 1]?.cluster === chars[start]!.cluster) start--;
	for (let i = start; i < end; i++) chars[i]!.cluster = cluster;
	if (rest && end === chars.length)
		for (; rest[at]?.cluster === last; at++) rest[at]!.cluster = cluster;
}

// ---- Joining ----

const listed = table(JOINING, -1);
const isTransparent = /[\p{Mn}\p{Me}\p{Cf}]/u;
const TRANSPARENT = 6;
const joining = memo((c) => {
	const how = listed(c);
	return how < 0 ? (isTransparent.test(String.fromCodePoint(c)) ? TRANSPARENT : 0) : how;
});

export const FORMS = ['isol', 'fina', 'fin2', 'fin3', 'medi', 'med2', 'init'];
const ISOL = 1;
const FINA = 2;
const FIN2 = 3;
const FIN3 = 4;
const MEDI = 5;
const MED2 = 6;
const INIT = 7;

/**
 * What a letter does, by the state the ones before it left (a digit of each string) and how it joins (a column of
 * JOINING's first six). NEXT is the state after it. The letter before takes a new form when this one joins it: BEFORE has
 * that by state. FORM has the letter's own, by state and column.
 */
const STATES: readonly (readonly [before: number, form: readonly number[], next: string])[] = [
	[0, [0, ISOL, ISOL, ISOL, ISOL, ISOL], '021216'],
	[0, [0, ISOL, ISOL, ISOL, FIN2, ISOL], '021256'],
	[INIT, [0, ISOL, FINA, FINA, FINA, FINA], '021346'],
	[MEDI, [0, ISOL, FINA, FINA, FINA, FINA], '021346'],
	[MED2, [0, ISOL, ISOL, ISOL, FIN2, ISOL], '021256'],
	[ISOL, [0, ISOL, ISOL, ISOL, FIN2, ISOL], '021256'],
	[0, [0, ISOL, ISOL, ISOL, FIN3, ISOL], '021256'],
];

/** Turns on the feature for the form each letter takes from its neighbors. */
export function join(chars: readonly Char[], { bits, script }: Plan): void {
	const forms = new Uint8Array(chars.length);
	let state = 0;
	let last = -1;
	chars.forEach(({ code }, i) => {
		const how = joining(code);
		if (how === TRANSPARENT) return;
		const [before, form, next] = STATES[state]!;
		if (before !== 0 && how > 1 && last >= 0) forms[last] = before;
		forms[i] = form[how]!;
		last = i;
		state = +next[how]!;
	});
	chars.forEach((c, i) => {
		// Mongolian's variation selectors go along with the letter.
		if (script === 'Mong' && i > 0 && ((c.code >= 0x180b && c.code <= 0x180d) || c.code === 0x180f))
			forms[i] = forms[i - 1]!;
		if (forms[i] !== 0) c.mask |= bits.get(FORMS[forms[i]! - 1]!) ?? 0;
	});
}

// ---- Arabic and Syriac ----

/** Marks that go before others of the same class: UTR 53's modifier combining marks. */
const MODIFIERS = new Set([
	0x654, 0x655, 0x658, 0x6dc, 0x6e3, 0x6e7, 0x6e8, 0x8ca, 0x8cb, 0x8cd, 0x8ce, 0x8cf, 0x8d3, 0x8f3,
]);

function sortArabicMarks(chars: Char[], start: number, end: number): void {
	let i = start;
	for (const [from, to] of [
		[220, 25],
		[230, 26],
	] as const) {
		while (i < end && classOf(chars[i]!) < from) i++;
		let j = i;
		while (j < end && classOf(chars[j]!) === from && MODIFIERS.has(chars[j]!.code)) j++;
		if (i === j) continue;
		mergeChars(chars, start, j);
		const moved = chars.splice(i, j - i);
		// They have to stay in order of their classes.
		for (const c of moved) c.props = (c.props & ~(0xff << CLASS_SHIFT)) | (to << CLASS_SHIFT);
		chars.splice(start, 0, ...moved);
		start += moved.length;
		i = j;
	}
}

// Bits of CHAR: a tile of a mark that stretches over a word, and what such a word is made of.
const FIXED = 1 << 26;
const REPEATING = 1 << 27;
const WORD = 1 << 28;
const isWord = /[\p{Cn}\p{Co}\p{Lm}\p{Lo}\p{M}\p{N}\p{Sc}\p{Sk}\p{Sm}\p{So}]/u;

const P_MULTIPLIED = 0x40;
/** No mark stretches into more glyphs than this. */
const MOST_TILES = 256;

/** Repeats the tiles of stretching marks until they cover the word after them. */
function stretch({ glyphs }: Shaped, props: readonly number[], font: ScriptFont): Shaped {
	const tile = (i: number) => props[i]! & (FIXED | REPEATING);
	const out: number[][] = [];
	for (let i = props.length; i > 0;) {
		if (!tile(i - 1)) {
			i--;
			out.push(glyphs.slice(i * GLYPH, (i + 1) * GLYPH));
			continue;
		}
		const end = i;
		let fixed = 0;
		let repeating = 0;
		let count = 0;
		while (i > 0 && tile(i - 1)) {
			i--;
			const width = font.advance(glyphs[i * GLYPH]!);
			if (props[i]! & REPEATING) {
				repeating += width;
				count++;
			} else fixed += width;
		}
		let left = -fixed;
		for (let k = i - 1; k >= 0 && !tile(k) && props[k]! & (WORD | IGNORABLE); k--)
			left += glyphs[k * GLYPH + 2]!;
		let copies = left > repeating && repeating > 0 ? Math.trunc(left / repeating) - 1 : 0;
		// One more, with all of them overlapping a little, is better than a gap.
		let overlap = 0;
		if (left > repeating * (copies + 1) && count > 0) {
			copies++;
			const excess = (copies + 1) * repeating - left;
			if (excess > 0) {
				overlap = Math.trunc(excess / (copies * count));
				left = 0;
			}
		}
		copies = Math.min(
			copies,
			count > 0 ? Math.max(0, Math.trunc((MOST_TILES - (end - i)) / count)) : 0,
		);
		let x = Math.trunc(left / 2);
		for (let k = end - 1; k >= i; k--) {
			const [glyph = 0, cluster = 0, , , y = 0] = glyphs.slice(k * GLYPH, (k + 1) * GLYPH);
			for (let n = props[k]! & REPEATING ? copies : 0, first = true; n >= 0; n--, first = false) {
				x -= font.advance(glyph) - (first ? 0 : overlap);
				out.push([glyph, cluster, 0, x, y]);
			}
		}
	}
	const all = out.reverse().flat();
	let advance = 0;
	for (let i = 0; i < all.length; i += GLYPH) advance += all[i + 2]!;
	return { advance, glyphs: all };
}

const arabic: ScriptShaper = {
	features: (script) => [
		// A ZWJ keeps letters from joining into a ligature here as a ZWNJ does.
		[
			F_SEE_ZWJ,
			`ccmp locl | ~${FORMS.join(' | ~')} | rlig ${script === 'Arab' ? '| ' : ''}calt | liga clig mset`,
		],
	],
	sortMarks: sortArabicMarks,
	mask: join,
};

/** For fonts with marks that stretch over the letters after them. */
const stretching: ScriptShaper = {
	...arabic,
	features: (script) => [[0, 'stch !1'], ...arabic.features!(script)],
	mask(chars, plan) {
		join(chars, plan);
		for (const c of chars) if (isWord.test(String.fromCodePoint(c.code))) c.props |= WORD;
	},
	/** Notes which glyphs are the tiles that `stch` took a mark apart into. */
	pause(_id, at, n, font) {
		const words = font.words();
		for (let r = at; r < at + n * RECORD; r += RECORD) {
			const props = words[r + F_PROPS]!;
			// Every other one repeats.
			if (props & P_MULTIPLIED) words[r + F_PROPS + 1]! |= (props >> 16) & 1 ? REPEATING : FIXED;
		}
		return n;
	},
	finish: (shaped, props, font) =>
		props.some((p) => p & (FIXED | REPEATING)) ? stretch(shaped, props, font) : shaped,
};

// ---- Hebrew ----

/** Letters with points that Unicode has whole but doesn't compose, by what they come apart into. */
const pointed = new Map<string, number>();
for (let c = 0xfb1d; c <= 0xfb4e; c++) pointed.set(String.fromCharCode(c).normalize('NFD'), c);

const hebrew: ScriptShaper = {
	gpos: 'hebr',
	/** Shin with a dot and a dagesh comes apart one point at a time, and what is left of it doesn't compose. */
	decompose: (c) => (c === 0xfb2c || c === 0xfb2d ? [0xfb49, c - 0xfb2c + 0x5c1] : decompose(c)),
	/** A meteg goes before a hiriq or sheva that follows a patah or qamats. */
	sortMarks(chars, start, end) {
		for (let i = start + 2; i < end; i++) {
			const [a, b, c] = [chars[i - 2]!, chars[i - 1]!, chars[i]!];
			if (!(isOneOf(a, 20, 21) && isOneOf(b, 22, 23) && isOneOf(c, 25, 220))) continue;
			mergeChars(chars, i - 1, i + 1);
			chars[i - 1] = c;
			chars[i] = b;
			break;
		}
	},
	/** A font that can't place points may still have the letters with them. */
	compose: (a, b, { marks }) =>
		compose(a, b) || (marks ? 0 : (pointed.get(String.fromCodePoint(a, b).normalize('NFD')) ?? 0)),
};

const isOneOf = (c: Char, a: number, b: number) => classOf(c) === a || classOf(c) === b;

for (const script of ['Arab', 'Hebr', 'Syrc', 'Thaa']) {
	SCRIPTS.push(script);
	RIGHT_TO_LEFT.set(script, true);
}
addShapers((script, tag, has) => {
	if (script === 'Hebr') return hebrew;
	if (script !== 'Arab' && (script !== 'Syrc' || tag === 'DFLT')) return undefined;
	return has('stch') ? stretching : arabic;
});
