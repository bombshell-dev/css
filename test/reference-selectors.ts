import type { Delim, Token } from '../src/token.ts';
import { reference } from './reference.ts';

/**
 * Reference selector parser: a straightforward reading of Selectors Level 4 and CSS Nesting, plus
 * specificity and a canonical serialization. It exists only as a test oracle; clarity over speed.
 */

export interface RefResult {
	/** Canonical serialization. */
	text: string;
	/** One packed specificity per top-level complex selector, in order. */
	specificity: number[];
}

// ---------------------------------------------------------------------------
// Component values: tokens with blocks nested by their own closing token.
// ---------------------------------------------------------------------------

/** A token; numbers also record whether their source began with a sign. */
type Leaf = Token & { signed?: boolean };

interface Block {
	type: 'block';
	open: 'function' | '(' | '[' | '{';
	/** The function's name (decoded); empty for the other blocks. */
	name: string;
	children: CV[];
	/** Source offsets: the opening token's start, and the closing token's end. */
	start: number;
	end: number;
}

type CV = Leaf | Block;

const CLOSER = { function: ')', '(': ')', '[': ']', '{': '}' } as const;

/** The input as code points after CSS Syntax preprocessing (only the count matters, for token offsets). */
const codePoints = (css: string) => Array.from(css.replace(/\r\n?|\f/g, '\n'));

/**
 * Groups tokens into blocks. A closing token that is not the innermost block's closer is unmatched. Blocks
 * left open at the end are closed. Returns null on a bad-string, a bad-url or an unmatched closer.
 */
function buildTree(tokens: Token[], cps: string[]): CV[] | null {
	const root: CV[] = [];
	const open: Block[] = [];
	const current = () => open.at(-1)?.children ?? root;
	for (const token of tokens) {
		switch (token.type) {
			case 'bad-string':
			case 'bad-url':
				return null;
			case 'function': {
				const block: Block = {
					type: 'block',
					open: 'function',
					name: token.value,
					children: [],
					start: token.start,
					end: -1,
				};
				current().push(block);
				open.push(block);
				break;
			}
			case '(':
			case '[':
			case '{': {
				const block: Block = {
					type: 'block',
					open: token.type,
					name: '',
					children: [],
					start: token.start,
					end: -1,
				};
				current().push(block);
				open.push(block);
				break;
			}
			case ')':
			case ']':
			case '}': {
				const top = open.at(-1);
				if (!top || CLOSER[top.open] !== token.type) return null;
				top.end = token.end;
				open.pop();
				break;
			}
			case 'number': {
				const first = cps[token.start];
				current().push({ ...token, signed: first === '+' || first === '-' });
				break;
			}
			default:
				current().push(token);
		}
	}
	// A block left open ends where its last token that isn't whitespace does, as a trimmed piece would.
	const last = tokens.findLast((t) => t.type !== 'whitespace');
	for (const block of open) block.end = last?.end ?? block.start;
	return root;
}

/** The input being compiled, for the text of forgiving pieces that don't parse. */
let source = '';

/** The source text of items, from the first one's start to the last one's end. */
function sourceText(items: CV[]): string {
	if (items.length === 0) return '';
	return source.slice(items[0]!.start, items.at(-1)!.end);
}

const isWs = (cv: CV | undefined) => cv?.type === 'whitespace';
const isDelim = (cv: CV | undefined, value: string): cv is Delim =>
	cv?.type === 'delim' && cv.value === value;
const isCombinator = (cv: CV | undefined): cv is Delim =>
	isDelim(cv, '>') || isDelim(cv, '+') || isDelim(cv, '~');
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

function skipWs(items: CV[], i: number): number {
	while (isWs(items[i])) i++;
	return i;
}

/** Drops whitespace at both ends. */
function trim(items: CV[]): CV[] {
	let start = 0;
	let end = items.length;
	while (start < end && isWs(items[start])) start++;
	while (end > start && isWs(items[end - 1])) end--;
	return items.slice(start, end);
}

/** Splits on top-level commas (commas inside blocks are not top-level). */
function splitComma(items: CV[]): CV[][] {
	const pieces: CV[][] = [[]];
	for (const item of items) {
		if (item.type === 'comma') pieces.push([]);
		else pieces.at(-1)!.push(item);
	}
	return pieces;
}

function containsAmpersand(items: CV[]): boolean {
	return items.some(
		(cv) => isDelim(cv, '&') || (cv.type === 'block' && containsAmpersand(cv.children)),
	);
}

