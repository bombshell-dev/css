/* oxlint-disable bombshell-dev/max-params -- serializers take (parts, longhands, name) and box() the four sides in CSS order. */
// Each shorthand's value from its longhands' values (CSSOM's "serialize a CSS value" for shorthands): the shortest
// form that sets them, in the canonical order of the shorthand's grammar, or the empty string when its grammar can't
// express them. The same rules serve specified values (style.getPropertyValue) and resolved values
// (getComputedStyle); `Parts.computed` tells them apart where browsers and WPT do.
//
// The specified case is checked afterwards (shorthands.ts): a serialization that wouldn't expand to the same
// longhands again is dropped, so a rule here may be generous about what it accepts, and may offer candidates, shortest
// first, of which the first that does is kept.

/** A shorthand's longhands as serialization reads them. */
export interface Parts {
	/** The longhand's value as text. */
	v(longhand: string): string;
	/** Whether the longhand holds its initial value. */
	initial(longhand: string): boolean;
	/** The longhand's initial value as text (as v would give it). */
	initialText(longhand: string): string;
	/** Resolved values (getComputedStyle) rather than specified ones. */
	computed: boolean;
}

/** A serialization, or candidates for one, shortest first; '' when the longhands can't be expressed. */
export type Serialized = string | readonly string[];

type Serializer = (p: Parts, lhs: readonly string[]) => Serialized;

const SERIALIZERS = new Map<string, Serializer>();

/** The shorthand's value (or candidates for it), or the empty string. */
export function serializeShorthand(name: string, lhs: readonly string[], p: Parts): Serialized {
	const s = SERIALIZERS.get(name) ?? generic;
	return s(p, lhs);
}

// ---- Families ----

/** CSS Box 4's 1-4 values: top, right, bottom, left, each omitted when it repeats the one it would copy. */
export function box(t: string, r: string, b: string, l: string): string {
	if (l !== r) return `${t} ${r} ${b} ${l}`;
	if (b !== t) return `${t} ${r} ${b}`;
	if (r !== t) return `${t} ${r}`;
	return t;
}

/** 1-2 values, the second omitted when it repeats the first. */
export function pair(a: string, b: string): string {
	return a === b ? a : `${a} ${b}`;
}

/** Every longhand takes the same value. */
function same(p: Parts, lhs: readonly string[]): string {
	const v = p.v(lhs[0]!);
	return lhs.every((l) => p.v(l) === v) ? v : '';
}

/**
 * `a || b || c`: the longhands that aren't initial, in order; when all are, the first one's value (or `fallback`
 * names the longhand to keep).
 */
function slots(order: readonly string[], fallback = order[0]!): Serializer {
	return (p): string => {
		const out = order.filter((l) => !p.initial(l)).map((l) => p.v(l));
		return out.length > 0 ? out.join(' ') : p.v(fallback);
	};
}

/** Any shorthand without its own rule: one value for all, else its non-initial longhands in order. */
function generic(p: Parts, lhs: readonly string[]): Serialized {
	const s = same(p, lhs);
	if (s !== '' && lhs.length > 1) return s;
	return [slots(lhs)(p, lhs) as string, lhs.map((l) => p.v(l)).join(' ')];
}

function def(names: string | readonly string[], s: Serializer): void {
	for (const n of typeof names === 'string' ? [names] : names) SERIALIZERS.set(n, s);
}

const boxOf: Serializer = (p, lhs) => box(p.v(lhs[0]!), p.v(lhs[1]!), p.v(lhs[2]!), p.v(lhs[3]!));
const pairOf: Serializer = (p, lhs) => pair(p.v(lhs[0]!), p.v(lhs[1]!));

def(
	[
		'margin',
		'padding',
		'inset',
		'border-width',
		'border-style',
		'border-color',
		'scroll-margin',
		'scroll-padding',
		'corner-shape',
	],
	boxOf,
);
def(
	[
		'margin-block',
		'margin-inline',
		'padding-block',
		'padding-inline',
		'inset-block',
		'inset-inline',
		'border-block-width',
		'border-block-style',
		'border-block-color',
		'border-inline-width',
		'border-inline-style',
		'border-inline-color',
		'scroll-margin-block',
		'scroll-margin-inline',
		'scroll-padding-block',
		'scroll-padding-inline',
		'gap',
		'overflow',
		'overscroll-behavior',
		'interest-delay',
		'size',
		'min-size',
		'max-size',
		'pause',
		'rest',
		'corner-top-shape',
		'corner-right-shape',
		'corner-bottom-shape',
		'corner-left-shape',
		'corner-block-start-shape',
		'corner-block-end-shape',
		'corner-inline-start-shape',
		'corner-inline-end-shape',
		'column-rule-inset-cap',
		'column-rule-inset-junction',
		'row-rule-inset-cap',
		'row-rule-inset-junction',
	],
	pairOf,
);

