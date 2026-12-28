/* oxlint-disable bombshell-dev/max-params -- these run per syllable or per glyph, where an options object would cost. */
/**
 * Shaping, the part that depends on the text rather than the font: splitting it into runs of one script, choosing which
 * characters stand for it in this font, and asking engine/ to do the rest. It follows HarfBuzz step by step, because
 * its results are what fonts are tested against.
 */
import {
	CLASS_SHIFT,
	compose,
	decompose,
	DIGIT,
	EXTENDS,
	HIDDEN,
	IGNORABLE,
	MARK,
	properties,
	SPACE_SHIFT,
	ZWJ,
} from './unicode.ts';

export interface Engine {
	readonly memory: WebAssembly.Memory;
	glyph(c: number): number;
	variant(c: number, selector: number): number;
	glyphAdvance(g: number): number;
	tableAt(tag: number): number;
	extent(g: number, side: number): number;
	script(i: number): number;
	scratch(bytes: number): number;
	plan(bytes: number): number;
	start(plan: number, n: number): number;
	resume(n: number): number;
	position(): void;
	count(): number;
}

/** A record's size and fields in 32-bit words; engine/buffer.zena says what they hold. */
export const RECORD = 9;
export const F_MASK = 1;
export const F_CLUSTER = 2;
export const F_PROPS = 3;
export const F_CHAR = 4;
export const F_ADVANCE = 5;

/** OpenType features by tag: 0 turns one off, 1 on, and more picks an alternate. */
export type Features = Readonly<Record<string, number>>;

export type Direction = 'ltr' | 'rtl';

export interface ShapeOptions {
	/** Defaults to left to right. Text with both needs splitting where the direction changes, which this doesn't do. */
	direction?: Direction | undefined;
	/** A BCP 47 tag, for fonts that draw some letters differently in some languages. */
	language?: string | undefined;
	features?: Features | undefined;
}

/** How many numbers `Shaped.glyphs` has for each glyph: its id, the text index it is for, advance, x and y offsets. */
export const GLYPH = 5;

export interface Shaped {
	/** In font units, as everything here is. */
	advance: number;
	/** From left to right, GLYPH numbers each. */
	glyphs: number[];
}

/** A character on its way to becoming a glyph. */
export interface Char {
	code: number;
	glyph: number;
	cluster: number;
	mask: number;
	/** unicode.ts's properties. */
	props: number;
	syllable: number;
}

/**
 * Features that share lookup flags, as names in the order they apply in. `|` ends a stage. `!n` ends one too, and has
 * the shaper's pause() called with n there. A name after `~` is on only where the shaper sets its bits.
 */
export type FeatureGroup = readonly [flags: number, names: string];

/** What a script needs that Latin doesn't. The hooks are listed in the order they are called. */
export interface ScriptShaper {
	/** These go before the features every script gets. */
	features?(script: string): readonly FeatureGroup[];
	/** Features every script gets, except this one. */
	off?: string;
	/** A feature every script gets, but here some characters may need to be kept out of. */
	apart?: string;
	/** When marks lose their width: PLAN_ZERO_EARLY, PLAN_ZERO_LATE (the default) or 0 for never. */
	zeroMarks?: number;
	/** The script GPOS has to be for, or it isn't used. */
	gpos?: string;
	/**
	 * Whether to take characters apart even when the font has them whole, and put them together again after. When false they
	 * never go together. Left out, only what has marks after it comes apart.
	 */
	thorough?: boolean;
	/** It has nothing to do with fallback.ts. */
	strict?: boolean;
	/** Features the caller asks for wait until all others are done. */
	userLast?: boolean;
	prepare?(chars: Char[], font: ScriptFont, plan: Plan): Char[];
	decompose?(c: number): readonly [number, number] | undefined;
	/** Puts the marks from start to end, which are in canonical order, in the script's own. */
	sortMarks?(chars: Char[], start: number, end: number): void;
	compose?(a: number, b: number, plan: Plan): number;
	mask?(chars: Char[], plan: Plan): void;
	/** Changes the n records at `at`, a word index, and returns how many there are now. */
	pause?(id: number, at: number, n: number, font: ScriptFont, plan: Plan): number;
	/** `props` has the CHAR word of each glyph. */
	finish?(shaped: Shaped, props: readonly number[], font: ScriptFont): Shaped;
}

