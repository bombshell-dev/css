/* oxlint-disable bombshell-dev/max-params -- these run per syllable or per glyph, where an options object would cost. */
/**
 * Scripts written in syllables: the Indic ones, Khmer, Myanmar, those the Universal Shaping Engine (USE) covers, and also
 * Hangul, Thai and Lao. Loaded when a font has one of them. It follows HarfBuzz, whose sources explain why each rule is so.
 */
import { join, mergeChars, table } from './rtl.ts';
import {
	addShapers,
	F_CHAR,
	F_CLUSTER,
	F_IN_SYLLABLE,
	F_MASK,
	F_PROPS,
	F_SEE_JOINERS,
	F_SEE_ZWJ,
	PLAN_ZERO_EARLY,
	RECORD,
	RIGHT_TO_LEFT,
	SCRIPTS,
	type Char,
	type FeatureGroup,
	type Plan,
	type ScriptFont,
	type ScriptShaper,
} from './shape.ts';
import { INDIC_CATEGORIES, INDIC_NAMES, USE_CATEGORIES, USE_NAMES } from './syllable-tables.ts';
import { CLASS_SHIFT, compose, decompose, MARK, memo } from './unicode.ts';

const CIRCLE = 0x25cc;

// Once a run is on its way to the engine, CHAR has a character's category in place of its combining class, then its place
// in the syllable.
const PLACE_SHIFT = 21;
/** It continues a word. */
const WORD = 1 << 25;

// Bits of PROPS; engine/buffer.zena has them all.
const SUBSTITUTED = 0x10;
const LIGATED = 0x20;
const MULTIPLIED = 0x40;

/** The run while the engine is paused. */
class Run {
	readonly words: Int32Array;
	readonly at: number;
	n: number;
	readonly #font: ScriptFont;

	constructor(font: ScriptFont, at: number, n: number, room = 0) {
		if (room > 0) font.reserve(n + room);
		this.words = font.words();
		this.at = at;
		this.n = n;
		this.#font = font;
	}

	get(i: number, field = 0): number {
		return this.words[this.at + i * RECORD + field]!;
	}

	set(i: number, field: number, value: number): void {
		this.words[this.at + i * RECORD + field] = value;
	}

	category(i: number): number {
		return (this.get(i, F_CHAR) >> CLASS_SHIFT) & 0xff;
	}

	setCategory(i: number, category: number): void {
		this.set(i, F_CHAR, (this.get(i, F_CHAR) & ~(0xff << CLASS_SHIFT)) | (category << CLASS_SHIFT));
	}

	place(i: number): number {
		return (this.get(i, F_CHAR) >> PLACE_SHIFT) & 15;
	}

	setPlace(i: number, place: number): void {
		this.set(i, F_CHAR, (this.get(i, F_CHAR) & ~(15 << PLACE_SHIFT)) | (place << PLACE_SHIFT));
	}

	has(i: number, bits: number): boolean {
		return (this.get(i, F_PROPS) & bits) !== 0;
	}

	/** The glyph a ligature made, unless it has come apart again since. */
	isLigature(i: number): boolean {
		return (this.get(i, F_PROPS) & (LIGATED | MULTIPLIED)) === LIGATED;
	}

	/** Turns features on. */
	mask(i: number, bits: number): void {
		this.set(i, F_MASK, this.get(i, F_MASK) | bits);
	}

	/** Moves a record, and those between make way. */
	move(from: number, to: number): void {
		const a = this.at + from * RECORD;
		const b = this.at + to * RECORD;
		const moved = this.words.slice(a, a + RECORD);
		if (from < to) this.words.copyWithin(a, a + RECORD, b + RECORD);
		else this.words.copyWithin(b + RECORD, b, a);
		this.words.set(moved, b);
	}

	reverse(start: number, end: number): void {
		for (let i = start; i < end - 1; i++) this.move(end - 1, i);
	}

	/** Puts the records from start to end in order of their places. Returns where each one was, counting from start. */
	sort(start: number, end: number): number[] {
		const from: number[] = [];
		for (let i = start; i < end; i++) {
			let to = i;
			while (to > start && this.place(to - 1) > this.place(i)) to--;
			from.splice(to - start, 0, i - start);
			if (to < i) this.move(i, to);
		}
		return from;
	}

	/** Gives the records from start to end, and any that share a cluster with the first or last, the lowest cluster. */
	merge(start: number, end: number): void {
		if (end - start < 2) return;
		const cluster = (i: number) => this.get(i, F_CLUSTER);
		let lowest = cluster(start);
		for (let i = start + 1; i < end; i++) lowest = Math.min(lowest, cluster(i));
		if (cluster(end - 1) !== lowest)
			while (end < this.n && cluster(end) === cluster(end - 1)) end++;
		if (cluster(start) !== lowest)
			while (start > 0 && cluster(start - 1) === cluster(start)) start--;
		for (let i = start; i < end; i++) this.set(i, F_CLUSTER, lowest);
	}

	/** Calls visit with where each syllable starts and ends, and what type it is. */
	syllables(visit: (start: number, end: number, type: number) => void): void {
		for (let start = 0, end = 0; start < this.n; start = end) {
			const syllable = this.get(start, F_PROPS) >>> 24;
			do end++;
			while (end < this.n && this.get(end, F_PROPS) >>> 24 === syllable);
			visit(start, end, syllable & 15);
		}
	}

	/** Gives syllables of a type that lack a base a dotted circle for one, after a repha if they have it. */
	addCircles(type: number, category: number, place = 0, repha = -1): void {
		const glyph = this.#font.glyph(CIRCLE);
		if (glyph === 0) return;
		const at: [first: number, after: number][] = [];
		this.syllables((start, end, t) => {
			if (t !== type) return;
			let after = start;
			while (after < end && this.category(after) === repha) after++;
			at.push([start, after]);
		});
		for (const [first, after] of at.reverse()) {
			// It is new, so all it gets from the syllable is its mask, cluster and number.
			const mask = this.get(first, F_MASK);
			const cluster = this.get(first, F_CLUSTER);
			const props = this.get(first, F_PROPS);
			const from = this.at + after * RECORD;
			this.words.copyWithin(from + RECORD, from, this.at + this.n * RECORD);
			this.words.fill(0, from, from + RECORD);
			this.words[from] = glyph;
			this.words[from + F_MASK] = mask;
			this.words[from + F_CLUSTER] = cluster;
			this.words[from + F_PROPS] = props & 0xff000000;
			this.words[from + F_CHAR] = (category << CLASS_SHIFT) | (place << PLACE_SHIFT);
			this.n++;
		}
	}
}

// ---- Finding syllables ----

/** A kind of syllable. Types are HarfBuzz's numbers for them. */
type Rule = readonly [type: number, pattern: RegExp];

/** The character that stands for a category in the text that rules match. */
const letter = (category: number) => String.fromCharCode(0x100 + category);

/** Makes rules from regular expressions over the names of categories. */
function rules(
	names: readonly string[],
	...sources: readonly (readonly [type: number, source: string])[]
): Rule[] {
	return sources.map(([type, source]) => [
		type,
		new RegExp(
			source.replace(/\w+/g, (name) => letter(names.indexOf(name))).replace(/\s/g, ''),
			'y',
		),
	]);
}