// ---------------------------------------------------------------------------
// Selector model.
// ---------------------------------------------------------------------------

type Comb = ' ' | '>' | '+' | '~';
type Namespace = 'default' | 'any' | 'none';

type PseudoArg =
	| { t: 'none' }
	/** Already serialized (identifiers, integers). */
	| { t: 'text'; text: string }
	| { t: 'list'; list: Complex[] }
	| { t: 'nth'; text: string; of: Complex[] | null };

type Simple =
	| { kind: 'type'; ns: Namespace; name: string }
	| { kind: 'universal'; ns: Namespace }
	| { kind: 'id'; name: string }
	| { kind: 'class'; name: string; prefix: boolean }
	| { kind: 'raw'; text: string }
	| {
			kind: 'attr';
			ns: Namespace;
			name: string;
			op: string | null;
			value: string;
			modifier: string | null;
	  }
	| { kind: 'nesting' }
	| { kind: 'pc'; name: string; arg: PseudoArg }
	| { kind: 'pe'; name: string; arg: PseudoArg };

interface Part {
	/** The combinator before this compound; for the first part, a relative selector's leading combinator. */
	comb: Comb;
	simples: Simple[];
}

interface Complex {
	parts: Part[];
}

interface Ctx {
	/** Inside :is, :where, :not, :has, nth `of S`, and the arguments of :host() and friends. */
	noPseudoElements: boolean;
	/** Inside :has(), at any depth. */
	inHas: boolean;
	/** A single compound selector is expected: no combinators. */
	compoundOnly: boolean;
	/**
	 * Inside :is/:where/:not (or nth `of S`) written after a pseudo-element: that pseudo-element. Compounds hold only
	 * the pseudo-classes it allows.
	 */
	afterPE: string | null;
}

const TOP: Ctx = { noPseudoElements: false, inHas: false, compoundOnly: false, afterPE: null };

// ---------------------------------------------------------------------------
// Names.
// ---------------------------------------------------------------------------

const set = (names: string) => new Set(names.split(' '));

const PC_PLAIN = set(
	'hover active focus focus-visible focus-within any-link link visited local-link target target-within scope current past future playing paused seeking buffering stalled muted volume-locked open closed modal fullscreen picture-in-picture popover-open enabled disabled read-only read-write placeholder-shown autofill default checked indeterminate blank valid invalid in-range out-of-range required optional user-valid user-invalid root empty first-child last-child only-child first-of-type last-of-type only-of-type defined active-view-transition target-current',
);
const PC_BOTH = set('host heading has-slotted');
const PC_FUNC = set(
	'not is where has nth-child nth-last-child nth-of-type nth-last-of-type host-context lang dir state active-view-transition-type',
);
const PE_PLAIN = set(
	'before after first-line first-letter marker placeholder selection backdrop file-selector-button grammar-error spelling-error target-text view-transition details-content checkmark picker-icon scroll-marker scroll-marker-group search-text',
);
const PE_BOTH = set('cue');
const PE_FUNC = set(
	'part slotted highlight view-transition-group view-transition-image-pair view-transition-old view-transition-new picker scroll-button',
);
const LEGACY_PE = set('before after first-line first-letter');
const USER_ACTION = set('hover active focus focus-visible focus-within');
const SLOTTED_THEN = set(
	'before after marker placeholder file-selector-button details-content checkmark picker-icon scroll-marker scroll-marker-group picker scroll-button',
);
const LOGICAL = set('is where not');
const HIGHLIGHT = set('selection target-text spelling-error grammar-error highlight');
const STRUCTURAL = set(
	'nth-child nth-last-child nth-of-type nth-last-of-type root empty first-child last-child only-child first-of-type last-of-type only-of-type host host-context scope has',
);
const NAMED_VT = set(
	'view-transition-group view-transition-image-pair view-transition-old view-transition-new',
);
/** Selectors 4 §17 (compatibility): any `::-webkit-` pseudo-element is valid and matches nothing. */
const isWebkit = (name: string) => name.startsWith('-webkit-');

/** May pseudo-element `name` follow pseudo-element `last` (null: none yet) in one compound? */
function peAllowedAfter(last: string | null, name: string): boolean {
	if (last === null) return true;
	if (last === 'part') return name !== 'part' && name !== 'slotted';
	if (last === 'slotted') return SLOTTED_THEN.has(name);
	if (last === 'before' || last === 'after') return name === 'marker';
	return false;
}