// ---- Text helpers ----

/** Splits text at top-level occurrences of sep (`,` or ` `), outside brackets, parentheses and strings. */
export function splitTop(text: string, sep: ',' | ' '): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = '';
		} else if (c === '"' || c === "'") quote = c;
		else if (c === '(' || c === '[') depth++;
		else if (c === ')' || c === ']') depth--;
		else if (depth === 0 && c === sep) {
			out.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(text.slice(start).trim());
	return sep === ' ' ? out.filter((s) => s !== '') : out;
}

/** Each longhand's comma-separated items; null when their counts differ. */
function layers(p: Parts, lhs: readonly string[]): Map<string, string[]> | null {
	const m = new Map<string, string[]>();
	let n = -1;
	for (const l of lhs) {
		const items = splitTop(p.v(l), ',');
		if (n >= 0 && items.length !== n) return null;
		n = items.length;
		m.set(l, items);
	}
	return m;
}

/** Whether item is (one item of) longhand l's initial value. */
function initialItem(p: Parts, l: string, item: string): boolean {
	return item === splitTop(p.initialText(l), ',')[0];
}

// ---- Borders ----

const SIDES = ['top', 'right', 'bottom', 'left'];

/** `<line-width> || <line-style> || <color>`, initial parts left out (all initial: the width). */
function line(p: Parts, w: string, s: string, c: string): Serialized {
	const out = [w, s, c].filter((l) => !p.initial(l)).map((l) => p.v(l));
	return [out.length > 0 ? out.join(' ') : p.v(w), `${p.v(w)} ${p.v(s)} ${p.v(c)}`];
}

def('border', (p) => {
	const v = (side: string, part: string) => p.v(`border-${side}-${part}`);
	for (const part of ['width', 'style', 'color']) {
		if (SIDES.some((s) => v(s, part) !== v('top', part))) return '';
	}
	const image = ['source', 'slice', 'width', 'outset', 'repeat'].map((x) => `border-image-${x}`);
	if (image.some((l) => !p.initial(l))) return '';
	return line(p, 'border-top-width', 'border-top-style', 'border-top-color');
});
for (const side of [...SIDES, 'block-start', 'block-end', 'inline-start', 'inline-end']) {
	def(`border-${side}`, (p) =>
		line(p, `border-${side}-width`, `border-${side}-style`, `border-${side}-color`),
	);
}
for (const axis of ['block', 'inline']) {
	def(`border-${axis}`, (p) => {
		for (const part of ['width', 'style', 'color']) {
			if (p.v(`border-${axis}-start-${part}`) !== p.v(`border-${axis}-end-${part}`)) return '';
		}
		return line(
			p,
			`border-${axis}-start-width`,
			`border-${axis}-start-style`,
			`border-${axis}-start-color`,
		);
	});
}

/** A corner radius's horizontal and vertical parts. */
function radii(text: string): [string, string] {
	const parts = splitTop(text, ' ');
	return [parts[0]!, parts[1] ?? parts[0]!];
}

def('border-radius', (p, lhs) => {
	const r = lhs.map((l) => radii(p.v(l)));
	const h = box(r[0]![0], r[1]![0], r[2]![0], r[3]![0]);
	const v = box(r[0]![1], r[1]![1], r[2]![1], r[3]![1]);
	return h === v ? h : `${h} / ${v}`;
});
def(
	[
		'border-top-radius',
		'border-right-radius',
		'border-bottom-radius',
		'border-left-radius',
		'border-block-start-radius',
		'border-block-end-radius',
		'border-inline-start-radius',
		'border-inline-end-radius',
	],
	(p, lhs) => radius2(p, lhs),
);

/** A 1-4 sides value (with fill) or a repeat pair, with the sides that repeat others left out. */
function shortSides(text: string): string {
	const parts = splitTop(text, ' ');
	const sides = parts.filter((x) => x !== 'fill');
	const fill = sides.length < parts.length ? ' fill' : '';
	if (sides.length === 4) return box(sides[0]!, sides[1]!, sides[2]!, sides[3]!) + fill;
	if (sides.length === 3) return box(sides[0]!, sides[1]!, sides[2]!, sides[1]!) + fill;
	if (sides.length === 2) return pair(sides[0]!, sides[1]!) + fill;
	return text;
}

const SIDED = new Set(
	['border-image', 'mask-border'].flatMap((s) =>
		['slice', 'width', 'outset', 'repeat'].map((x) => `${s}-${x}`),
	),
);