/** Splits text into syllables, each the longest any rule matches, or the first of those. A character in none is alone. */
function split(
	text: string,
	grammar: readonly Rule[],
	other: number,
	visit: (start: number, end: number, type: number) => void,
): void {
	for (let start = 0; start < text.length;) {
		let end = start;
		let type = other;
		for (const [t, pattern] of grammar) {
			pattern.lastIndex = start;
			if (pattern.test(text) && pattern.lastIndex > end) {
				end = pattern.lastIndex;
				type = t;
			}
		}
		if (end === start) end++;
		visit(start, end, type);
		start = end;
	}
}

/** Numbers the syllables so that neighbors differ. */
function serials(): () => number {
	let serial = 0;
	return () => (serial = (serial % 15) + 1) << 4;
}

function markSyllables(
	chars: readonly Char[],
	categories: readonly number[],
	grammar: readonly Rule[],
	other: number,
): void {
	const serial = serials();
	split(categories.map(letter).join(''), grammar, other, (start, end, type) => {
		const syllable = serial() | type;
		for (let i = start; i < end; i++) chars[i]!.syllable = syllable;
	});
}

const isWord = /[\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{L}\p{M}]/u;
const wordBit = memo((c) => (isWord.test(String.fromCodePoint(c)) ? WORD : 0));

function setCategory(c: Char, category: number, place = 0): void {
	c.props =
		(c.props & ~(0xff << CLASS_SHIFT)) |
		(category << CLASS_SHIFT) |
		(place << PLACE_SHIFT) |
		wordBit(c.code);
}

// ---- What syllabic scripts share ----

/** Vowels that must not look like another one: these signs, in hex, get a dotted circle after these letters. */
const CONSTRAINTS = new Map(
	`905:93a 93b 93e 945 946 949 94a 94b 94c 94f 956 957|906:93a 945 946 947 948|909:941|90f:945 946 947|985:9be|98b:9c3|
98c:9e2|a05:a3e a48 a4c|a72:a3f a40 a47|a73:a41 a42 a4b|a85:abe ac5 ac7 ac8 ac9 acb acc|ac5:abe|b05:b3e|b0f:b57|b13:b57|
b85:bc2|c12:c4c c55|c3f:c55|c46:c55|c4a:c55|c89:cbe|c8b:cbe|c92:ccc|d07:d57|d09:d57|d0e:d46|d12:d3e d57|d85:dcf dd0 dd1|
d8b:ddf|d8f:ddf|d94:ddf|d8d:dd8|d91:dca dd9 dda ddc ddd dde|11005:11038|1100b:1103e|1100f:11042|11200:1122c 11231 11233|
11206:1122c|1122c:11230 11231|11240:1122e|112b0:112e0 112e5 112e6 112e7 112e8|11481:114b0|1148b:114ba|1148d:114ba|
114aa:114b5 114b6|11600:11639 1163a|11601:11639 1163a|11680:116ad 116b4 116b5|11686:116b2`
		.split('|')
		.map((s) => s.trim().split(':'))
		.map(([c, signs]) => [parseInt(c!, 16), signs!.split(' ').map((s) => parseInt(s, 16))]),
);

function constrain(chars: Char[], font: ScriptFont): Char[] {
	const out: Char[] = [];
	for (let i = 0; i < chars.length; i++) {
		const c = chars[i]!;
		out.push(c);
		let after = chars[i + 1];
		let found = after !== undefined && CONSTRAINTS.get(c.code)?.includes(after.code);
		// A repha before Devanagari's I would look like II.
		if (c.code === 0x930 && after?.code === 0x94d && chars[i + 2]?.code === 0x907) {
			out.push(after);
			after = chars[i + 2];
			i++;
			found = true;
		}
		if (!found) continue;
		out.push(font.char(after!, CIRCLE), after!);
		i++;
	}
	return out;
}

const isMark = memo((c) => /\p{M}/u.test(String.fromCodePoint(c)));
/** Vowel signs that come in parts stay in parts. */
const composeLetters = (a: number, b: number) => (isMark(a) ? 0 : compose(a, b));

// ---- Universal Shaping Engine ----

const USE = USE_NAMES.split(' ');
const useCategory = table(USE_CATEGORIES, 0);
const use = (name: string) => USE.indexOf(name);
const [B, H, IS, HVM, R, VPRE, VMPRE, CGJ, USE_ZWNJ] = [
	'B',
	'H',
	'IS',
	'HVM',
	'R',
	'VPre',
	'VMPre',
	'CGJ',
	'ZWNJ',
].map(use) as [number, number, number, number, number, number, number, number, number];
const AFTER_BASE = new Set(
	'FAbv FBlw FPst FMAbv FMBlw FMPst MAbv MBlw MPst MPre VAbv VBlw VPst VPre VMAbv VMBlw VMPst VMPre'
		.split(' ')
		.map(use),
);

const MODIFIED = '(?: CMAbv* CMBlw* (?: (?: [H HVM IS Sk] B | SUB) CMAbv* CMBlw* )* )';
const MIDDLE = `${MODIFIED} MPre? MAbv? MBlw? MPst? (?: H | VPre* VAbv* VBlw* VPst* ) HVM? VMPre* VMAbv* VMBlw* VMPst* (?: Sk B )*`;
const TAIL = `${MIDDLE} FAbv* FBlw* FPst* (?: FMPst | FMAbv* FMBlw* )`;
const SYMBOL_TAIL = '(?: SMAbv+ SMBlw* | SMBlw+ )';
const VIRAMA_TAIL = `${MODIFIED} [IS RK]`;
const NUMBER_TAIL = '(?: HN N )*';
const USE_START = '[R CS]? [B GB]';
const PART = 'G HR? HM? SE*';

const VIRAMA_TERMINATED = 0;
const SAKOT_TERMINATED = 1;
const STANDARD = 2;
const SYMBOL = 5;
const HIEROGLYPH = 6;
const BROKEN = 7;
const OTHER = 8;

const USE_RULES = rules(
	USE,
	...(
		[
			[VIRAMA_TERMINATED, USE_START + VIRAMA_TAIL],
			[SAKOT_TERMINATED, `${USE_START} ${MIDDLE} Sk`],
			[STANDARD, USE_START + TAIL],
			[3, `N ${NUMBER_TAIL} HN`],
			[4, `N ${NUMBER_TAIL}`],
			...[TAIL, `${MIDDLE} Sk`, SYMBOL_TAIL, VIRAMA_TAIL].map(
				(tail) => [SYMBOL, `[O GB SB] ${tail}`] as const,
			),
			[HIEROGLYPH, `SB* ${PART} (?: J SB* (?: ${PART} )? )*`],
			[OTHER, 'FMPst'],
			...[TAIL, `${MIDDLE} Sk`, SYMBOL_TAIL, VIRAMA_TAIL, `${NUMBER_TAIL} HN`, '(?: HN N )+'].map(
				(tail) => [BROKEN, `R? ${tail}`] as const,
			),
		] as const
	).map(([type, source]) => [type, source === 'FMPst' ? source : `${source} ZWNJ?`] as const),
);