/** May pseudo-class `name` follow pseudo-element `last` (null: none yet) in one compound? */
function pcAllowedAfter(last: string | null, pc: { name: string; functional: boolean }): boolean {
	const { name, functional } = pc;
	if (last === null) return true;
	if (LOGICAL.has(name)) return true;
	if (name === 'has' || last === 'slotted' || HIGHLIGHT.has(last)) return false;
	if (last === 'part') return !STRUCTURAL.has(name);
	if (NAMED_VT.has(last)) return name === 'only-child';
	if (last === 'view-transition') return false;
	if (last === 'search-text') return name === 'current';
	return !functional && USER_ACTION.has(name);
}

// ---------------------------------------------------------------------------
// CSSOM serialization.
// ---------------------------------------------------------------------------

const hexEscape = (c: number) => `\\${c.toString(16)} `;

/** https://drafts.csswg.org/cssom/#serialize-an-identifier */
function serializeIdent(value: string): string {
	const chars = Array.from(value);
	let out = '';
	chars.forEach((ch, index) => {
		const c = ch.codePointAt(0)!;
		const isDigit = c >= 0x30 && c <= 0x39;
		if (c === 0) out += '�';
		else if ((c >= 0x01 && c <= 0x1f) || c === 0x7f) out += hexEscape(c);
		else if (index === 0 && isDigit) out += hexEscape(c);
		else if (index === 1 && isDigit && chars[0] === '-') out += hexEscape(c);
		else if (index === 0 && ch === '-' && chars.length === 1) out += '\\-';
		else if (
			c >= 0x80 ||
			ch === '-' ||
			ch === '_' ||
			isDigit ||
			(c >= 0x41 && c <= 0x5a) ||
			(c >= 0x61 && c <= 0x7a)
		)
			out += ch;
		else out += `\\${ch}`;
	});
	return out;
}

/** https://drafts.csswg.org/cssom/#serialize-a-string */
function serializeString(value: string): string {
	let out = '"';
	for (const ch of value) {
		const c = ch.codePointAt(0)!;
		if (c === 0) out += '�';
		else if ((c >= 0x01 && c <= 0x1f) || c === 0x7f) out += hexEscape(c);
		else if (ch === '"' || ch === '\\') out += `\\${ch}`;
		else out += ch;
	}
	return `${out}"`;
}

function serializeAnB(a: number, b: number): string {
	if (a === 0) return String(b);
	let out = a === 1 ? 'n' : a === -1 ? '-n' : `${a}n`;
	if (b > 0) out += `+${b}`;
	else if (b < 0) out += `-${-b}`;
	return out;
}

function serializeList(list: Complex[]): string {
	return list.map(serializeComplex).join(', ');
}

function serializeArg(arg: PseudoArg): string {
	switch (arg.t) {
		case 'none':
			return '';
		case 'text':
			return `(${arg.text})`;
		case 'list':
			return `(${serializeList(arg.list)})`;
		case 'nth':
			return `(${arg.text}${arg.of ? ` of ${serializeList(arg.of)}` : ''})`;
	}
}

function serializeSimple(s: Simple): string {
	switch (s.kind) {
		case 'type':
			return (s.ns === 'none' ? '|' : '') + serializeIdent(asciiLower(s.name));
		case 'universal':
			return s.ns === 'none' ? '|*' : '*';
		case 'id':
			return `#${serializeIdent(s.name)}`;
		case 'class':
			return `.${serializeIdent(s.name)}${s.prefix ? '*' : ''}`;
		case 'raw':
			return s.text;
		case 'attr': {
			const name = (s.ns === 'any' ? '*|' : '') + serializeIdent(asciiLower(s.name));
			const matcher = s.op === null ? '' : s.op + serializeString(s.value);
			return `[${name}${matcher}${s.modifier ? ` ${s.modifier}` : ''}]`;
		}
		case 'nesting':
			return '&';
		case 'pc':
			return `:${s.name}${serializeArg(s.arg)}`;
		case 'pe':
			return `::${serializeIdent(s.name)}${serializeArg(s.arg)}`;
	}
}

function serializeCompound(simples: Simple[]): string {
	return simples
		.filter((s) => !(s.kind === 'universal' && s.ns !== 'none' && simples.length > 1))
		.map(serializeSimple)
		.join('');
}

