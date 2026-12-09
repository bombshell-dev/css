// Value records (engine/values.zena, engine/values-core.zena) as JavaScript values, and back to CSS text. A record is
// read in place from a DataView; offsets are relative to the view's start (R_VAL, or a computed style record's body).
import { legacySrgb } from './color-legacy.ts';
import type { PreludePart } from './cssom/image.ts';
import { GRADIENT, gradientText } from './cssom/image.ts';
import { RecordError } from './errors.ts';

/** A color space, as a `color()` function or color syntax names it. */
export type ColorSpace =
	| 'srgb'
	| 'hsl'
	| 'hwb'
	| 'lab'
	| 'lch'
	| 'oklab'
	| 'oklch'
	| 'srgb-linear'
	| 'display-p3'
	| 'a98-rgb'
	| 'prophoto-rgb'
	| 'rec2020'
	| 'xyz-d50'
	| 'xyz-d65'
	| 'display-p3-linear';

/**
 * A CSS value as the engine stores it. Computed styles hold computed values (CSS Values 4): lengths in px, angles in
 * deg, times in s, math simplified with what can't resolve kept (percentages), keywords computed. Colors are as
 * written.
 */
export type CssValue =
	/** A number, percentage (`unit` `%`) or dimension. `unit` is `''` for a plain number. */
	| { type: 'number'; value: number; unit: string; integer: boolean; constant?: string }
	/** An identifier, CSS-wide keywords included. `hash` marks one written as `#name`. */
	| { type: 'keyword'; value: string; hash?: boolean }
	| { type: 'string'; value: string }
	| { type: 'url'; value: string }
	/** Token text kept as written: custom property values and values that hold `var()`. */
	| { type: 'unparsed'; value: string }
	/**
	 * An absolute color. A `null` channel or alpha is `none`. `legacy` marks a legacy sRGB form (hex, named, and rgb(),
	 * hsl() or hwb() without `none`), which serializes as rgb(); `name` a named color.
	 */
	| {
			type: 'color';
			space: ColorSpace;
			channels: [number | null, number | null, number | null];
			alpha: number | null;
			legacy: boolean;
			name?: string;
	  }
	/**
	 * A list. `role` marks a <position> (horizontal first, or block axis first for flow-relative keywords) and a
	 * gradient's prelude (its components in grammar order).
	 */
	| { type: 'list'; separator: ' ' | ','; items: CssValue[]; role?: 'position' | 'prelude' }
	/** A function, or a simple block when `name` is `''`. */
	| { type: 'function'; name: string; open: '(' | '[' | '{'; args: CssValue[] }
	/**
	 * A math function's tree (`calc`, `min`, `round`, `random`, ...). A `null` argument is `none`. `noClamp` marks
	 * `progress(no-clamp ...)`.
	 */
	| { type: 'math'; op: string; args: (CssValue | null)[]; rounding?: string; noClamp?: boolean }
	/** A random() key: its dashed ident, element-scoped, its ua ident (generated ones written out), or `fixed`. */
	| {
			type: 'random-key';
			dashed: string | null;
			element: boolean;
			ua: string | null;
			fixed: CssValue | null;
	  }
	/**
	 * A color function kept with its channels: a relative color (`origin`), `alpha()`, or one whose channels hold math
	 * functions. A `null` channel or alpha is omitted.
	 */
	| {
			type: 'color-function';
			space: ColorSpace;
			form: 'function' | 'color' | 'alpha';
			origin: CssValue | null;
			channels: [CssValue | null, CssValue | null, CssValue | null];
			alpha: CssValue | null;
	  }
	/** `color-mix()`. A percentage written as a math function is `calc`, with `percentage` null. */
	| {
			type: 'color-mix';
			space: ColorSpace;
			hue: string;
			items: { color: CssValue; percentage: number | null; calc?: CssValue }[];
	  }
	| { type: 'light-dark'; light: CssValue; dark: CssValue }
	| { type: 'contrast-color'; color: CssValue }
	| { type: 'delim'; value: string };

// values-core.zena's UNITS, from index 2.
const UNITS =
	'px cm mm q in pt pc em rem ex rex cap rcap ch rch ic ric lh rlh vw vh vi vb vmin vmax svw svh svi svb svmin svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax cqw cqh cqi cqb cqmin cqmax deg grad rad turn s ms hz khz dpi dpcm dppx x fr'.split(
		' ',
	);