function maskUse(chars: Char[], plan: Plan): void {
	const { bits, script } = plan;
	const joins = JOINED.includes(script);
	if (joins) join(chars, plan);
	const categories = chars.map((c) => useCategory(c.code));
	// Grapheme joiners don't count, nor do non-joiners before a mark. They go in the syllable they are found in.
	const seen: number[] = [];
	categories.forEach((category, i) => {
		if (category === CGJ) return;
		if (category === USE_ZWNJ) {
			let next = i + 1;
			while (categories[next] === CGJ) next++;
			if (next < chars.length && chars[next]!.props & MARK) return;
		}
		seen.push(i);
	});
	const rphf = bits.get('rphf') ?? 0;
	const forms = ['isol', 'init', 'medi', 'fina']
		.map((form) => bits.get(form) ?? 0)
		.map((bit) => (bit === 1 ? 0 : bit));
	const [isol = 0, init = 0, medi = 0, fina = 0] = forms;
	const anyForm = isol | init | medi | fina;
	const setForm = (start: number, end: number, form: number) => {
		for (let i = start; i < end; i++) chars[i]!.mask = (chars[i]!.mask & ~anyForm) | form;
	};
	const serial = serials();
	let lastStart = 0;
	/** Whether the last syllable was joined to the one before it, or undefined if it doesn't join. */
	let joined: boolean | undefined;
	split(seen.map((i) => letter(categories[i]!)).join(''), USE_RULES, OTHER, (from, to, type) => {
		const start = seen[from]!;
		const end = seen[to] ?? chars.length;
		const syllable = serial() | type;
		for (let i = start; i < end; i++) chars[i]!.syllable = syllable;
		for (let i = start; i < Math.min(end, start + (categories[start] === R ? 1 : 3)); i++)
			chars[i]!.mask |= rphf;
		if (joins || !anyForm) return;
		if (type === HIEROGLYPH || type === OTHER) joined = undefined;
		else {
			if (joined !== undefined) setForm(lastStart, start, joined ? medi : init);
			joined = joined !== undefined;
			setForm(start, end, joined ? fina : isol);
		}
		lastStart = start;
	});
	chars.forEach((c, i) => setCategory(c, categories[i]!));
}

function reorderUse(run: Run, start: number, end: number): void {
	const isHalant = (i: number) => [H, HVM, IS].includes(run.category(i)) && !run.has(i, LIGATED);
	// A repha goes to the end, or before the first glyph that comes after the base.
	if (run.category(start) === R && end - start > 1) {
		let to = start + 1;
		while (to < end && !AFTER_BASE.has(run.category(to)) && !isHalant(to)) to++;
		run.merge(start, to);
		run.move(start, to - 1);
	}
	// Vowels written before go to the start, or after the last halant.
	let to = start;
	for (let i = start; i < end; i++) {
		const category = run.category(i);
		const lig = run.get(i, F_PROPS) >> 16;
		if (isHalant(i)) to = i + 1;
		else if (
			(category === VPRE || category === VMPRE) &&
			(lig & 0x10 || (lig & 15) === 0) &&
			to < i
		) {
			run.merge(to, i + 1);
			run.move(i, to);
		}
	}
}

const universal: ScriptShaper = {
	strict: true,
	zeroMarks: PLAN_ZERO_EARLY,
	thorough: true,
	features: () => [
		[F_IN_SYLLABLE, '| locl ccmp nukt'],
		[F_IN_SYLLABLE | F_SEE_ZWJ, 'akhn !1 ~rphf !2 pref !3 rkrf abvf blwf half pstf vatu cjct !4'],
		// The names join() uses, some of which only some scripts have.
		[0, '~isol ~init ~medi ~fina |'],
		[F_SEE_ZWJ, 'abvs blws haln pres psts'],
	],
	prepare: constrain,
	compose: composeLetters,
	mask: maskUse,
	pause(id, at, n, font, { bits }) {
		const run = new Run(font, at, n, id === 4 ? n : 0);
		if (id === 4) {
			run.addCircles(BROKEN, B, 0, R);
			run.syllables((start, end, type) => {
				if ([VIRAMA_TERMINATED, SAKOT_TERMINATED, STANDARD, SYMBOL, BROKEN].includes(type))
					reorderUse(run, start, end);
			});
			return run.n;
		}
		const rphf = bits.get('rphf') ?? 0;
		// What just formed acts as a repha, or as a vowel written before.
		if (id === 3 || (id === 2 && rphf !== 0)) {
			run.syllables((start, end) => {
				for (let i = start; i < end && (id === 3 || run.get(i, F_MASK) & rphf); i++) {
					if (!run.has(i, SUBSTITUTED)) continue;
					run.setCategory(i, id === 3 ? VPRE : R);
					break;
				}
			});
		}
		if (id !== 3)
			for (let i = 0; i < n; i++) run.set(i, F_PROPS, run.get(i, F_PROPS) & ~SUBSTITUTED);
		return n;
	},
};

// ---- Indic, Khmer and Myanmar categories ----

const INDIC = INDIC_NAMES.split(' ').map((name) => name.split('.')[0]!);
const indicEntry = table(INDIC_CATEGORIES, -1);
/** The categories without the places, so that each has one number. */
const CATEGORIES = ['X', ...new Set(INDIC)];
const cat = (name: string) => CATEGORIES.indexOf(name);

// Places in a syllable, in the order they are written.
const REPH = 1;
const BEFORE_VOWEL = 2;
const BEFORE_BASE = 3;
const BASE = 4;
const AFTER_MAIN = 5;
const BEFORE_BELOW = 7;
const BELOW = 8;
const AFTER_BELOW = 9;
const BEFORE_POST = 10;
const POST = 11;
const AFTER_POST = 12;
const MODIFIER = 13;
const LAST = 14;

const [C, V, N, HALANT, ZWNJ, ZWJ, M, SM, A, GB, DC, RS, MPST, REPHA, RA, CM, CS] =
	'C V N H ZWNJ ZWJ M SM A GB DC RS MPst Repha Ra CM CS'.split(' ').map(cat) as number[] as [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	];
const CONSONANTS = [C, CS, RA, CM, V, GB, DC];
const JOINERS = [ZWNJ, ZWJ];
const FOLLOWERS = [ZWJ, ZWNJ, N, RS, CM, HALANT];
const VOWELS = [M, MPST];
const VIRAMAS = [HALANT];
const TO_VOWEL = [M, MPST, HALANT];

const indicCategories = INDIC.map(cat);
/** Each entry's place: the one it comes with, or its category's. */
const indicPlaces = INDIC_NAMES.split(' ').map((name) => {
	const [category = '', place] = name.split('.');
	if (place) return +place;
	return CONSONANTS.includes(cat(category)) ? BASE : category === 'A' ? MODIFIER : LAST;
});

// ---- Indic ----

const JOINER = '[ZWJ ZWNJ]';
const CONSONANT = '[C Ra]';
const NUKTA = '(?: ZWNJ? RS )? (?: N N? )?';
const REPH_START = '(?: Ra H | Repha )';
const HALANTS = `${JOINER}? H (?: ZWJ N? )?`;
const INDIC_MARKS = `(?: ${JOINER}? [SM SMPst] [SM SMPst]? ZWNJ? )? A*`;
const INDIC_TAIL = `(?: ${HALANTS} ${CONSONANT} ZWJ? ${NUKTA} )* CM?
	(?: H ZWNJ | ${HALANTS} | (?: ${JOINER}* (?: M | [SM SMPst]? MPst ) N? H? )* ) ${INDIC_MARKS}`;

