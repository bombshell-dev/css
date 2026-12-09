// Decodes slice B's selector records (engine/selectors.zena) from R_SEL into plain objects, and serializes them in a
// canonical form close to CSSOM's, so tests compare text.
import { atomText, input, R_SEL, words } from './probe.ts';
import type { Probe } from './probe.ts';

export interface SelectorProbe extends Probe {
	probeNested(len: number): number;
	probeResolve(sel: number, parent: number): number;
	probeSelFirst(list: number): number;
	probeSelNext(c: number): number;
	probeComplexSpecificity(c: number): number;
}

// engine/selectors.zena's constants.
const COMB = ['', ' ', '>', '+', '~'] as const;
export type Combinator = '' | ' ' | '>' | '+' | '~';

const SK_TYPE = 1;
const SK_UNIVERSAL = 2;
const SK_CLASS = 3;
const SK_ID = 4;
const SK_ATTR = 5;
const SK_PSEUDO = 6;
const SK_PSEUDO_ELEMENT = 7;
const SK_IS = 8;
const SK_WHERE = 9;
const SK_NOT = 10;
const SK_HAS = 11;
const SK_NTH = 12;
const SK_NEST = 13;
const SK_RAW = 14;

const NS_ANY = 1;
const NS_NONE = 2;
const NS_NAMED = 64;
const AF_I = 4;
const AF_S = 8;
const SF_FUNC = 16;
const SF_IMPLIED = 32;
const SF_PREFIX = 128;

const AO = ['', '=', '~=', '|=', '^=', '$=', '*='] as const;
const NTH = ['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type'] as const;

export const LM_PLAIN = 0;
export const LM_FORGIVING = 1;
export const LM_RELATIVE = 2;
export const LM_NESTED = 3;

// Pseudo ids whose argument (SS_B) is a selector list, and those whose argument holds integers.
const PS_HOST = 63;
const PS_HOST_CONTEXT = 64;
const PS_HEADING = 65;
const PS_CUE = 87;
const PS_SLOTTED = 89;
const PS_VIEW_TRANSITION_GROUP = 91;
const PS_VIEW_TRANSITION_NEW = 94;
const PS_HAS_SLOTTED = 98;
const LIST_ARG = new Set([PS_HOST, PS_HOST_CONTEXT, PS_CUE, PS_SLOTTED, PS_HAS_SLOTTED]);
// View transition pseudo-elements: the name (-1 `*`, -2 none), then classes.
const isPtName = (id: number) => id >= PS_VIEW_TRANSITION_GROUP && id <= PS_VIEW_TRANSITION_NEW;

export type Ns = 'default' | 'any' | 'none';

export type Simple =
	| { kind: 'type'; name: string; exact: string; ns: Ns }
	| { kind: 'universal'; ns: Ns }
	| { kind: 'class'; name: string; prefix?: true }
	| { kind: 'id'; name: string }
	| { kind: 'raw'; text: string }
	| {
			kind: 'attr';
			name: string;
			exact: string;
			ns: Ns;
			/** The namespace URI of `[ns|a]`. */
			uri?: string;
			op: string;
			value: string | null;
			modifier: '' | 'i' | 's';
	  }
	| {
			kind: 'pseudo' | 'pseudo-element';
			name: string;
			id: number;
			arg: List | string[] | number[] | null;
	  }
	| { kind: 'is' | 'where' | 'not' | 'has'; list: List }
	| { kind: 'nth'; name: string; a: number; b: number; of: List | null }
	| { kind: 'nest'; implied: boolean; parent: number };

export interface Compound {
	/** How this compound relates to the one before it (to its left); '' for the leftmost, unless relative. */
	combinator: Combinator;
	pseudoElement: boolean;
	simples: Simple[];
}

export interface Complex {
	index: number;
	/** Left to right. */
	compounds: Compound[];
}

export interface List {
	index: number;
	mode: number;
	selectors: Complex[];
}

/** A record that doesn't decode: the layout and the decoder disagree. */
export class RecordError extends Error {
	/** The word index of the record that failed. */
	readonly index: number;
	constructor(message: string, index: number) {
		super(`${message} (word ${index})`);
		this.index = index;
	}
}

function ns(flags: number): Ns {
	if (flags & NS_ANY) return 'any';
	if (flags & NS_NONE) return 'none';
	return 'default';
}