/** Whether a and b are the same value of longhand: as written, or with the sides that repeat others left out. */
export function sameLonghand(longhand: string, a: string, b: string): boolean {
	if (a === b) return true;
	if (longhand === 'font-width') return (FONT_WIDTHS.get(a) ?? a) === (FONT_WIDTHS.get(b) ?? b);
	// An offset from the start edge is the lone offset (`left 10px` and `10px`): `background` writes the edge when the
	// other axis needs it.
	const edge = longhand === 'background-position-x' ? 'left' : 'top';
	if (longhand === 'background-position-x' || longhand === 'background-position-y') {
		const bare = (v: string) =>
			v.replace(new RegExp(`(^|, )${edge} (?=[-+.\\d]|[a-z-]+\\()`, 'g'), '$1');
		return bare(a) === bare(b);
	}
	return SIDED.has(longhand) && shortSides(a) === shortSides(b);
}

/** border-image and mask-border: a source, slice / width / outset, a repeat (and a mode). */
const imageBorder: Serializer = (p, lhs) => {
	const [source, slice, width, outset, ...rest] = lhs as [
		string,
		string,
		string,
		string,
		...string[],
	];
	const out: string[] = [];
	const v = (l: string) => shortSides(p.v(l));
	if (!p.initial(source)) out.push(p.v(source));
	if (!p.initial(outset)) {
		const w = p.initial(width) ? '' : ` ${v(width)}`;
		out.push(`${v(slice)} /${w} / ${v(outset)}`);
	} else if (!p.initial(width)) out.push(`${v(slice)} / ${v(width)}`);
	else if (!p.initial(slice)) out.push(v(slice));
	for (const l of rest) if (!p.initial(l)) out.push(v(l));
	return [
		out.length > 0 ? out.join(' ') : p.v(source),
		`${p.v(source)} ${p.v(slice)} / ${p.v(width)} / ${p.v(outset)} ${rest.map((l) => p.v(l)).join(' ')}`.trim(),
	];
};
def(['border-image', 'mask-border'], imageBorder);

// ---- Slashed `||` shorthands ----

/**
 * Groups of longhands separated by ` / `: a group appears when one of its longhands isn't initial, and the first
 * always (its first longhand when all are initial).
 */
function slashed(...groups: (readonly string[])[]): Serializer {
	return (p) => {
		let last = 0;
		groups.forEach((g, i) => {
			if (g.some((l) => !p.initial(l))) last = i;
		});
		const out: string[] = [];
		for (let i = 0; i <= last; i++) {
			const g = groups[i]!;
			const parts = g.filter((l) => !p.initial(l)).map((l) => p.v(l));
			out.push(parts.length > 0 ? parts.join(' ') : p.v(g[0]!));
		}
		return out.join(' / ');
	};
}

def('columns', slashed(['column-width', 'column-count'], ['column-height']));
def('container', slashed(['container-name'], ['container-type']));
def('offset', (p) => {
	const order = ['offset-position', 'offset-path', 'offset-distance', 'offset-rotate'];
	const parts = order.filter((l) => !p.initial(l));
	// A distance or rotation needs the path before it.
	if (
		(parts.includes('offset-distance') || parts.includes('offset-rotate')) &&
		!parts.includes('offset-path')
	) {
		parts.splice(parts[0] === 'offset-position' ? 1 : 0, 0, 'offset-path');
	}
	let text = parts.map((l) => p.v(l)).join(' ');
	if (text === '') text = p.v('offset-path');
	const anchor = p.initial('offset-anchor') ? '' : ` / ${p.v('offset-anchor')}`;
	return [text + anchor, `${order.map((l) => p.v(l)).join(' ')}${anchor}`];
});
def('position-try', (p) =>
	p.initial('position-try-order')
		? p.v('position-try-fallbacks')
		: `${p.v('position-try-order')} ${p.v('position-try-fallbacks')}`,
);

// ---- Alignment and flex ----

def(['place-content', 'place-items', 'place-self'], (p, lhs) => {
	const a = p.v(lhs[0]!);
	const j = p.v(lhs[1]!);
	return [pair(a, j), `${a} ${j}`];
});

def('flex', (p) => `${p.v('flex-grow')} ${p.v('flex-shrink')} ${p.v('flex-basis')}`);
def('contain-intrinsic-size', pairOf);
def('-webkit-text-stroke', slots(['-webkit-text-stroke-width', '-webkit-text-stroke-color']));

// ---- Lists ----

def('list-style', (p) => {
	const pos = p.v('list-style-position');
	const image = p.v('list-style-image');
	const type = p.v('list-style-type');
	const out: string[] = [];
	if (!p.initial('list-style-position')) out.push(pos);
	// A type named inside or outside would read as the position.
	if ((type === 'inside' || type === 'outside') && out.length === 0) out.push(pos);
	if (image === 'none' && type === 'none') out.push('none');
	else {
		if (image !== 'none') out.push(image);
		if (!p.initial('list-style-type')) out.push(type);
	}
	return [out.length > 0 ? out.join(' ') : pos, `${pos} ${image} ${type}`];
});