/** What shapers can ask of a font. */
export interface ScriptFont {
	readonly unitsPerEm: number;
	words(): Int32Array;
	/** Makes room for n records where the run is. */
	reserve(n: number): void;
	glyph(c: number): number;
	advance(g: number): number;
	/** A side of a glyph's outline: 0 its left, 1 its width, 2 its top, 3 its bottom from there. */
	extent(g: number, side: number): number;
	/** Where a table is in bytes, by its index in WOFF2's list of tags, or 0. */
	table(tag: number): number;
	/** A copy of `from` that stands for another character. */
	char(from: Char, code: number): Char;
	/** Adds a plan with just one feature and returns the word indices its GSUB lookups are between. */
	lookups(plan: Plan, feature: string): readonly [start: number, end: number];
}

/** Finds the shaper for a script. The tag is what GSUB has the script under, if it does, and `has` tells its features. */
type FindShaper = (
	script: string,
	tag: string,
	has: (feature: string) => boolean,
) => ScriptShaper | undefined;
const finders: FindShaper[] = [];
/** rtl.ts and complex.ts add theirs when they load. */
export function addShapers(find: FindShaper): void {
	finders.push(find);
}
type Fallback = (at: number, n: number, font: ScriptFont, plan: Plan) => void;
let fallback: Fallback | undefined;
/** fallback.ts puts itself here. It is for runs whose plan has `kern` or `placeMarks`. */
export function setFallback(use: Fallback): void {
	fallback = use;
}
/** The scripts that text is split by even if the font has no rules for them. rtl.ts and complex.ts add theirs. */
export const SCRIPTS: string[] = [];
/** The scripts that run right to left, or, when false, either way. */
export const RIGHT_TO_LEFT = new Map<string, boolean>();
/** Characters to draw as another one when the text runs right to left. rtl.ts has the rest. */
export const MIRRORED = new Map<number, number>();
for (const [a, b] of ['()', '<>', '[]', '{}', '«»', '‹›'])
	mirror(a!.charCodeAt(0), b!.charCodeAt(0));
export function mirror(a: number, b: number): void {
	MIRRORED.set(a, b).set(b, a);
}

/** Lookup flags, which engine/otl.zena explains. */
export const F_SEE_ZWJ = 2;
export const F_SEE_JOINERS = 3;
const F_RANDOM = 4;
export const F_IN_SYLLABLE = 8;
const PLAN_LEFTWARD = 1;
export const PLAN_ZERO_EARLY = 2;
const PLAN_ZERO_LATE = 4;
/** What the engine adds to a feature's flags in a request when GPOS has it. */
const IN_GPOS = 0x200;
/** Where a plan has its lookups and script tags, in words. */
const P_GSUB = 1;
const P_GPOS = 2;
const P_END = 3;
const P_SCRIPTS = 4;

/** Tables, by their index in WOFF2's list of tags. */
export const T_KERN = 19;
const T_GPOS = 27;

/** Every script gets these. Marks see joiners so that one can keep a mark off a letter. */
const COMMON = 'abvm blwm ccmp locl rlig calt clig curs dist kern liga rclt'.split(' ');
const MARKS = ['mark', 'mkmk'];

const tag = (s: string) =>
	(s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3) | 0;
export const untag = (t: number) =>
	String.fromCharCode(t >>> 24, (t >> 16) & 255, (t >> 8) & 255, t & 255);

/** Script tags that aren't the script's own name in lowercase, the newer first. */
const SCRIPT_TAGS: Readonly<Record<string, string>> = {
	Beng: 'bng3bng2beng',
	Deva: 'dev3dev2deva',
	Gujr: 'gjr3gjr2gujr',
	Guru: 'gur3gur2guru',
	Hira: 'kana',
	Knda: 'knd3knd2knda',
	Laoo: 'lao ',
	Mlym: 'mlm3mlm2mlym',
	Mymr: 'mym2mymr',
	Nkoo: 'nko ',
	Orya: 'ory3ory2orya',
	Taml: 'tml3tml2taml',
	Telu: 'tel3tel2telu',
	Vaii: 'vai ',
	Yiii: 'yi  ',
};

