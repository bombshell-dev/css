/* oxlint-disable bombshell-dev/max-params -- the oracle keeps plain positional helpers. */
// A reference implementation of the cascade and of computed custom properties, written from CSS Cascade 5
// (https://drafts.csswg.org/css-cascade-5/), CSS Custom Properties for Cascading Variables 1
// (https://drafts.csswg.org/css-variables/) and CSS Values 5's Appendix A, "Arbitrary Substitution Functions"
// (https://drafts.csswg.org/css-values-5/). It is a differential oracle for the wasm engine: clarity over speed, and
// nothing in it comes from engine/. Validity of values is delegated to the engine-backed helpers (other slices' job).
import { readFileSync } from 'node:fs';
import type { Token } from '../src/token.ts';
import { applies, container, supports } from './conditions.ts';
import type { Env } from './conditions.ts';
import type { FlatCondition, FlatDecl } from './flatten.ts';
import { compileDecoded, matchProbe } from './match.ts';
import { reference } from './reference.ts';
import { referenceFlatten } from './reference-flatten.ts';
import { refMatches } from './reference-match.ts';
import type { RefElement, RefParent } from './reference-match.ts';
import { referenceParse } from './reference-parser.ts';
import type { RefNode as ParseNode } from './reference-parser.ts';
import type { List } from './selectors.ts';
import { compile, css } from './values.ts';
import { referenceCompute } from './reference-compute.ts';
import type { Metrics } from './reference-compute.ts';

export type Origin = 'user-agent' | 'user' | 'author';
export interface CascadeSheet {
	origin: Origin;
	css: string;
}
export interface ReferenceInput {
	/** In cascade order. */
	sheets: CascadeSheet[];
	/** An element's inline style is its `style` attribute (attr ns 'none'). */
	root: RefParent;
	quirks: boolean;
	env: Env;
	/** For inherited longhands only: true = inherit by value; false = keep an 'inherit' marker. */
	resolved: (property: string) => boolean;
}
/** `inherited` marks an initial value taken from the parent by `inherit`. */
export type RefValue =
	| { kind: 'initial'; inherited?: boolean }
	| { kind: 'inherit' }
	| { kind: 'value'; text: string };
export interface RefComputed {
	props: Map<string, RefValue>;
	custom: Map<string, string>;
}

/** The oracle can't do what it was asked: an input outside what it models, or a bug in it. */
export class CascadeOracleError extends Error {}

const mx = matchProbe();

// ---- The property table ----

interface Prop {
	inherited: boolean;
	initial: string;
}

const PROPS = new Map<string, Prop>();
/** Every property whose initial field is non-empty, in table order. */
const LONGHANDS: string[] = [];
for (const line of readFileSync(
	new URL('../scripts/gen/values-props.txt', import.meta.url),
	'utf8',
).split('\n')) {
	if (line === '' || line.startsWith('<') || line.startsWith('#')) continue;
	const [name, inherited, initial] = line.split(';');
	if (name === '--') continue;
	PROPS.set(name!, { inherited: inherited === 'i', initial: initial ?? '' });
	if (initial) LONGHANDS.push(name!);
}
const initialOf = (property: string): string => PROPS.get(property)!.initial;

// ---- Text and tokens ----

const CSS_WS = /^[ \t\n\f\r]+|[ \t\n\f\r]+$/g;
const cssTrim = (s: string) => s.replace(CSS_WS, '');
const asciiLower = (s: string) =>
	s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

/** CSS Syntax 3.3 Preprocessing the input stream, as code points (the units token offsets count in). */
function preprocess(source: string): string[] {
	return Array.from(
		source
			.replace(/\r\n?|\f/g, '\n')
			.replace(/\0/g, '�')
			.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�'),
	);
}

/** A token as the cascade needs it: its source text, kind, and decoded value for names, strings and delimiters. */
interface Tok {
	type: Token['type'];
	text: string;
	value: string;
}

function tokenize(text: string): Tok[] {
	const cps = preprocess(text);
	return reference(text).map((t) => ({
		type: t.type,
		text: cps.slice(t.start, t.end).join(''),
		value: 'value' in t && typeof t.value === 'string' ? t.value : '',
	}));
}

const CLOSER: Partial<Record<Token['type'], Token['type']>> = {
	function: ')',
	'(': ')',
	'[': ']',
	'{': '}',
};

/** The index of the token closing the block or function opened at `open`, or toks.length when EOF closes it. */
function closeIndex(toks: readonly { type: Token['type'] }[], open: number): number {
	const stack = [CLOSER[toks[open]!.type]!];
	for (let i = open + 1; i < toks.length; i++) {
		const type = toks[i]!.type;
		const closer = CLOSER[type];
		if (closer) stack.push(closer);
		else if (type === stack[stack.length - 1]) {
			stack.pop();
			if (stack.length === 0) return i;
		}
	}
	return toks.length;
}

/** The index of the first token of `type` outside any block or function, or -1. */
function topLevel(toks: readonly Tok[], type: Token['type']): number {
	for (let i = 0; i < toks.length; i++) {
		if (toks[i]!.type === type) return i;
		if (CLOSER[toks[i]!.type]) i = closeIndex(toks, i);
	}
	return -1;
}

function trimWs(toks: Tok[]): Tok[] {
	let first = 0;
	let end = toks.length;
	while (first < end && toks[first]!.type === 'whitespace') first++;
	while (end > first && toks[end - 1]!.type === 'whitespace') end--;
	return toks.slice(first, end);
}

/**
 * Concatenates tokens. CSS Syntax tokenizes a serialization into the same tokens only when the pieces cannot merge
 * (`1` then `px` would become one dimension), so a comment goes between any two tokens that would.
 */
function join(toks: Tok[]): string {
	let out = '';
	let prev: Tok | null = null;
	for (const t of toks) {
		if (prev && prev.type !== 'whitespace' && t.type !== 'whitespace') {
			const both = reference(prev.text + t.text);
			if (both.length !== 2 || both[0]!.end !== preprocess(prev.text).length) out += '/**/';
		}
		out += t.text;
		prev = t;
	}
	return out;
}

const WIDE = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);

/** The lowercased identifier when text is exactly one identifier (and possibly whitespace and comments). */
function singleIdent(text: string): string | null {
	const toks = tokenize(text).filter((t) => t.type !== 'whitespace');
	return toks.length === 1 && toks[0]!.type === 'ident' ? asciiLower(toks[0]!.value) : null;
}