const INDIC_BROKEN = 4;
const INDIC_OTHER = 5;
const INDIC_RULES = rules(
	CATEGORIES,
	[0, `[Repha CS]? ${CONSONANT} ZWJ? ${NUKTA} ${INDIC_TAIL}`],
	[1, `${REPH_START}? V ${NUKTA} ${INDIC_TAIL}`],
	[1, `${REPH_START}? V ${NUKTA} ZWJ`],
	[2, `(?: [Repha CS]? GB | ${REPH_START}? DC ) ${NUKTA} ${INDIC_TAIL}`],
	[3, `Symbol N? ${INDIC_MARKS}`],
	[INDIC_OTHER, 'SMPst'],
	[INDIC_BROKEN, `${REPH_START}? ${NUKTA} ${INDIC_TAIL}`],
);

/** For each script its virama, where a reph goes, what makes one, and whether below-base forms are only after the base. */
const IMPLICIT = 0;
/** Only with a ZWJ after it. */
const EXPLICIT = 1;
/** It is a character of its own. */
const ENCODED = 2;
type Config = readonly [virama: number, reph: number, how: number, afterOnly: boolean];
const CONFIGS: Readonly<Record<string, Config>> = {
	Deva: [0x94d, BEFORE_POST, IMPLICIT, false],
	Beng: [0x9cd, AFTER_BELOW, IMPLICIT, false],
	Guru: [0xa4d, BEFORE_BELOW, IMPLICIT, false],
	Gujr: [0xacd, BEFORE_POST, IMPLICIT, false],
	Orya: [0xb4d, AFTER_MAIN, IMPLICIT, false],
	Taml: [0xbcd, AFTER_POST, IMPLICIT, false],
	Telu: [0xc4d, AFTER_POST, EXPLICIT, true],
	Knda: [0xccd, AFTER_POST, IMPLICIT, true],
	Mlym: [0xd4d, AFTER_MAIN, ENCODED, false],
};

interface IndicState {
	virama: number;
	/** The font is for the first version of these scripts' rules. */
	old: boolean;
	/** The lookups of the features that tell what a consonant can become. */
	lookups: Record<'rphf' | 'pref' | 'blwf' | 'pstf' | 'vatu', readonly [number, number]>;
	/** Where consonants go after a virama, by glyph. */
	places: Map<number, number>;
	/** The mask bits of the features that go by the place in a syllable. */
	on: Record<'rphf' | 'half' | 'pref' | 'blwf' | 'abvf' | 'pstf' | 'init', number>;
}

/** Whether lookups would change these glyphs, all of them together. */
function wouldApply(
	font: ScriptFont,
	[start, end]: readonly [number, number],
	glyphs: readonly number[],
	noContext: boolean,
): boolean {
	const words = font.words();
	const bytes = new DataView(words.buffer);
	const u16 = (at: number) => bytes.getUint16(at);
	const coverage = (t: number, g: number): number => {
		const n = u16(t + 2);
		for (let i = 0; i < n; i++) {
			if (u16(t) === 1) {
				if (u16(t + 4 + i * 2) === g) return i;
			} else {
				const r = t + 4 + i * 6;
				if (g >= u16(r) && g <= u16(r + 2)) return u16(r + 4) + g - u16(r);
			}
		}
		return -1;
	};
	const classOf = (t: number, g: number): number => {
		if (u16(t) === 1) {
			const i = g - u16(t + 2);
			return i >= 0 && i < u16(t + 4) ? u16(t + 6 + i * 2) : 0;
		}
		for (let i = 0, r = t + 4; i < u16(t + 2); i++, r += 6)
			if (g >= u16(r) && g <= u16(r + 2)) return u16(r + 4);
		return 0;
	};
	/** Whether the glyphs after the first have these values. */
	const rest = (values: number, n: number, value: (at: number, g: number) => boolean) =>
		n === glyphs.length && glyphs.every((g, i) => i === 0 || value(u16(values + i * 2 - 2), g));
	const applies = (t: number, type: number): boolean => {
		const first = glyphs[0]!;
		const format = u16(t);
		if (type === 5 || type === 6) {
			/** Where a chaining rule's input is, or 0 if it has context and that isn't wanted. */
			const input = (r: number) => {
				if (type === 5) return r;
				const at = r + 2 + u16(r) * 2;
				const after = at + 2 + (u16(at) - (format === 3 ? 0 : 1)) * 2;
				return noContext && (u16(r) !== 0 || u16(after) !== 0) ? 0 : at;
			};
			if (format === 3) {
				const r = input(t + 2);
				const values = type === 5 ? r + 4 : r + 2;
				return (
					r !== 0 &&
					coverage(t + u16(values), first) >= 0 &&
					rest(values + 2, u16(r), (at, g) => coverage(t + at, g) >= 0)
				);
			}
			// Chaining formats have a class table for each part, the input's second.
			const classes = format === 2 ? t + u16(t + (type === 5 ? 4 : 6)) : 0;
			const sets = t + (format === 1 ? 4 : type === 5 ? 6 : 10);
			const which = format === 1 ? coverage(t + u16(t + 2), first) : classOf(classes, first);
			if (which < 0 || which >= u16(sets) || u16(sets + 2 + which * 2) === 0) return false;
			const set = t + u16(sets + 2 + which * 2);
			for (let i = 0; i < u16(set); i++) {
				const r = input(set + u16(set + 2 + i * 2));
				const values = type === 5 ? r + 4 : r + 2;
				if (
					r !== 0 &&
					rest(values, u16(r), (v, g) => v === (format === 1 ? g : classOf(classes, g)))
				)
					return true;
			}
			return false;
		}
		const which = coverage(t + u16(t + 2), first);
		if (which < 0) return false;
		if (type !== 4) return glyphs.length === 1;
		const set = t + u16(t + 6 + which * 2);
		for (let i = 0; i < u16(set); i++) {
			const ligature = set + u16(set + 2 + i * 2);
			if (rest(ligature + 4, u16(ligature + 2), (v, g) => v === g)) return true;
		}
		return false;
	};
	for (let p = start; p < end; p += 3) {
		// engine/plan.zena's prepared lookups: a count, and from the tenth word on where each subtable is and its type.
		const entry = words[p]! >> 2;
		for (let i = 0; i < words[entry + 1]!; i++) {
			if (applies(words[entry + 10 + i * 8]!, words[entry + 11 + i * 8]!)) return true;
		}
	}
	return false;
}

function prepareIndic(chars: Char[], font: ScriptFont, plan: Plan): Char[] {
	plan.state ??= {
		virama: font.glyph(CONFIGS[plan.script]![0]),
		old: !plan.tag.endsWith('2'),
		lookups: Object.fromEntries(
			['rphf', 'pref', 'blwf', 'pstf', 'vatu'].map((f) => [f, font.lookups(plan, f)]),
		),
		places: new Map(),
		on: Object.fromEntries(
			['rphf', 'half', 'pref', 'blwf', 'abvf', 'pstf', 'init'].map((f) => [
				f,
				plan.bits.get(f) ?? 0,
			]),
		),
	};
	return constrain(chars, font);
}

/** Sets each character's category and place, and its syllable by these rules. */
function maskBy(grammar: readonly Rule[], other: number) {
	return (chars: Char[]) => {
		const entries = chars.map((c) => indicEntry(c.code));
		const categories = entries.map((entry) => (entry < 0 ? 0 : indicCategories[entry]!));
		markSyllables(chars, categories, grammar, other);
		chars.forEach((c, i) =>
			setCategory(c, categories[i]!, entries[i]! < 0 ? LAST : indicPlaces[entries[i]!]!),
		);
	};
}