function serializeComplex(c: Complex): string {
	return c.parts
		.map((part, index) => {
			const body = serializeCompound(part.simples);
			if (index === 0) return part.comb === ' ' ? body : `${part.comb} ${body}`;
			return part.comb === ' ' ? ` ${body}` : ` ${part.comb} ${body}`;
		})
		.join('');
}

// ---------------------------------------------------------------------------
// Specificity: [a, b, c], each field saturating at 1023.
// ---------------------------------------------------------------------------

type Spec = readonly [number, number, number];

const FIELD_MAX = 1023;
const ZERO: Spec = [0, 0, 0];
const ID: Spec = [1, 0, 0];
const CLASS: Spec = [0, 1, 0];
const TYPE: Spec = [0, 0, 1];

const add = (x: Spec, y: Spec): Spec => [
	Math.min(FIELD_MAX, x[0] + y[0]),
	Math.min(FIELD_MAX, x[1] + y[1]),
	Math.min(FIELD_MAX, x[2] + y[2]),
];

const pack = (s: Spec) => (s[0] << 20) | (s[1] << 10) | s[2];
const unpack = (p: number): Spec => [(p >>> 20) & FIELD_MAX, (p >>> 10) & FIELD_MAX, p & FIELD_MAX];

/** Lexicographic maximum; ZERO for an empty list. */
function maxSpec(specs: Spec[]): Spec {
	return specs.reduce((best, s) => (pack(s) > pack(best) ? s : best), ZERO);
}

function specList(list: Complex[], parent: Spec): Spec {
	return maxSpec(list.map((c) => specComplex(c, parent)));
}

function specComplex(c: Complex, parent: Spec): Spec {
	return c.parts.reduce(
		(sum, part) => part.simples.reduce((s, simple) => add(s, specSimple(simple, parent)), sum),
		ZERO,
	);
}

function specSimple(s: Simple, parent: Spec): Spec {
	switch (s.kind) {
		case 'id':
			return ID;
		case 'class':
		case 'attr':
			return CLASS;
		case 'type':
			return TYPE;
		case 'universal':
		case 'raw':
			return ZERO;
		case 'nesting':
			return parent;
		case 'pe':
			return s.name === 'slotted' && s.arg.t === 'list'
				? add(TYPE, specList(s.arg.list, parent))
				: TYPE;
		case 'pc': {
			const arg = s.arg;
			if (s.name === 'where') return ZERO;
			if (s.name === 'is' || s.name === 'not' || s.name === 'has') {
				return arg.t === 'list' ? specList(arg.list, parent) : ZERO;
			}
			if (arg.t === 'nth') return arg.of ? add(CLASS, specList(arg.of, parent)) : CLASS;
			if ((s.name === 'host' || s.name === 'host-context') && arg.t === 'list') {
				return add(CLASS, specList(arg.list, parent));
			}
			return CLASS;
		}
	}
}

// ---------------------------------------------------------------------------
// Parsing.
// ---------------------------------------------------------------------------

interface QName {
	simple: { kind: 'type' | 'universal'; ns: Namespace; name: string };
	next: number;
}

/**
 * <wq-name> or, with `allowStar`, a type/universal selector: `[ident | * | <empty>] '|' (ident | *)` or just
 * `ident` or `*`. No namespace is declared, so an ident prefix is invalid. Returns undefined when the input
 * does not start one, null when it starts one and it is invalid.
 */
function parseQName(items: CV[], at: { i: number; allowStar: boolean }): QName | null | undefined {
	const { i, allowStar } = at;
	const t = items[i];
	const n1 = items[i + 1];
	const n2 = items[i + 2];
	const isName = (cv: CV | undefined) => cv?.type === 'ident' || (allowStar && isDelim(cv, '*'));
	const make = (ns: Namespace, index: number): QName | null => {
		const cv = items[index];
		const next = index + 1;
		if (cv?.type === 'ident') return { simple: { kind: 'type', ns, name: cv.value }, next };
		if (isDelim(cv, '*')) return { simple: { kind: 'universal', ns, name: '*' }, next };
		return null;
	};
	if (t?.type === 'ident') {
		if (isDelim(n1, '|') && isName(n2)) return null;
		return make('default', i);
	}
	if (isDelim(t, '*')) {
		if (isDelim(n1, '|')) return isName(n2) ? make('any', i + 2) : null;
		return allowStar ? make('default', i) : null;
	}
	if (isDelim(t, '|')) return isName(n1) ? make('none', i + 1) : null;
	return undefined;
}