/** Decodes the list record at word index list. */
export function decode(x: Probe, list: number): List {
	const w = words(x, R_SEL);
	const at = (i: number) => {
		if (i < 0 || i >= w.length) throw new RecordError(`outside R_SEL (${w.length} words)`, i);
		return w[i]!;
	};
	const text = (a: number) => atomText(x, a);

	function args(i: number, id: number): string[] | number[] {
		const n = at(i);
		const out = Array.from({ length: n }, (_, k) => at(i + 1 + k));
		if (id === PS_HEADING) return out;
		// `*` is -1, a view transition pseudo-element without a name -2.
		return out.map((v) => (v === -1 ? '*' : v === -2 ? '' : text(v)));
	}

	function simple(s: number): Simple {
		const head = at(s);
		const kind = head & 255;
		const flags = (head >> 8) & 255;
		const aux = (head >> 16) & 0xffff;
		const a = at(s + 1);
		const b = at(s + 2);
		const c = at(s + 3);
		switch (kind) {
			case SK_TYPE:
				return { kind: 'type', name: text(a), exact: text(b), ns: ns(flags) };
			case SK_UNIVERSAL:
				return { kind: 'universal', ns: ns(flags) };
			case SK_CLASS:
				return flags & SF_PREFIX
					? { kind: 'class', name: text(a), prefix: true }
					: { kind: 'class', name: text(a) };
			case SK_RAW:
				return { kind: 'raw', text: text(a) };
			case SK_ID:
				return { kind: 'id', name: text(a) };
			case SK_ATTR:
				return {
					kind: 'attr',
					name: text(a),
					exact: text(flags & NS_NAMED ? w[c + 1]! : c),
					ns: ns(flags),
					...(flags & NS_NAMED ? { uri: text(w[c + 2]!) } : {}),
					op: AO[aux]!,
					value: aux === 0 ? null : text(b),
					modifier: flags & AF_I ? 'i' : flags & AF_S ? 's' : '',
				};
			case SK_PSEUDO:
			case SK_PSEUDO_ELEMENT: {
				let arg: List | string[] | number[] | null = null;
				if (flags & SF_FUNC) arg = LIST_ARG.has(aux) ? decodeList(b) : args(b, aux);
				else if (b !== -1) throw new RecordError(`bare pseudo-class with argument ${b}`, s);
				return {
					kind: kind === SK_PSEUDO ? 'pseudo' : 'pseudo-element',
					name: text(a),
					id: aux,
					arg,
				};
			}
			case SK_IS:
				return { kind: 'is', list: decodeList(a) };
			case SK_WHERE:
				return { kind: 'where', list: decodeList(a) };
			case SK_NOT:
				return { kind: 'not', list: decodeList(a) };
			case SK_HAS:
				return { kind: 'has', list: decodeList(a) };
			case SK_NTH:
				return { kind: 'nth', name: NTH[aux]!, a, b, of: c < 0 ? null : decodeList(c) };
			case SK_NEST:
				return { kind: 'nest', implied: (flags & SF_IMPLIED) !== 0, parent: a };
			default:
				throw new RecordError(`unknown simple selector kind ${kind}`, s);
		}
	}

	function compound(p: number): Compound & { left: number } {
		const n = at(p + 2);
		return {
			left: at(p),
			combinator: COMB[at(p + 1)]!,
			pseudoElement: (at(p + 3) & 1) !== 0,
			simples: Array.from({ length: n }, (_, k) => simple(p + 4 + k * 4)),
		};
	}

	function complex(c: number): Complex {
		const compounds: Compound[] = [];
		// Walk right to left from the subject, as a matcher would.
		for (let p = at(c + 1); p >= 0;) {
			const { left, ...rest } = compound(p);
			compounds.unshift(rest);
			p = left;
		}
		if (compounds.length !== at(c + 2))
			throw new RecordError(`complex counts ${at(c + 2)} compounds, links ${compounds.length}`, c);
		return { index: c, compounds };
	}

	function decodeList(l: number): List {
		const selectors: Complex[] = [];
		for (let c = at(l); c >= 0; c = at(c)) selectors.push(complex(c));
		if (selectors.length !== at(l + 1))
			throw new RecordError(`list counts ${at(l + 1)} selectors, links ${selectors.length}`, l);
		return { index: l, mode: at(l + 3), selectors };
	}

	return decodeList(list);
}

// ---- Serialization (CSSOM's serialize-an-identifier and serialize-a-string) ----

const hex = (c: number) => `\\${c.toString(16)} `;

export function ident(s: string): string {
	const cps = Array.from(s, (ch) => ch.codePointAt(0)!);
	if (cps.length === 1 && cps[0] === 0x2d) return '\\-';
	let out = '';
	cps.forEach((c, i) => {
		if (c === 0) out += '�';
		else if ((c >= 1 && c <= 0x1f) || c === 0x7f) out += hex(c);
		else if (c >= 0x30 && c <= 0x39 && (i === 0 || (i === 1 && cps[0] === 0x2d))) out += hex(c);
		else if (
			c >= 0x80 ||
			c === 0x2d ||
			c === 0x5f ||
			(c >= 0x30 && c <= 0x39) ||
			(c >= 0x41 && c <= 0x5a) ||
			(c >= 0x61 && c <= 0x7a)
		)
			out += String.fromCodePoint(c);
		else out += `\\${String.fromCodePoint(c)}`;
	});
	return out;
}

