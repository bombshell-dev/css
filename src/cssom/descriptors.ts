// Descriptor grammars of the at-rules the CSSOM keeps (CSS Fonts 4/5's @font-face, @font-palette-values and
// @font-feature-values, CSS Counter Styles 3's @counter-style, CSS Paged Media 3's @page, CSS Properties and Values
// API 1's @property), each a parser from a descriptor's text to its serialization (null when invalid). Values that
// are a property's (font-feature-settings, a calc() of a font weight) are checked and serialized by the engine as
// that property; the rest are parsed here from tokens, as CSS Syntax 3 parses component values.
import { compileDecl, parser } from './compile.ts';
import { serializeIdent, serializeNumber, serializeString, serializeUrl } from './serialize.ts';
import { K, normalizeTokens, splitCommas, tokenize } from './syntax.ts';
import type { Token } from './syntax.ts';

/** A descriptor's value parser: the serialization, or null when the value is invalid. */
export type Grammar = (text: string) => string | null;

// ---- Tokens ----

/** The text's tokens, without EOF. */
export function tokensOf(text: string): Token[] {
	return tokenize(parser(), text).filter((t) => t.kind !== K.EOF);
}

const OPENERS: ReadonlySet<number> = new Set([K.Function, K.LParen, K.LBracket, K.LBrace]);
const CLOSERS: ReadonlySet<number> = new Set([K.RParen, K.RBracket, K.RBrace]);

/** Top-level component values, whitespace dropped: a function or block with its contents is one component. */
export function components(tokens: Token[]): Token[][] {
	const out: Token[][] = [];
	let depth = 0;
	for (const t of tokens) {
		if (depth === 0) {
			if (t.kind === K.Whitespace) continue;
			out.push([t]);
		} else out[out.length - 1]!.push(t);
		if (OPENERS.has(t.kind)) depth++;
		else if (CLOSERS.has(t.kind) && depth > 0) depth--;
	}
	return out;
}

/** A function component's arguments (the tokens between its parentheses). */
function args(c: Token[]): Token[] {
	const inner = c.slice(1);
	if (inner[inner.length - 1]?.kind === K.RParen) inner.pop();
	return inner;
}

const isIdent = (c: Token[] | undefined, ...names: string[]) =>
	c?.length === 1 &&
	c[0]!.kind === K.Ident &&
	(names.length === 0 || names.includes(c[0]!.value.toLowerCase()));

const isFunction = (c: Token[] | undefined, name: string) =>
	c !== undefined && c[0]!.kind === K.Function && c[0]!.value.toLowerCase() === name;

const CSS_WIDE = [
	'initial',
	'inherit',
	'unset',
	'revert',
	'revert-layer',
	'revert-rule',
	'default',
];
const GENERIC = [
	'serif',
	'sans-serif',
	'cursive',
	'fantasy',
	'monospace',
	'system-ui',
	'emoji',
	'math',
	'fangsong',
	'ui-serif',
	'ui-sans-serif',
	'ui-monospace',
	'ui-rounded',
];

/** The value as the engine serializes it for a property, when it is one declaration. */
function asProperty(property: string, text: string): string | null {
	const d = compileDecl(property, text, false);
	return d?.length === 1 && d[0]!.name === property && !d[0]!.pending ? d[0]!.value : null;
}

// ---- Numbers ----

type Kind = 'number' | 'integer' | 'percentage' | 'angle' | 'length';

const ANGLE = new Set(['deg', 'grad', 'rad', 'turn']);
const LENGTH = new Set([
	'px',
	'cm',
	'mm',
	'q',
	'in',
	'pt',
	'pc',
	'em',
	'rem',
	'ex',
	'rex',
	'cap',
	'rcap',
	'ch',
	'rch',
	'ic',
	'ric',
	'lh',
	'rlh',
	'vw',
	'vh',
	'vi',
	'vb',
	'vmin',
	'vmax',
	'svw',
	'svh',
	'lvw',
	'lvh',
	'dvw',
	'dvh',
]);
/** CSS Values 4's math functions, the only functions a numeric descriptor value may be. */
const MATH_FUNCTIONS = new Set([
	'calc',
	'min',
	'max',
	'clamp',
	'round',
	'mod',
	'rem',
	'sin',
	'cos',
	'tan',
	'asin',
	'acos',
	'atan',
	'atan2',
	'pow',
	'sqrt',
	'hypot',
	'log',
	'exp',
	'abs',
	'sign',
	'progress',
	'calc-size',
	'random',
	'sibling-index',
	'sibling-count',
]);
/** A property that takes a math function of each kind, which serializes it. */
const CARRIER: Record<Kind, [string, string]> = {
	number: ['font-weight', ''],
	integer: ['z-index', ''],
	percentage: ['font-width', ''],
	angle: ['rotate', ''],
	length: ['width', ''],
};

