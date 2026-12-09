/* oxlint-disable bombshell-dev/max-params -- record readers take the decoder's positional (kind, sub, flags) words. */
// Colors in the CSSOM (CSS Color 4 §15, CSS Color 5 §9): decoding the engine's color records
// (engine/values-color.zena), serializing them as specified values, and serializing the colors the engine resolves
// them to (engine/values-color-compute.zena) as computed values.
import { legacySrgb } from '../color-legacy.ts';
import type { Engine } from './engine.ts';
import { R_VAL } from './engine.ts';
import { serializeNumber } from './serialize.ts';
import type { Value } from './values.ts';

/** values-color.zena's spaces by CS_* index. */
export const SPACES = [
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
const HUES = ['shorter', 'longer', 'increasing', 'decreasing'];
const FUNCTIONS: Record<string, string> = {
	srgb: 'rgb',
	hsl: 'hsl',
	hwb: 'hwb',
	lab: 'lab',
	lch: 'lch',
};

/** Where a record lives: its region, the base its offsets are relative to, and its offset. */
export interface RecordSource {
	reg: number;
	base: number;
	off: number;
}

/** An absolute color (V_COLOR). */
export interface ColorValue {
	kind: 'color';
	space: string;
	channels: [number, number, number];
	alpha: number;
	/** Bit n set when channel n (3 is alpha) is `none`. */
	none: number;
	legacy: boolean;
	name?: string;
	src?: RecordSource;
}

/** A color function kept with its channels (V_CFN): relative colors, alpha(), and channels with math functions. */
export interface ColorFunctionValue {
	kind: 'color-fn';
	space: string;
	/** `color()` for color(), `alpha()` for alpha(), else the space's own function. */
	form: 'function' | 'color' | 'alpha';
	origin: Value | null;
	channels: [Value | null, Value | null, Value | null];
	alpha: Value | null;
	src?: RecordSource;
}

export interface MixValue {
	kind: 'mix';
	space: string;
	hue: string;
	items: { color: Value; pct: Value | null }[];
	src?: RecordSource;
}

export interface LightDarkValue {
	kind: 'light-dark';
	light: Value;
	dark: Value;
	src?: RecordSource;
}

export interface ContrastValue {
	kind: 'contrast';
	color: Value;
	src?: RecordSource;
}

/** color-layers() (V_LAYERS): the blend mode and the layers, the topmost first. */
export interface LayersValue {
	kind: 'layers';
	blend: string;
	layers: Value[];
	src?: RecordSource;
}

const BLEND_MODES =
	'normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity'.split(
		' ',
	);

export type ColorRecordValue =
	| ColorValue
	| ColorFunctionValue
	| MixValue
	| LightDarkValue
	| ContrastValue
	| LayersValue;

/**
 * Decodes color record kinds 7 (V_COLOR), 11 (V_MIX), 12 (V_LIGHT_DARK), 14 (V_CFN) and 15 (V_CONTRAST), or returns
 * null for another kind. w reads the record's words, f its f64s, go decodes a child.
 */
export function decodeColorRecord(
	engine: Engine,
	kind: number,
	o: number,
	w: (o: number, i: number) => number,
	f: (o: number, b: number) => number,
	go: (o: number) => Value,
): ColorRecordValue | null {
	const h = w(o, 0);
	const sub = (h >> 8) & 0xff;
	const flags = h >>> 16;
	const kid = (i: number) => (w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)));
	switch (kind) {
		case 7: {
			const v: ColorValue = {
				kind: 'color',
				space: SPACES[sub]!,
				channels: [f(o, 8), f(o, 16), f(o, 24)],
				alpha: f(o, 32),
				none: flags & 15,
				legacy: (flags & 16) !== 0,
			};
			if (flags & 32) v.name = engine.atom(w(o, 1));
			return v;
		}
		case 11:
			return {
				kind: 'mix',
				space: SPACES[sub]!,
				hue: HUES[flags & 3]!,
				items: Array.from({ length: w(o, 1) >> 1 }, (_, i) => ({
					color: kid(i * 2)!,
					pct: kid(i * 2 + 1),
				})),
			};
		case 12:
			return { kind: 'light-dark', light: kid(0)!, dark: kid(1)! };
		case 14:
			return {
				kind: 'color-fn',
				space: SPACES[sub]!,
				form: flags & 2 ? 'alpha' : flags & 1 ? 'color' : 'function',
				origin: kid(0),
				channels: [kid(1), kid(2), kid(3)],
				alpha: kid(4),
			};
		case 15:
			return { kind: 'contrast', color: kid(0)! };
		case 17:
			return {
				kind: 'layers',
				blend: BLEND_MODES[sub]!,
				layers: Array.from({ length: w(o, 1) }, (_, i) => kid(i)!),
			};
	}
	return null;
}