// ---- Layered shorthands ----

/**
 * background-position-x and -y as one <position> (Backgrounds 4 §2.7): when either axis is an edge with an offset
 * (`right 10px`), a lone offset on the other axis names its own default edge, as `right 10px 0%` isn't a position.
 */
function positionOf(x: string, y: string): string {
	const edged = (v: string) => /^[a-z-]+\s+\S+$/.test(v);
	const lone = (v: string) => /^[-+.\d]|^[a-z-]+\(/.test(v);
	if (edged(x) || edged(y)) {
		if (lone(x)) x = `left ${x}`;
		if (lone(y)) y = `top ${y}`;
	}
	return `${x} ${y}`;
}

def('background-position', (p, lhs) => {
	const m = layers(p, lhs);
	if (!m) return '';
	const ys = m.get(lhs[1]!)!;
	return m
		.get(lhs[0]!)!
		.map((x, i) => positionOf(x, ys[i]!))
		.join(', ');
});

const BACKGROUND = [
	'background-image',
	'background-position-x',
	'background-position-y',
	'background-size',
	'background-repeat',
	'background-attachment',
	'background-origin',
	'background-clip',
];

def('background', (p) => {
	const m = layers(p, BACKGROUND);
	if (!m || !p.initial('background-blend-mode')) return '';
	const n = m.get(BACKGROUND[0]!)!.length;
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		const at = (l: string) => m.get(l)![i]!;
		const keep = (l: string) => !initialItem(p, l, at(l));
		const parts: string[] = [];
		if (keep('background-image')) parts.push(at('background-image'));
		const sized = keep('background-size');
		if (sized || keep('background-position-x') || keep('background-position-y')) {
			parts.push(positionOf(at('background-position-x'), at('background-position-y')));
			if (sized) parts.push(`/ ${at('background-size')}`);
		}
		if (keep('background-repeat')) parts.push(at('background-repeat'));
		if (keep('background-attachment')) parts.push(at('background-attachment'));
		const origin = at('background-origin');
		const clip = at('background-clip');
		if (keep('background-origin') || keep('background-clip')) {
			if (origin === clip) parts.push(origin);
			else if ((clip === 'border-area' || clip === 'text') && origin === 'border-box')
				parts.push(clip);
			else parts.push(origin, clip);
		}
		// The color last, as Blink writes it: background-shorthand-serialization.html wants that, and
		// background-valid.html takes it as well as the grammar's order.
		if (i === n - 1 && !p.initial('background-color')) parts.push(p.v('background-color'));
		out.push(parts.length > 0 ? parts.join(' ') : 'none');
	}
	return out.join(', ');
});

const MASK = [
	'mask-image',
	'mask-position',
	'mask-size',
	'mask-repeat',
	'mask-origin',
	'mask-clip',
	'mask-composite',
	'mask-mode',
];
const MASK_BORDER = [
	'mask-border-source',
	'mask-border-slice',
	'mask-border-width',
	'mask-border-outset',
	'mask-border-repeat',
	'mask-border-mode',
];

def('mask', (p) => {
	const m = layers(p, MASK);
	if (!m || MASK_BORDER.some((l) => !p.initial(l))) return '';
	const n = m.get(MASK[0]!)!.length;
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		const at = (l: string) => m.get(l)![i]!;
		const keep = (l: string) => !initialItem(p, l, at(l));
		const parts: string[] = [];
		if (keep('mask-image')) parts.push(at('mask-image'));
		const sized = keep('mask-size');
		if (sized || keep('mask-position')) {
			parts.push(at('mask-position'));
			if (sized) parts.push(`/ ${at('mask-size')}`);
		}
		if (keep('mask-repeat')) parts.push(at('mask-repeat'));
		const origin = at('mask-origin');
		const clip = at('mask-clip');
		if (keep('mask-origin') || keep('mask-clip')) {
			if (origin === clip) parts.push(origin);
			else if (clip === 'no-clip' && !keep('mask-origin')) parts.push(clip);
			else parts.push(origin, clip);
		}
		if (keep('mask-composite')) parts.push(at('mask-composite'));
		if (keep('mask-mode')) parts.push(at('mask-mode'));
		out.push(parts.length > 0 ? parts.join(' ') : 'none');
	}
	return out.join(', ');
});

const ANIMATION = [
	'animation-duration',
	'animation-timing-function',
	'animation-delay',
	'animation-iteration-count',
	'animation-direction',
	'animation-fill-mode',
	'animation-play-state',
	'animation-name',
	'animation-timeline',
];

