// Value records (engine/values.zena, engine/values-core.zena) as JavaScript values, and back to CSS text. A record is
// read in place from a DataView; offsets are relative to the view's start (R_VAL, or a computed style record's body).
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
	| 'xyz-d65';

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
	/** A color. A `null` channel or alpha is `none`. `legacy` marks the comma syntax; `name` a named color. */
	| {
			type: 'color';
			space: ColorSpace;
			channels: [number | null, number | null, number | null];
			alpha: number | null;
			legacy: boolean;
			name?: string;
	  }
	| { type: 'list'; separator: ' ' | ','; items: CssValue[] }
	/** A function, or a simple block when `name` is `''`. */
	| { type: 'function'; name: string; open: '(' | '[' | '{'; args: CssValue[] }
	/** A math function's tree (`calc`, `min`, `round`, ...). A `null` argument is `none`. */
	| { type: 'math'; op: string; args: (CssValue | null)[]; rounding?: string }
	| {
			type: 'color-mix';
			space: ColorSpace;
			hue: string;
			items: { color: CssValue; percentage: number | null }[];
	  }
	| { type: 'light-dark'; light: CssValue; dark: CssValue }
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
];
const OPS =
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer'];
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
			case 8:
				return {
					type: 'list',
					separator: sub === 1 ? ',' : ' ',
					items: Array.from({ length: w(o, 1) }, (_, i) => go(w(o, 2 + i))),
				};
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
				const v: CssValue = {
					type: 'math',
					op: OPS[sub]!,
					args: Array.from({ length: w(o, 1) }, (_, i) =>
						w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)),
					),
				};
				if (v.op === 'round') v.rounding = ROUNDING[flags >> 8] ?? 'nearest';
				return v;
			}
			case 11:
				return {
					type: 'color-mix',
					space: SPACES[sub]!,
					hue: HUES[flags]!,
					items: Array.from({ length: w(o, 1) }, (_, i) => {
						const pct = f(o, 8 + i * 16 + 8);
						return { color: go(w(o, 2 + i * 4)), percentage: Number.isNaN(pct) ? null : pct };
					}),
				};
			case 12:
				return { type: 'light-dark', light: go(w(o, 1)), dark: go(w(o, 2)) };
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
		const rgb = `${byte(a ?? 0)}, ${byte(b ?? 0)}, ${byte(c ?? 0)}`;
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
	// Color 5's serialization: omitted percentages share what the given ones leave of 100%, and percentages that are
	// all equal and sum to 100% are dropped. The default method, in oklab, is dropped.
	const given = v.items.filter((i) => i.percentage !== null);
	const rest = Math.max(0, 100 - given.reduce((s, i) => s + i.percentage!, 0));
	const share = rest / (v.items.length - given.length);
	let pcts = v.items.map((i) => i.percentage ?? (given.length === 0 ? null : share));
	const total = pcts.reduce((s: number, p) => s + (p ?? 0), 0);
	if (
		pcts.every((p) => p === null) ||
		(pcts.every((p) => p === pcts[0]) && Math.abs(total - 100) < 1e-9)
	) {
		pcts = pcts.map(() => null);
	}
	let method = `in ${v.space}${v.hue === 'shorter' ? '' : ` ${v.hue} hue`}, `;
	if (v.space === 'oklab' && v.hue === 'shorter') method = '';
	const items = v.items.map(
		(i, k) => `${serializeValue(i.color)}${pcts[k] === null ? '' : ` ${num(pcts[k]!)}%`}`,
	);
	return `color-mix(${method}${items.join(', ')})`;
}

type MathValue = Extract<CssValue, { type: 'math' }>;

/** CSS Values 4 §10.13's serialization of a math function; `top` is false for a nested calculation. */
function math(v: MathValue, top = true): string {
	const arg = (a: CssValue | null) =>
		a === null ? 'none' : a.type === 'math' ? math(a, false) : serializeValue(a);
	switch (v.op) {
		case 'calc': {
			const a = v.args[0]!;
			const inner = a.type === 'math' ? math(a).replace(/^calc\((.*)\)$/s, '$1') : arg(a);
			return top ? `calc(${inner})` : `(${inner})`;
		}
		case 'negate':
			return `-1 * ${arg(v.args[0]!)}`;
		case 'invert':
			return `1 / ${arg(v.args[0]!)}`;
		case 'sum': {
			let out = arg(v.args[0]!);
			for (const a of v.args.slice(1)) {
				if (a?.type === 'math' && a.op === 'negate') out += ` - ${arg(a.args[0]!)}`;
				else if (a?.type === 'number' && a.value < 0)
					out += ` - ${serializeValue({ ...a, value: -a.value })}`;
				else out += ` + ${arg(a)}`;
			}
			return top ? `calc(${out})` : `(${out})`;
		}
		case 'product': {
			let out = arg(v.args[0]!);
			for (const a of v.args.slice(1)) {
				if (a?.type === 'math' && a.op === 'invert') out += ` / ${arg(a.args[0]!)}`;
				else out += ` * ${arg(a)}`;
			}
			return top ? `calc(${out})` : out;
		}
	}
	const rounding = v.rounding && v.rounding !== 'nearest' ? `${v.rounding}, ` : '';
	return `${v.op}(${rounding}${v.args.map(arg).join(', ')})`;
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
			const close = { '(': ')', '[': ']', '{': '}' }[v.open];
			return `${v.name}${v.open}${v.args.map(serializeValue).join(', ')}${close}`;
		}
		case 'math':
			return math(v);
		case 'color-mix':
			return mix(v);
		case 'light-dark':
			return `light-dark(${serializeValue(v.light)}, ${serializeValue(v.dark)})`;
		case 'delim':
			return v.value;
	}
}