/** `=`, or one of `~ | ^ $ *` immediately followed by `=`. */
function parseMatcher(items: CV[], i: number): { op: string; next: number } | null {
	const t = items[i];
	if (t?.type === 'delim' && t.value === '=') return { op: '=', next: i + 1 };
	if (t?.type === 'delim' && '~|^$*'.includes(t.value) && isDelim(items[i + 1], '=')) {
		return { op: `${t.value}=`, next: i + 2 };
	}
	return null;
}

function parseAttribute(block: Block): Simple | null {
	const items = trim(block.children);
	const q = parseQName(items, { i: 0, allowStar: false });
	if (!q || q.simple.kind !== 'type') return null;
	let i = skipWs(items, q.next);
	let op: string | null = null;
	let value = '';
	let modifier: string | null = null;
	if (i < items.length) {
		const matcher = parseMatcher(items, i);
		if (!matcher) return null;
		op = matcher.op;
		i = skipWs(items, matcher.next);
		const v = items[i];
		if (v?.type !== 'ident' && v?.type !== 'string') return null;
		value = v.value;
		i = skipWs(items, i + 1);
		const m = items[i];
		if (m) {
			if (m.type !== 'ident') return null;
			const flag = asciiLower(m.value);
			if (flag !== 'i' && flag !== 's') return null;
			modifier = flag;
			i = skipWs(items, i + 1);
		}
		if (i < items.length) return null;
	}
	return { kind: 'attr', ns: q.simple.ns, name: q.simple.name, op, value, modifier };
}

const INT_MAX = 2147483647;
/** Clamps the magnitude before the sign is applied; never yields -0. */
const clampInt = (n: number) => (n < 0 ? 0 - Math.min(-n, INT_MAX) : Math.min(n, INT_MAX));

/**
 * An+B per CSS Syntax section 6, starting at `start`. Whitespace is allowed between the tokens of a form,
 * except that `+` and `n` must be adjacent. A trailing `<signed-integer>` or `['+'|'-'] <signless-integer>`
 * that is absent or malformed is simply not consumed, so the caller rejects the leftover.
 */
function parseAnB(items: CV[], start: number): { a: number; b: number; next: number } | null {
	const t = items[start];
	if (!t) return null;

	/** `n` and `-n` forms: an optional second integer. */
	const optionalB = (a: number, from: number) => {
		const j = skipWs(items, from);
		const u = items[j];
		if (u?.type === 'number' && u.integer && u.signed) {
			return { a, b: clampInt(u.value), next: j + 1 };
		}
		if (isDelim(u, '+') || isDelim(u, '-')) {
			const k = skipWs(items, j + 1);
			const w = items[k];
			if (w?.type === 'number' && w.integer && !w.signed) {
				const b = clampInt(w.value);
				return { a, b: u.value === '-' ? 0 - b : b, next: k + 1 };
			}
		}
		return { a, b: 0, next: from };
	};
	/** `n-` and `-n-` forms: a required signless integer. */
	const requiredB = (a: number, from: number) => {
		const j = skipWs(items, from);
		const u = items[j];
		if (u?.type === 'number' && u.integer && !u.signed) {
			return { a, b: 0 - clampInt(u.value), next: j + 1 };
		}
		return null;
	};
	/** The part of an ident or unit after `n`/`-n`, for a leading A already known. */
	const fromName = (name: string, from: { a: number; next: number }) => {
		const { a, next: nextIndex } = from;
		if (name === 'n') return optionalB(a, nextIndex);
		if (name === 'n-') return requiredB(a, nextIndex);
		const m = /^n-(\d+)$/.exec(name);
		if (m) return { a, b: 0 - clampInt(Number(m[1])), next: nextIndex };
		return null;
	};

	if (t.type === 'ident') {
		const name = asciiLower(t.value);
		if (name === 'odd') return { a: 2, b: 1, next: start + 1 };
		if (name === 'even') return { a: 2, b: 0, next: start + 1 };
		if (name.startsWith('-')) return fromName(name.slice(1), { a: -1, next: start + 1 });
		return fromName(name, { a: 1, next: start + 1 });
	}
	if (isDelim(t, '+')) {
		const u = items[start + 1];
		if (u?.type !== 'ident') return null;
		return fromName(asciiLower(u.value), { a: 1, next: start + 2 });
	}
	if (t.type === 'number') {
		return t.integer ? { a: 0, b: clampInt(t.value), next: start + 1 } : null;
	}
	if (t.type === 'dimension') {
		return t.integer
			? fromName(asciiLower(t.unit), { a: clampInt(t.value), next: start + 1 })
			: null;
	}
	return null;
}