function placeConsonants(
	run: Run,
	font: ScriptFont,
	{ virama, old, lookups, places }: IndicState,
	script: string,
): void {
	if (virama === 0) return;
	const noContext = !old && script !== 'Mlym';
	for (let i = 0; i < run.n; i++) {
		if (run.place(i) !== BASE) continue;
		const g = run.get(i);
		let place = places.get(g);
		if (place === undefined) {
			// The order of the two depends on the version of the rules, but fonts mix them up.
			const forms = (feature: keyof IndicState['lookups']) =>
				wouldApply(font, lookups[feature], [virama, g], noContext) ||
				wouldApply(font, lookups[feature], [g, virama], noContext);
			place = forms('blwf') || forms('vatu') ? BELOW : forms('pstf') || forms('pref') ? POST : BASE;
			places.set(g, place);
		}
		run.setPlace(i, place);
	}
}

/** The first pass over a syllable: finds its base, and puts everything in order around it. */
function reorderIndic(run: Run, start: number, end: number, font: ScriptFont, plan: Plan): void {
	const { script } = plan;
	const { old, lookups, on } = plan.state as IndicState;
	const [, , how, afterOnly] = CONFIGS[script]!;
	const noContext = !old && script !== 'Mlym';
	const is = (i: number, categories: readonly number[]) =>
		categories.includes(run.category(i)) && !run.has(i, LIGATED);
	const isConsonant = (i: number) => is(i, CONSONANTS);

	if (
		script === 'Knda' &&
		start + 3 <= end &&
		is(start, [RA]) &&
		is(start + 1, [HALANT]) &&
		is(start + 2, [ZWJ])
	) {
		run.merge(start + 1, start + 3);
		run.move(start + 1, start + 2);
	}

	// The base is the last consonant that has no form for after the base, and isn't part of a reph.
	let base = end;
	let hasReph = false;
	let limit = start;
	if (
		on.rphf !== 0 &&
		start + 3 <= end &&
		((how === IMPLICIT && !is(start + 2, JOINERS)) ||
			(how === EXPLICIT && run.category(start + 2) === ZWJ))
	) {
		const glyphs = [run.get(start), run.get(start + 1), run.get(start + 2)];
		if (
			wouldApply(font, lookups.rphf, glyphs.slice(0, 2), noContext) ||
			(how === EXPLICIT && wouldApply(font, lookups.rphf, glyphs, noContext))
		) {
			limit += 2;
			hasReph = true;
		}
	} else if (how === ENCODED && run.category(start) === REPHA) {
		limit++;
		hasReph = true;
	}
	if (hasReph) {
		while (limit < end && is(limit, JOINERS)) limit++;
		base = start;
	}
	let seenBelow = false;
	for (let i = end - 1; ; i--) {
		if (isConsonant(i)) {
			base = i;
			const place = run.place(i);
			if (place !== BELOW && (place !== POST || seenBelow)) break;
			if (place === BELOW) seenBelow = true;
		} else if (start < i && run.category(i) === ZWJ && run.category(i - 1) === HALANT) break;
		if (i <= limit) break;
	}
	// With nothing else to be the base, the reph's letter is.
	if (hasReph && base === start && limit - base <= 2) hasReph = false;

	for (let i = start; i < base; i++) run.setPlace(i, Math.min(BEFORE_BASE, run.place(i)));
	if (base < end) run.setPlace(base, BASE);
	if (hasReph) run.setPlace(start, REPH);

	// Old fonts want the first halant after the base to be after the last consonant.
	if (old) {
		for (let i = base + 1; i < end; i++) {
			if (run.category(i) !== HALANT) continue;
			let j = end - 1;
			while (j > i && !isConsonant(j) && !(script === 'Knda' && run.category(j) === HALANT)) j--;
			if (run.category(j) !== HALANT && j > i) run.move(i, j);
			break;
		}
	}

	// Marks go where what they follow goes.
	let last = 0;
	for (let i = start; i < end; i++) {
		const category = run.category(i);
		if (FOLLOWERS.includes(category)) {
			run.setPlace(i, last);
			if (category === HALANT && last === BEFORE_VOWEL) {
				// Except a halant after a vowel written before.
				for (let j = i; j > start; j--) {
					if (run.place(j - 1) === BEFORE_VOWEL) continue;
					run.setPlace(i, run.place(j - 1));
					break;
				}
			}
		} else if (run.place(i) !== MODIFIER) {
			if (category === MPST && i > start && run.category(i - 1) === SM)
				run.setPlace(i - 1, run.place(i));
			last = run.place(i);
		}
	}
	// Consonants after the base own what is between them and the one before.
	let owner = base;
	for (let i = base + 1; i < end; i++) {
		if (isConsonant(i)) {
			for (let j = owner + 1; j < i; j++)
				if (run.place(j) < MODIFIER) run.setPlace(j, run.place(i));
			owner = i;
		} else if (VOWELS.includes(run.category(i))) owner = i;
	}

	const from = run.sort(start, end);
	base = start;
	while (base < end && run.place(base) !== BASE) base++;
	flipVowels(run, start, base, VOWELS, from, start);

	// What moved across others after the base shares a cluster with them.
	if (old || end - start > 127) run.merge(base, end);
	else {
		for (let i = base; i < end; i++) {
			let j = start + from[i - start]!;
			if (from[i - start]! < 0) continue;
			let low = i;
			let high = i;
			while (j !== i) {
				low = Math.min(low, j);
				high = Math.max(high, j);
				const next = start + from[j - start]!;
				from[j - start] = -1;
				j = next;
			}
			run.merge(Math.max(base, low), high + 1);
		}
	}

	for (let i = start; i < end && run.place(i) === REPH; i++) run.mask(i, on.rphf);
	const before = on.half | (!old && !afterOnly ? on.blwf : 0);
	for (let i = start; i < base; i++) run.mask(i, before);
	for (let i = base + 1; i < end; i++) run.mask(i, on.blwf | on.abvf | on.pstf);
	if (old && script === 'Deva') {
		for (let i = start; i + 1 < base; i++) {
			if (run.category(i) !== RA || run.category(i + 1) !== HALANT) continue;
			if (i + 2 !== base && run.category(i + 2) === ZWJ) continue;
			run.mask(i, on.blwf);
			run.mask(i + 1, on.blwf);
		}
	}
	if (on.pref !== 0 && base + 2 < end) {
		for (let i = base + 1; i + 1 < end; i++) {
			if (!wouldApply(font, lookups.pref, [run.get(i), run.get(i + 1)], noContext)) continue;
			run.mask(i, on.pref);
			run.mask(i + 1, on.pref);
			break;
		}
	}
	// A non-joiner keeps the consonant before it whole.
	for (let i = start + 1; i < end; i++) {
		if (!is(i, [ZWNJ])) continue;
		let j = i;
		do run.set(--j, F_MASK, run.get(j, F_MASK) & ~on.half);
		while (j > start && !isConsonant(j));
	}
}