/** The CSS-wide keyword text is, or null. */
function wideKeyword(text: string): string | null {
	const ident = singleIdent(text);
	return ident !== null && WIDE.has(ident) ? ident : null;
}

/** CSSOM's "serialize a string". */
function cssString(value: string): string {
	let out = '"';
	for (const ch of value) {
		const c = ch.codePointAt(0)!;
		if (c === 0) out += '�';
		else if (ch === '"' || ch === '\\') out += `\\${ch}`;
		else if (c < 0x20 || c === 0x7f) out += `\\${c.toString(16)} `;
		else out += ch;
	}
	return `${out}"`;
}

// ---- Validity and components ----

const validCache = new Map<string, boolean>();
/** Whether `property: text` is a valid declaration (the engine's grammar is the oracle). */
function valid(property: string, text: string): boolean {
	const key = `${property}\0${text}`;
	let ok = validCache.get(key);
	if (ok === undefined) {
		ok = compile(mx, `${property}: ${text}`) !== null;
		validCache.set(key, ok);
	}
	return ok;
}

/**
 * The top-level component values of text, whitespace dropped: a function, block or other token each, with `,` and
 * `/` as components of their own.
 */
function components(text: string): string[] {
	const toks = tokenize(text);
	const out: string[] = [];
	for (let i = 0; i < toks.length; i++) {
		const t = toks[i]!;
		if (t.type === 'whitespace') continue;
		if (CLOSER[t.type]) {
			const end = Math.min(closeIndex(toks, i), toks.length - 1);
			out.push(join(toks.slice(i, end + 1)));
			i = end;
		} else out.push(t.type === 'delim' || t.type === 'comma' ? t.value || t.text : t.text);
	}
	return out;
}

/** Components back to text: spaces between them, none before a comma. */
function joinComponents(c: string[]): string {
	let out = '';
	for (const part of c) out += part === ',' ? ',' : out === '' ? part : ` ${part}`;
	return out;
}

/** Splits components at each top-level `,` (a layer per piece). */
function splitLayers(c: string[]): string[][] {
	const out: string[][] = [[]];
	for (const part of c) {
		if (part === ',') out.push([]);
		else out[out.length - 1]!.push(part);
	}
	return out;
}

// ---- Shorthands (the engine's policy) ----

/** Declarations of these are dropped entirely. */
const IGNORED = new Set([
	'animation',
	'grid',
	'grid-template',
	'list-style',
	'outline',
	'text-wrap',
]);
const SYSTEM_FONTS = new Set([
	'caption',
	'icon',
	'menu',
	'message-box',
	'small-caption',
	'status-bar',
]);
const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

type Longhand = Map<string, string>;

interface Shorthand {
	longhands: string[];
	/** Components of a valid value for this shorthand. Null: the declaration is dropped. */
	expand(c: string[]): Longhand | null;
}

const SHORTHANDS = new Map<string, Shorthand>();

/** `longhands[i]` takes `values[i]`; longhands missing from `given` take their initial value. */
function fill(longhands: string[], given: Record<string, string | undefined>): Longhand {
	return new Map(longhands.map((l) => [l, given[l] ?? initialOf(l)]));
}

/** CSS Box 4's 1-4 value expansion: top, right, bottom, left. */
function four<T>(v: T[]): [T, T, T, T] {
	const [a, b = a, c = a, d = b] = v as [T, T?, T?, T?];
	return [a, b, v.length >= 3 ? c : a, d];
}

function shorthand(name: string, longhands: string[], expand: Shorthand['expand']): void {
	SHORTHANDS.set(name, { longhands, expand });
}

/** A shorthand of 1-4 values for four longhands. */
function box(name: string, longhands: string[]): void {
	shorthand(
		name,
		longhands,
		(c) => new Map(four(c).map((v, i): [string, string] => [longhands[i]!, v])),
	);
}

/** A shorthand of 1-2 values for two longhands (the second defaults to the first). */
function pair(name: string, longhands: string[]): void {
	shorthand(
		name,
		longhands,
		(c) =>
			new Map([
				[longhands[0]!, c[0]!],
				[longhands[1]!, c[1] ?? c[0]!],
			]),
	);
}

/** Classifies each component as the first of `props` it is valid for. */
function classify(c: string[], props: string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of c) {
		const p = props.find((candidate) => valid(candidate, part));
		if (p === undefined)
			throw new CascadeOracleError(`cannot classify ${part} in ${props.join(', ')}`);
		out[p] = part;
	}
	return out;
}

/** `<line-width> || <line-style> || <color>`, classified with border-top's longhands. */
function lineParts(c: string[]): { width: string; style: string; color: string } {
	const got = classify(c, ['border-top-width', 'border-top-style', 'border-top-color']);
	return {
		width: got['border-top-width'] ?? initialOf('border-top-width'),
		style: got['border-top-style'] ?? initialOf('border-top-style'),
		color: got['border-top-color'] ?? initialOf('border-top-color'),
	};
}

/**
 * A shorthand of `<line-width> || <line-style> || <color>` for the named sides' three longhands, and the reset-only
 * longhands `resets`.
 */