const SPACES: readonly ColorSpace[] = [
	'srgb',
	'hsl',
	'hwb',
	'lab',
	'lch',
	'oklab',
	'oklch',
	'srgb-linear',
	'display-p3',
	'a98-rgb',
	'prophoto-rgb',
	'rec2020',
	'xyz-d50',
	'xyz-d65',
	'display-p3-linear',
];
const OPS =
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp progress calc-mix random sibling-index sibling-count calc-size size random-key'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer', 'revert-rule'];
const CONSTANTS = ['', 'e', 'pi', 'infinity', '-infinity', 'NaN'];
const HUES = ['shorter', 'longer', 'increasing', 'decreasing'];
const ROUNDING = ['nearest', 'up', 'down', 'to-zero'];
const OPEN = ['(', '[', '(', '{'] as const;

/** A value record in a byte view, and how to read the engine's atoms. */
export interface ValueSource {
	readonly view: DataView;
	atom(id: number): string;
}

const decoder = new TextDecoder();

/** Decodes the value record at byte offset `offset` of `from.view`. */
export function decodeValue(from: ValueSource, offset: number): CssValue {
	const { view } = from;
	const w = (o: number, i: number) => view.getInt32(o + i * 4, true);
	const f = (o: number, b: number) => view.getFloat64(o + b, true);
	const text = (o: number) =>
		decoder.decode(new Uint8Array(view.buffer, view.byteOffset + o + 8, w(o, 1)));
	const kid = (o: number, i: number) => (w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)));
	const go = (o: number): CssValue => {
		const h = w(o, 0);
		const kind = h & 0xff;
		const sub = (h >> 8) & 0xff;
		const flags = h >>> 16;
		switch (kind) {
			case 1: {
				let unit = '';
				if (sub === 1) unit = '%';
				else if (sub === 255) unit = from.atom(w(o, 1));
				else if (sub > 1) unit = UNITS[sub - 2]!;
				const v: CssValue = { type: 'number', value: f(o, 8), unit, integer: (flags & 1) !== 0 };
				if (flags & 2) v.constant = CONSTANTS[w(o, 1)]!;
				return v;
			}
			case 2:
				return sub === 1
					? { type: 'keyword', value: from.atom(w(o, 1)), hash: true }
					: { type: 'keyword', value: from.atom(w(o, 1)) };
			case 3:
				return { type: 'keyword', value: WIDE[sub]! };
			case 4:
				return { type: 'string', value: text(o) };
			case 5:
				return { type: 'url', value: text(o) };
			case 6:
				return { type: 'unparsed', value: text(o) };
			case 7: {
				const none = (i: number) => (flags & (1 << i)) !== 0;
				const ch = (i: number) => (none(i) ? null : f(o, 8 + i * 8));
				const v: CssValue = {
					type: 'color',
					space: SPACES[sub]!,
					channels: [ch(0), ch(1), ch(2)],
					alpha: none(3) ? null : f(o, 32),
					legacy: (flags & 16) !== 0,
				};
				if (flags & 32) v.name = from.atom(w(o, 1));
				return v;
			}
			case 8: {
				const v: CssValue = {
					type: 'list',
					separator: sub === 1 ? ',' : ' ',
					items: Array.from({ length: w(o, 1) }, (_, i) => go(w(o, 2 + i))),
				};
				// values-image.zena's LISTF_POSITION and LISTF_PRELUDE.
				if (flags & 2) v.role = 'position';
				else if (flags & 4) v.role = 'prelude';
				return v;
			}
			case 9: {
				const args = go(w(o, 2));
				return {
					type: 'function',
					name: w(o, 1) < 0 ? '' : from.atom(w(o, 1)),
					open: OPEN[sub] ?? '(',
					args: args.type === 'list' ? args.items : [args],
				};
			}
			case 10: {
				if (sub === 32) {
					// engine/values-math.zena's random key: RK_ELEMENT 1, RK_FIXED 2, RK_GEN 4; children dashed, ua,
					// index, fixed.
					const part = (i: number) => (w(o, 2 + i) < 0 ? null : from.atom(w(w(o, 2 + i), 1)));
					const index = w(o, 4) < 0 ? 0 : f(w(o, 4), 8);
					let ua = part(1);
					if (flags & 4) ua = `ua-${ua ?? ''}${index > 0 ? `-${index}` : ''}`;
					return {
						type: 'random-key',
						dashed: part(0),
						element: (flags & 1) !== 0,
						ua,
						fixed: flags & 2 ? go(w(o, 5)) : null,
					};
				}
				const v: CssValue = {
					type: 'math',
					op: OPS[sub]!,
					args: Array.from({ length: w(o, 1) }, (_, i) =>
						w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)),
					),
				};
				if (v.op === 'round') v.rounding = ROUNDING[flags >> 8] ?? 'nearest';
				if (v.op === 'progress' && flags & 0x100) v.noClamp = true;
				return v;
			}
			case 11:
				return {
					type: 'color-mix',
					space: SPACES[sub]!,
					hue: HUES[flags & 3]!,
					items: Array.from({ length: w(o, 1) >> 1 }, (_, i) => {
						const p = kid(o, i * 2 + 1);
						const item: { color: CssValue; percentage: number | null; calc?: CssValue } = {
							color: go(w(o, 2 + i * 2)),
							percentage: p?.type === 'number' ? p.value : null,
						};
						if (p?.type === 'math') item.calc = p;
						return item;
					}),
				};
			case 12:
				return { type: 'light-dark', light: go(w(o, 2)), dark: go(w(o, 3)) };
			case 14:
				return {
					type: 'color-function',
					space: SPACES[sub]!,
					form: flags & 2 ? 'alpha' : flags & 1 ? 'color' : 'function',
					origin: kid(o, 0),
					channels: [kid(o, 1), kid(o, 2), kid(o, 3)],
					alpha: kid(o, 4),
				};
			case 15:
				return { type: 'contrast-color', color: go(w(o, 2)) };
			case 13:
				return { type: 'delim', value: String.fromCharCode(w(o, 1)) };
		}
		throw new RecordError(kind, o);
	};
	return go(offset);
}