def('animation', (p) => {
	for (const l of ['animation-range-start', 'animation-range-end', 'animation-trigger']) {
		if (!p.initial(l)) return '';
	}
	const m = layers(p, ANIMATION);
	if (!m) return '';
	const n = m.get(ANIMATION[0]!)!.length;
	const short: string[] = [];
	const full: string[] = [];
	for (let i = 0; i < n; i++) {
		const at = (l: string) => m.get(l)![i]!;
		// A resolved `auto` duration is 0s, which is as good as the initial value.
		const keep = (l: string) =>
			!initialItem(p, l, at(l)) && !(p.computed && l === 'animation-duration' && at(l) === '0s');
		const parts: string[] = [];
		if (keep('animation-duration') || keep('animation-delay')) parts.push(at('animation-duration'));
		for (const l of ANIMATION.slice(1)) if (keep(l)) parts.push(at(l));
		short.push(parts.length > 0 ? parts.join(' ') : 'none');
		full.push(
			ANIMATION.filter((l) => l !== 'animation-timeline' || keep(l))
				.map(at)
				.join(' '),
		);
	}
	return [short.join(', '), full.join(', ')];
});

const TRANSITION = [
	'transition-property',
	'transition-duration',
	'transition-timing-function',
	'transition-delay',
	'transition-behavior',
];

def('transition', (p) => {
	const m = layers(p, TRANSITION);
	if (!m) return '';
	const n = m.get(TRANSITION[0]!)!.length;
	const short: string[] = [];
	const full: string[] = [];
	for (let i = 0; i < n; i++) {
		const at = (l: string) => m.get(l)![i]!;
		const keep = (l: string) => !initialItem(p, l, at(l));
		const parts: string[] = [];
		if (keep('transition-property')) parts.push(at('transition-property'));
		if (keep('transition-duration') || keep('transition-delay'))
			parts.push(at('transition-duration'));
		if (keep('transition-timing-function')) parts.push(at('transition-timing-function'));
		if (keep('transition-delay')) parts.push(at('transition-delay'));
		if (keep('transition-behavior')) parts.push(at('transition-behavior'));
		short.push(parts.length > 0 ? parts.join(' ') : at('transition-property'));
		full.push(TRANSITION.map(at).join(' '));
	}
	return [short.join(', '), full.join(', ')];
});

/** scroll-timeline, view-timeline, pointer-timeline: `name [axis || inset]?` per layer. */
def(['scroll-timeline', 'view-timeline', 'pointer-timeline'], (p, lhs) => {
	const m = layers(p, lhs);
	if (!m) return '';
	const n = m.get(lhs[0]!)!.length;
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		const parts = [m.get(lhs[0]!)![i]!];
		for (const l of lhs.slice(1)) {
			const item = m.get(l)![i]!;
			if (!initialItem(p, l, item)) parts.push(item);
		}
		out.push(parts.join(' '));
	}
	return out.join(', ');
});