interface Numeric {
	/** The serialization. */
	text: string;
	/** The value in canonical units (degrees for angles), or NaN for a math function. */
	value: number;
}

/** One component as a number of a kind, a math function of that kind included; min and max bound plain values. */
function numeric(
	c: Token[] | undefined,
	{
		kind,
		min = -Infinity,
		max = Infinity,
		tree = true,
	}: { kind: Kind; min?: number; max?: number; tree?: boolean },
): Numeric | null {
	if (!c) return null;
	const t = c[0]!;
	if (c.length === 1) {
		const n = Number(t.num);
		if (kind === 'number' || kind === 'integer') {
			if (t.kind !== K.Number) return null;
			if (kind === 'integer' && (t.flags & 1) !== 0) return null;
		} else if (kind === 'percentage') {
			if (t.kind !== K.Percentage) return null;
		} else if (t.kind === K.Number && n === 0 && kind === 'length') {
			return { text: '0px', value: 0 };
		} else {
			const unit = t.kind === K.Dimension ? t.value.toLowerCase() : '';
			if (!(kind === 'angle' ? ANGLE : LENGTH).has(unit)) return null;
			if (n < min || n > max) {
				// Range checks for angles are in degrees.
				if (kind !== 'angle' || degrees(n, unit) < min || degrees(n, unit) > max) return null;
			}
			return {
				text: `${serializeNumber(n)}${unit}`,
				value: kind === 'angle' ? degrees(n, unit) : n,
			};
		}
		if (n < min || n > max) return null;
		return { text: `${serializeNumber(n)}${kind === 'percentage' ? '%' : ''}`, value: n };
	}
	if (t.kind !== K.Function || !MATH_FUNCTIONS.has(t.value.toLowerCase())) return null;
	// Tree-counting functions (CSS Values 5 §tree-counting) count an element's siblings, which a descriptor has none of.
	if (!tree && c.some((x) => x.kind === K.Function && /^sibling-(?:index|count)$/i.test(x.value)))
		return null;
	const [property] = CARRIER[kind];
	const text = asProperty(property, c.map((x) => x.raw).join(''));
	return text === null ? null : { text, value: Number.NaN };
}

function degrees(n: number, unit: string): number {
	if (unit === 'grad') return (n * 360) / 400;
	if (unit === 'rad') return (n * 180) / Math.PI;
	if (unit === 'turn') return n * 360;
	return n;
}

/** One or two values; two equal ones serialize as one. */
function range(parts: (string | null)[]): string | null {
	if (parts.length < 1 || parts.length > 2 || parts.some((p) => p === null)) return null;
	if (parts.length === 2 && parts[0] === parts[1]) return parts[0]!;
	return parts.join(' ');
}

// ---- Shared pieces ----

/** <family-name>: a string, or identifiers (one alone may not be a CSS-wide keyword or `default`). */
function familyName(tokens: Token[], generic: boolean): string | null {
	const cs = components(tokens);
	if (cs.length === 1 && cs[0]![0]!.kind === K.String) return serializeString(cs[0]![0]!.value);
	if (cs.length === 0 || !cs.every((c) => isIdent(c))) return null;
	if (cs.length === 1) {
		const v = cs[0]![0]!.value.toLowerCase();
		if (CSS_WIDE.includes(v) || (generic && GENERIC.includes(v))) return null;
	}
	return cs.map((c) => serializeIdent(c[0]!.value)).join(' ');
}