// ---- Serialization, after CSSOM's rules where the engine keeps enough to follow them ----

function num(v: number): string {
	if (Number.isNaN(v)) return 'NaN';
	if (v === Infinity) return 'infinity';
	if (v === -Infinity) return '-infinity';
	// Six significant decimals, as browsers serialize, without trailing zeros.
	const r = Number(v.toFixed(6));
	return String(Object.is(r, -0) ? 0 : r);
}

// The epsilon keeps a channel computed as 127.49999999999999 from rounding down.
const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255 + 1e-9);

function color(v: Extract<CssValue, { type: 'color' }>): string {
	if (v.name) return v.name;
	const [a, b, c] = v.channels;
	if (v.legacy) {
		const [r, g, bl] = legacySrgb(v.space, [a ?? 0, b ?? 0, c ?? 0]);
		const rgb = `${byte(r)}, ${byte(g)}, ${byte(bl)}`;
		return v.alpha === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${num(v.alpha ?? 0)})`;
	}
	let alpha = ` / ${v.alpha === null ? 'none' : num(v.alpha)}`;
	if (v.alpha === 1) alpha = '';
	const pct = v.space === 'hsl' || v.space === 'hwb' ? '%' : '';
	const chan = (x: number | null, unit: string) => (x === null ? 'none' : `${num(x)}${unit}`);
	const chans = `${chan(a, '')} ${chan(b, pct)} ${chan(c, pct)}`;
	if (['hsl', 'hwb', 'lab', 'lch', 'oklab', 'oklch'].includes(v.space)) {
		return `${v.space}(${chans}${alpha})`;
	}
	return `color(${v.space} ${chans}${alpha})`;
}

function mix(v: Extract<CssValue, { type: 'color-mix' }>): string {
	// Color 5's serialization (§9.1): omitted percentages share what the given ones leave of 100%, and none are
	// written when all are 100% / N, or all equal and above it. Math functions are unknown. The default method, in
	// oklab, is dropped.
	const n = v.items.length;
	const anyMath = v.items.some((i) => i.calc);
	const given = v.items.filter((i) => i.percentage !== null).map((i) => i.percentage!);
	const omitted = v.items.filter((i) => i.percentage === null && !i.calc).length;
	const share =
		(100 -
			Math.min(
				100,
				given.reduce((s, p) => s + p, 0),
			)) /
		omitted;
	const effective = v.items.map((i) =>
		i.calc ? null : (i.percentage ?? (anyMath ? null : share)),
	);
	const drop =
		effective.every((p) => p !== null) &&
		(effective.every((p) => Math.abs(p! - 100 / n) <= 0.0000005) ||
			effective.every((p) => p === effective[0] && p! > 100 / n));
	const method =
		v.space === 'oklab' ? '' : `in ${v.space}${v.hue === 'shorter' ? '' : ` ${v.hue} hue`}, `;
	const items = v.items.map((i) => {
		const color = serializeValue(i.color);
		if (drop) return color;
		if (i.calc) return `${color} ${serializeValue(i.calc)}`;
		if (i.percentage !== null) return `${color} ${num(i.percentage)}%`;
		return anyMath ? color : `${color} ${num(share)}%`;
	});
	return `color-mix(${method}${items.join(', ')})`;
}

const FUNCTIONS: Record<string, string> = {
	srgb: 'rgb',
	hsl: 'hsl',
	hwb: 'hwb',
	lab: 'lab',
	lch: 'lch',
};

function colorFunction(v: Extract<CssValue, { type: 'color-function' }>): string {
	const from = v.origin ? `from ${serializeValue(v.origin)} ` : '';
	const alpha = v.alpha ? ` / ${serializeValue(v.alpha)}` : '';
	if (v.form === 'alpha') return `alpha(${from.trimEnd()}${alpha})`;
	const chans = v.channels.map((c) => (c ? serializeValue(c) : 'none')).join(' ');
	if (v.form === 'color') return `color(${from}${v.space} ${chans}${alpha})`;
	return `${FUNCTIONS[v.space] ?? v.space}(${from}${chans}${alpha})`;
}

type MathValue = Extract<CssValue, { type: 'math' }>;
type NumberValue = Extract<CssValue, { type: 'number' }>;

// CSS Values 4 §10.13: serializing a calculation tree. A sum or product is parenthesized, and a function argument or
// a calc()'s calculation drops those outer parentheses again.
const strip = (s: string) => (s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s);

/** A numeric leaf: an infinite or NaN value as `infinity * 1px`. */
function leaf(v: NumberValue): string {
	if (Number.isFinite(v.value) || v.unit === '') return `${num(v.value)}${v.unit}`;
	return `${num(v.value)} * 1${v.unit}`;
}

/** §10.13's sort: the number, the percentage, dimensions by unit, then everything else in order. */
function sortTerms(nodes: CssValue[]): CssValue[] {
	const nums = nodes.filter((v): v is NumberValue => v.type === 'number');
	const dims = nums
		.filter((v) => v.unit !== '' && v.unit !== '%')
		.sort((x, y) => {
			const a = x.unit.toLowerCase();
			const b = y.unit.toLowerCase();
			return a < b ? -1 : a > b ? 1 : 0;
		});
	return [
		...nums.filter((v) => v.unit === ''),
		...nums.filter((v) => v.unit === '%'),
		...dims,
		...nodes.filter((v) => v.type !== 'number'),
	];
}

function tree(v: CssValue): string {
	if (v.type === 'number') return leaf(v);
	if (v.type !== 'math') return serializeValue(v);
	const kids = v.args as CssValue[];
	switch (v.op) {
		case 'negate':
			return `(-1 * ${tree(kids[0]!)})`;
		case 'invert':
			return `(1 / ${tree(kids[0]!)})`;
		case 'sum': {
			const [first, ...rest] = sortTerms(kids);
			let out = tree(first!);
			for (const a of rest) {
				if (a.type === 'math' && a.op === 'negate') out += ` - ${tree(a.args[0]!)}`;
				else if (a.type === 'number' && a.value < 0) out += ` - ${leaf({ ...a, value: -a.value })}`;
				else out += ` + ${tree(a)}`;
			}
			return `(${out})`;
		}
		case 'product': {
			const [first, ...rest] = sortTerms(kids);
			let out = tree(first!);
			for (const a of rest) {
				if (a.type === 'math' && a.op === 'invert') out += ` / ${tree(a.args[0]!)}`;
				else out += ` * ${tree(a)}`;
			}
			return `(${out})`;
		}
		case 'size':
			return 'size';
	}
	return math(v);
}

const arg = (a: CssValue | null) => (a === null ? 'none' : strip(tree(a)));

/** A random() key (CSS Values 5 §9.4). */
function randomKey(k: CssValue): string {
	if (k.type !== 'random-key') return serializeValue(k);
	if (k.fixed) return `fixed ${serializeValue(k.fixed)}`;
	return [k.dashed, k.element ? 'element-scoped' : null, k.ua].filter((p) => p !== null).join(' ');
}

/** CSS Values 4 §10.13's serialization of a math function: calc() around its calculation, or its root function. */
function math(v: MathValue): string {
	const args = v.args;
	switch (v.op) {
		case 'calc':
			return `calc(${arg(args[0]!)})`;
		case 'sibling-index':
		case 'sibling-count':
			return `${v.op}()`;
		case 'progress':
			return `progress(${v.noClamp ? 'no-clamp ' : ''}${args.map(arg).join(', ')})`;
		case 'calc-mix': {
			const items: string[] = [];
			for (let i = 0; i < args.length; i += 2) {
				const w = args[i + 1];
				items.push(w ? `${arg(args[i]!)} ${serializeValue(w)}` : arg(args[i]!));
			}
			return `calc-mix(${items.join(', ')})`;
		}
		case 'random': {
			const key = randomKey(args[0]!);
			return `random(${[key, ...args.slice(1).map(arg)].filter((t) => t !== '').join(', ')})`;
		}
		case 'calc-size': {
			const basis = args[0]!;
			const b = basis.type === 'math' && basis.op === 'calc-size' ? math(basis) : arg(basis);
			return `calc-size(${b}, ${arg(args[1]!)})`;
		}
	}
	const rounding = v.rounding && v.rounding !== 'nearest' ? `${v.rounding}, ` : '';
	return `${v.op}(${rounding}${args.map(arg).join(', ')})`;
}

/** Whether a stop color is sRGB-interpolating (CSS Color 4 §12.1), which decides a gradient's default method. */
function srgbInterpolating(v: CssValue): boolean {
	if (v.type === 'color')
		return v.legacy && v.channels.every((c) => c !== null) && v.alpha !== null;
	if (v.type === 'keyword') return true;
	if (v.type === 'light-dark') return srgbInterpolating(v.light) && srgbInterpolating(v.dark);
	return false;
}

/** A gradient as CSS Images 4 serializes it, defaults omitted (cssom/image.ts). */
function gradient(v: Extract<CssValue, { type: 'function' }>): string {
	const first = v.args[0];
	const prelude = first?.type === 'list' && first.role === 'prelude' ? first : null;
	const stops = prelude ? v.args.slice(1) : v.args;
	const parts = prelude?.items.map((p) => {
		const part: PreludePart = { text: serializeValue(p) };
		if (p.type === 'keyword') part.keyword = p.value;
		if (
			p.type === 'list' &&
			p.role === 'position' &&
			p.items.every((i) => i.type === 'keyword' && i.value === 'center')
		)
			part.center = true;
		return part;
	});
	const srgb = stops.every((s) => {
		const c = s.type === 'list' ? s.items[0]! : s;
		return c.type === 'number' || c.type === 'math' || srgbInterpolating(c);
	});
	return gradientText({
		name: v.name,
		prelude: parts ?? null,
		stops: stops.map(serializeValue),
		srgb,
	});
}

/** A value as CSS text, close to CSSOM's serialization. */
export function serializeValue(v: CssValue): string {
	switch (v.type) {
		case 'number':
			return v.constant ?? `${num(v.value)}${v.unit}`;
		case 'keyword':
			return v.hash ? `#${v.value}` : v.value;
		case 'string':
			return JSON.stringify(v.value);
		case 'url':
			return `url(${JSON.stringify(v.value)})`;
		case 'unparsed':
			return v.value;
		case 'color':
			return color(v);
		case 'list':
			return v.items.map(serializeValue).join(v.separator === ',' ? ', ' : ' ');
		case 'function': {
			if (GRADIENT.test(v.name)) return gradient(v);
			const close = { '(': ')', '[': ']', '{': '}' }[v.open];
			return `${v.name}${v.open}${v.args.map(serializeValue).join(', ')}${close}`;
		}
		case 'math':
			return math(v);
		case 'random-key':
			return randomKey(v);
		case 'color-mix':
			return mix(v);
		case 'light-dark':
			return `light-dark(${serializeValue(v.light)}, ${serializeValue(v.dark)})`;
		case 'color-function':
			return colorFunction(v);
		case 'contrast-color':
			return `contrast-color(${serializeValue(v.color)})`;
		case 'delim':
			return v.value;
	}
}