/** A range's start, then its end unless the start implies it. */
function range(start: string, end: string): string {
	const name = splitTop(start, ' ')[0]!;
	const named = /^[a-z-]/i.test(name) && !/^calc\(|^-?\d/.test(name) && name !== 'normal';
	// A bare 100% end is the same as `normal` (the longhands' defaults), which an unnamed start leaves out.
	if (named ? end === name : end === 'normal' || end === '100%') return start;
	return `${start} ${end}`;
}

function ranges(p: Parts, a: string, b: string): string[] | null {
	const m = layers(p, [a, b]);
	if (!m) return null;
	const ends = m.get(b)!;
	return m.get(a)!.map((s, i) => range(s, ends[i]!));
}

def(
	['animation-range', 'timeline-trigger-activation-range', 'timeline-trigger-active-range'],
	(p, lhs) => ranges(p, lhs[0]!, lhs[1]!)?.join(', ') ?? '',
);
def('timeline-trigger-range', (p, lhs) => {
	const a = ranges(p, lhs[0]!, lhs[1]!);
	const b = ranges(p, lhs[2]!, lhs[3]!);
	if (!a || !b || a.length !== b.length) return '';
	const active = p.initial(lhs[2]!) && p.initial(lhs[3]!);
	return a.map((x, i) => (active ? x : `${x} / ${b[i]}`)).join(', ');
});

// ---- Fonts ----

const VARIANTS = [
	'font-variant-ligatures',
	'font-variant-caps',
	'font-variant-alternates',
	'font-variant-numeric',
	'font-variant-east-asian',
	'font-variant-position',
	'font-variant-emoji',
];
const FONT_SET = [
	'font-style',
	'font-variant-caps',
	'font-weight',
	'font-width',
	'font-size',
	'line-height',
	'font-family',
];
// font-width's keywords, and the percentages a resolved value has them as (CSS Fonts 4).
const FONT_WIDTHS = new Map([
	['normal', '100%'],
	['ultra-condensed', '50%'],
	['extra-condensed', '62.5%'],
	['condensed', '75%'],
	['semi-condensed', '87.5%'],
	['semi-expanded', '112.5%'],
	['expanded', '125%'],
	['extra-expanded', '150%'],
	['ultra-expanded', '200%'],
]);

def('font', (p, lhs) => {
	if (lhs.some((l) => !FONT_SET.includes(l) && !p.initial(l))) return '';
	const caps = p.v('font-variant-caps');
	if (caps !== 'normal' && caps !== 'small-caps') return '';
	const width = p.v('font-width');
	const keyword = [...FONT_WIDTHS].find(([k, pct]) => k === width || pct === width)?.[0];
	if (keyword === undefined) return '';
	const out: string[] = [];
	for (const l of FONT_SET.slice(0, 4))
		if (!p.initial(l)) out.push(l === 'font-width' ? keyword : p.v(l));
	const size = p.v('font-size');
	out.push(p.initial('line-height') ? size : `${size} / ${p.v('line-height')}`);
	out.push(p.v('font-family'));
	return out.join(' ');
});

def('font-variant', (p) => {
	const set = VARIANTS.filter((l) => !p.initial(l));
	if (set.length === 0) return 'normal';
	if (p.v('font-variant-ligatures') === 'none') return set.length === 1 ? 'none' : '';
	return set.map((l) => p.v(l)).join(' ');
});

def('font-synthesis', (p, lhs) => {
	const names = ['weight', 'style', 'small-caps', 'position'];
	const on: string[] = [];
	for (const [i, l] of lhs.entries()) {
		const v = p.v(l);
		if (v === 'auto') on.push(names[i]!);
		else if (v === 'oblique-only' && i === 1) on.push(v);
		else if (v !== 'none') return '';
	}
	return on.length > 0 ? on.join(' ') : 'none';
});

// ---- Text ----

def('white-space', (p) => {
	const c = p.v('white-space-collapse');
	const w = p.v('text-wrap-mode');
	if (c === 'collapse' && w === 'wrap') return 'normal';
	if (c === 'preserve' && w === 'nowrap') return 'pre';
	if (c === 'preserve' && w === 'wrap') return 'pre-wrap';
	if (c === 'preserve-breaks' && w === 'wrap') return 'pre-line';
	const out: string[] = [];
	if (c !== 'collapse') out.push(c);
	if (w !== 'wrap') out.push(w);
	return out.join(' ');
});

def('text-align', (p) => {
	const all = p.v('text-align-all');
	const last = p.v('text-align-last');
	if (last === 'auto') return all;
	if (all === 'justify' && last === 'justify') return 'justify-all';
	if (all === 'match-parent' && last === 'match-parent') return 'match-parent';
	return '';
});

def('vertical-align', (p) => {
	const order = ['baseline-source', 'alignment-baseline', 'baseline-shift'];
	const out = order.filter((l) => !p.initial(l)).map((l) => p.v(l));
	return out.length > 0 ? out.join(' ') : 'baseline';
});

def('text-box', (p) => {
	const trim = p.v('text-box-trim');
	const edge = p.v('text-box-edge');
	if (trim === 'none' && edge === 'auto') return 'normal';
	if (edge === 'auto') return trim;
	if (trim === 'trim-both') return edge;
	return `${trim} ${edge}`;
});

def('text-decoration-skip', (p, lhs) => {
	const v = lhs.map((l) => p.v(l)).join('|');
	if (v === 'no-skip|none|none|none') return 'none';
	if (v === 'auto|none|start end|auto') return 'auto';
	return '';
});

// Text Decoration 4: a resolved text-emphasis always has its style and its color.
def('text-emphasis', (p) => {
	if (p.computed) return `${p.v('text-emphasis-style')} ${p.v('text-emphasis-color')}`;
	return slots(['text-emphasis-style', 'text-emphasis-color'])(p, []);
});

def('text-spacing', (p) => {
	const trim = p.v('text-spacing-trim');
	const auto = p.v('text-autospace');
	if (trim === 'space-all' && auto === 'no-autospace') return 'none';
	if (trim === 'auto' && auto === 'auto') return 'auto';
	const out: string[] = [];
	if (trim !== 'normal') out.push(trim);
	if (auto !== 'normal') out.push(auto);
	return out.length > 0 ? out.join(' ') : 'normal';
});

def('line-clamp', (p) => {
	const lines = p.v('max-lines');
	const ellipsis = p.v('block-ellipsis');
	const cont = p.v('continue');
	if (lines === 'auto' && ellipsis === 'no-ellipsis' && cont === 'normal') return 'none';
	if (cont !== 'collapse' && cont !== '-webkit-legacy') return '';
	// The integer, auto, then the ellipsis when it isn't the default. WPT's line-clamp-valid.html also wants
	// `3 ellipsis auto` kept, though `8 auto` sets the same longhands.
	const parts = splitTop(lines, ' ');
	const count = parts.find((x) => x !== 'auto');
	const out: string[] = [];
	if (count) out.push(count);
	if (parts.includes('auto')) out.push('auto');
	if (ellipsis !== 'ellipsis') out.push(ellipsis);
	if (cont === '-webkit-legacy') out.push(cont);
	return out.join(' ');
});

def('-webkit-line-clamp', (p) => {
	const lines = p.v('max-lines');
	const ellipsis = p.v('block-ellipsis');
	const cont = p.v('continue');
	if (lines === 'auto' && ellipsis === 'no-ellipsis' && cont === 'normal') return 'none';
	if (ellipsis === 'ellipsis' && cont === '-webkit-legacy' && /^\d+$/.test(lines)) return lines;
	return '';
});

// ---- Grid ----

function isIdent(text: string): boolean {
	// An escape (`\31 `, with the space that ends it) is part of the identifier.
	const s = text.replace(/\\[0-9a-fA-F]{1,6} ?|\\./gu, 'x');
	return (
		/^(-?[a-zA-Z_\u0080-\u{10ffff}\\]|--)[\w\u0080-\u{10ffff}\\-]*$/u.test(s) &&
		s !== 'auto' &&
		s !== 'span'
	);
}

/** Lines joined by ` / `, trailing ones left out where the omitted form gives them (defaults: whose line). */
function gridLines(vals: string[], defaults: number[]): string {
	let n = vals.length;
	while (n > 1) {
		const d = vals[defaults[n - 1]!]!;
		if (vals[n - 1] !== (isIdent(d) ? d : 'auto')) break;
		n--;
	}
	return vals.slice(0, n).join(' / ');
}

def(['grid-row', 'grid-column'], (p, lhs) => gridLines([p.v(lhs[0]!), p.v(lhs[1]!)], [0, 0]));
def('grid-area', (p, lhs) =>
	gridLines(
		lhs.map((l) => p.v(l)),
		[0, 0, 0, 1],
	),
);

/** grid-template's value from rows, columns and areas, or ''. */
function gridTemplate(rows: string, cols: string, areas: string): string {
	if (areas === 'none') {
		if (rows === 'none' && cols === 'none') return 'none';
		return `${rows} / ${cols}`;
	}
	const strings = splitTop(areas, ' ');
	const tracks = rows === 'none' ? strings.map(() => 'auto') : splitTop(rows, ' ');
	const out: string[] = [];
	let k = 0;
	for (const t of tracks) {
		if (t.startsWith('[')) {
			out.push(t);
			continue;
		}
		if (/^(repeat\(|subgrid|masonry)/.test(t) || k >= strings.length) return '';
		out.push(strings[k]!);
		if (t !== 'auto') out.push(t);
		k++;
	}
	if (k !== strings.length) return '';
	let text = out.join(' ');
	if (cols !== 'none') {
		if (/repeat\(/.test(cols) || cols === 'subgrid' || cols === 'masonry') return '';
		text += ` / ${cols}`;
	}
	return text;
}

def('grid-template', (p) =>
	gridTemplate(p.v('grid-template-rows'), p.v('grid-template-columns'), p.v('grid-template-areas')),
);

def('grid', (p) => {
	const rows = p.v('grid-template-rows');
	const cols = p.v('grid-template-columns');
	const areas = p.v('grid-template-areas');
	const flow = p.v('grid-auto-flow');
	const autoRows = p.initial('grid-auto-rows');
	const autoCols = p.initial('grid-auto-columns');
	if (autoRows && autoCols && p.initial('grid-auto-flow')) return gridTemplate(rows, cols, areas);
	if (areas !== 'none') return '';
	const dense = flow.includes('dense') ? ' dense' : '';
	if (flow.startsWith('column')) {
		if (!autoRows || cols !== 'none') return '';
		return `${rows} / auto-flow${dense}${autoCols ? '' : ` ${p.v('grid-auto-columns')}`}`;
	}
	if (!autoCols || rows !== 'none') return '';
	return `auto-flow${dense}${autoRows ? '' : ` ${p.v('grid-auto-rows')}`} / ${cols}`;
});

// ---- Gap decorations ----

type RuleItem = string | { count: string; rules: string[] };

/** A rule list's items: a rule's text, or a repeat()'s count and rules. */
function ruleItems(text: string): RuleItem[] {
	return splitTop(text, ',').map((item) => {
		const m = /^repeat\((.*)\)$/s.exec(item);
		if (!m) return item;
		const args = splitTop(m[1]!, ',');
		return { count: args[0]!, rules: args.slice(1) };
	});
}

function ruleSerializer(prefix: string): Serializer {
	return (p) => {
		const lw = `${prefix}-width`;
		const ls = `${prefix}-style`;
		const lc = `${prefix}-color`;
		const rule = (w: string, s: string, c: string) => {
			const out: string[] = [];
			if (w !== p.initialText(lw)) out.push(w);
			if (s !== p.initialText(ls)) out.push(s);
			if (c !== p.initialText(lc)) out.push(c);
			return out.length > 0 ? out.join(' ') : w;
		};
		const ws = ruleItems(p.v(lw));
		const ss = ruleItems(p.v(ls));
		const cs = ruleItems(p.v(lc));
		if (ws.length !== ss.length || ws.length !== cs.length) return '';
		const out: string[] = [];
		for (let i = 0; i < ws.length; i++) {
			const w = ws[i]!;
			const s = ss[i]!;
			const c = cs[i]!;
			if (typeof w === 'string' && typeof s === 'string' && typeof c === 'string') {
				out.push(rule(w, s, c));
				continue;
			}
			if (typeof w === 'string' || typeof s === 'string' || typeof c === 'string') return '';
			if (w.count !== s.count || w.count !== c.count) return '';
			if (w.rules.length !== s.rules.length || w.rules.length !== c.rules.length) return '';
			const rules = w.rules.map((x, k) => rule(x, s.rules[k]!, c.rules[k]!));
			out.push(`repeat(${w.count}, ${rules.join(', ')})`);
		}
		return out.join(', ');
	};
}
def('column-rule', ruleSerializer('column-rule'));
def('row-rule', ruleSerializer('row-rule'));

def(['column-rule-inset', 'row-rule-inset'], (p, lhs) => {
	const [a, b, c, d] = lhs.map((l) => p.v(l)) as [string, string, string, string];
	return a === b && a === c && a === d ? a : `${a} ${b} / ${c} ${d}`;
});

// Shorthands that give every longhand the whole value.
def(
	[
		'border-clip',
		'border-block-clip',
		'border-inline-clip',
		'color-adjust',
		'inset-bottom',
		'inset-left',
		'inset-right',
		'inset-top',
		'marker',
		'overflow-clip-margin',
		'overflow-clip-margin-block',
		'overflow-clip-margin-inline',
		'rule-break',
		'rule-color',
		'rule-style',
		'rule-visibility-items',
		'rule-width',
		'column-rule-inset-start',
		'column-rule-inset-end',
		'row-rule-inset-start',
		'row-rule-inset-end',
	],
	same,
);

// ---- Corners ----

/** Radii (as border-radius's or a two-corner form's) then shapes, each left out when initial. */
function corners(
	radius: Serializer,
	shape: Serializer,
	radii: number[],
	shapes: number[],
): Serializer {
	return (p, lhs) => {
		const r = radii.map((i) => lhs[i]!);
		const s = shapes.map((i) => lhs[i]!);
		const out: string[] = [];
		if (r.some((l) => !p.initial(l))) out.push(radius(p, r) as string);
		if (s.some((l) => !p.initial(l))) out.push(shape(p, s) as string);
		return out.length > 0 ? out.join(' ') : (radius(p, r) as string);
	};
}
const radius2: Serializer = (p, lhs) => {
	const a = radii(p.v(lhs[0]!));
	const b = radii(p.v(lhs[1]!));
	const h = pair(a[0], b[0]);
	const v = pair(a[1], b[1]);
	return h === v ? h : `${h} / ${v}`;
};
def('corner', corners(SERIALIZERS.get('border-radius')!, boxOf, [4, 5, 6, 7], [0, 1, 2, 3]));
for (const side of [
	'top',
	'right',
	'bottom',
	'left',
	'block-start',
	'block-end',
	'inline-start',
	'inline-end',
]) {
	def(`corner-${side}`, corners(radius2, pairOf, [0, 1], [2, 3]));
}
for (const c of [
	'top-left',
	'top-right',
	'bottom-left',
	'bottom-right',
	'start-start',
	'start-end',
	'end-start',
	'end-end',
]) {
	def(
		`corner-${c}`,
		corners(
			(p, l) => p.v(l[0]!),
			(p, l) => p.v(l[0]!),
			[0],
			[1],
		),
	);
}

/** The bidirectional shorthands: the column shorthand's value, when the row longhands match the column ones. */
const MIRRORS: Record<string, string> = {
	rule: 'column-rule',
	'rule-inset': 'column-rule-inset',
	'rule-inset-cap': 'column-rule-inset-cap',
	'rule-inset-junction': 'column-rule-inset-junction',
	'rule-inset-start': 'column-rule-inset-start',
	'rule-inset-end': 'column-rule-inset-end',
};
for (const [name, column] of Object.entries(MIRRORS)) {
	def(name, (p, lhs) => {
		const half = lhs.length / 2;
		for (let i = 0; i < half; i++) if (p.v(lhs[i]!) !== p.v(lhs[i + half]!)) return '';
		return serializeShorthand(column, lhs.slice(0, half), p);
	});
}