/** <string> | <image> | <custom-ident>, CSS Counter Styles 3's <symbol>. */
function symbol(c: Token[] | undefined): string | null {
	if (!c) return null;
	const t = c[0]!;
	if (c.length === 1 && t.kind === K.String) return serializeString(t.value);
	if (c.length === 1 && t.kind === K.Url) return serializeUrl(t.value);
	if (c.length === 1 && t.kind === K.Ident) return customIdent(c);
	if (t.kind === K.Function) {
		const image = asProperty('list-style-image', c.map((x) => x.raw).join(''));
		if (image !== null && image !== 'none') return image;
	}
	return null;
}

function customIdent(c: Token[] | undefined, ...excluded: string[]): string | null {
	if (!isIdent(c)) return null;
	const v = c![0]!.value;
	if (CSS_WIDE.includes(v.toLowerCase()) || excluded.includes(v.toLowerCase())) return null;
	return serializeIdent(v);
}

/** A <counter-style-name>: a <custom-ident> other than `none`; the predefined names lowercase. */
export function counterStyleName(c: Token[] | undefined): string | null {
	const s = customIdent(c, 'none');
	if (s === null) return null;
	return PREDEFINED.has(s.toLowerCase()) ? s.toLowerCase() : s;
}

/** CSS Counter Styles 3's predefined counter styles, whose names match ASCII case-insensitively. */
const PREDEFINED = new Set([
	'decimal',
	'decimal-leading-zero',
	'arabic-indic',
	'armenian',
	'upper-armenian',
	'lower-armenian',
	'bengali',
	'cambodian',
	'khmer',
	'cjk-decimal',
	'devanagari',
	'georgian',
	'gujarati',
	'gurmukhi',
	'hebrew',
	'kannada',
	'lao',
	'malayalam',
	'mongolian',
	'myanmar',
	'oriya',
	'persian',
	'lower-roman',
	'upper-roman',
	'tamil',
	'telugu',
	'thai',
	'tibetan',
	'lower-alpha',
	'lower-latin',
	'upper-alpha',
	'upper-latin',
	'lower-greek',
	'hiragana',
	'hiragana-iroha',
	'katakana',
	'katakana-iroha',
	'disc',
	'circle',
	'square',
	'disclosure-open',
	'disclosure-closed',
	'cjk-earthly-branch',
	'cjk-heavenly-stem',
	'japanese-informal',
	'japanese-formal',
	'korean-hangul-formal',
	'korean-hanja-informal',
	'korean-hanja-formal',
	'simp-chinese-informal',
	'simp-chinese-formal',
	'trad-chinese-informal',
	'trad-chinese-formal',
	'ethiopic-numeric',
]);

const keyword =
	(...names: string[]): Grammar =>
	(text) => {
		const cs = components(tokensOf(text));
		return cs.length === 1 && isIdent(cs[0], ...names) ? cs[0]![0]!.value.toLowerCase() : null;
	};

const property =
	(name: string): Grammar =>
	(text) =>
		asProperty(name, text);

// ---- <urange> (CSS Syntax 3 §7.1) ----