/** Vowels written before the base go in the opposite order, each with its marks still after it. */
function flipVowels(
	run: Run,
	start: number,
	end: number,
	vowels: readonly number[],
	from?: number[],
	offset = 0,
): void {
	const at: number[] = [];
	for (let i = start; i < end; i++) if (run.place(i) === BEFORE_VOWEL) at.push(i);
	const first = at[0]!;
	const last = at.at(-1)!;
	if (at.length < 2) return;
	const reverse = (a: number, b: number) => {
		run.reverse(a, b);
		from?.splice(a - offset, b - a, ...from.slice(a - offset, b - offset).reverse());
	};
	reverse(first, last + 1);
	for (let i = first, j = first; j <= last; j++) {
		if (!vowels.includes(run.category(j))) continue;
		reverse(i, j + 1);
		i = j + 1;
	}
}

/** The second pass, once the basic forms are made: moves vowels, rephs and such closer to the base. */
function finishIndic(run: Run, start: number, end: number, plan: Plan): void {
	const { script } = plan;
	const { virama, on } = plan.state as IndicState;
	const is = (i: number, categories: readonly number[]) =>
		categories.includes(run.category(i)) && !run.has(i, LIGATED);
	const isHalant = (i: number) => is(i, VIRAMAS);
	const isJoiner = (i: number) => is(i, JOINERS);
	const { pref } = on;
	const hasHalves = script !== 'Mlym' && script !== 'Taml';

	if (virama !== 0) {
		for (let i = start; i < end; i++) {
			if (run.get(i) !== virama || !run.has(i, LIGATED) || !run.has(i, MULTIPLIED)) continue;
			run.setCategory(i, HALANT);
			run.set(i, F_PROPS, run.get(i, F_PROPS) & ~(LIGATED | MULTIPLIED));
		}
	}

	let tryPref = pref !== 0;
	let base = start;
	while (base < end && run.place(base) < BASE) base++;
	if (base < end) {
		if (tryPref && base + 1 < end) {
			for (let i = base + 1; i < end; i++) {
				if ((run.get(i, F_MASK) & pref) === 0) continue;
				if (!(run.has(i, SUBSTITUTED) && run.isLigature(i))) {
					// It could have gone before the base but didn't form, so the base is around here.
					base = i;
					while (base < end && isHalant(base)) base++;
					if (base < end) run.setPlace(base, BASE);
					tryPref = false;
				}
				break;
			}
		}
		if (base < end) {
			if (script === 'Mlym') {
				// Below-base forms that didn't form.
				for (let i = base + 1; i < end; i++) {
					while (i < end && isJoiner(i)) i++;
					if (i === end || !isHalant(i)) break;
					i++;
					while (i < end && isJoiner(i)) i++;
					if (i < end && is(i, CONSONANTS) && run.place(i) === BELOW) {
						base = i;
						run.setPlace(base, BASE);
					}
				}
			}
			if (start < base && run.place(base) > BASE) base--;
		}
	}
	if (base === end && start < base && is(base - 1, [ZWJ])) base--;
	if (base < end) while (start < base && is(base, [N, HALANT])) base--;

	// Vowels written before go after the last halant that shows.
	if (start + 1 < end && start < base) {
		let to = base === end ? base - 2 : base - 1;
		if (hasHalves) {
			for (;;) {
				while (to > start && !is(to, TO_VOWEL)) to--;
				if (!isHalant(to) || run.place(to) === BEFORE_VOWEL) to = start;
				else if (to + 1 < end && run.category(to + 1) === ZWJ && to > start) {
					to--;
					continue;
				}
				break;
			}
		}
		if (start < to && run.place(to) !== BEFORE_VOWEL) {
			for (let i = to; i > start; i--) {
				if (run.place(i - 1) !== BEFORE_VOWEL) continue;
				if (i - 1 < base && base <= to) base--;
				run.move(i - 1, to);
				run.merge(to, Math.min(end, base + 1));
				to--;
			}
		} else {
			for (let i = start; i < base; i++) {
				if (run.place(i) !== BEFORE_VOWEL) continue;
				run.merge(i, Math.min(end, base + 1));
				break;
			}
		}
	}

	// A reph goes to the script's place for it, if it formed. An encoded one goes if it didn't become something else.
	if (
		start + 1 < end &&
		run.place(start) === REPH &&
		(run.category(start) === REPHA) !== run.isLigature(start)
	) {
		const to = placeReph(run, start, end, base, CONFIGS[script]![1], isHalant, isJoiner);
		run.merge(start, to + 1);
		run.move(start, to);
		if (start < base && base <= to) base--;
	}

	if (tryPref && base + 1 < end) {
		for (let i = base + 1; i < end; i++) {
			if ((run.get(i, F_MASK) & pref) === 0) continue;
			if (run.isLigature(i)) {
				let to = base;
				if (hasHalves) while (to > start && !is(to - 1, TO_VOWEL)) to--;
				if (to > start && isHalant(to - 1) && to < end && isJoiner(to)) to++;
				run.merge(to, i + 1);
				run.move(i, to);
				if (to <= base && base < i) base++;
			}
			break;
		}
	}

	if (
		run.place(start) === BEFORE_VOWEL &&
		(start === 0 || (run.get(start - 1, F_CHAR) & WORD) === 0)
	) {
		run.mask(start, on.init);
	}
}

function placeReph(
	run: Run,
	start: number,
	end: number,
	base: number,
	place: number,
	isHalant: (i: number) => boolean,
	isJoiner: (i: number) => boolean,
): number {
	// After the first halant that shows, wherever else it would go.
	let to = start + 1;
	while (to < base && !isHalant(to)) to++;
	if (to < base) return to + 1 < base && isJoiner(to + 1) ? to + 1 : to;
	if (place === AFTER_MAIN) {
		to = base;
		while (to + 1 < end && run.place(to + 1) <= AFTER_MAIN) to++;
		if (to < end) return to;
	}
	if (place === AFTER_BELOW) {
		to = base;
		while (to + 1 < end && ![POST, AFTER_POST, MODIFIER].includes(run.place(to + 1))) to++;
		if (to < end) return to;
	}
	to = end - 1;
	while (to > start && run.place(to) === MODIFIER) to--;
	if (isHalant(to)) {
		// Before a halant that follows a vowel, so that it can still meet the vowel.
		const until = to;
		for (let i = base + 1; i < until && i < to; i++) if (VOWELS.includes(run.category(i))) to--;
	}
	return to;
}

/** Letters that Unicode takes apart but these scripts' fonts want whole. */
const WHOLE = [0x931, 0x9dc, 0x9dd, 0xb94];

const indic: ScriptShaper = {
	strict: true,
	off: 'liga',
	zeroMarks: 0,
	thorough: true,
	userLast: true,
	features: (): readonly FeatureGroup[] => [
		[F_IN_SYLLABLE, '| locl ccmp !1'],
		[
			F_IN_SYLLABLE | F_SEE_JOINERS,
			`nukt | akhn | ~rphf | rkrf | ~pref | ~blwf | ~abvf | ~half | ~pstf | vatu | cjct !2
			~init pres abvs blws psts haln`,
		],
	],
	prepare: prepareIndic,
	decompose: (c) => (WHOLE.includes(c) ? undefined : decompose(c)),
	compose: (a, b) => (a === 0x9af && b === 0x9bc ? 0x9df : composeLetters(a, b)),
	mask: maskBy(INDIC_RULES, INDIC_OTHER),
	pause(id, at, n, font, plan) {
		const run = new Run(font, at, n, id === 1 ? n : 0);
		if (id === 1) {
			placeConsonants(run, font, plan.state as IndicState, plan.script);
			run.addCircles(INDIC_BROKEN, DC, LAST, REPHA);
		}
		run.syllables((start, end, type) => {
			if (id === 2) finishIndic(run, start, end, plan);
			else if (type !== 3 && type !== INDIC_OTHER) reorderIndic(run, start, end, font, plan);
		});
		return run.n;
	},
};