// ---- Specified values ----

// The epsilon keeps a channel computed as 127.49999999999999 from rounding down.
const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255 + 1e-9);

/**
 * A color component: six significant digits, as browsers serialize colors (twelve in exact text), and infinities and NaN as calc() (a
 * component the engine keeps unclamped).
 */
function component(v: number): string {
	if (Number.isNaN(v)) return 'calc(NaN)';
	if (v === Infinity) return 'calc(infinity)';
	if (v === -Infinity) return 'calc(-infinity)';
	if (exactNested) return String(Number(v.toPrecision(12)) + 0);
	return serializeNumber(Number(v.toPrecision(6)));
}

/**
 * A legacy alpha (CSS Color 4 §15.1.1): one stored as an 8-bit integer serializes as the two-decimal value that rounds
 * to it when there is one, else in thousandths.
 */
function legacyAlpha(alpha: number): string {
	const a = Math.min(1, Math.max(0, alpha));
	const n = a * 255;
	if (Math.abs(n - Math.round(n)) > 1e-6) return component(a);
	const k = Math.round(n);
	for (let i = 0; i <= 100; i++)
		if (Math.round(i * 2.55 + 1e-9) === k) return serializeNumber(i / 100);
	return serializeNumber(Math.round(k / 0.255) / 1000);
}

function legacyText(rgb: [number, number, number], alpha: number): string {
	const c = `${byte(rgb[0])}, ${byte(rgb[1])}, ${byte(rgb[2])}`;
	return alpha >= 1 ? `rgb(${c})` : `rgba(${c}, ${legacyAlpha(alpha)})`;
}

/** An absolute color as CSS Color 4 serializes it (legacy forms as rgb()/rgba()). */
export function serializeColor(v: ColorValue, keepName = true): string {
	if (v.name && keepName) return v.name;
	if (v.legacy) {
		const rgb = legacySrgb(v.space, v.channels);
		return legacyText(rgb, v.alpha);
	}
	return absoluteText(SPACES.indexOf(v.space), v.channels, v.alpha, v.none);
}

/** A color's text from its space index, channels, alpha and missing bits (CSS Color 4 §15.2 to §15.5). */
function absoluteText(
	space: number,
	[a, b, c]: [number, number, number],
	alpha: number,
	none: number,
): string {
	const name = SPACES[space]!;
	const missing = (i: number) => (none & (1 << i)) !== 0;
	const num = (x: number, i: number) => (missing(i) ? 'none' : component(x));
	const pct = (x: number, i: number) => (missing(i) ? 'none' : `${component(x)}%`);
	const tail = missing(3) ? ' / none' : alpha >= 1 ? '' : ` / ${component(Math.max(0, alpha))}`;
	if (name === 'hsl' || name === 'hwb')
		return `${name}(${num(a, 0)} ${pct(b, 1)} ${pct(c, 2)}${tail})`;
	const chans = `${num(a, 0)} ${num(b, 1)} ${num(c, 2)}`;
	if (name === 'lab' || name === 'lch' || name === 'oklab' || name === 'oklch')
		return `${name}(${chans}${tail})`;
	return `color(${name} ${chans}${tail})`;
}

type Serialize = (v: Value) => string;

let exactNested = false;

/**
 * Runs fn with colors nested in a relative color or a mix serialized without losing precision. A declaration is
 * kept as its serialized text, and a legacy hsl(), hwb() or rgb() there serializes to whole 8-bit rgb() bytes, which
 * is the text CSSOM exposes but not the color: a relative color or a mix compiled from it would see 50.1961%
 * lightness for an origin of hsl(0 0 50%), and no longer see its space (CSS Color 4 §4.4: the channels of a color
 * specified in hsl() stay as written, so a zero hue there is not missing). The exact text is the one handed to the
 * engine (the style attribute).
 */
export function withExactColors<T>(fn: () => T): T {
	const saved = exactNested;
	exactNested = true;
	try {
		return fn();
	} finally {
		exactNested = saved;
	}
}