/** One <urange> from its tokens (no whitespace), as [start, end], or null. */
function urange(tokens: Token[]): [number, number] | null {
	const [u, ...rest] = tokens;
	if (u?.kind !== K.Ident || u.value.toLowerCase() !== 'u' || rest.length === 0) return null;
	const delim = (t: Token | undefined, c: string) => t?.kind === K.Delim && t.raw === c;
	const kinds = rest.map((t) => t.kind);
	const marks = (from: number) => rest.slice(from).every((t) => delim(t, '?'));
	const shape =
		(delim(rest[0], '+') && kinds[1] === K.Ident && marks(2)) ||
		(kinds[0] === K.Dimension && marks(1)) ||
		(kinds[0] === K.Number && marks(1)) ||
		(kinds.length === 2 &&
			kinds[0] === K.Number &&
			(kinds[1] === K.Dimension || kinds[1] === K.Number)) ||
		(delim(rest[0], '+') && rest.length > 1 && marks(1));
	if (!shape) return null;
	// Skipping the `u`, the tokens' representations concatenated.
	const text = rest.map((t) => t.raw).join('');
	if (text[0] !== '+') return null;
	let i = 1;
	const hex = /[0-9a-fA-F]/;
	while (i < text.length && hex.test(text[i]!)) i++;
	const digits = text.slice(1, i);
	while (i < text.length && text[i] === '?') i++;
	const first = text.slice(1, i);
	if (first.length === 0 || first.length > 6) return null;
	let start: number;
	let end: number;
	if (first.length > digits.length) {
		if (i < text.length) return null;
		start = Number.parseInt(first.replace(/\?/g, '0'), 16);
		end = Number.parseInt(first.replace(/\?/g, 'F'), 16);
	} else {
		start = Number.parseInt(digits, 16);
		if (i === text.length) end = start;
		else {
			if (text[i] !== '-') return null;
			const j = ++i;
			while (i < text.length && hex.test(text[i]!)) i++;
			const last = text.slice(j, i);
			if (last.length === 0 || last.length > 6 || i < text.length) return null;
			end = Number.parseInt(last, 16);
		}
	}
	if (end > 0x10ffff || start > end) return null;
	return [start, end];
}

const unicodeRange: Grammar = (text) => {
	const parts = splitCommas(tokensOf(text));
	const out: string[] = [];
	for (const part of parts) {
		let a = 0;
		let b = part.length;
		while (a < b && part[a]!.kind === K.Whitespace) a++;
		while (b > a && part[b - 1]!.kind === K.Whitespace) b--;
		const tokens = part.slice(a, b);
		if (tokens.some((t) => t.kind === K.Whitespace)) return null;
		const r = urange(tokens);
		if (!r) return null;
		const hex = (n: number) => n.toString(16).toUpperCase();
		out.push(r[0] === r[1] ? `U+${hex(r[0])}` : `U+${hex(r[0])}-${hex(r[1])}`);
	}
	return out.join(', ');
};

// ---- @font-face (CSS Fonts 4 §4, CSS Fonts 5) ----

const FORMATS = ['collection', 'embedded-opentype', 'opentype', 'svg', 'truetype', 'woff', 'woff2'];
const TECHS = [
	'features-opentype',
	'features-aat',
	'features-graphite',
	'incremental',
	'color-colrv0',
	'color-colrv1',
	'color-svg',
	'color-sbix',
	'color-cbdt',
	'variations',
	'palettes',
];

/** One <font-src>, or null when it doesn't parse. */
function fontSrc(tokens: Token[]): string | null {
	const cs = components(tokens);
	const head = cs[0];
	if (!head) return null;
	if (isFunction(head, 'local')) {
		if (cs.length !== 1) return null;
		// The name serializes as a string, even when it was written as identifiers.
		const parts = components(args(head));
		if (familyName(args(head), false) === null) return null;
		const name =
			parts.length === 1 && parts[0]![0]!.kind === K.String
				? parts[0]![0]!.value
				: parts.map((c) => c[0]!.value).join(' ');
		return `local(${serializeString(name)})`;
	}
	let href: string;
	if (head.length === 1 && head[0]!.kind === K.Url) href = head[0]!.value;
	else if (isFunction(head, 'url')) {
		const a = args(head).filter((t) => t.kind !== K.Whitespace);
		if (a.length !== 1 || a[0]!.kind !== K.String) return null;
		href = a[0]!.value;
	} else return null;
	let out = serializeUrl(href);
	let i = 1;
	if (isFunction(cs[i], 'format')) {
		const a = components(args(cs[i]!));
		if (a.length !== 1 || a[0]!.length !== 1) return null;
		const t = a[0]![0]!;
		if (t.kind === K.String) out += ` format(${serializeString(t.value)})`;
		else if (t.kind === K.Ident && FORMATS.includes(t.value.toLowerCase()))
			out += ` format(${t.value.toLowerCase()})`;
		else return null;
		i++;
	}
	if (isFunction(cs[i], 'tech')) {
		const techs: string[] = [];
		for (const part of splitCommas(args(cs[i]!))) {
			const a = components(part);
			if (!isIdent(a[0]) || a.length !== 1 || !TECHS.includes(a[0]![0]!.value.toLowerCase()))
				return null;
			techs.push(a[0]![0]!.value.toLowerCase());
		}
		out += ` tech(${techs.join(', ')})`;
		i++;
	}
	return i === cs.length ? out : null;
}