// ---- Khmer ----

const XGROUP = '(?: [ZWJ ZWNJ]* Xgroup )*';
const KHMER_CONSONANT = '[C Ra V]';
const KHMER_TAIL = `Robatic? (?: H ${KHMER_CONSONANT} (?: [ZWJ ZWNJ]? Robatic )? )* (?: H | ${XGROUP} VPre? ${XGROUP} VBlw? ${XGROUP}
	(?: [ZWJ ZWNJ]? VAbv )? ${XGROUP} VPst? ${XGROUP} (?: H ${KHMER_CONSONANT} )? Ygroup* )`;
const KHMER_BROKEN = 1;
const KHMER_RULES = rules(
	CATEGORIES,
	[0, `(?: ${KHMER_CONSONANT} (?: [ZWJ ZWNJ]? Robatic )? | GB | DC ) ${KHMER_TAIL}`],
	[KHMER_BROKEN, KHMER_TAIL],
);
const KHMER_VPRE = cat('VPre');

const khmer: ScriptShaper = {
	strict: true,
	off: 'liga',
	zeroMarks: 0,
	thorough: true,
	features: () => [
		[F_IN_SYLLABLE, '!1 locl ccmp'],
		[F_IN_SYLLABLE | F_SEE_JOINERS, '~pref ~blwf ~abvf ~pstf ~cfar |'],
		[F_SEE_JOINERS, 'pres abvs blws psts'],
	],
	/** Vowels in two parts, the first written before. Unicode doesn't take them apart. */
	decompose: (c) =>
		[0x17be, 0x17bf, 0x17c0, 0x17c4, 0x17c5].includes(c) ? [0x17c1, c] : decompose(c),
	compose: composeLetters,
	mask: maskBy(KHMER_RULES, 2),
	pause(_id, at, n, font, { bits }) {
		const run = new Run(font, at, n, n);
		const bit = (feature: string) => bits.get(feature) ?? 0;
		run.addCircles(KHMER_BROKEN, DC);
		run.syllables((start, end, type) => {
			if (type > KHMER_BROKEN) return;
			for (let i = start + 1; i < end; i++) run.mask(i, bit('blwf') | bit('abvf') | bit('pstf'));
			let coengs = 0;
			for (let i = start + 1; i < end; i++) {
				if (run.category(i) === HALANT && coengs <= 2 && i + 1 < end) {
					coengs++;
					if (run.category(i + 1) !== RA) continue;
					// A subscript Ro is written before.
					run.mask(i, bit('pref'));
					run.mask(i + 1, bit('pref'));
					run.merge(start, i + 2);
					run.move(i, start);
					run.move(i + 1, start + 1);
					for (let j = i + 2; j < end; j++) run.mask(j, bit('cfar'));
					coengs = 2;
				} else if (run.category(i) === KHMER_VPRE) {
					run.merge(start, i + 1);
					run.move(i, start);
				}
			}
		});
		return run.n;
	},
};

// ---- Myanmar ----

const ASAT = '(?: N As? )?';
const MYANMAR_TAIL = `(?: H [C Ra V] VS? )* (?: H | As* MY? As? MR? (?: (?: MW MH? ML? | MH ML? | ML ) As? )?
	(?: VPre VS? )* VAbv* VBlw* A* ${ASAT} (?: VPst MH? ML? As* VAbv* A* ${ASAT} )* (?: [SM SMPst] | PT A* N? As? )*
	[ZWJ ZWNJ]? )`;
const MYANMAR_BROKEN = 1;
const MYANMAR_OTHER = 2;
const MYANMAR_RULES = rules(
	CATEGORIES,
	[0, `(?: Ra As H | CS )? [C Ra V GB DC] VS? ${MYANMAR_TAIL}`],
	[MYANMAR_OTHER, '[ZWJ ZWNJ SMPst]'],
	[MYANMAR_BROKEN, `(?: Ra As H )? VS? ${MYANMAR_TAIL}`],
);
const [AS, MR, VBLW, VS] = ['As', 'MR', 'VBlw', 'VS'].map(cat) as [number, number, number, number];

function reorderMyanmar(run: Run, start: number, end: number): void {
	const kinzi =
		start + 3 <= end &&
		run.category(start) === RA &&
		run.category(start + 1) === AS &&
		run.category(start + 2) === HALANT;
	let base = kinzi ? start + 3 : start;
	const isConsonant = (i: number) => CONSONANTS.includes(run.category(i)) && !run.has(i, LIGATED);
	while (base < end && !isConsonant(base)) base++;
	if (base === end) base = start;
	let i = start;
	if (kinzi) for (; i < start + 3; i++) run.setPlace(i, AFTER_MAIN);
	for (; i < base; i++) run.setPlace(i, BEFORE_BASE);
	if (i < end) run.setPlace(i++, BASE);
	let place = AFTER_MAIN;
	for (; i < end; i++) {
		const category = run.category(i);
		if (category === MR) run.setPlace(i, BEFORE_BASE);
		else if (category === KHMER_VPRE) run.setPlace(i, BEFORE_VOWEL);
		else if (category === VS) run.setPlace(i, run.place(i - 1));
		else if (place === BELOW && category === A) run.setPlace(i, BEFORE_BELOW);
		else {
			if (category === VBLW && place === AFTER_MAIN) place = BELOW;
			else if (category !== VBLW && place === BELOW) place = AFTER_BELOW;
			run.setPlace(i, place);
		}
	}
	// Sorts them by place, and everything that something moves over shares a cluster with it.
	for (let k = start + 1; k < end; k++) {
		let to = k;
		while (to > start && run.place(to - 1) > run.place(k)) to--;
		run.merge(to, k + 1);
		if (to < k) run.move(k, to);
	}
	flipVowels(run, start, end, [KHMER_VPRE]);
}

const myanmar: ScriptShaper = {
	strict: true,
	zeroMarks: PLAN_ZERO_EARLY,
	thorough: true,
	features: () => [
		[F_IN_SYLLABLE, '| locl ccmp !1'],
		[F_IN_SYLLABLE | F_SEE_ZWJ, 'rphf | pref | blwf | pstf |'],
		[F_SEE_ZWJ, 'pres abvs blws psts'],
	],
	mask: maskBy(MYANMAR_RULES, MYANMAR_OTHER),
	pause(_id, at, n, font) {
		const run = new Run(font, at, n, n);
		run.addCircles(MYANMAR_BROKEN, DC);
		run.syllables((start, end, type) => {
			if (type !== MYANMAR_OTHER) reorderMyanmar(run, start, end);
		});
		return run.n;
	},
};

// ---- Thai and Lao ----

/** Marks over a letter, by their Thai code points. Lao's are 0x80 after. */
const isAbove = (c: number) => {
	const t = c & ~0x80;
	return t === 0xe31 || t === 0xe3b || (t >= 0xe34 && t <= 0xe37) || (t >= 0xe47 && t <= 0xe4e);
};