/** A color nested in a relative color or a mix: as written when exactNested keeps it from being rounded to bytes. */
function nestedText(v: Value, serialize: Serialize): string {
	if (!exactNested || v.kind !== 'color' || !v.legacy || v.name || v.none !== 0)
		return serialize(v);
	const alpha = v.alpha >= 1 ? '' : ` / ${component(v.alpha)}`;
	const [a, b, c] = v.channels;
	if (v.space === 'hsl' || v.space === 'hwb')
		return `${v.space}(${component(a)} ${component(b)}% ${component(c)}%${alpha})`;
	if (v.space !== 'srgb') return serialize(v);
	const n = (x: number) => component(x * 255);
	return `rgb(${n(a)} ${n(b)} ${n(c)}${alpha})`;
}

/** A color record as CSSOM serializes a specified value. */
export function serializeColorRecord(v: ColorRecordValue, serialize: Serialize): string {
	switch (v.kind) {
		case 'color':
			return serializeColor(v);
		case 'color-fn':
			return colorFunctionText(v, serialize);
		case 'mix':
			return mixText(v, serialize);
		case 'light-dark':
			return `light-dark(${serialize(v.light)}, ${serialize(v.dark)})`;
		case 'contrast':
			return `contrast-color(${serialize(v.color)})`;
		case 'layers':
			return `color-layers(${[...(v.blend === 'normal' ? [] : [v.blend]), ...v.layers.map(serialize)].join(', ')})`;
	}
}

function colorFunctionText(v: ColorFunctionValue, serialize: Serialize): string {
	const chan = (c: Value) => (c.kind === 'math' ? calcText(c, serialize) : serialize(c));
	const from = v.origin ? `from ${nestedText(v.origin, serialize)} ` : '';
	// An absolute color's alpha of exactly 1 is omitted.
	const opaque = !v.origin && v.alpha?.kind === 'num' && v.alpha.value === 1;
	const alpha = v.alpha && !opaque ? ` / ${chan(v.alpha)}` : '';
	if (v.form === 'alpha') return `alpha(${from.trimEnd()}${alpha})`;
	const chans = v.channels.map((c) => (c ? chan(c) : 'none')).join(' ');
	if (v.form === 'color') return `color(${from}${v.space} ${chans}${alpha})`;
	return `${FUNCTIONS[v.space] ?? v.space}(${from}${chans}${alpha})`;
}

function mixText(v: MixValue, serialize: Serialize): string {
	const n = v.items.length;
	const isMath = (p: Value | null) => p !== null && p.kind === 'math';
	const anyMath = v.items.some((i) => isMath(i.pct));
	const given = v.items
		.filter((i) => i.pct?.kind === 'num')
		.map((i) => (i.pct as { value: number }).value);
	const omitted = v.items.filter((i) => i.pct === null).length;
	const share =
		(100 -
			Math.min(
				given.reduce((s, p) => s + p, 0),
				100,
			)) /
		omitted;
	const effective = v.items.map((i) =>
		i.pct === null ? (anyMath ? null : share) : i.pct.kind === 'num' ? i.pct.value : null,
	);
	const known = effective.every((p) => p !== null);
	const drop =
		known &&
		(effective.every((p) => Math.abs(p! - 100 / n) <= 0.0000005) ||
			effective.every((p) => p === effective[0] && p! > 100 / n));
	const items = v.items.map((i) => {
		const color = nestedText(i.color, serialize);
		if (drop) return color;
		if (i.pct)
			return `${color} ${i.pct.kind === 'math' ? calcText(i.pct, serialize) : serialize(i.pct)}`;
		return anyMath ? color : `${color} ${serializeNumber(share)}%`;
	});
	const method =
		v.space === 'oklab' ? '' : `in ${v.space}${v.hue === 'shorter' ? '' : ` ${v.hue} hue`}, `;
	return `color-mix(${method}${items.join(', ')})`;
}

// ---- Math functions in colors (CSS Values 4 §10.12 and §10.13) ----

type Node =
	| { t: 'num'; value: number; unit: string }
	| { t: 'leaf'; text: string }
	| { t: 'op'; op: string; args: (Node | null)[]; strategy: number };

const ROUNDING = ['nearest', 'up', 'down', 'to-zero'];
const ANGLES: Record<string, number> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