/** The languages fonts have letterforms for, by the tags OpenType gives them. */
const LANGUAGES: Readonly<Record<string, string>> = {
	az: 'AZE ',
	bg: 'BGR ',
	ca: 'CAT ',
	crh: 'CRT ',
	kk: 'KAZ ',
	mk: 'MKD ',
	mo: 'MOL ',
	nl: 'NLD ',
	pl: 'PLK ',
	ro: 'ROM ',
	ru: 'RUS ',
	sr: 'SRB ',
	tr: 'TRK ',
	tt: 'TAT ',
	fa: 'FAR ',
	ur: 'URD ',
	sd: 'SND ',
	ja: 'JAN ',
	ko: 'KOR ',
	zh: 'ZHS ',
	mr: 'MAR ',
	ne: 'NEP ',
	sa: 'SAN ',
	vi: 'VIT ',
};

export interface Plan {
	address: number;
	/** What every character starts with. */
	mask: number;
	/** The mask bits of each feature. */
	bits: Map<string, number>;
	script: string;
	language: string;
	/** The tag it is under in GSUB. */
	tag: string;
	shaper: ScriptShaper | undefined;
	rtl: boolean;
	leftward: boolean;
	/** GPOS has places for marks. */
	marks: boolean;
	/** There is kerning, but not in GPOS. */
	kern: boolean;
	/** There is no GPOS to place marks. */
	placeMarks: boolean;
	/** Whatever the shaper keeps. */
	state: unknown;
}

interface Known {
	glyph: number;
	props: number;
	script: string;
}

/** Characters below this need none of the general path if the font has them. */
const SIMPLE = 0x300;
const KNOWN = 1 << 16;
const LATIN = 1 << 17;

const scriptTests = new Map<string, RegExp>();
/** What tells a script's characters. */
function isIn(script: string): RegExp {
	let test = scriptTests.get(script);
	if (!test) {
		try {
			test = new RegExp(`\\p{Script=${script}}`, 'u');
		} catch {
			// The tag isn't a script's, or it is newer than this JavaScript engine.
			test = /(?!)/;
		}
		scriptTests.set(script, test);
	}
	return test;
}

const isShared = /[\p{Script=Zyyy}\p{Script=Zinh}]/u;
const isLetter = /\p{L}/u;
const isPictograph = /\p{ExtPict}/u;
const isSelector = (c: number) =>
	(c >= 0xfe00 && c <= 0xfe0f) ||
	(c >= 0xe0100 && c <= 0xe01ef) ||
	(c >= 0x180b && c <= 0x180f && c !== 0x180e);
const isFlag = (c: number) => c >= 0x1f1e6 && c <= 0x1f1ff;

/** Spaces a font without them gets: an em over this, one of the last three, or 0 for its own. engine/shape.zena has them. */
const FIGURE = 20;
const PUNCTUATION = 21;
const NARROW = 22;
const MEDIUM = 23;
const SPACES: Readonly<Record<number, number>> = {
	0xa0: 0,
	0x2000: 2,
	0x2001: 1,
	0x2002: 2,
	0x2003: 1,
	0x2004: 3,
	0x2005: 4,
	0x2006: 6,
	0x2007: FIGURE,
	0x2008: PUNCTUATION,
	0x2009: 5,
	0x200a: 16,
	0x202f: NARROW,
	0x205f: MEDIUM,
	0x3000: 1,
};

/** Scripts that need nothing of their own, and those whose shapers are in rtl.ts. The others are in complex.ts. */
const PLAIN_SCRIPTS = 'Latn Cyrl Grek Armn Geor Ethi Cher Cans Hani Hira Kana Bopo Yiii';
const RTL_SCRIPTS = 'Arab Hebr Syrc Thaa';
/** A letter of each script whose text needs work even in a font with no rules for it: Hebrew's and Arabic's, then others. */
const RTL_PROBES = [0x5d0, 0x627];
const PROBES = [
	0x905, 0x985, 0xa05, 0xa85, 0xb05, 0xb85, 0xc05, 0xc85, 0xd05, 0xd85, 0xe01, 0xe81, 0xf40, 0x1000,
	0x1100, 0x1780, 0xac00,
];

export class Shaper implements ScriptFont {
	readonly #x: Engine;
	readonly unitsPerEm: number;
	/** The scripts the font has rules for. */
	readonly #scripts = new Set<string>();
	readonly #known = new Map<number, Known>();
	/** For characters below SIMPLE: 0 when not looked up, -1 for the general path, else its glyph and flags. */
	readonly #simple = new Int32Array(SIMPLE);
	readonly #plans = new Map<string, Plan>();
	/** The last plan used that had no features of the caller's. */
	#last: Plan | undefined;
	#words = new Int32Array();