const thai: ScriptShaper = {
	strict: true,
	/** Sara am is a nikhahit, which goes below any tone mark before it, and a sara aa. */
	prepare(chars, font) {
		const out: Char[] = [];
		chars.forEach((c, i) => {
			if ((c.code & ~0x80) !== 0xe33) {
				out.push(c);
				return;
			}
			let at = out.length;
			while (at > 0 && isAbove(out[at - 1]!.code)) at--;
			out.splice(at, 0, font.char(c, c.code + 0x1a));
			out.push(font.char(c, c.code - 1));
			mergeChars(out, Math.max(0, at - 1), out.length, chars, i + 1);
		});
		return out;
	},
};

// ---- Hangul ----

const L_BASE = 0x1100;
const V_BASE = 0x1161;
const T_BASE = 0x11a7;
const S_BASE = 0xac00;
const V_COUNT = 21;
const T_COUNT = 28;
const between = (c: number, a: number, b: number) => c >= a && c <= b;
const isL = (c: number) => between(c, 0x1100, 0x115f) || between(c, 0xa960, 0xa97c);
const isV = (c: number) => between(c, 0x1160, 0x11a7) || between(c, 0xd7b0, 0xd7c6);
const isT = (c: number) => between(c, 0x11a8, 0x11ff) || between(c, 0xd7cb, 0xd7fb);
const JAMO = ['ljmo', 'vjmo', 'tjmo'];

const hangul: ScriptShaper = {
	zeroMarks: 0,
	thorough: false,
	apart: 'calt',
	features: () => [[0, '~ljmo ~vjmo ~tjmo']],
	/** Uses whole syllables where the font has them, and otherwise jamo, with the features that fit them together. */
	prepare(chars, font, { bits }) {
		const out: Char[] = [];
		const has = (c: number) => font.glyph(c) !== 0;
		/** Where the last syllable starts in out, or -1 if something came after it. */
		let last = -1;
		for (let i = 0; i < chars.length;) {
			const c = chars[i]!;
			const code = c.code;
			const next = chars[i + 1]?.code ?? 0;
			const start = out.length;
			if (code === 0x302e || code === 0x302f) {
				// A tone mark goes before its syllable, unless it is made to overlap it.
				const spacing = !has(code) || font.advance(font.glyph(code)) !== 0;
				i++;
				if (last >= 0) {
					out.splice(spacing ? last : start, 0, c);
					if (spacing) mergeChars(out, last, out.length, chars, i);
				} else if (has(CIRCLE)) {
					const circle = font.char(c, CIRCLE);
					out.push(...(spacing ? [c, circle] : [circle, c]));
				} else out.push(c);
				last = -1;
				continue;
			}
			last = start;
			let parts: Char[] = [];
			if (isL(code) && isV(next)) {
				const t = isT(chars[i + 2]?.code ?? 0) ? chars[i + 2]!.code : 0;
				parts = chars.slice(i, i + (t ? 3 : 2));
				const whole =
					S_BASE + ((code - L_BASE) * V_COUNT + next - V_BASE) * T_COUNT + (t ? t - T_BASE : 0);
				if (
					code <= 0x1112 &&
					between(next, V_BASE, 0x1175) &&
					(t === 0 || between(t, 0x11a8, 0x11c2)) &&
					has(whole)
				) {
					mergeChars(parts, 0, parts.length);
					out.push(font.char(parts[0]!, whole));
					i += parts.length;
					continue;
				}
				i += parts.length;
			} else if (between(code, S_BASE, 0xd7a3)) {
				const t = (code - S_BASE) % T_COUNT;
				const open = t === 0 && isT(next);
				if (open && next <= 0x11c2 && has(code + next - T_BASE)) {
					mergeChars(chars, i, i + 2);
					out.push(font.char(c, code + next - T_BASE));
					i += 2;
					continue;
				}
				i++;
				if (!has(code) || open) {
					const v = Math.trunc((code - S_BASE) / T_COUNT);
					const codes = [
						L_BASE + Math.trunc(v / V_COUNT),
						V_BASE + (v % V_COUNT),
						...(t ? [T_BASE + t] : []),
					];
					if (codes.every(has)) {
						parts = codes.map((p) => font.char(c, p));
						if (open && has(code)) parts.push(chars[i++]!);
					}
				}
				if (parts.length === 0) {
					out.push(c);
					if (!has(code)) last = -1;
					continue;
				}
			} else {
				out.push(c);
				i++;
				last = -1;
				continue;
			}
			parts.forEach((p, k) => (p.mask |= bits.get(JAMO[k]!) ?? 0));
			out.push(...parts);
			mergeChars(out, start, out.length, chars, i);
		}
		return out;
	},
	mask(chars, { bits }) {
		// Fonts have used calt for what the jamo features do.
		const calt = bits.get('calt') ?? 0;
		if (calt > 1)
			for (const c of chars) if (isL(c.code) || isV(c.code) || isT(c.code)) c.mask &= ~calt;
	},
};

// ---- Which script gets which ----

/** Scripts whose letters join as Arabic's do. */
const JOINED = 'Adlm Chrs Rohg Mand Mani Mong Nkoo Ougr Phag Phlp Sogd';
/** Scripts for the Universal Shaping Engine. */
const UNIVERSAL = `Adlm Ahom Bali Batk Berf Bhks Brah Bugi Buhd Cakm Cham Chrs Cpmn Diak Dogr Dupl Egyp Elym Gara Gong Gonm
Gran Gukh Hano Hmng Hmnp Java Jurc Kali Kawi Khar Khoj Kits Krai Kthi Lana Lepc Limb Mahj Maka Mand Mani
Marc Medf Modi Mong Mtei Mult Nagm Nand Newa Nkoo Onao Ougr Pcun Phag Phlp Plrd Rjng Rohg Saur Seal Shrd
Sidd Sidt Sind Sinh Sogd Sogo Soyo Sund Sunu Sylo Tagb Takr Tale Tavt Tayo Tfng Tglg Tibt Tirh Tnsa Todr
Tols Toto Tutg Vith Wcho Yezi Zanb`;
for (const script of 'Cprt Khar Phnx Nkoo Lydi Avst Armi Phli Prti Sarb Orkh Samr Mand Merc Mero Mani Mend Nbat Narb Palm Phlp Hatr Adlm Rohg Sogo Sogd Elym Chrs Yezi Ougr Gara Sidt'.split(
	' ',
))
	RIGHT_TO_LEFT.set(script, true);
for (const script of ['Hung', 'Ital', 'Runr', 'Tfng']) RIGHT_TO_LEFT.set(script, false);

SCRIPTS.push(
	...'Thai Laoo Hang Khmr Mymr'.split(' '),
	...Object.keys(CONFIGS),
	...UNIVERSAL.split(/\s/),
);
addShapers((script, tag) => {
	if (script === 'Thai' || script === 'Laoo') return thai;
	if (script === 'Hang') return hangul;
	if (script === 'Khmr') return khmer;
	if (tag === 'DFLT' || tag === 'latn') return undefined;
	if (script === 'Mymr') return tag === 'mymr' ? undefined : myanmar;
	if (script in CONFIGS && !tag.endsWith('3')) return indic;
	return script in CONFIGS || UNIVERSAL.includes(script) ? universal : undefined;
});