/** `ofCtx` is the context of the `of S` list, or null when `of` is not allowed. */
function parseNth(children: CV[], ofCtx: Ctx | null): PseudoArg | null {
	const items = trim(children);
	const anb = parseAnB(items, 0);
	if (!anb) return null;
	const text = serializeAnB(anb.a, anb.b);
	const i = skipWs(items, anb.next);
	if (i >= items.length) return { t: 'nth', text, of: null };
	if (!ofCtx) return null;
	const keyword = items[i];
	if (keyword?.type !== 'ident' || asciiLower(keyword.value) !== 'of') return null;
	const of = parseList(items.slice(i + 1), (piece) => parseComplex(piece, ofCtx));
	return of && { t: 'nth', text, of };
}

/** An unforgiving comma-separated list of complex selectors. */
function parseList(items: CV[], parsePiece: (piece: CV[]) => Complex | null): Complex[] | null {
	const list: Complex[] = [];
	for (const piece of splitComma(items)) {
		const c = parsePiece(piece);
		if (!c) return null;
		list.push(c);
	}
	return list;
}

/** Exactly one component value, ignoring surrounding whitespace. */
function onlyItem(children: CV[]): CV | null {
	const items = trim(children);
	return items.length === 1 ? items[0]! : null;
}

const text = (value: string): PseudoArg => ({ t: 'text', text: value });

/** The argument of a functional pseudo-class or pseudo-element. */
function parseArg(fn: Block, ctx: Ctx): PseudoArg | null {
	const name = asciiLower(fn.name);
	const children = fn.children;
	const inner: Ctx = { ...ctx, noPseudoElements: true };
	const compound: Ctx = {
		noPseudoElements: true,
		inHas: ctx.inHas,
		compoundOnly: true,
		afterPE: null,
	};
	switch (name) {
		case 'is':
		case 'where': {
			// A piece that doesn't parse stays, as written: it matches nothing and serializes as it was.
			const list = splitComma(children).map(
				(piece): Complex =>
					parseComplex(piece, inner) ?? {
						parts: [{ comb: ' ', simples: [{ kind: 'raw', text: sourceText(trim(piece)) }] }],
					},
			);
			return { t: 'list', list };
		}
		case 'not': {
			const list = parseList(children, (piece) => parseComplex(piece, inner));
			return list && { t: 'list', list };
		}
		case 'has': {
			if (ctx.inHas) return null;
			const hasCtx: Ctx = {
				noPseudoElements: true,
				inHas: true,
				compoundOnly: false,
				afterPE: null,
			};
			const list = parseList(children, (piece) => parseRelative(piece, hasCtx));
			return list && { t: 'list', list };
		}
		case 'nth-child':
		case 'nth-last-child':
			return parseNth(children, { ...ctx, noPseudoElements: true });
		case 'nth-of-type':
		case 'nth-last-of-type':
			return parseNth(children, null);
		case 'host':
		case 'host-context':
		case 'slotted': {
			const c = parseComplex(children, compound);
			return c && { t: 'list', list: [c] };
		}
		case 'cue': {
			const list = parseList(children, (piece) => parseComplex(piece, compound));
			return list && { t: 'list', list };
		}
		case 'has-slotted': {
			// One complex selector whose combinators are `+` and `~`.
			const c = parseComplex(children, { ...compound, compoundOnly: false });
			if (!c || c.parts.slice(1).some((p) => p.comb !== '+' && p.comb !== '~')) return null;
			return { t: 'list', list: [c] };
		}
		case 'active-view-transition-type': {
			const items: string[] = [];
			for (const piece of splitComma(children)) {
				const t = onlyItem(piece);
				if (t?.type !== 'ident') return null;
				items.push(serializeIdent(t.value));
			}
			return text(items.join(', '));
		}
		case 'scroll-button': {
			const t = onlyItem(children);
			if (isDelim(t ?? undefined, '*')) return text('*');
			if (t?.type !== 'ident' || !SCROLL_DIRECTIONS.has(asciiLower(t.value))) return null;
			return text(asciiLower(t.value));
		}
		case 'heading': {
			const items: string[] = [];
			for (const piece of splitComma(children)) {
				const t = onlyItem(piece);
				if (t?.type !== 'number' || !t.integer) return null;
				items.push(String(clampInt(t.value)));
			}
			return text(items.join(', '));
		}
		case 'lang': {
			const items: string[] = [];
			for (const piece of splitComma(children)) {
				const t = onlyItem(piece);
				if (t?.type !== 'ident' && t?.type !== 'string') return null;
				items.push(serializeIdent(t.value));
			}
			return text(items.join(', '));
		}
		case 'part': {
			const names: string[] = [];
			for (const t of trim(children)) {
				if (t.type === 'ident') names.push(serializeIdent(t.value));
				else if (t.type !== 'whitespace') return null;
			}
			return names.length > 0 ? text(names.join(' ')) : null;
		}
		case 'dir': {
			const t = onlyItem(children);
			return t?.type === 'ident' ? text(serializeIdent(asciiLower(t.value))) : null;
		}
		case 'state':
		case 'highlight':
		case 'picker': {
			const t = onlyItem(children);
			return t?.type === 'ident' ? text(serializeIdent(t.value)) : null;
		}
		case 'view-transition-group':
		case 'view-transition-image-pair':
		case 'view-transition-old':
		case 'view-transition-new':
			return parsePtName(trim(children));
		default:
			return null;
	}
}