	constructor(x: Engine, unitsPerEm: number) {
		this.#x = x;
		this.unitsPerEm = unitsPerEm;
		for (let i = 0, t; (t = x.script(i)) !== 0; i++) {
			const s = untag(t);
			const known = Object.keys(SCRIPT_TAGS).find((k) => SCRIPT_TAGS[k]!.includes(s));
			if (s !== 'DFLT') this.#scripts.add(known ?? s[0]!.toUpperCase() + s.slice(1));
			if (known === 'Hira') this.#scripts.add('Kana');
		}
	}

	/** Loads the shapers the font's scripts need, if they aren't yet. Without them its text is shaped as if it were Latin. */
	prepare(): Promise<void> {
		const has = (c: number) => this.glyph(c) !== 0;
		const modules: Promise<unknown>[] = [];
		const others = [...this.#scripts].filter((name) => !PLAIN_SCRIPTS.includes(name));
		if (others.some((name) => !RTL_SCRIPTS.includes(name)) || PROBES.some(has))
			modules.push(import('./complex.ts'));
		else if (others.length > 0 || RTL_PROBES.some(has)) modules.push(import('./rtl.ts'));
		if (this.table(T_KERN) !== 0 || this.table(T_GPOS) === 0) modules.push(import('./fallback.ts'));
		return Promise.all(modules).then(() => this.#known.clear());
	}

	/** Forgets the plans, which the engine drops when the font's axes move. */
	reset(): void {
		this.#plans.clear();
		this.#last = undefined;
	}

	/** Shapes one line of text. */
	shape(text: string, options: ShapeOptions = {}): Shaped {
		return (
			(options.direction !== 'rtl' && this.#shapeSimple(text, options)) ||
			this.#shapeRuns(text, options)
		);
	}

	/** What the characters of text take on their own, with nothing between them. */
	width(text: string): number {
		let width = 0;
		for (const c of text) width += this.#x.glyphAdvance(this.glyph(c.codePointAt(0)!));
		return width;
	}

	words(): Int32Array {
		return this.#memory();
	}

	reserve(n: number): void {
		check(this.#x.scratch(n * RECORD * 4));
	}

	glyph(c: number): number {
		return this.#know(c).glyph;
	}

	advance(g: number): number {
		return this.#x.glyphAdvance(g);
	}

	extent(g: number, side: number): number {
		return this.#x.extent(g, side);
	}

	table(tag: number): number {
		return this.#x.tableAt(tag);
	}

	lookups({ script, language }: Plan, feature: string): readonly [number, number] {
		const at = this.#request(script, language, 0, [tag(feature), 1, 0]).address >> 2;
		const words = this.#memory();
		return [words[at + P_GSUB]! >> 2, words[at + P_GPOS]! >> 2];
	}

	#memory(): Int32Array {
		const { buffer } = this.#x.memory;
		if (this.#words.buffer !== buffer) this.#words = new Int32Array(buffer);
		return this.#words;
	}

	/** One run of Latin letters, digits and punctuation, all of which the font has. Returns undefined when it isn't. */
	#shapeSimple(text: string, options: ShapeOptions): Shaped | undefined {
		const n = text.length;
		const simple = this.#simple;
		let all = 0;
		for (let i = 0; i < n; i++) {
			const c = text.charCodeAt(i);
			if (c >= SIMPLE) return undefined;
			all |= simple[c] || this.#lookSimple(c);
		}
		if (all < 0) return undefined;
		const plan = this.#plan(all & LATIN ? 'Latn' : '', false, false, options);
		const at = check(this.#x.scratch(n * RECORD * 4)) >> 2;
		const words = this.#memory();
		for (let i = 0, r = at; i < n; i++, r += RECORD) {
			words[r] = simple[text.charCodeAt(i)]! & 0xffff;
			words[r + F_MASK] = plan.mask;
			words[r + F_CLUSTER] = i;
			words[r + F_PROPS] = 0;
			words[r + F_CHAR] = 0;
		}
		check(this.#x.start(plan.address, n));
		return this.#finish(at, plan);
	}

	#lookSimple(c: number): number {
		const { glyph, props, script } = this.#know(c);
		return (this.#simple[c] =
			glyph === 0 || props & IGNORABLE ? -1 : glyph | KNOWN | (script === 'Latn' ? LATIN : 0));
	}

	#scriptOf(s: string): string {
		for (const names of [this.#scripts, SCRIPTS])
			for (const name of names) if (isIn(name).test(s)) return name;
		return 'Zzzz';
	}

	#know(c: number): Known {
		let known = this.#known.get(c);
		if (!known) {
			const s = String.fromCodePoint(c);
			known = {
				glyph: this.#x.glyph(c),
				props: properties(c),
				script: isShared.test(s) ? '' : this.#scriptOf(s),
			};
			this.#known.set(c, known);
		}
		return known;
	}

	/** Has the engine make a plan, and returns where it and the request for it are. */
	#request(
		script: string,
		language: string,
		flags: number,
		features: readonly number[],
	): { address: number; at: number } {
		const scripts = script ? (SCRIPT_TAGS[script] ?? script.toLowerCase()).match(/.{4}/g)! : [];
		const spoken = LANGUAGES[language.toLowerCase().split('-')[0]!];
		const request = [
			flags,
			scripts.length,
			...scripts.map(tag),
			...(spoken ? [1, tag(spoken)] : [0]),
			features.length / 3,
			...features,
		];
		const at = (check(this.#x.scratch(request.length * 4)) >> 2) + request.length - features.length;
		this.#memory().set(request, at - request.length + features.length);
		return { address: check(this.#x.plan(request.length * 4)), at };
	}

	/** `rtl` is how the text runs and `leftward` how it is shaped, which differ when a script runs the other way. */
	#plan(
		script: string,
		rtl: boolean,
		leftward: boolean,
		{ language = '', features }: ShapeOptions,
	): Plan {
		const last = this.#last;
		if (
			last?.script === script &&
			last.rtl === rtl &&
			last.leftward === leftward &&
			last.language === language &&
			!features
		)
			return last;
		const key = `${script}${rtl}${leftward}${language}${features ? JSON.stringify(features) : ''}`;
		let plan = this.#plans.get(key);
		if (plan) {
			if (!features) this.#last = plan;
			return plan;
		}
		let shaper: ScriptShaper | undefined;
		let gsub = '';
		if (finders.length > 0 && script !== '' && !PLAIN_SCRIPTS.includes(script)) {
			const at = this.#request(script, language, 0, []).address >> 2;
			const chosen = this.#memory()[at + P_SCRIPTS]!;
			if (chosen !== 0) gsub = untag(chosen);
			const has = (feature: string) => {
				const { at } = this.#request(script, language, 0, [tag(feature), 1, 0]);
				return this.#memory()[at + 2] !== 0;
			};
			for (const find of finders) shaper ??= find(script, gsub, has);
		}
		const bits = new Map<string, number>();
		// Bit 0 is for what is on everywhere.
		let mask = 1;
		let next = 1;
		const words: number[] = [];
		const user = { ...features };
		/** Adds a feature that is on, on everywhere to begin with unless `some`. `apart` gives it bits of its own. */
		const add = (name: string, flags = 0, some = false, value = 1, apart = false) => {
			if (bits.has(name)) return;
			if (name in user) {
				value = user[name]!;
				some = apart = false;
			} else if (name === shaper?.off) value = 0;
			let bit = 0;
			if (value > 0) {
				bit = 1;
				if (some || apart || value > 1) {
					const size = 32 - Math.clz32(value);
					bit = ((1 << size) - 1) << next;
					if (!some) mask |= value << next;
					next += size;
				}
				words.push(tag(name), bit, flags);
			}
			bits.set(name, bit);
		};
		const pause = (id = 0) => words.push(0, id, 0);
		add('rvrn');
		pause();
		if (rtl) {
			add('rtla');
			add('rtlm', 0, true);
		} else {
			add('ltra');
			add('ltrm');
		}
		for (const f of ['frac', 'numr', 'dnom']) add(f, 0, true);
		add('rand', F_RANDOM, false, 255);
		for (const [flags, names] of shaper?.features?.(script) ?? []) {
			for (const name of names.split(/\s+/)) {
				if (name === '|') pause();
				else if (name[0] === '!') pause(+name[1]!);
				else if (name[0] === '~') add(name.slice(1), flags, true);
				else add(name, flags);
			}
		}
		for (const f of COMMON) add(f, 0, false, 1, f === shaper?.apart);
		for (const f of MARKS) add(f, F_SEE_JOINERS);
		if (shaper?.userLast) pause();
		for (const f of Object.keys(user)) add(f);
		const zeroMarks = shaper?.zeroMarks ?? PLAN_ZERO_LATE;
		const { address, at } = this.#request(
			script,
			language,
			(leftward ? PLAN_LEFTWARD : 0) | zeroMarks,
			words,
		);
		const memory = this.#memory();
		const p = address >> 2;
		let gpos = this.table(T_GPOS) !== 0;
		if (shaper?.gpos && untag(memory[p + P_SCRIPTS + 1]!) !== shaper.gpos) {
			memory[p + P_END] = memory[p + P_GPOS]!;
			gpos = false;
		}
		const inGpos = (feature: string) =>
			(memory[at + words.indexOf(tag(feature)) + 2]! & IN_GPOS) !== 0;
		const marks = inGpos('mark');
		const strict = shaper?.strict ?? false;
		const kern =
			!strict && bits.get('kern') !== 0 && !(gpos && inGpos('kern')) && this.table(T_KERN) !== 0;
		plan = {
			address,
			mask,
			bits,
			script,
			language,
			tag: gsub,
			shaper,
			rtl,
			leftward,
			marks,
			kern,
			placeMarks: !strict && !gpos,
			state: undefined,
		};
		this.#plans.set(key, plan);
		return plan;
	}

	#shapeRuns(text: string, options: ShapeOptions): Shaped {
		const runs: Shaped[] = [];
		let rtl = options.direction ? options.direction === 'rtl' : undefined;
		let chars: Char[] = [];
		let script = '';
		const flush = () => {
			rtl ??= RIGHT_TO_LEFT.get(script) ?? false;
			if (chars.length > 0) runs.push(this.#shapeRun(chars, script, rtl, options));
			chars = [];
		};
		for (let i = 0; i < text.length;) {
			const code = text.codePointAt(i)!;
			const known = this.#know(code);
			// Punctuation, spaces and marks go with the letters before them, or after at the start.
			if (
				known.script !== '' &&
				known.script !== script &&
				!(known.props & MARK && script !== '')
			) {
				if (script !== '') flush();
				script = known.script;
			}
			chars.push({
				code,
				glyph: known.glyph,
				cluster: i,
				mask: 0,
				props: known.props,
				syllable: 0,
			});
			i += code > 0xffff ? 2 : 1;
		}
		flush();
		if (rtl) runs.reverse();
		if (runs.length === 1) return runs[0]!;
		const glyphs = runs.flatMap((run) => run.glyphs);
		const advance = runs.reduce((sum, run) => sum + run.advance, 0);
		return { advance, glyphs };
	}

	#shapeRun(chars: Char[], script: string, rtl: boolean, options: ShapeOptions): Shaped {
		joinGraphemes(chars);
		const leftward = (RIGHT_TO_LEFT.get(script) ?? false) && (rtl || !isNumeric(chars));
		if (leftward !== rtl) chars = reverseGraphemes(chars);
		const plan = this.#plan(script, rtl, leftward, options);
		const { shaper } = plan;
		for (const c of chars) c.mask = plan.mask;
		if (shaper?.prepare) chars = shaper.prepare(chars, this, plan);
		if (rtl) this.#mirror(chars, plan);
		chars = this.#normalize(chars, plan);
		maskFractions(chars, plan, leftward);
		shaper?.mask?.(chars, plan);
		let n = chars.length;
		const at = check(this.#x.scratch(n * RECORD * 4)) >> 2;
		const words = this.#memory();
		chars.forEach((c, i) => {
			const r = at + i * RECORD;
			words[r] = c.glyph;
			words[r + F_MASK] = c.mask;
			words[r + F_CLUSTER] = c.cluster;
			words[r + F_PROPS] = c.syllable << 24;
			words[r + F_CHAR] = c.props;
		});
		let stop = check(this.#x.start(plan.address, n));
		while (stop !== 0) {
			n = shaper!.pause!(stop, at, this.#x.count(), this, plan);
			stop = check(this.#x.resume(n));
		}
		return this.#finish(at, plan);
	}

	#finish(at: number, plan: Plan): Shaped {
		this.#x.position();
		if (plan.kern || plan.placeMarks) fallback?.(at, this.#x.count(), this, plan);
		return this.#read(plan);
	}

	/** Swaps brackets and the like for the ones facing the other way. */
	#mirror(chars: Char[], plan: Plan): void {
		for (const c of chars) {
			const other = MIRRORED.get(c.code);
			const glyph = other && this.glyph(other);
			if (glyph) {
				c.code = other;
				c.glyph = glyph;
			} else c.mask |= plan.bits.get('rtlm') ?? 0;
		}
	}

	// ---- Normalization: HarfBuzz's, which prefers whatever form of a character the font has. ----

	#normalize(chars: Char[], plan: Plan): Char[] {
		const { shaper } = plan;
		const brief = !shaper?.thorough;
		const whole = shaper?.thorough === false;
		if (brief && chars.every((c) => c.glyph !== 0 && !(c.props & MARK))) return chars;
		const out: Char[] = [];
		let marks = false;
		for (let i = 0; i < chars.length;) {
			// A character with marks after it comes apart as far as the font allows, others only if they have to.
			let end = i + 1;
			while (end < chars.length && chars[end]!.props & MARK) end++;
			const alone = end === i + 1;
			if (!alone) {
				marks = true;
				if (chars.slice(i, end).some((c) => isSelector(c.code))) {
					this.#select(chars.slice(i, end), out);
					i = end;
				}
			}
			for (; i < end; i++)
				this.#takeApart(chars[i]!, whole || (alone && brief), out, shaper?.decompose ?? decompose);
		}
		if (!marks) return out;
		sortMarks(out, shaper);
		return whole ? out : this.#putTogether(out, plan);
	}

	/** A character with a variation selector after it takes the glyph for the two, if there is one, and nothing comes apart. */
	#select(chars: readonly Char[], out: Char[]): void {
		let last: Char | undefined;
		for (const c of chars) {
			const glyph =
				last && isSelector(c.code) && !isSelector(last.code)
					? this.#x.variant(last.code, c.code)
					: 0;
			if (glyph !== 0) last!.glyph = glyph;
			else out.push(c);
			last = c;
		}
	}

	#takeApart(c: Char, shortest: boolean, out: Char[], undo: typeof decompose): void {
		if (shortest && c.glyph !== 0) {
			out.push(c);
			return;
		}
		if (this.#split(c, c.code, shortest, out, undo)) return;
		if (c.glyph === 0) {
			const space = SPACES[c.code];
			if (space !== undefined && this.glyph(32) !== 0) {
				c.glyph = this.glyph(32);
				c.props |= space << SPACE_SHIFT;
			} else if (c.code === 0x2011) c.glyph = this.glyph(0x2010);
		}
		out.push(c);
	}

	/** Pushes what `code` comes apart into, if the font has all of it. */
	#split(
		from: Char,
		code: number,
		shortest: boolean,
		out: Char[],
		undo: typeof decompose,
	): boolean {
		const parts = undo(code);
		if (!parts) return false;
		const [a, b] = parts;
		if (b !== 0 && this.glyph(b) === 0) return false;
		const has = this.glyph(a) !== 0;
		if ((shortest && has) || !this.#split(from, a, shortest, out, undo)) {
			if (!has) return false;
			out.push(this.char(from, a));
		}
		if (b !== 0) out.push(this.char(from, b));
		return true;
	}

	char(from: Char, code: number): Char {
		const { glyph, props } = this.#know(code);
		return { code, glyph, cluster: from.cluster, mask: from.mask, props, syllable: from.syllable };
	}

	#putTogether(chars: Char[], plan: Plan): Char[] {
		const { shaper } = plan;
		const out: Char[] = [];
		let starter = -1;
		for (const c of chars) {
			const last = out[out.length - 1];
			if (
				c.props & MARK &&
				starter >= 0 &&
				(starter === out.length - 1 || classOf(last!) < classOf(c))
			) {
				const from = out[starter]!;
				const whole = shaper?.compose
					? shaper.compose(from.code, c.code, plan)
					: compose(from.code, c.code);
				if (whole !== 0 && this.glyph(whole) !== 0) {
					out[starter] = this.char(from, whole);
					continue;
				}
			}
			out.push(c);
			if (classOf(c) === 0) starter = out.length - 1;
		}
		return out;
	}

	#read({ shaper, leftward }: Plan): Shaped {
		const n = this.#x.count();
		const words = this.#memory();
		const at = check(this.#x.scratch(0)) >> 2;
		const glyphs: number[] = [];
		const props: number[] | undefined = shaper?.finish && [];
		let advance = 0;
		for (let i = 0; i < n; i++) {
			const r = at + (leftward ? n - 1 - i : i) * RECORD;
			if (words[r]! < 0) {
				// Something the font has no way not to show. What is next to it takes over its cluster if that is lower.
				const cluster = words[r + F_CLUSTER]!;
				let k = glyphs.length - GLYPH + 1;
				if (k < 0) {
					const step = leftward ? -RECORD : RECORD;
					const next = words[r + step + F_CLUSTER];
					for (let m = i + 1, q = r + step; m < n && words[q + F_CLUSTER] === next; m++, q += step)
						words[q + F_CLUSTER] = cluster;
				}
				for (const last = glyphs[k]!; k > 0 && last > cluster && glyphs[k] === last; k -= GLYPH)
					glyphs[k] = cluster;
				continue;
			}
			const width = words[r + F_ADVANCE]!;
			advance += width;
			glyphs.push(
				words[r]!,
				words[r + F_CLUSTER]!,
				width,
				words[r + F_ADVANCE + 1]!,
				words[r + F_ADVANCE + 2]!,
			);
			props?.push(words[r + F_CHAR]!);
		}
		const shaped = { advance, glyphs };
		return props ? shaper!.finish!(shaped, props, this) : shaped;
	}
}

export const classOf = (c: Char) => (c.props >> CLASS_SHIFT) & 0xff;

/** Gives every character of a grapheme the first one's cluster. */
function joinGraphemes(chars: Char[]): void {
	for (let i = 1; i < chars.length; i++) {
		const c = chars[i]!;
		const last = chars[i - 1]!;
		const flags = isFlag(c.code) && isFlag(last.code) && !(last.props & EXTENDS);
		const joined = last.props & ZWJ && isPictograph.test(String.fromCodePoint(c.code));
		if (flags || joined) c.props |= EXTENDS;
		if (c.props & EXTENDS) c.cluster = last.cluster;
	}
}

/** Digits and flags run to the right even in a script that doesn't, unless there are letters too. */
function isNumeric(chars: readonly Char[]): boolean {
	return (
		chars.some((c) => c.props & DIGIT || isFlag(c.code)) &&
		!chars.some((c) => isLetter.test(String.fromCodePoint(c.code)))
	);
}

function reverseGraphemes(chars: readonly Char[]): Char[] {
	const out: Char[] = [];
	for (let end = chars.length; end > 0;) {
		let start = end - 1;
		while (start > 0 && chars[start]!.props & EXTENDS) start--;
		out.push(...chars.slice(start, end));
		end = start;
	}
	return out;
}

/** Puts marks in canonical order, and lets lookups pass over a joiner that didn't keep any out of it. */
function sortMarks(chars: Char[], shaper: ScriptShaper | undefined): void {
	for (let i = 0; i < chars.length; i++) {
		if (classOf(chars[i]!) === 0) continue;
		let end = i + 1;
		while (end < chars.length && classOf(chars[end]!) !== 0) end++;
		if (end - i > 1 && end - i <= 32) {
			chars.splice(i, end - i, ...chars.slice(i, end).sort((a, b) => classOf(a) - classOf(b)));
		}
		if (end - i <= 32) shaper?.sortMarks?.(chars, i, end);
		i = end;
	}
	for (let i = 1; i + 1 < chars.length; i++) {
		if (chars[i]!.code !== 0x34f) continue;
		const after = classOf(chars[i + 1]!);
		if (after === 0 || classOf(chars[i - 1]!) <= after) chars[i]!.props &= ~HIDDEN;
	}
}

/** Turns on the features that make a fraction of digits around U+2044. */
function maskFractions(chars: Char[], { bits }: Plan, leftward: boolean): void {
	const digit = (i: number) => (chars[i]?.props ?? 0) & DIGIT;
	for (let i = 0; i < chars.length; i++) {
		if (chars[i]!.code !== 0x2044 || !digit(i - 1) || !digit(i + 1)) continue;
		const [before, after] = leftward ? ['dnom', 'numr'] : ['numr', 'dnom'];
		const whole = bits.get('frac') ?? 0;
		chars[i]!.mask |= whole;
		for (let k = i - 1; digit(k); k--) chars[k]!.mask |= whole | (bits.get(before!) ?? 0);
		for (let k = i + 1; digit(k); k++) chars[k]!.mask |= whole | (bits.get(after!) ?? 0);
	}
}

export function check(result: number): number {
	if (result < 0) throw new EngineError(-result);
	return result;
}

/** A status from the engine. font.ts turns it into a FontError. */
export class EngineError extends Error {
	readonly status: number;
	constructor(status: number) {
		super();
		this.status = status;
	}
}