/** <font-src-list>: components that don't parse are dropped; the descriptor is invalid when none is left. */
const fontSrcList: Grammar = (text) => {
	const kept = splitCommas(tokensOf(text))
		.map(fontSrc)
		.filter((s): s is string => s !== null);
	return kept.length === 0 ? null : kept.join(', ');
};

const fontFamily: Grammar = (text) => familyName(tokensOf(text), true);

const fontStyle: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'auto', 'normal', 'italic', 'oblique', 'left', 'right'))
		return cs[0]![0]!.value.toLowerCase();
	if (cs.length < 2 || cs.length > 3 || !isIdent(cs[0], 'oblique')) return null;
	const angles = cs.slice(1).map((c) => numeric(c, { kind: 'angle', min: -90, max: 90 }));
	if (angles.some((a) => a === null)) return null;
	if (angles.every((a) => a!.value === 0)) return 'normal';
	const r = range(angles.map((a) => a!.text));
	return r === null ? null : `oblique ${r}`;
};

const fontWeight: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'auto')) return 'auto';
	return range(
		cs.map((c) =>
			isIdent(c, 'normal', 'bold')
				? c[0]!.value.toLowerCase()
				: (numeric(c, { kind: 'number', min: 1, max: 1000 })?.text ?? null),
		),
	);
};

const WIDTHS = [
	'normal',
	'ultra-condensed',
	'extra-condensed',
	'condensed',
	'semi-condensed',
	'semi-expanded',
	'expanded',
	'extra-expanded',
	'ultra-expanded',
];

const fontWidth: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'auto')) return 'auto';
	return range(
		cs.map((c) =>
			isIdent(c, ...WIDTHS)
				? c[0]!.value.toLowerCase()
				: (numeric(c, { kind: 'percentage', min: 0 })?.text ?? null),
		),
	);
};

/** [normal | <percentage [0,∞]>]{1,2}: the metric overrides. */
const metricOverride: Grammar = (text) =>
	range(
		components(tokensOf(text)).map((c) =>
			isIdent(c, 'normal') ? 'normal' : (numeric(c, { kind: 'percentage', min: 0 })?.text ?? null),
		),
	);

const nonNegativePercentage: Grammar = (text) => {
	const cs = components(tokensOf(text));
	return cs.length === 1 ? (numeric(cs[0], { kind: 'percentage', min: 0 })?.text ?? null) : null;
};

const fontNamedInstance: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length !== 1) return null;
	if (isIdent(cs[0], 'auto')) return 'auto';
	return cs[0]!.length === 1 && cs[0]![0]!.kind === K.String
		? serializeString(cs[0]![0]!.value)
		: null;
};

export const FONT_FACE: Readonly<Record<string, Grammar>> = {
	'font-family': fontFamily,
	src: fontSrcList,
	'font-style': fontStyle,
	'font-weight': fontWeight,
	'font-width': fontWidth,
	'font-stretch': fontWidth,
	'font-display': keyword('auto', 'block', 'swap', 'fallback', 'optional'),
	'unicode-range': unicodeRange,
	'font-feature-settings': property('font-feature-settings'),
	'font-variation-settings': property('font-variation-settings'),
	'font-language-override': property('font-language-override'),
	'font-named-instance': fontNamedInstance,
	'ascent-override': metricOverride,
	'descent-override': metricOverride,
	'line-gap-override': metricOverride,
	'size-adjust': nonNegativePercentage,
};

// ---- @font-palette-values (CSS Fonts 4 §9) ----

const fontFamilyList: Grammar = (text) => {
	const parts = splitCommas(tokensOf(text)).map((p) => familyName(p, true));
	return parts.length > 0 && parts.every((p) => p !== null) ? parts.join(', ') : null;
};

const basePalette: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length !== 1) return null;
	if (isIdent(cs[0], 'light', 'dark')) return cs[0]![0]!.value.toLowerCase();
	return numeric(cs[0], { kind: 'integer', min: 0, tree: false })?.text ?? null;
};