const SCROLL_DIRECTIONS = set('up down left right block-start block-end inline-start inline-end');
const NOT_CUSTOM_IDENT = set('initial inherit unset revert revert-layer default');
const customIdent = (cv: CV | undefined): cv is Leaf & { type: 'ident'; value: string } =>
	cv?.type === 'ident' && !NOT_CUSTOM_IDENT.has(asciiLower(cv.value));

/** A view transition <pt-name-and-class-selector>: `*` or a name, then `.class`es, or classes alone. */
function parsePtName(items: CV[]): PseudoArg | null {
	let out = '';
	let i = 0;
	const first = items[0];
	if (isDelim(first, '*')) {
		out = '*';
		i = 1;
	} else if (customIdent(first)) {
		out = serializeIdent(first.value);
		i = 1;
	}
	while (i < items.length) {
		const cls = items[i + 1];
		if (!isDelim(items[i], '.') || !customIdent(cls)) return null;
		out += `.${serializeIdent(cls.value)}`;
		i += 2;
	}
	return out === '' ? null : text(out);
}

/** The pseudo-class or pseudo-element starting at the colon at `i`. */
function parsePseudo(
	items: CV[],
	at: { i: number; ctx: Ctx; lastPE: string | null },
): { simple: Simple; next: number } | null {
	const { i, ctx, lastPE } = at;
	const double = items[i + 1]?.type === 'colon';
	const nameIndex = i + (double ? 2 : 1);
	const t = items[nameIndex];
	let name: string;
	let fn: Block | null = null;
	if (t?.type === 'ident') {
		name = asciiLower(t.value);
	} else if (t?.type === 'block' && t.open === 'function') {
		name = asciiLower(t.name);
		fn = t;
	} else {
		return null;
	}
	const next = nameIndex + 1;
	const functional = fn !== null;

	if (double || (!functional && LEGACY_PE.has(name))) {
		if (ctx.noPseudoElements) return null;
		const known = functional
			? PE_FUNC.has(name) || PE_BOTH.has(name)
			: PE_PLAIN.has(name) || PE_BOTH.has(name) || (double && isWebkit(name));
		if (!known || !peAllowedAfter(lastPE, name)) return null;
		const arg = fn ? parseArg(fn, ctx) : ({ t: 'none' } as const);
		return arg && { simple: { kind: 'pe', name, arg }, next };
	}

	const known = functional
		? PC_FUNC.has(name) || PC_BOTH.has(name)
		: PC_PLAIN.has(name) || PC_BOTH.has(name);
	if (!known || !pcAllowedAfter(lastPE, { name, functional })) return null;
	const argCtx = lastPE === null ? ctx : { ...ctx, afterPE: lastPE, compoundOnly: true };
	const arg = fn ? parseArg(fn, argCtx) : ({ t: 'none' } as const);
	return arg && { simple: { kind: 'pc', name, arg }, next };
}