function toNode(v: Value, serialize: Serialize): Node {
	if (v.kind === 'num' && v.constant === undefined) {
		const k = ANGLES[v.unit];
		return k === undefined
			? { t: 'num', value: v.value, unit: v.unit }
			: { t: 'num', value: v.value * k, unit: 'deg' };
	}
	if (v.kind === 'math') {
		return {
			t: 'op',
			op: v.op,
			strategy: v.strategy,
			args: v.args.map((a) => (a === null ? null : toNode(a, serialize))),
		};
	}
	return { t: 'leaf', text: serialize(v) };
}

const isNum = (n: Node | null, unit?: string): n is { t: 'num'; value: number; unit: string } =>
	n !== null && n.t === 'num' && (unit === undefined || n.unit === unit);

// Evaluates a function whose arguments are all plain numbers, angles in degrees.
function fold(op: string, a: number[], argUnits: string[], strategy: number): number | null {
	const rad = (i: number) => (argUnits[i] === 'deg' ? (a[i]! * Math.PI) / 180 : a[i]!);
	const deg = (x: number) => (x * 180) / Math.PI;
	switch (op) {
		case 'min':
			return Math.min(...a);
		case 'max':
			return Math.max(...a);
		case 'abs':
			return Math.abs(a[0]!);
		case 'sign':
			return Math.sign(a[0]!);
		case 'sin':
			return Math.sin(rad(0));
		case 'cos':
			return Math.cos(rad(0));
		case 'tan':
			return Math.tan(rad(0));
		case 'asin':
			return deg(Math.asin(a[0]!));
		case 'acos':
			return deg(Math.acos(a[0]!));
		case 'atan':
			return deg(Math.atan(a[0]!));
		case 'atan2':
			return deg(Math.atan2(a[0]!, a[1]!));
		case 'pow':
			return a[0]! ** a[1]!;
		case 'sqrt':
			return Math.sqrt(a[0]!);
		case 'hypot':
			return Math.hypot(...a);
		case 'log':
			return a.length === 1 ? Math.log(a[0]!) : Math.log(a[0]!) / Math.log(a[1]!);
		case 'exp':
			return Math.exp(a[0]!);
		case 'mod':
			return a[0]! - a[1]! * Math.floor(a[0]! / a[1]!);
		case 'rem':
			return a[0]! - a[1]! * Math.trunc(a[0]! / a[1]!);
		case 'round': {
			const b = a.length > 1 ? a[1]! : 1;
			const q = a[0]! / b;
			const r = [Math.floor(q + 0.5), Math.ceil(q), Math.floor(q), Math.trunc(q)][strategy]!;
			return r * b;
		}
	}
	return null;
}

const ANGLE_RESULT = new Set(['asin', 'acos', 'atan', 'atan2']);
const NUMBER_RESULT = new Set(['sin', 'cos', 'tan', 'sign']);

function simplify(n: Node): Node {
	if (n.t !== 'op') return n;
	const args = n.args.map((a) => (a === null ? null : simplify(a)));
	switch (n.op) {
		case 'calc':
			return args[0]!;
		case 'negate': {
			const a = args[0]!;
			if (isNum(a)) return { ...a, value: -a.value };
			if (a.t === 'op' && a.op === 'negate') return a.args[0]!;
			return { ...n, args };
		}
		case 'invert': {
			const a = args[0]!;
			if (isNum(a, '')) return { ...a, value: 1 / a.value };
			if (a.t === 'op' && a.op === 'invert') return a.args[0]!;
			return { ...n, args };
		}
		case 'sum': {
			const flat: Node[] = [];
			for (const a of args) {
				if (a!.t === 'op' && a!.op === 'sum') flat.push(...(a!.args as Node[]));
				else flat.push(a!);
			}
			const out: Node[] = [];
			for (const a of flat) {
				const same = isNum(a) ? out.find((o) => isNum(o, a.unit)) : undefined;
				if (same && isNum(same) && isNum(a)) same.value += a.value;
				else out.push(isNum(a) ? { ...a } : a);
			}
			return out.length === 1 ? out[0]! : { ...n, args: out };
		}
		case 'product': {
			const flat: Node[] = [];
			for (const a of args) {
				if (a!.t === 'op' && a!.op === 'product') flat.push(...(a!.args as Node[]));
				else flat.push(a!);
			}
			let k = 1;
			const rest: Node[] = [];
			for (const a of flat) {
				if (isNum(a, '')) k *= a.value;
				else rest.push(a);
			}
			const dims = rest.filter((a) => isNum(a));
			if (dims.length === 1 && rest.length === 1) {
				const d = dims[0] as { t: 'num'; value: number; unit: string };
				return { ...d, value: d.value * k };
			}
			const out =
				k === 1 && rest.length > 0 ? rest : [{ t: 'num', value: k, unit: '' } as Node, ...rest];
			return out.length === 1 ? out[0]! : { ...n, args: out };
		}
	}
	if (args.every((a) => a === null || isNum(a, '') || isNum(a, 'deg'))) {
		const present = args.filter((a) => a !== null) as { value: number; unit: string }[];
		const units = present.map((a) => a.unit);
		const same = units.every((u) => u === units[0]);
		if (same || NUMBER_RESULT.has(n.op)) {
			const v = fold(
				n.op,
				present.map((a) => a.value),
				units,
				n.strategy,
			);
			if (v !== null && present.length === args.length) {
				const unit = ANGLE_RESULT.has(n.op)
					? 'deg'
					: NUMBER_RESULT.has(n.op)
						? ''
						: (units[0] ?? '');
				return { t: 'num', value: v, unit };
			}
		}
	}
	return { ...n, args };
}