function line(name: string, sides: string[], resets: string[] = []): void {
	const longhands = [
		...sides.flatMap((s) => [`border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
		...resets,
	];
	shorthand(name, longhands, (c) => {
		const { width, style, color } = lineParts(c);
		return new Map([
			...sides.flatMap((s): [string, string][] => [
				[`border-${s}-width`, width],
				[`border-${s}-style`, style],
				[`border-${s}-color`, color],
			]),
			...resets.map((l): [string, string] => [l, initialOf(l)]),
		]);
	});
}

box(
	'margin',
	SIDES.map((s) => `margin-${s}`),
);
box(
	'padding',
	SIDES.map((s) => `padding-${s}`),
);
box('inset', SIDES);
for (const kind of ['width', 'style', 'color']) {
	box(
		`border-${kind}`,
		SIDES.map((s) => `border-${s}-${kind}`),
	);
}
for (const axis of ['block', 'inline']) {
	for (const base of ['margin', 'padding', 'inset']) {
		pair(`${base}-${axis}`, [`${base}-${axis}-start`, `${base}-${axis}-end`]);
	}
	for (const kind of ['width', 'style', 'color']) {
		pair(`border-${axis}-${kind}`, [`border-${axis}-start-${kind}`, `border-${axis}-end-${kind}`]);
	}
	line(`border-${axis}`, [`${axis}-start`, `${axis}-end`]);
	line(`border-${axis}-start`, [`${axis}-start`]);
	line(`border-${axis}-end`, [`${axis}-end`]);
}
line(
	'border',
	SIDES,
	['source', 'slice', 'width', 'outset', 'repeat'].map((k) => `border-image-${k}`),
);
for (const side of SIDES) line(`border-${side}`, [side]);

shorthand(
	'border-radius',
	CORNERS.map((k) => `border-${k}-radius`),
	(c) => {
		const slash = c.indexOf('/');
		const h = four(slash < 0 ? c : c.slice(0, slash));
		const v = slash < 0 ? null : four(c.slice(slash + 1));
		return new Map(
			CORNERS.map((k, i) => [`border-${k}-radius`, v ? `${h[i]!} ${v[i]!}` : h[i]!] as const),
		);
	},
);
pair('gap', ['row-gap', 'column-gap']);
pair('overflow', ['overflow-x', 'overflow-y']);

/** A `place-*` shorthand: one group for both longhands, or the first group for align and the rest for justify. */
function place(name: string, align: string, justify: string): void {
	shorthand(name, [align, justify], (c) => {
		const whole = joinComponents(c);
		if (valid(align, whole))
			return new Map([
				[align, whole],
				[justify, whole],
			]);
		for (let k = 1; k < c.length; k++) {
			const first = joinComponents(c.slice(0, k));
			const rest = joinComponents(c.slice(k));
			if (valid(align, first) && valid(justify, rest)) {
				return new Map([
					[align, first],
					[justify, rest],
				]);
			}
		}
		throw new CascadeOracleError(`cannot split ${name}: ${whole}`);
	});
}
place('place-content', 'align-content', 'justify-content');
place('place-items', 'align-items', 'justify-items');
place('place-self', 'align-self', 'justify-self');

shorthand('flex-flow', ['flex-direction', 'flex-wrap'], (c) =>
	fill(
		['flex-direction', 'flex-wrap'],
		Object.fromEntries(
			c.map((p): [string, string] => [
				valid('flex-direction', p) ? 'flex-direction' : 'flex-wrap',
				p,
			]),
		),
	),
);

shorthand('flex', ['flex-grow', 'flex-shrink', 'flex-basis'], (c) => {
	if (c.length === 1 && asciiLower(c[0]!) === 'none') {
		return new Map([
			['flex-grow', '0'],
			['flex-shrink', '0'],
			['flex-basis', 'auto'],
		]);
	}
	let grow = '1';
	let shrink = '1';
	let basis = '0%';
	let seenGrow = false;
	for (let i = 0; i < c.length; i++) {
		const part = c[i]!;
		if (!seenGrow && valid('flex-grow', part)) {
			seenGrow = true;
			grow = part;
			const next = c[i + 1];
			if (next !== undefined && valid('flex-grow', next)) {
				shrink = next;
				i++;
			}
		} else basis = part;
	}
	return new Map([
		['flex-grow', grow],
		['flex-shrink', shrink],
		['flex-basis', basis],
	]);
});

const DECORATION_LINES = new Set(['none', 'underline', 'overline', 'line-through', 'blink']);
shorthand(
	'text-decoration',
	[
		'text-decoration-line',
		'text-decoration-style',
		'text-decoration-color',
		'text-decoration-thickness',
	],
	(c) => {
		const lines = c.filter((p) => DECORATION_LINES.has(asciiLower(p)));
		const others = classify(
			c.filter((p) => !DECORATION_LINES.has(asciiLower(p))),
			['text-decoration-style', 'text-decoration-thickness', 'text-decoration-color'],
		);
		return fill(
			[
				'text-decoration-line',
				'text-decoration-style',
				'text-decoration-color',
				'text-decoration-thickness',
			],
			{ ...others, 'text-decoration-line': lines.length > 0 ? lines.join(' ') : undefined },
		);
	},
);

const BACKGROUNDS = LONGHANDS.filter((l) => l.startsWith('background-'));
shorthand('background', BACKGROUNDS, (c) => {
	const last = splitLayers(c).pop()!;
	return fill(BACKGROUNDS, {
		'background-color': last.find((p) => valid('background-color', p)) ?? 'transparent',
	});
});

const FONT_LONGHANDS = [
	'font-style',
	'font-variant',
	'font-weight',
	'font-width',
	'font-size',
	'line-height',
	'font-family',
];

/** The keywords before a font's size, or null when one is not a style, variant, weight or stretch. */
function fontPrefix(c: string[]): Record<string, string> | null {
	const out: Record<string, string> = {};
	for (let i = 0; i < c.length; i++) {
		const part = c[i]!;
		const lower = asciiLower(part);
		const angle = c[i + 1];
		if (lower === 'normal') continue;
		if (lower === 'small-caps') out['font-variant'] = part;
		else if (
			lower === 'oblique' &&
			angle !== undefined &&
			valid('font-style', `${part} ${angle}`)
		) {
			out['font-style'] = `${part} ${angle}`;
			i++;
		} else if (valid('font-style', part)) out['font-style'] = part;
		else if (valid('font-weight', part)) out['font-weight'] = part;
		else if (valid('font-width', part)) out['font-width'] = part;
		else return null;
	}
	return out;
}

shorthand('font', FONT_LONGHANDS, (c) => {
	if (c.length === 1 && SYSTEM_FONTS.has(asciiLower(c[0]!))) return null;
	// The size is the first component after which a line-height and a family make the rest valid.
	for (let size = 0; size < c.length; size++) {
		const prefix = fontPrefix(c.slice(0, size));
		if (prefix === null || !valid('font-size', c[size]!)) continue;
		let lineHeight = 'normal';
		let rest = size + 1;
		if (c[rest] === '/') {
			const lh = c[rest + 1];
			if (lh === undefined || !valid('line-height', lh)) continue;
			lineHeight = lh;
			rest += 2;
		}
		const family = joinComponents(c.slice(rest));
		if (family === '' || !valid('font-family', family)) continue;
		return fill(FONT_LONGHANDS, {
			...prefix,
			'font-size': c[size]!,
			'line-height': lineHeight,
			'font-family': family,
		});
	}
	throw new CascadeOracleError(`cannot split font: ${joinComponents(c)}`);
});

const TRANSITION_LONGHANDS = [
	'transition-property',
	'transition-duration',
	'transition-timing-function',
	'transition-delay',
	'transition-behavior',
];
shorthand('transition', TRANSITION_LONGHANDS, (c) => {
	const out: Record<string, string[]> = Object.fromEntries(
		TRANSITION_LONGHANDS.map((l) => [l, []]),
	);
	for (const layer of splitLayers(c)) {
		const times: string[] = [];
		let property = 'all';
		let easing = 'ease';
		let behavior = 'normal';
		for (const part of layer) {
			if (valid('transition-delay', part)) times.push(part);
			else if (valid('transition-timing-function', part)) easing = part;
			else if (['normal', 'allow-discrete'].includes(asciiLower(part))) behavior = part;
			else property = part;
		}
		out['transition-property']!.push(property);
		out['transition-duration']!.push(times[0] ?? '0s');
		out['transition-timing-function']!.push(easing);
		out['transition-delay']!.push(times[1] ?? '0s');
		out['transition-behavior']!.push(behavior);
	}
	return new Map(Object.entries(out).map(([l, v]): [string, string] => [l, v.join(', ')]));
});

shorthand('container', ['container-name', 'container-type'], (c) => {
	const slash = c.indexOf('/');
	return new Map([
		['container-name', joinComponents(slash < 0 ? c : c.slice(0, slash))],
		['container-type', slash < 0 ? 'normal' : joinComponents(c.slice(slash + 1))],
	]);
});

/** `all`: every longhand except direction and unicode-bidi (CSS Cascade 5 7.3.? "all"; custom properties are not reset). */
const ALL_LONGHANDS = LONGHANDS.filter((l) => l !== 'direction' && l !== 'unicode-bidi');

/** The longhands a declaration of `name` sets: itself, or the shorthand's. */
function longhandsOf(name: string): string[] {
	if (name === 'all') return ALL_LONGHANDS;
	return SHORTHANDS.get(name)?.longhands ?? [name];
}

/**
 * The longhand texts of a valid declaration `name: text` that holds no CSS-wide keyword and no substitution. Null
 * when the text is not valid for the property (only checked when `check`), or the shorthand drops it.
 */
function expandValue(name: string, text: string, check: boolean): Longhand | null {
	if (check && !valid(name, text)) return null;
	const s = SHORTHANDS.get(name);
	return s ? s.expand(components(text)) : new Map([[name, text]]);
}

// ---- Declarations ----

type Piece = { kind: 'wide'; name: string } | { kind: 'text'; text: string };

/** A declaration in the cascade: what it sets, and where it sits in the sorting order. */
interface Declared {
	name: string;
	/** The declared text (before substitution). */
	value: string;
	important: boolean;
	origin: Origin;
	/** An element's style attribute. */
	inline: boolean;
	/** The layer path, anonymous segments made unique per sheet; null when unlayered. */
	layer: string | null;
	/** The position in the order of appearance. */
	order: number;
	/** The longhands it sets. */
	longhands: string[];
	/** Each longhand's piece; null while pending substitution (CSS Values 5: "Substitution in Shorthand Properties"). */
	pieces: Map<string, Piece> | null;
}

interface Entry {
	d: Declared;
	specificity: number;
}

const ASF = new Set(['var', 'env', 'attr', 'inherit', 'if']);

/** Whether text holds an arbitrary substitution function (anywhere, including nested in other functions). */
const hasSubstitution = (text: string): boolean =>
	tokenize(text).some((t) => t.type === 'function' && ASF.has(asciiLower(t.value)));

function wideMap(longhands: string[], name: string): Map<string, Piece> {
	return new Map(longhands.map((l): [string, Piece] => [l, { kind: 'wide', name }]));
}

function textPieces(m: Longhand): Map<string, Piece> {
	return new Map<string, Piece>(
		[...m].map(([l, text]): [string, Piece] => [l, { kind: 'text', text }]),
	);
}

/** Prepares a declaration for the cascade. The shorthand expansion that doesn't wait for substitution is done here. */
function declare(
	flat: FlatDecl,
	where: Pick<Declared, 'origin' | 'inline' | 'layer' | 'order'>,
): Declared | null {
	const { name } = flat;
	const value = cssTrim(flat.value);
	const base = { ...where, name, value, important: flat.important };
	if (name.startsWith('--')) {
		const wide = wideKeyword(value);
		const piece: Piece = wide ? { kind: 'wide', name: wide } : { kind: 'text', text: value };
		return {
			...base,
			longhands: [name],
			pieces: hasSubstitution(value) ? null : new Map([[name, piece]]),
		};
	}
	if (IGNORED.has(name) || !PROPS.has(name)) return null;
	const longhands = longhandsOf(name);
	if (hasSubstitution(value)) return { ...base, longhands, pieces: null };
	const wide = wideKeyword(value);
	if (wide) {
		return { ...base, longhands, pieces: wideMap(longhands, wide) };
	}
	const expanded = expandValue(name, value, false);
	return expanded && { ...base, longhands, pieces: textPieces(expanded) };
}

/** CSS Syntax's "parse a block's contents" over a style attribute: only declarations, invalid ones dropped. */
function parseInline(source: string): FlatDecl[] {
	const tokens = reference(source);
	const cps = preprocess(source);
	const slice = (first: number, end: number) =>
		first >= end ? '' : cps.slice(tokens[first]!.start, tokens[end - 1]!.end).join('');
	const isWs = (i: number) => tokens[i]!.type === 'whitespace';
	const out: FlatDecl[] = [];
	let at = 0;
	while (at < tokens.length) {
		let end = at;
		let balanced = true;
		while (end < tokens.length && tokens[end]!.type !== 'semicolon') {
			const type = tokens[end]!.type;
			if (CLOSER[type]) end = Math.min(closeIndex(tokens, end), tokens.length - 1);
			else if (type === ')' || type === ']' || type === '}') balanced = false;
			end++;
		}
		let first = at;
		at = end + 1;
		while (first < end && isWs(first)) first++;
		const name = tokens[first];
		if (!balanced || name?.type !== 'ident') continue;
		let colon = first + 1;
		while (colon < end && isWs(colon)) colon++;
		if (colon >= end || tokens[colon]!.type !== 'colon') continue;
		let valueFirst = colon + 1;
		let valueEnd = end;
		while (valueFirst < valueEnd && isWs(valueFirst)) valueFirst++;
		while (valueEnd > valueFirst && isWs(valueEnd - 1)) valueEnd--;
		// `! important` at the end.
		let important = false;
		let k = valueEnd - 1;
		const last = tokens[k];
		if (k >= valueFirst && last?.type === 'ident' && asciiLower(last.value) === 'important') {
			k--;
			while (k >= valueFirst && isWs(k)) k--;
			const bang = tokens[k];
			if (k >= valueFirst && bang?.type === 'delim' && bang.value === '!') {
				important = true;
				valueEnd = k;
				while (valueEnd > valueFirst && isWs(valueEnd - 1)) valueEnd--;
			}
		}
		const property = name.value.startsWith('--') ? name.value : asciiLower(name.value);
		const parsed = compile(mx, `${property}: ${slice(valueFirst, valueEnd)}`);
		if (parsed !== null) out.push({ name: property, value: css(parsed), important });
	}
	return out;
}

// ---- Sheets, layers and rules ----

interface LayerNode {
	children: Map<string, LayerNode>;
}

/**
 * Registers the layers of one sheet in the order the blocks appear (CSS Cascade 5 6.4.1: layers are ordered by first
 * appearance; only @layer blocks count, statements are not implemented). It walks the same at-rules the flattening
 * enters, so empty blocks keep their place and anonymous layers are numbered as `referenceFlatten` numbers them.
 */
function registerLayers(source: string, sheet: number, root: LayerNode): void {
	const tokens = reference(source);
	const cps = preprocess(source);
	const parsed = referenceParse(tokens);
	let anonymous = 0;
	const text = ([first, end]: [number, number]): string =>
		first >= end ? '' : cps.slice(tokens[first]!.start, tokens[end - 1]!.end).join('');
	const nameAt = (i: number): string => {
		const t = tokens[i]!;
		return t.type === 'ident' || t.type === 'at-keyword' ? t.value : '';
	};
	/** A <layer-name> list's segments ([] for anonymous), or null when not a single <layer-name>. */
	const layerNames = ([first, end]: [number, number]): string[] | null => {
		const parts = tokens.slice(first, end);
		const names: string[] = [];
		for (const [i, t] of parts.entries()) {
			if (i % 2 === 0) {
				if (t.type !== 'ident' || WIDE.has(asciiLower(t.value))) return null;
				names.push(t.value);
			} else if (t.type !== 'delim' || t.value !== '.') return null;
		}
		return parts.length > 0 && parts.length % 2 === 0 ? null : names;
	};
	const walk = (nodes: ParseNode[], at: LayerNode): void => {
		for (const node of nodes) {
			if (node.type !== 'at' || node.block < 0) continue;
			const prelude = text(node.prelude);
			switch (nameAt(node.name).toLowerCase()) {
				case 'media':
					walk(node.children, at);
					break;
				case 'container':
					if (container(prelude) !== null) walk(node.children, at);
					break;
				case 'supports':
					if (supports(prelude) === true) walk(node.children, at);
					break;
				case 'layer': {
					const names = layerNames(node.prelude);
					if (names === null) break;
					let layer = at;
					const segments = names.length === 0 ? [`<anon:${sheet}:${anonymous + 1}>`] : names;
					if (names.length === 0) anonymous += 1;
					for (const seg of segments) {
						let child = layer.children.get(seg);
						if (!child) {
							child = { children: new Map() };
							layer.children.set(seg, child);
						}
						layer = child;
					}
					walk(node.children, layer);
					break;
				}
				default:
					break;
			}
		}
	};
	walk(parsed.children, root);
}

/**
 * Each layer's position in the sorting order (CSS Cascade 5 6.4.2): sublayers come before the layer's own
 * declarations, so a layer follows its descendants.
 */
function layerPositions(root: LayerNode): Map<string, number> {
	const out = new Map<string, number>();
	const visit = (node: LayerNode, path: string | null): void => {
		for (const [name, child] of node.children) {
			const p = path === null ? name : `${path}.${name}`;
			visit(child, p);
			out.set(p, out.size);
		}
	};
	visit(root, null);
	return out;
}

interface PreparedRule {
	/** One single-complex list per complex selector, with its packed specificity. */
	complexes: { list: List; specificity: number }[];
	decls: Declared[];
}

const ORIGIN_RANK: Record<Origin, number> = { 'user-agent': 0, user: 1, author: 2 };

/** CSS Cascade 5 6.1: normal UA < user < author < important author < important user < important UA. */
const originRank = (d: Declared): number =>
	d.important ? 5 - ORIGIN_RANK[d.origin] : ORIGIN_RANK[d.origin];

const sign = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

// ---- Logical property groups (CSS Logical 1 §4, CSS Writing Modes 4) ----

/** An element's computed writing-mode, direction and text-orientation. */
interface WritingMode {
	mode: string;
	direction: string;
	orientation: string;
}

const INITIAL_MODE: WritingMode = { mode: 'horizontal-tb', direction: 'ltr', orientation: 'mixed' };

/** Each computed style's writing mode, for its children's `inherit`. */
const MODES = new WeakMap<RefComputed, WritingMode>();

/** Writing Modes 4 §3.1.1: SVG 1.1's values compute to horizontal-tb and vertical-rl. */
const SVG_MODES: Record<string, string> = {
	lr: 'horizontal-tb',
	'lr-tb': 'horizontal-tb',
	rl: 'horizontal-tb',
	'rl-tb': 'horizontal-tb',
	tb: 'vertical-rl',
	'tb-rl': 'vertical-rl',
};

/** The physical side a flow-relative side is on in writing mode m. */
function physicalSide(side: string, m: WritingMode): string {
	const blockStart =
		{ 'horizontal-tb': 'top', 'vertical-rl': 'right', 'sideways-rl': 'right' }[m.mode] ?? 'left';
	// Writing Modes 4 §5.1: upright typesetting makes the used direction ltr in the vertical modes.
	const rtl =
		m.direction === 'rtl' &&
		!(m.orientation === 'upright' && (m.mode === 'vertical-rl' || m.mode === 'vertical-lr'));
	const inlineStart =
		m.mode === 'horizontal-tb'
			? rtl
				? 'right'
				: 'left'
			: m.mode === 'sideways-lr'
				? rtl
					? 'top'
					: 'bottom'
				: rtl
					? 'bottom'
					: 'top';
	const opposite: Record<string, string> = {
		top: 'bottom',
		bottom: 'top',
		left: 'right',
		right: 'left',
	};
	const start = side.startsWith('block') ? blockStart : inlineStart;
	return side.endsWith('start') ? start : opposite[start]!;
}

/** The physical longhand flow-relative longhand `name` shares its computed value with in writing mode m, or null. */
function physicalOf(name: string, m: WritingMode): string | null {
	const horizontal = m.mode === 'horizontal-tb';
	let out: string | null = null;
	let match = /^(border|corner)-(start|end)-(start|end)-(radius|shape)$/.exec(name);
	if (match) {
		const b = physicalSide(`block-${match[2]}`, m);
		const i = physicalSide(`inline-${match[3]}`, m);
		const corner = b === 'top' || b === 'bottom' ? `${b}-${i}` : `${i}-${b}`;
		out = `${match[1]}-${corner}-${match[4]}`;
	} else if ((match = /^(.+)-(block|inline)-(start|end)(-.+)?$/.exec(name))) {
		const side = physicalSide(`${match[2]}-${match[3]}`, m);
		out = match[1] === 'inset' ? side : `${match[1]}-${side}${match[4] ?? ''}`;
	} else if ((match = /^(min-|max-|contain-intrinsic-)?(inline|block)-size$/.exec(name))) {
		out = `${match[1] ?? ''}${(match[2] === 'inline') === horizontal ? 'width' : 'height'}`;
	} else if (
		(match =
			/^(overflow|overscroll-behavior|background-position|background-repeat)-(inline|block)$/.exec(
				name,
			))
	) {
		out = `${match[1]}-${(match[2] === 'inline') === horizontal ? 'x' : 'y'}`;
	}
	return out !== null && PROPS.has(out) ? out : null;
}

const isLogical = (name: string): boolean => physicalOf(name, INITIAL_MODE) !== null;

// ---- The cascade for one element ----

/** An outcome of cascading one property: no declaration, an invalid one (computed-value time), or a piece. */
type Outcome = { kind: 'none' } | { kind: 'invalid' } | Piece;

/** A candidate declaration for a property, and the longhand it declares (a flow-relative one for a physical). */
interface Candidate {
	e: Entry;
	as: string;
}

/** A guarded substitution context (CSS Values 5, "Substitution"). */
interface Context {
	key: string;
	cyclic: boolean;
}

class ElementStyle {
	readonly #el: RefElement;
	readonly #byProp: Map<string, Entry[]>;
	readonly #parent: RefComputed | null;
	readonly #resolved: (property: string) => boolean;
	readonly #layers: Record<Origin, Map<string, number>>;
	/** Custom properties' computed values whose evaluation met no cycle (so it can't depend on the guard stack). */
	readonly #memo = new Map<string, string | null>();
	readonly #stack: Context[] = [];
	#events = 0;
	/** Per declaration pending substitution, its longhands once substituted; null when invalid at computed-value time. */
	readonly #pending = new Map<Declared, Map<string, Piece> | null>();
	/** Each physical longhand's flow-relative partner in this element's writing mode. */
	readonly #partner = new Map<string, string>();
	/** The longhand whose declaration won the last #cascade. */
	#winner = '';

	constructor(
		el: RefElement,
		byProp: Map<string, Entry[]>,
		parent: RefComputed | null,
		resolved: (property: string) => boolean,
		layerTable: Record<Origin, Map<string, number>>,
	) {
		this.#el = el;
		this.#byProp = byProp;
		this.#parent = parent;
		this.#resolved = resolved;
		this.#layers = layerTable;
	}

	compute(): RefComputed {
		const custom = new Map<string, string>();
		const names = new Set([...(this.#parent?.custom.keys() ?? []), ...this.#byProp.keys()]);
		for (const name of names) {
			if (!name.startsWith('--')) continue;
			const v = this.#customValue(name);
			if (v !== null) custom.set(name, v);
		}
		// The writing mode is computed first, since flow-relative longhands map to physical ones by it.
		const props = new Map<string, RefValue>();
		for (const property of ['writing-mode', 'direction', 'text-orientation'])
			props.set(property, this.#property(property));
		const mode = this.#writingMode(props);
		for (const property of LONGHANDS) {
			const physical = physicalOf(property, mode);
			if (physical) this.#partner.set(physical, property);
		}
		for (const property of LONGHANDS) {
			if (!props.has(property) && !isLogical(property))
				props.set(property, this.#property(property));
		}
		for (const [physical, logical] of this.#partner) props.set(logical, props.get(physical)!);
		const out = { props, custom };
		MODES.set(out, mode);
		return out;
	}

	#writingMode(props: Map<string, RefValue>): WritingMode {
		const parent = (this.#parent && MODES.get(this.#parent)) ?? INITIAL_MODE;
		const part = (property: string, key: keyof WritingMode): string => {
			const v = props.get(property)!;
			if (v.kind === 'value') {
				const k = asciiLower(cssTrim(v.text));
				return SVG_MODES[k] ?? k;
			}
			if (v.kind === 'inherit') return parent[key];
			return INITIAL_MODE[key];
		};
		return {
			mode: part('writing-mode', 'mode'),
			direction: part('direction', 'direction'),
			orientation: part('text-orientation', 'orientation'),
		};
	}

	// ---- Sorting (CSS Cascade 5 6.1) ----

	/** Positive when a wins over b. Origin and importance, element-attached, layers, specificity, order. */
	#compare(a: Entry, b: Entry): number {
		const r = sign(originRank(a.d), originRank(b.d));
		if (r !== 0) return r;
		// Element-attached styles beat everything of the same origin and importance (6.1, before layers).
		const inline = sign(Number(a.d.inline), Number(b.d.inline));
		if (inline !== 0) return inline;
		if (!a.d.inline) {
			// 6.4.2: an unlayered declaration is in an implicit final layer; important layers reverse.
			const layer = sign(this.#layerRank(a.d), this.#layerRank(b.d));
			if (layer !== 0) return layer;
		}
		return sign(a.specificity, b.specificity) || sign(a.d.order, b.d.order);
	}

	#layerRank(d: Declared): number {
		const position =
			d.layer === null ? Number.POSITIVE_INFINITY : this.#layers[d.origin].get(d.layer);
		if (position === undefined) throw new CascadeOracleError(`unknown layer ${d.layer}`);
		return d.important ? -position : position;
	}

	#best(candidates: Candidate[]): Candidate | null {
		let best: Candidate | null = null;
		for (const c of candidates) if (best === null || this.#compare(c.e, best.e) > 0) best = c;
		return best;
	}

	// ---- Cascading one property ----

	/**
	 * The winning declaration's piece. `revert` and `revert-layer` roll the cascade back (CSS Cascade 5 7.3.2, 7.3.3)
	 * by dropping candidates and choosing again. They may come from a longhand, a shorthand, `all`, or a substitution.
	 */
	#cascade(property: string): Outcome {
		let candidates: Candidate[] = (this.#byProp.get(property) ?? []).map((e) => ({
			e,
			as: property,
		}));
		// A physical longhand cascades together with its flow-relative partner (CSS Logical 1 §4). A declaration that
		// sets both (`all`) sets the physical one last, so it counts once, as the physical one.
		const partner = this.#partner.get(property);
		if (partner) {
			for (const e of this.#byProp.get(partner) ?? []) {
				if (!e.d.longhands.includes(property)) candidates.push({ e, as: partner });
			}
		}
		for (;;) {
			const best = this.#best(candidates);
			if (best === null) return { kind: 'none' };
			const w = best.e;
			this.#winner = best.as;
			const piece = this.#resolve(w, best.as);
			if (piece === null) return { kind: 'invalid' };
			if (piece.kind === 'wide' && piece.name === 'revert') {
				// Only declarations of earlier origins, of both importances. A user-agent revert leaves none: unset.
				candidates = candidates.filter((c) => ORIGIN_RANK[c.e.d.origin] < ORIGIN_RANK[w.d.origin]);
			} else if (piece.kind === 'wide' && piece.name === 'revert-layer') {
				// As if no declaration in w's layer (of its origin and importance; the style attribute and the unlayered
				// declarations are layers of their own) existed. An important one rolls back to below its layer's normal
				// level, so everything between the two goes too: weaker important layers, stronger normal ones and the
				// style attribute's normal declarations (7.3.5). In the style attribute it reverts only the style
				// attribute. With nothing left in its origin that is a revert.
				candidates = candidates.filter((c) => !this.#revertedLayer(c.e, w));
			} else return piece;
		}
	}

	/** Whether a revert-layer won by w takes candidate c out of the cascade. */
	#revertedLayer(c: Entry, w: Entry): boolean {
		if (c.d.origin !== w.d.origin) return false;
		if (!w.d.important) {
			return !c.d.important && c.d.inline === w.d.inline && (w.d.inline || c.d.layer === w.d.layer);
		}
		if (w.d.inline) return c.d.inline;
		if (c.d.inline) return !c.d.important;
		const position = (d: Declared): number => Math.abs(this.#layerRank(d));
		return position(c.d) >= position(w.d);
	}

	/** The piece an entry gives `property`, substituting first when it is pending. Null: invalid at computed-value time. */
	#resolve(entry: Entry, property: string): Piece | null {
		const d = entry.d;
		if (d.pieces) {
			const piece = d.pieces.get(property);
			if (!piece) throw new CascadeOracleError(`${d.name} has no piece for ${property}`);
			return piece;
		}
		if (property.startsWith('--')) {
			const out = this.#substitute(tokenize(d.value), `property:${property}`);
			return out === null ? null : pieceOf(join(trimWs(out)));
		}
		if (!this.#pending.has(d)) this.#pending.set(d, this.#replaceInProperty(d));
		return this.#pending.get(d)?.get(property) ?? null;
	}

	/**
	 * CSS Values 5, "Resolving in Properties": substitute, then parse the result against the property's grammar. A
	 * result that is only a CSS-wide keyword is that keyword all along. A shorthand is then expanded into longhands.
	 */
	#replaceInProperty(d: Declared): Map<string, Piece> | null {
		const out = this.#substitute(tokenize(d.value), `property:${d.name}`);
		if (out === null) return null;
		const text = join(trimWs(out));
		const wide = wideKeyword(text);
		if (wide) return wideMap(d.longhands, wide);
		if (d.name === 'all') return null;
		const expanded = expandValue(d.name, text, true);
		return expanded && textPieces(expanded);
	}

	// ---- Substitution (CSS Values 5 Appendix A) ----

	/**
	 * Substitutes arbitrary substitution functions in values. Null is the guaranteed-invalid value (the result
	 * contains it). A guarded context met again marks every context in the cycle as cyclic.
	 */
	#substitute(values: Tok[], key: string | null): Tok[] | null {
		let ctx: Context | null = null;
		if (key !== null) {
			ctx = { key, cyclic: false };
			const at = this.#stack.findIndex((c) => c.key === key);
			if (at >= 0) {
				this.#events++;
				for (const c of this.#stack.slice(at)) c.cyclic = true;
				ctx.cyclic = true;
			}
			this.#stack.push(ctx);
		}
		try {
			if (ctx?.cyclic) return null;
			const out: Tok[] = [];
			let invalid = false;
			for (let i = 0; i < values.length; i++) {
				const t = values[i]!;
				if (t.type === 'function' && ASF.has(asciiLower(t.value))) {
					const end = closeIndex(values, i);
					const replacement = this.#replace(asciiLower(t.value), values.slice(i + 1, end));
					if (replacement === null) invalid = true;
					else out.push(...replacement);
					i = end;
				} else out.push(t);
			}
			// Nested functions may have marked the context cyclic.
			if (ctx?.cyclic) return null;
			return invalid ? null : out;
		} finally {
			if (ctx) this.#stack.pop();
		}
	}

	/** An ASF's replacement, given the tokens inside its parentheses. Null: the guaranteed-invalid value. */
	#replace(name: string, contents: Tok[]): Tok[] | null {
		if (name !== 'var' && name !== 'env' && name !== 'attr') return null;
		// The argument grammar: <declaration-value> , <declaration-value>? . A fallback is everything after the first
		// comma, commas included; a bare comma is an empty fallback.
		const comma = topLevel(contents, 'comma');
		const first = trimWs(comma < 0 ? contents : contents.slice(0, comma));
		const second = comma < 0 ? null : trimWs(contents.slice(comma + 1));
		if (first.length === 0) return null;
		const fallback = (): Tok[] | null => (second === null ? null : this.#substitute(second, null));
		if (name === 'env') {
			// No environment variables exist. The name is a <custom-ident> and optional integers.
			const [id, ...indexes] = first.filter((t) => t.type !== 'whitespace');
			if (id?.type !== 'ident' || indexes.some((t) => t.type !== 'number')) return null;
			return fallback();
		}
		// "Substitute arbitrary substitution functions in first arg, then parse it".
		const arg = this.#substitute(first, null);
		if (arg === null) return null;
		const parsed = trimWs(arg);
		if (name === 'attr') {
			// Only attr(<attr-name>) is supported; a type makes it invalid at computed-value time.
			if (parsed.length !== 1 || parsed[0]!.type !== 'ident') return null;
			const wanted = parsed[0]!.value;
			const attr = this.#el.attrs.find(
				(a) =>
					a.ns === 'none' &&
					(this.#el.ns === 'html' ? asciiLower(a.name) === asciiLower(wanted) : a.name === wanted),
			);
			if (!attr) return fallback();
			return [{ type: 'string', text: cssString(attr.value), value: attr.value }];
		}
		// var(): <custom-property-name> is a <dashed-ident>.
		if (parsed.length !== 1 || parsed[0]!.type !== 'ident') return null;
		const custom = parsed[0]!.value;
		if (!custom.startsWith('--') || custom === '--') return null;
		const value = this.#customValue(custom);
		// "If result contains the guaranteed-invalid value, and second arg was provided, set result to the result of
		// substituting second arg."
		return value === null ? fallback() : tokenize(value);
	}

	// ---- Custom properties ----

	/** The computed value of a custom property on this element: text, or null for the guaranteed-invalid value. */
	#customValue(name: string): string | null {
		if (this.#memo.has(name)) return this.#memo.get(name) as string | null;
		const before = this.#events;
		const value = this.#computeCustom(name);
		// A result that met no cycle can't depend on which contexts are being guarded, so it can be reused.
		if (this.#events === before) this.#memo.set(name, value);
		return value;
	}

	#computeCustom(name: string): string | null {
		const inherited = this.#parent?.custom.get(name) ?? null;
		const outcome = this.#cascade(name);
		switch (outcome.kind) {
			case 'none':
				return inherited;
			case 'invalid':
				return null;
			case 'text':
				return outcome.text;
			case 'wide':
				// `initial` is the guaranteed-invalid value; custom properties inherit, so `unset` is `inherit`.
				return outcome.name === 'initial' ? null : inherited;
		}
	}

	// ---- Defaulting ----

	#inherit(property: string): RefValue {
		if (PROPS.get(property)!.inherited && !this.#resolved(property)) return { kind: 'inherit' };
		if (!this.#parent) return { kind: 'initial' };
		const v = this.#parent.props.get(property)!;
		return v.kind === 'initial' ? { kind: 'initial', inherited: true } : v;
	}

	#property(property: string): RefValue {
		const outcome = this.#cascade(property);
		// A flow-relative longhand inherits from its namesake on the parent (CSS Logical 1 §4).
		const from = outcome.kind === 'none' ? property : this.#winner;
		const unset = (): RefValue =>
			PROPS.get(property)!.inherited ? this.#inherit(property) : { kind: 'initial' };
		switch (outcome.kind) {
			case 'none':
			case 'invalid':
				return unset();
			case 'wide':
				return outcome.name === 'initial'
					? { kind: 'initial' }
					: outcome.name === 'inherit'
						? this.#inherit(from)
						: unset();
			case 'text':
				// CSS Color 4: `currentcolor` in `color` is the inherited value.
				return property === 'color' && singleIdent(outcome.text) === 'currentcolor'
					? this.#inherit(property)
					: { kind: 'value', text: outcome.text };
		}
	}
}

function pieceOf(text: string): Piece {
	const wide = wideKeyword(text);
	return wide ? { kind: 'wide', name: wide } : { kind: 'text', text };
}

// ---- Entry point ----

export function referenceCascade(input: ReferenceInput): Map<RefElement, RefComputed> {
	const ctx = { quirks: input.quirks, scope: null };
	let order = 0;

	// Layer order is per origin, by first appearance across its sheets.
	const trees: Record<Origin, LayerNode> = {
		'user-agent': { children: new Map() },
		user: { children: new Map() },
		author: { children: new Map() },
	};
	const rules: PreparedRule[] = [];
	input.sheets.forEach((sheet, index) => {
		registerLayers(sheet.css, index, trees[sheet.origin]);
		for (const rule of referenceFlatten(sheet.css)) {
			// Declarations keep their place in the order of appearance whether or not their rule applies.
			const decls: Declared[] = [];
			const layer = rule.layer?.replace(/<anon:(\d+)>/g, `<anon:${index}:$1>`) ?? null;
			for (const flat of rule.decls) {
				const d = declare(flat, { origin: sheet.origin, inline: false, layer, order: order++ });
				if (d) decls.push(d);
			}
			if (rule.nested || rule.selector === '&' || !conditionsApply(rule.conditions, input.env))
				continue;
			const { list } = compileDecoded(mx, rule.selector);
			if (!list || list.selectors.length !== rule.specificity.length) {
				throw new CascadeOracleError(`cannot compile selector ${rule.selector}`);
			}
			rules.push({
				complexes: list.selectors.map((c, i) => ({
					list: { ...list, selectors: [c] },
					specificity: rule.specificity[i]!,
				})),
				decls,
			});
		}
	});
	const layerTable: Record<Origin, Map<string, number>> = {
		'user-agent': layerPositions(trees['user-agent']),
		user: layerPositions(trees.user),
		author: layerPositions(trees.author),
	};

	const inlineCache = new Map<string, Declared[]>();
	const inlineDecls = (el: RefElement): Declared[] => {
		const attr = el.attrs.find(
			(a) => a.ns === 'none' && (el.ns === 'html' ? asciiLower(a.name) : a.name) === 'style',
		);
		if (!attr) return [];
		let decls = inlineCache.get(attr.value);
		if (!decls) {
			decls = [];
			for (const flat of parseInline(attr.value)) {
				const d = declare(flat, { origin: 'author', inline: true, layer: null, order: order++ });
				if (d) decls.push(d);
			}
			inlineCache.set(attr.value, decls);
		}
		return decls;
	};

	const out = new Map<RefElement, RefComputed>();
	const visit = (
		parent: RefParent | RefElement,
		above: { computed: RefComputed; metrics: Metrics } | null,
	): void => {
		for (const child of parent.children) {
			if (child.kind !== 'element') continue;
			const entries: Entry[] = [];
			for (const rule of rules) {
				let specificity = -1;
				for (const c of rule.complexes) {
					if (c.specificity > specificity && refMatches(c.list, child, ctx))
						specificity = c.specificity;
				}
				if (specificity >= 0) for (const d of rule.decls) entries.push({ d, specificity });
			}
			for (const d of inlineDecls(child)) entries.push({ d, specificity: 0 });
			const byProp = new Map<string, Entry[]>();
			for (const e of entries) {
				for (const l of e.d.longhands) {
					const list = byProp.get(l);
					if (list) list.push(e);
					else byProp.set(l, [e]);
				}
			}
			const specified = new ElementStyle(
				child,
				byProp,
				above?.computed ?? null,
				input.resolved,
				layerTable,
			).compute();
			const computed = referenceCompute(mx, input.env, specified, above);
			MODES.set(computed.computed, MODES.get(specified)!);
			out.set(child, computed.computed);
			visit(child, computed);
		}
	};
	visit(input.root, null);
	return out;
}

/** Every enclosing @media applies; a @container never does (container queries are treated as unknown). */
function conditionsApply(conditions: FlatCondition[], env: Env): boolean {
	return conditions.every((c) => c.kind === 'media' && applies(c.text, env));
}