/** A compound selector starting at `start`, stopping at the first token that cannot continue it. */
function parseCompound(
	items: CV[],
	at: { start: number; ctx: Ctx },
): { simples: Simple[]; next: number; hasPE: boolean } | null {
	const { start, ctx } = at;
	const simples: Simple[] = [];
	let i = start;
	let lastPE: string | null = ctx.afterPE;

	const q = lastPE === null ? parseQName(items, { i, allowStar: true }) : undefined;
	if (q === null) return null;
	if (q) {
		simples.push(
			q.simple.kind === 'type'
				? { ...q.simple, kind: 'type' }
				: { kind: 'universal', ns: q.simple.ns },
		);
		i = q.next;
	}

	while (i < items.length) {
		const t = items[i]!;
		if (t.type === 'hash') {
			if (!t.id || lastPE !== null) return null;
			simples.push({ kind: 'id', name: t.value });
			i++;
		} else if (isDelim(t, '.')) {
			const n = items[i + 1];
			if (n?.type !== 'ident' || lastPE !== null) return null;
			// Selectors 5's class prefix selector: `.foo-*`.
			const prefix = n.value.endsWith('-') && isDelim(items[i + 2], '*');
			simples.push({ kind: 'class', name: n.value, prefix });
			i += prefix ? 3 : 2;
		} else if (isDelim(t, '&')) {
			if (lastPE !== null) return null;
			simples.push({ kind: 'nesting' });
			i++;
		} else if (t.type === 'block' && t.open === '[') {
			if (lastPE !== null) return null;
			const attr = parseAttribute(t);
			if (!attr) return null;
			simples.push(attr);
			i++;
		} else if (t.type === 'colon') {
			const r = parsePseudo(items, { i, ctx, lastPE });
			if (!r) return null;
			simples.push(r.simple);
			i = r.next;
			if (r.simple.kind === 'pe') lastPE = r.simple.name;
		} else {
			break;
		}
	}

	if (simples.length === 0) return null;
	return { simples, next: i, hasPE: lastPE !== null && ctx.afterPE === null };
}

/** A relative selector: a complex selector that may start with a combinator. */
function parseRelative(cvs: CV[], ctx: Ctx): Complex | null {
	const items = trim(cvs);
	const first = items[0];
	if (!isCombinator(first)) return parseComplex(items, ctx);
	const complex = parseComplex(items.slice(1), ctx);
	if (complex) complex.parts[0]!.comb = first.value as Comb;
	return complex;
}

/** A complex selector spanning all of `cvs` (whitespace at the ends ignored). */
function parseComplex(cvs: CV[], ctx: Ctx): Complex | null {
	const items = trim(cvs);
	const parts: Part[] = [];
	let i = 0;
	let comb: Comb = ' ';
	while (true) {
		const compound = parseCompound(items, { start: i, ctx });
		if (!compound) return null;
		parts.push({ comb, simples: compound.simples });
		i = compound.next;
		if (i >= items.length) return { parts };
		if (compound.hasPE || ctx.compoundOnly) return null;
		const hadWs = isWs(items[i]);
		i = skipWs(items, i);
		const t = items[i];
		if (isCombinator(t)) {
			comb = t.value as Comb;
			i = skipWs(items, i + 1);
		} else if (hadWs) {
			comb = ' ';
		} else {
			return null;
		}
	}
}

/**
 * Parses `css` as a <selector-list> (default) or, with `nested: true`, as the prelude of a nested style rule.
 * Returns null when invalid. Every `&` (explicit or implied) has specificity `parentSpecificity`.
 */
export function refCompile(
	css: string,
	opts: { nested?: boolean; parentSpecificity?: number } = {},
): RefResult | null {
	const nested = opts.nested ?? false;
	source = css;
	const parent = unpack(opts.parentSpecificity ?? 0);
	const tree = buildTree(reference(css), codePoints(css));
	if (!tree) return null;

	const texts: string[] = [];
	const specificity: number[] = [];
	for (const piece of splitComma(tree)) {
		const items = trim(piece);
		const complex = nested ? parseRelative(items, TOP) : parseComplex(items, TOP);
		if (!complex) return null;
		// Nesting: a leading combinator, or no `&` anywhere, means an implied leading `&`.
		const implied = nested && (complex.parts[0]!.comb !== ' ' || !containsAmpersand(items));
		const spec = specComplex(complex, parent);
		texts.push(serializeComplex(complex));
		specificity.push(pack(implied ? add(parent, spec) : spec));
	}
	return { text: texts.join(', '), specificity };
}