// Values 4's sort a calculation's children: numbers, percentages, dimensions by unit, then the rest in order.
function rank(n: Node): number {
	if (!isNum(n)) return 3;
	return n.unit === '' ? 0 : n.unit === '%' ? 1 : 2;
}

function sorted(args: Node[]): Node[] {
	return args
		.map((a, i) => ({ a, i }))
		.sort((x, y) => {
			const r = rank(x.a) - rank(y.a);
			if (r !== 0) return r;
			if (rank(x.a) === 2) {
				const ux = (x.a as { unit: string }).unit;
				const uy = (y.a as { unit: string }).unit;
				if (ux !== uy) return ux < uy ? -1 : 1;
			}
			return x.i - y.i;
		})
		.map((x) => x.a);
}

function nodeText(n: Node | null, top: boolean): string {
	if (n === null) return 'none';
	if (n.t === 'num') return `${serializeNumber(n.value)}${n.unit}`;
	if (n.t === 'leaf') return n.text;
	switch (n.op) {
		case 'sum': {
			const args = sorted(n.args as Node[]);
			let out = nodeText(args[0]!, false);
			for (const a of args.slice(1)) {
				if (a.t === 'op' && a.op === 'negate') out += ` - ${nodeText(a.args[0]!, false)}`;
				else if (isNum(a) && a.value < 0) out += ` - ${nodeText({ ...a, value: -a.value }, false)}`;
				else out += ` + ${nodeText(a, false)}`;
			}
			return top ? out : `(${out})`;
		}
		case 'product': {
			const args = sorted(n.args as Node[]);
			let out = nodeText(args[0]!, false);
			for (const a of args.slice(1)) {
				if (a.t === 'op' && a.op === 'invert') out += ` / ${nodeText(a.args[0]!, false)}`;
				else out += ` * ${nodeText(a, false)}`;
			}
			return top ? out : `(${out})`;
		}
		case 'negate':
			return top ? `-1 * ${nodeText(n.args[0]!, false)}` : `(-1 * ${nodeText(n.args[0]!, false)})`;
		case 'invert':
			return top ? `1 / ${nodeText(n.args[0]!, false)}` : `(1 / ${nodeText(n.args[0]!, false)})`;
	}
	const strategy = n.op === 'round' && n.strategy ? `${ROUNDING[n.strategy]}, ` : '';
	return `${n.op}(${strategy}${n.args.map((a) => nodeText(a, true)).join(', ')})`;
}

/** A math function in a color, simplified and serialized as a specified value (always a math function). */
export function calcText(v: Value, serialize: Serialize): string {
	const n = simplify(toNode(v, serialize));
	if (
		n.t === 'op' &&
		n.op !== 'sum' &&
		n.op !== 'product' &&
		n.op !== 'negate' &&
		n.op !== 'invert'
	) {
		return nodeText(n, true);
	}
	return `calc(${nodeText(n, true)})`;
}

// ---- Computed values ----

/** A color the engine resolved: its space index, channels, alpha, and missing bits (16: legacy sRGB). */
export interface ResolvedColor {
	space: number;
	channels: [number, number, number];
	alpha: number;
	none: number;
}

/** What resolving a color depends on beyond its record. */
export interface ColorContext {
	/** The color currentcolor stands for, null when unknown. */
	current: ResolvedColor | null;
	/** The used color scheme: 0 light, 1 dark. */
	scheme: number;
	/** Font sizes in px, for em and rem in math functions. */
	em: number;
	rem: number;
}

