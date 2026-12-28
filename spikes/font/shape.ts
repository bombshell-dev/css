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
	glyphAdvance(g: number): number;
	script(i: number): number;
	scratch(bytes: number): number;
	plan(bytes: number): number;
	start(plan: number, n: number): number;
	resume(): number;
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
	glyphs: Int32Array;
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

/** What a script needs that Latin doesn't. */
export interface ScriptShaper {
	/** Its features, in place of the default none, in stages separated by `|`. */
	features: string;
	compose?(a: number, b: number): number;
}

const F_SEE_JOINERS = 3;
const F_RANDOM = 4;
const PLAN_LEFTWARD = 1;
const PLAN_ZERO_LATE = 4;

/** Every script gets these. Marks see joiners so that one can keep a mark off a letter. */
const COMMON = 'abvm blwm ccmp locl rlig calt clig curs dist kern liga rclt'.split(' ');
const MARKS = ['mark', 'mkmk'];

const tag = (s: string) =>
	((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) | 0;
export const untag = (t: number) => String.fromCharCode(t >>> 24, (t >> 16) & 255, (t >> 8) & 255, t & 255);

/** Script tags that aren't the script's own name in lowercase, the newer first. */
const SCRIPT_TAGS: Readonly<Record<string, string>> = {
	Beng: 'bng2beng',
	Deva: 'dev2deva',
	Gujr: 'gjr2gujr',
	Guru: 'gur2guru',
	Hira: 'kana',
	Knda: 'knd2knda',
	Laoo: 'lao ',
	Mlym: 'mlm2mlym',
	Mymr: 'mym2mymr',
	Nkoo: 'nko ',
	Orya: 'ory2orya',
	Taml: 'tml2taml',
	Telu: 'tel2telu',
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

const RTL_SCRIPTS = 'Arab Hebr Syrc Thaa Nkoo Samr Mand Adlm Rohg Mani Phnx Avst Hatr Sogd Sogo Yezi Chrs Elym Ougr';

interface Plan {
	address: number;
	mask: number;
	bits: Map<string, number>;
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

const isShared = /[\p{Script=Zyyy}\p{Script=Zinh}]/u;
const isPictograph = /\p{ExtPict}/u;
const isFlag = (c: number) => c >= 0x1f1e6 && c <= 0x1f1ff;

/** Spaces a font without them gets: an em over this, or one of the last three. */
const FIGURE = 20;
const PUNCTUATION = 21;
const NARROW = 22;
const MEDIUM = 23;
const PLAIN = 24;
const SPACES: Readonly<Record<number, number>> = {
	0xa0: PLAIN,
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

/** The script of a character the font has no rules for, when that matters. */
function otherScript(_s: string): string {
	return 'Zzzz';
}

function mirrored(_c: number): number {
	return 0;
}

export class Shaper {
	readonly #x: Engine;
	readonly #unitsPerEm: number;
	/** The scripts the font has rules for, and what tells their characters. */
	readonly #scripts: [name: string, has: RegExp][] = [];
	readonly #known = new Map<number, Known>();
	/** For characters below SIMPLE: 0 when not looked up, -1 for the general path, else its glyph and flags. */
	readonly #simple = new Int32Array(SIMPLE);
	readonly #plans = new Map<string, Plan>();
	#words = new Int32Array();

	constructor(x: Engine, unitsPerEm: number) {
		this.#x = x;
		this.#unitsPerEm = unitsPerEm;
		const names = new Set<string>();
		for (let i = 0, t; (t = x.script(i)) !== 0; i++) {
			const s = untag(t);
			const known = Object.keys(SCRIPT_TAGS).find((k) => SCRIPT_TAGS[k]!.includes(s));
			names.add(known ?? s[0]!.toUpperCase() + s.slice(1));
			if (known === 'Hira') names.add('Kana');
		}
		for (const name of names) {
			try {
				this.#scripts.push([name, new RegExp(`\\p{Script=${name}}`, 'u')]);
			} catch {
				// DFLT, or a tag that isn't a script's.
			}
		}
	}

	/** Forgets the plans, which the engine drops when the font's axes move. */
	reset(): void {
		this.#plans.clear();
	}

	/** Shapes one line of text. */
	shape(text: string, options: ShapeOptions = {}): Shaped {
		return (options.direction !== 'rtl' && this.#shapeSimple(text, options)) || this.#shapeRuns(text, options);
	}

	/** What the characters of text take on their own, with nothing between them. */
	width(text: string): number {
		let width = 0;
		for (const c of text) width += this.#x.glyphAdvance(this.#glyph(c.codePointAt(0)!));
		return width;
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
		const plan = this.#plan(all & LATIN ? 'Latn' : '', false, options);
		const at = check(this.#x.scratch(n * RECORD * 4)) >> 2;
		const words = this.#memory();
		for (let i = 0, r = at; i < n; i++, r += RECORD) {
			words[r] = (simple[text.charCodeAt(i)]! & 0xffff);
			words[r + F_MASK] = plan.mask;
			words[r + F_CLUSTER] = i;
			words[r + F_PROPS] = 0;
			words[r + F_CHAR] = 0;
		}
		check(this.#x.start(plan.address, n));
		this.#x.position();
		return this.#read([], false);
	}

	#lookSimple(c: number): number {
		const { glyph, props, script } = this.#know(c);
		return (this.#simple[c] = glyph === 0 || props & IGNORABLE ? -1 : glyph | KNOWN | (script === 'Latn' ? LATIN : 0));
	}

	#know(c: number): Known {
		let known = this.#known.get(c);
		if (!known) {
			const s = String.fromCodePoint(c);
			known = {
				glyph: this.#x.glyph(c),
				props: properties(c),
				script: isShared.test(s) ? '' : (this.#scripts.find(([, has]) => has.test(s))?.[0] ?? otherScript(s)),
			};
			this.#known.set(c, known);
		}
		return known;
	}

	#glyph(c: number): number {
		return this.#know(c).glyph;
	}

	#plan(script: string, leftward: boolean, { language = '', features }: ShapeOptions): Plan {
		const key = `${script}${leftward}${language}${features ? JSON.stringify(features) : ''}`;
		let plan = this.#plans.get(key);
		if (plan) return plan;
		const bits = new Map<string, number>();
		// Bit 0 is for what is on everywhere.
		let mask = 1;
		let next = 1;
		const words: number[] = [];
		const user = { ...features };
		/** Adds a feature that is on, on everywhere to begin with unless `some`. */
		const add = (name: string, flags = 0, some = false, value = 1) => {
			if (name in user) {
				value = user[name]!;
				delete user[name];
				some = false;
				if (value === 0) return;
			}
			let bit = 1;
			if (some || value > 1) {
				const size = 32 - Math.clz32(value);
				bit = ((1 << size) - 1) << next;
				if (!some) mask |= value << next;
				next += size;
			}
			bits.set(name, bit);
			words.push(tag(name), bit, flags);
		};
		const pause = (id = 0) => words.push(0, id, 0);
		add('rvrn');
		pause();
		if (leftward) {
			add('rtla');
			add('rtlm', 0, true);
		} else {
			add('ltra');
			add('ltrm');
		}
		for (const f of ['frac', 'numr', 'dnom']) add(f, 0, true);
		add('rand', F_RANDOM, false, 255);
		for (const f of COMMON) add(f);
		for (const f of MARKS) add(f, F_SEE_JOINERS);
		for (const f of Object.keys(user)) add(f);
		const scripts = script ? (SCRIPT_TAGS[script] ?? script.toLowerCase()).match(/.{4}/g)! : [];
		const spoken = LANGUAGES[language.toLowerCase().split('-')[0]!];
		const request = [
			(leftward ? PLAN_LEFTWARD : 0) | PLAN_ZERO_LATE,
			scripts.length,
			...scripts.map(tag),
			...(spoken ? [1, tag(spoken)] : [0]),
			words.length / 3,
			...words,
		];
		const at = check(this.#x.scratch(request.length * 4)) >> 2;
		this.#memory().set(request, at);
		plan = { address: check(this.#x.plan(request.length * 4)), mask, bits };
		this.#plans.set(key, plan);
		return plan;
	}

	#shapeRuns(text: string, options: ShapeOptions): Shaped {
		const leftward = options.direction === 'rtl';
		const runs: Shaped[] = [];
		let chars: Char[] = [];
		let script = '';
		const flush = () => {
			if (chars.length > 0) runs.push(this.#shapeRun(chars, script, leftward, options));
			chars = [];
		};
		for (let i = 0; i < text.length; ) {
			const code = text.codePointAt(i)!;
			const known = this.#know(code);
			// Punctuation, spaces and marks go with the letters before them, or after at the start.
			if (known.script !== '' && known.script !== script) {
				if (script !== '') flush();
				script = known.script;
			}
			chars.push({ code, glyph: known.glyph, cluster: i, mask: 0, props: known.props, syllable: 0 });
			i += code > 0xffff ? 2 : 1;
		}
		flush();
		if (leftward) runs.reverse();
		if (runs.length === 1) return runs[0]!;
		const glyphs = new Int32Array(runs.reduce((n, run) => n + run.glyphs.length, 0));
		let advance = 0;
		let at = 0;
		for (const run of runs) {
			glyphs.set(run.glyphs, at);
			at += run.glyphs.length;
			advance += run.advance;
		}
		return { advance, glyphs };
	}

	#shapeRun(chars: Char[], script: string, leftward: boolean, options: ShapeOptions): Shaped {
		const plan = this.#plan(script, leftward, options);
		for (const c of chars) c.mask = plan.mask;
		joinGraphemes(chars);
		if (leftward) this.#mirror(chars, plan);
		const run = this.#normalize(chars);
		maskFractions(run, plan, leftward);
		const n = run.length;
		const at = check(this.#x.scratch(n * RECORD * 4)) >> 2;
		const words = this.#memory();
		run.forEach((c, i) => {
			const r = at + i * RECORD;
			words[r] = c.glyph;
			words[r + F_MASK] = c.mask;
			words[r + F_CLUSTER] = c.cluster;
			words[r + F_PROPS] = c.syllable << 24;
			words[r + F_CHAR] = c.props;
		});
		check(this.#x.start(plan.address, n));
		this.#x.position();
		return this.#read(run, leftward);
	}

	/** Swaps brackets and the like for the ones facing the other way. */
	#mirror(chars: Char[], plan: Plan): void {
		for (const c of chars) {
			const other = mirrored(c.code);
			const glyph = other && this.#glyph(other);
			if (glyph) {
				c.code = other;
				c.glyph = glyph;
			} else c.mask |= plan.bits.get('rtlm') ?? 0;
		}
	}

	// ---- Normalization: HarfBuzz's, which prefers whatever form of a character the font has. ----

	#normalize(chars: Char[]): Char[] {
		if (chars.every((c) => c.glyph !== 0 && !(c.props & MARK))) return chars;
		const out: Char[] = [];
		let marks = false;
		for (let i = 0; i < chars.length; ) {
			// A character with marks after it comes apart as far as the font allows, others only if they have to.
			let end = i + 1;
			while (end < chars.length && chars[end]!.props & MARK) end++;
			const alone = end === i + 1;
			if (!alone) marks = true;
			for (; i < end; i++) this.#takeApart(chars[i]!, alone, out);
		}
		if (!marks) return out;
		sortMarks(out);
		return this.#putTogether(out);
	}

	#takeApart(c: Char, shortest: boolean, out: Char[]): void {
		if (shortest && c.glyph !== 0) {
			out.push(c);
			return;
		}
		if (this.#split(c, c.code, shortest, out)) return;
		if (c.glyph === 0) {
			const space = SPACES[c.code];
			if (space !== undefined && this.#glyph(32) !== 0) {
				c.glyph = this.#glyph(32);
				c.props |= space << SPACE_SHIFT;
			} else if (c.code === 0x2011) c.glyph = this.#glyph(0x2010);
		}
		out.push(c);
	}

	/** Pushes what `code` comes apart into, if the font has all of it. */
	#split(from: Char, code: number, shortest: boolean, out: Char[]): boolean {
		const parts = decompose(code);
		if (!parts) return false;
		const [a, b] = parts;
		if (b !== 0 && this.#glyph(b) === 0) return false;
		const has = this.#glyph(a) !== 0;
		if (!((shortest && has) || this.#split(from, a, shortest, out))) {
			if (!has) return false;
			out.push(this.#char(from, a));
		} else if (shortest && has) out.push(this.#char(from, a));
		if (b !== 0) out.push(this.#char(from, b));
		return true;
	}

	#char(from: Char, code: number): Char {
		const { glyph, props } = this.#know(code);
		return { ...from, code, glyph, props };
	}

	#putTogether(chars: Char[]): Char[] {
		const out: Char[] = [];
		let starter = -1;
		for (const c of chars) {
			const last = out[out.length - 1];
			if (c.props & MARK && starter >= 0 && (starter === out.length - 1 || classOf(last!) < classOf(c))) {
				const from = out[starter]!;
				const whole = compose(from.code, c.code);
				if (whole !== 0 && this.#glyph(whole) !== 0) {
					out[starter] = this.#char(from, whole);
					continue;
				}
			}
			out.push(c);
			if (classOf(c) === 0) starter = out.length - 1;
		}
		return out;
	}

	#read(_run: readonly Char[], leftward: boolean): Shaped {
		const n = this.#x.count();
		const words = this.#memory();
		const at = check(this.#x.scratch(0)) >> 2;
		const glyphs = new Int32Array(n * GLYPH);
		let advance = 0;
		for (let i = 0, to = 0; i < n; i++, to += GLYPH) {
			const r = at + (leftward ? n - 1 - i : i) * RECORD;
			glyphs[to] = words[r]!;
			glyphs[to + 1] = words[r + F_CLUSTER]!;
			advance += glyphs[to + 2] = words[r + F_ADVANCE]!;
			glyphs[to + 3] = words[r + F_ADVANCE + 1]!;
			glyphs[to + 4] = words[r + F_ADVANCE + 2]!;
		}
		return { advance, glyphs };
	}
}

const classOf = (c: Char) => (c.props >> CLASS_SHIFT) & 0xff;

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

/** Puts marks in canonical order, and lets lookups pass over a joiner that didn't keep any out of it. */
function sortMarks(chars: Char[]): void {
	for (let i = 0; i < chars.length; i++) {
		if (classOf(chars[i]!) === 0) continue;
		let end = i + 1;
		while (end < chars.length && classOf(chars[end]!) !== 0) end++;
		if (end - i > 1 && end - i <= 32) {
			chars.splice(i, end - i, ...chars.slice(i, end).sort((a, b) => classOf(a) - classOf(b)));
		}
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