const overrideColors: Grammar = (text) => {
	const out: string[] = [];
	for (const part of splitCommas(tokensOf(text))) {
		const cs = components(part);
		if (cs.length !== 2) return null;
		const index = numeric(cs[0], { kind: 'integer', min: 0, tree: false });
		if (!index) return null;
		const color = asProperty('color', cs[1]!.map((t) => t.raw).join(''));
		// Absolute colors only: no currentcolor, system colors or light-dark().
		if (color === null || /currentcolor|light-dark|var\(|attr\(/i.test(color)) return null;
		if (
			color
				.toLowerCase()
				.match(/[a-z-]+/g)
				?.some((word) => SYSTEM_COLORS.has(word))
		)
			return null;
		out.push(`${index.text} ${color}`);
	}
	return out.length > 0 ? out.join(', ') : null;
};

const SYSTEM_COLORS = new Set([
	'accentcolor',
	'accentcolortext',
	'activetext',
	'buttonborder',
	'buttonface',
	'buttontext',
	'canvas',
	'canvastext',
	'field',
	'fieldtext',
	'graytext',
	'highlight',
	'highlighttext',
	'linktext',
	'mark',
	'marktext',
	'selecteditem',
	'selecteditemtext',
	'visitedtext',
]);

export const FONT_PALETTE_VALUES: Readonly<Record<string, Grammar>> = {
	'font-family': fontFamilyList,
	'base-palette': basePalette,
	'override-colors': overrideColors,
};

// ---- @counter-style (CSS Counter Styles 3 §3) ----

const system: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (
		cs.length === 1 &&
		isIdent(cs[0], 'cyclic', 'numeric', 'alphabetic', 'symbolic', 'additive', 'fixed')
	)
		return cs[0]![0]!.value.toLowerCase();
	if (cs.length === 2 && isIdent(cs[0], 'fixed')) {
		const n = numeric(cs[1], { kind: 'integer' });
		return n && !Number.isNaN(n.value) ? `fixed ${n.text}` : null;
	}
	if (cs.length === 2 && isIdent(cs[0], 'extends')) {
		const name = counterStyleName(cs[1]);
		return name === null ? null : `extends ${name}`;
	}
	return null;
};

const symbols: Grammar = (text) => {
	const cs = components(tokensOf(text));
	const out = cs.map(symbol);
	return out.length > 0 && out.every((s) => s !== null) ? out.join(' ') : null;
};

const oneSymbol: Grammar = (text) => {
	const cs = components(tokensOf(text));
	return cs.length === 1 ? symbol(cs[0]) : null;
};

const negative: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length < 1 || cs.length > 2) return null;
	const out = cs.map(symbol);
	return out.every((s) => s !== null) ? out.join(' ') : null;
};

/** An integer that is a plain number token (math functions resolve to one, so they're allowed too). */
function integer(c: Token[] | undefined, min = -Infinity): string | null {
	return numeric(c, { kind: 'integer', min })?.text ?? null;
}

const counterRange: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'auto')) return 'auto';
	const out: string[] = [];
	for (const part of splitCommas(tokensOf(text))) {
		const p = components(part);
		if (p.length !== 2) return null;
		const bounds = p.map((c) => (isIdent(c, 'infinite') ? 'infinite' : integer(c)));
		if (bounds.some((b) => b === null)) return null;
		const lo = bounds[0] === 'infinite' ? -Infinity : Number(bounds[0]);
		const hi = bounds[1] === 'infinite' ? Infinity : Number(bounds[1]);
		if (lo > hi) return null;
		out.push(bounds.join(' '));
	}
	return out.length > 0 ? out.join(', ') : null;
};

const pad: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length !== 2) return null;
	for (const [a, b] of [
		[0, 1],
		[1, 0],
	] as const) {
		const n = integer(cs[a], 0);
		const s = symbol(cs[b]);
		if (n !== null && s !== null) return `${n} ${s}`;
	}
	return null;
};

const fallback: Grammar = (text) => {
	const cs = components(tokensOf(text));
	return cs.length === 1 ? counterStyleName(cs[0]) : null;
};