/** Engine exports for colors (engine/probe.zena's colors section). */
export interface ColorExports {
	colorCurrent(
		space: number,
		c0: number,
		c1: number,
		c2: number,
		alpha: number,
		none: number,
	): number;
	colorContext(scheme: number, em: number, rem: number): number;
	colorResolve(reg: number, base: number, off: number): number;
	colorOut(i: number): number;
}

/** Whether the value is a color the engine can resolve. */
export function isColorValue(v: Value): boolean {
	switch (v.kind) {
		case 'keyword':
			return v.name === 'currentcolor' || SYSTEM_COLORS.has(v.name);
		case 'color':
		case 'color-fn':
		case 'mix':
		case 'light-dark':
		case 'contrast':
			return true;
		default:
			return false;
	}
}

const SYSTEM_COLORS = new Set(
	(
		'canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext ' +
		'highlight highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext ' +
		'activeborder activecaption appworkspace background buttonhighlight buttonshadow captiontext inactiveborder ' +
		'inactivecaption inactivecaptiontext infobackground infotext menu menutext scrollbar threeddarkshadow ' +
		'threedface threedhighlight threedlightshadow threedshadow window windowframe windowtext'
	).split(' '),
);

/**
 * Resolves a color value to an absolute color, or null when it can't be (a palette keyword, a unit with no
 * context). A value read from a computed style record carries its source; any other is compiled again from its
 * text, as the value of `color`.
 */
export function resolveColor(
	engine: Engine,
	v: Value,
	c: ColorContext,
	serialize: Serialize,
): ResolvedColor | null {
	// Absolute colors and currentcolor need no engine call.
	if (v.kind === 'keyword' && v.name === 'currentcolor') return c.current;
	if (v.kind === 'color') {
		const space = SPACES.indexOf(v.space);
		if ((space !== 1 && space !== 2) || v.none !== 0) {
			return {
				space,
				channels: [...v.channels],
				alpha: v.alpha,
				none: v.none | (v.legacy ? 16 : 0),
			};
		}
		const rgb = legacySrgb(v.space, v.channels);
		const clamp = (n: number) => (v.legacy ? Math.min(1, Math.max(0, n)) : n);
		return {
			space: 0,
			channels: [clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2])],
			alpha: v.alpha,
			none: v.legacy ? 16 : 0,
		};
	}
	// A system color depends on the scheme alone.
	if (v.kind === 'keyword') {
		let memo = systemMemo.get(engine);
		if (!memo) systemMemo.set(engine, (memo = new Map()));
		const key = `${c.scheme} ${v.name}`;
		if (memo.has(key)) return memo.get(key)!;
		const r = resolveRecord(engine, v, c, serialize);
		memo.set(key, r);
		return r;
	}
	return resolveRecord(engine, v, c, serialize);
}

const systemMemo = new WeakMap<Engine, Map<string, ResolvedColor | null>>();

function resolveRecord(
	engine: Engine,
	v: Value,
	c: ColorContext,
	serialize: Serialize,
): ResolvedColor | null {
	const x = engine.x as unknown as ColorExports & Engine['x'];
	let src = 'src' in v ? (v.src as RecordSource | undefined) : undefined;
	if (!src) {
		const off = x.probeValue(engine.input(`color: ${serialize(v)}`));
		if (off < 0) return null;
		src = { reg: R_VAL, base: 0, off };
	}
	const cur = c.current;
	if (cur)
		x.colorCurrent(
			cur.space,
			cur.channels[0],
			cur.channels[1],
			cur.channels[2],
			cur.alpha,
			cur.none,
		);
	else x.colorCurrent(-1, 0, 0, 0, 0, 0);
	x.colorContext(c.scheme, c.em, c.rem);
	if (x.colorResolve(src.reg, src.base, src.off) !== 1) return null;
	return {
		space: x.colorOut(4),
		channels: [x.colorOut(0), x.colorOut(1), x.colorOut(2)],
		alpha: x.colorOut(3),
		none: x.colorOut(5),
	};
}

/** A resolved color as getComputedStyle serializes it. */
export function resolvedColorText(r: ResolvedColor): string {
	if (r.none & 16) return legacyText(r.channels, r.alpha);
	return absoluteText(r.space, r.channels, r.alpha, r.none & 15);
}