export function string(s: string): string {
	let out = '"';
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (c === 0) out += '�';
		else if ((c >= 1 && c <= 0x1f) || c === 0x7f) out += hex(c);
		else if (c === 0x22 || c === 0x5c) out += `\\${ch}`;
		else out += ch;
	}
	return `${out}"`;
}

function anb(a: number, b: number): string {
	if (a === 0) return String(b);
	const head = a === 1 ? 'n' : a === -1 ? '-n' : `${a}n`;
	if (b > 0) return `${head}+${b}`;
	if (b < 0) return `${head}${b}`;
	return head;
}

interface Options {
	/** Print an implied `&` (CSSOM does; the canonical form doesn't). */
	implied?: boolean;
}

/** alone: the simple selector is its compound's only one. */
function simpleText(s: Simple, o: Options & { alone: boolean }): string {
	switch (s.kind) {
		case 'type':
			return (s.ns === 'none' ? '|' : '') + ident(s.name);
		case 'universal':
			if (s.ns === 'none') return '|*';
			return o.alone ? '*' : '';
		case 'class':
			return `.${ident(s.name)}${s.prefix ? '*' : ''}`;
		case 'raw':
			return s.text;
		case 'id':
			return `#${ident(s.name)}`;
		case 'attr': {
			let out = `[${s.ns === 'any' ? '*|' : ''}${ident(s.name)}`;
			if (s.value !== null) out += `${s.op}${string(s.value)}`;
			if (s.modifier) out += ` ${s.modifier}`;
			return `${out}]`;
		}
		case 'pseudo':
		case 'pseudo-element': {
			let out = (s.kind === 'pseudo' ? ':' : '::') + ident(s.name);
			if (s.arg !== null) {
				let inner: string;
				if (Array.isArray(s.arg) && isPtName(s.id)) {
					const [name, ...classes] = s.arg as string[];
					inner =
						(name === '*' || name === '' ? name! : ident(name!)) +
						classes.map((c) => `.${ident(c)}`).join('');
				} else if (Array.isArray(s.arg)) {
					const items = (s.arg as (string | number)[]).map((v) =>
						typeof v === 'number' ? String(v) : v === '*' ? '*' : ident(v),
					);
					inner = items.join(s.name === 'part' ? ' ' : ', ');
				} else inner = serialize(s.arg, o);
				out += `(${inner})`;
			}
			return out;
		}
		case 'is':
		case 'where':
		case 'not':
		case 'has':
			return `:${s.kind}(${serialize(s.list, o)})`;
		case 'nth':
			return `:${s.name}(${anb(s.a, s.b)}${s.of ? ` of ${serialize(s.of, o)}` : ''})`;
		case 'nest':
			return s.implied && !o.implied ? '' : '&';
	}
}

function compoundText(c: Compound, o: Options): string {
	const alone = c.simples.length === 1;
	return c.simples.map((s) => simpleText(s, { ...o, alone })).join('');
}

function complexText(c: Complex, o: Options): string {
	let out = '';
	for (const p of c.compounds) {
		const body = compoundText(p, o);
		// An implied `&` compound prints nothing; a relative selector's leading combinator prints unless it is ' '.
		if (body === '') continue;
		if (out !== '') out += p.combinator === ' ' ? ' ' : ` ${p.combinator} `;
		else if (p.combinator !== '' && p.combinator !== ' ') out = `${p.combinator} `;
		out += body;
	}
	return out;
}

export function serialize(list: List, o: Options = {}): string {
	return list.selectors.map((c) => complexText(c, o)).join(', ');
}

/** Compiles css as a top-level selector list and returns the list's record, or -1 when invalid. */
export function compile(x: SelectorProbe, css: string): number {
	return x.probeSelector(input(x, css));
}

/** Compiles css as a nested style rule's prelude. */
export function compileNested(x: SelectorProbe, css: string): number {
	return x.probeNested(input(x, css));
}

/** Specificity of each complex selector in list, in order. */
export function specificities(x: SelectorProbe, list: number): number[] {
	const out: number[] = [];
	for (let c = x.probeSelFirst(list); c >= 0; c = x.probeSelNext(c))
		out.push(x.probeComplexSpecificity(c));
	return out;
}

/** Packs [a, b, c]. */
export const spec = ([a, b, c]: [number, number, number]) => (a << 20) | (b << 10) | c;