const additiveSymbols: Grammar = (text) => {
	const out: string[] = [];
	let last = Infinity;
	for (const part of splitCommas(tokensOf(text))) {
		const cs = components(part);
		if (cs.length !== 2) return null;
		let n: string | null = null;
		let s: string | null = null;
		for (const [a, b] of [
			[0, 1],
			[1, 0],
		] as const) {
			n = integer(cs[a], 0);
			s = symbol(cs[b]);
			if (n !== null && s !== null) break;
		}
		if (n === null || s === null) return null;
		// Weights must be strictly descending.
		if (Number(n) >= last) return null;
		last = Number(n);
		out.push(`${n} ${s}`);
	}
	return out.length > 0 ? out.join(', ') : null;
};

const speakAs: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length !== 1) return null;
	if (isIdent(cs[0], 'auto', 'bullets', 'numbers', 'words', 'spell-out'))
		return cs[0]![0]!.value.toLowerCase();
	return counterStyleName(cs[0]);
};

export const COUNTER_STYLE: Readonly<Record<string, Grammar>> = {
	system,
	symbols,
	'additive-symbols': additiveSymbols,
	negative,
	prefix: oneSymbol,
	suffix: oneSymbol,
	range: counterRange,
	pad,
	fallback,
	'speak-as': speakAs,
};

// ---- @page (CSS Paged Media 3 §6, §7) ----

const PAGE_SIZES = ['a5', 'a4', 'a3', 'b5', 'b4', 'jis-b5', 'jis-b4', 'letter', 'legal', 'ledger'];

/** size: auto | <length [0,∞]>{1,2} | <page-size> || [portrait | landscape]. */
const pageSize: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'auto')) return 'auto';
	if (cs.length === 0 || cs.length > 2) return null;
	const lengths = cs.map((c) => numeric(c, { kind: 'length', min: 0 }));
	if (lengths.every((l) => l !== null)) return range(lengths.map((l) => l!.text));
	let size: string | null = null;
	let orientation: string | null = null;
	for (const c of cs) {
		if (isIdent(c, ...PAGE_SIZES) && size === null) size = c[0]!.value.toLowerCase();
		else if (isIdent(c, 'portrait', 'landscape') && orientation === null)
			orientation = c[0]!.value.toLowerCase();
		else return null;
	}
	// A page size comes first, and portrait, its default orientation, is left out after one.
	if (size === null) return orientation;
	return orientation === 'landscape' ? `${size} landscape` : size;
};

const marks: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length === 1 && isIdent(cs[0], 'none')) return 'none';
	if (cs.length < 1 || cs.length > 2) return null;
	const seen = new Set<string>();
	for (const c of cs) {
		if (!isIdent(c, 'crop', 'cross')) return null;
		seen.add(c[0]!.value.toLowerCase());
	}
	if (seen.size !== cs.length) return null;
	return ['crop', 'cross'].filter((m) => seen.has(m)).join(' ');
};

const bleed: Grammar = (text) => {
	const cs = components(tokensOf(text));
	if (cs.length !== 1) return null;
	if (isIdent(cs[0], 'auto')) return 'auto';
	return numeric(cs[0], { kind: 'length' })?.text ?? null;
};

/** The @page descriptors that aren't properties. */
export const PAGE: Readonly<Record<string, Grammar>> = {
	size: pageSize,
	'page-orientation': keyword('upright', 'rotate-left', 'rotate-right'),
	marks,
	bleed,
};

// ---- @property (CSS Properties and Values API 1 §3) ----

/** A <custom-property-name> prelude, or null. */
export function customPropertyName(tokens: Token[]): string | null {
	const cs = components(tokens);
	if (cs.length !== 1 || !isIdent(cs[0])) return null;
	const v = cs[0]![0]!.value;
	return v.startsWith('--') && v.length > 2 ? v : null;
}

/** A value as a custom property serializes it: its tokens, as written but trimmed. */
export function declarationValue(text: string): string | null {
	return asProperty('--x', text);
}

/** Serializes tokens as normalized text (keywords lowercase). */
export function normalized(text: string): string {
	return normalizeTokens(tokensOf(text));
}
