// Slice D's test helpers: the value probes, a decoder from R_VAL records to plain objects, and a serializer from
// those to CSS text close to CSSOM's, for readable assertions.
import { legacySrgb } from '../src/color-legacy.ts';
import { atomText, input, probe, R_VAL } from './probe.ts';
import type { Probe } from './probe.ts';

export interface ValueProbe extends Probe {
	probeNumber(len: number): number;
	probeDeclSupported(len: number): number;
	probePropCount(): number;
	probePropName(p: number): number;
	probePropInherited(p: number): number;
	probeInitial(p: number): number;
}

export function valueProbe(): ValueProbe {
	return probe() as ValueProbe;
}

/** Converts text as CSS number text with the engine's parseNumber. */
export function parseNumber(x: ValueProbe, text: string): number {
	return x.probeNumber(input(x, text));
}

// values-core.zena's UNITS, from index 2.
const UNITS =
	'px cm mm q in pt pc em rem ex rex cap rcap ch rch ic ric lh rlh vw vh vi vb vmin vmax svw svh svi svb svmin svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax cqw cqh cqi cqb cqmin cqmax deg grad rad turn s ms hz khz dpi dpcm dppx x fr'.split(
		' ',
	);
const SPACES = [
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
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer'];
const CONSTS = ['', 'e', 'pi', 'infinity', '-infinity', 'NaN'];
const HUES = ['shorter', 'longer', 'increasing', 'decreasing'];

export type Value =
	| { kind: 'num'; value: number; unit: string; int: boolean; constant?: string }
	| { kind: 'keyword'; name: string; hash?: boolean }
	| { kind: 'wide'; name: string }
	| { kind: 'string' | 'url' | 'unparsed'; text: string }
	| {
			kind: 'color';
			space: string;
			channels: [number, number, number];
			alpha: number;
			none: number;
			legacy: boolean;
			name?: string;
	  }
	| { kind: 'list'; sep: ' ' | ','; items: Value[] }
	| { kind: 'func'; name: string; form: number; args: Value[] }
	| { kind: 'math'; op: string; type: number; strategy: number; args: (Value | null)[] }
	| { kind: 'mix'; space: string; hue: string; items: { color: Value; pct: Value | null }[] }
	| { kind: 'light-dark'; light: Value; dark: Value }
	| {
			kind: 'color-fn';
			space: string;
			form: number;
			origin: Value | null;
			channels: (Value | null)[];
			alpha: Value | null;
	  }
	| { kind: 'contrast'; color: Value }
	| { kind: 'delim'; char: string };

const decoder = new TextDecoder();

/** Decodes the record at byte offset off in R_VAL. */
/** Decodes the value record at off in R_VAL, or in the bytes at `at` (a computed style record's body). */
// oxlint-disable-next-line bombshell-dev/max-params -- (probe, offset) plus an optional place to read from.
export function decode(x: Probe, off: number, at?: { base: number; len: number }): Value {
	const base = at ? at.base : x.region(R_VAL);
	const view = new DataView(x.memory.buffer, base, at ? at.len : x.regionLen(R_VAL));
	const w = (o: number, i: number) => view.getInt32(o + i * 4, true);
	const f = (o: number, b: number) => view.getFloat64(o + b, true);
	const text = (o: number) =>
		decoder.decode(new Uint8Array(x.memory.buffer, base + o + 8, w(o, 1)));
	const kid = (o: number, i: number) => (w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)));
	const go = (o: number): Value => {
		const h = w(o, 0);
		const kind = h & 0xff;
		const sub = (h >> 8) & 0xff;
		const flags = h >>> 16;
		switch (kind) {
			case 1: {
				const unit =
					sub === 0 ? '' : sub === 1 ? '%' : sub === 255 ? atomText(x, w(o, 1)) : UNITS[sub - 2]!;
				const v: Value = { kind: 'num', value: f(o, 8), unit, int: (flags & 1) !== 0 };
				if (flags & 2) v.constant = CONSTS[w(o, 1)]!;
				return v;
			}
			case 2:
				return sub === 1
					? { kind: 'keyword', name: atomText(x, w(o, 1)), hash: true }
					: { kind: 'keyword', name: atomText(x, w(o, 1)) };
			case 3:
				return { kind: 'wide', name: WIDE[sub]! };
			case 4:
				return { kind: 'string', text: text(o) };
			case 5:
				return { kind: 'url', text: text(o) };
			case 6:
				return { kind: 'unparsed', text: text(o) };
			case 7: {
				const v: Value = {
					kind: 'color',
					space: SPACES[sub]!,
					channels: [f(o, 8), f(o, 16), f(o, 24)],
					alpha: f(o, 32),
					none: flags & 15,
					legacy: (flags & 16) !== 0,
				};
				if (flags & 32) v.name = atomText(x, w(o, 1));
				return v;
			}
			case 8:
				return {
					kind: 'list',
					sep: sub === 1 ? ',' : ' ',
					items: Array.from({ length: w(o, 1) }, (_, i) => go(w(o, 2 + i))),
				};
			case 9: {
				const args = go(w(o, 2));
				return {
					kind: 'func',
					name: w(o, 1) < 0 ? '' : atomText(x, w(o, 1)),
					form: sub,
					args: args.kind === 'list' ? args.items : [args],
				};
			}
			case 10:
				return {
					kind: 'math',
					op: OPS[sub]!,
					type: flags & 0xff,
					strategy: flags >> 8,
					args: Array.from({ length: w(o, 1) }, (_, i) =>
						w(o, 2 + i) < 0 ? null : go(w(o, 2 + i)),
					),
				};
			case 11:
				return {
					kind: 'mix',
					space: SPACES[sub]!,
					hue: HUES[flags & 3]!,
					items: Array.from({ length: w(o, 1) >> 1 }, (_, i) => ({
						color: kid(o, i * 2)!,
						pct: kid(o, i * 2 + 1),
					})),
				};
			case 12:
				return { kind: 'light-dark', light: kid(o, 0)!, dark: kid(o, 1)! };
			case 14:
				return {
					kind: 'color-fn',
					space: SPACES[sub]!,
					form: flags,
					origin: kid(o, 0),
					channels: [kid(o, 1), kid(o, 2), kid(o, 3)],
					alpha: kid(o, 4),
				};
			case 15:
				return { kind: 'contrast', color: kid(o, 0)! };
			case 13:
				return { kind: 'delim', char: String.fromCharCode(w(o, 1)) };
		}
		throw new RecordError(kind, o);
	};
	return go(off);
}

/** A probe returned a failure status (engine/region.zena's ST_*, negated). */
export class ProbeError extends Error {
	readonly status: number;
	constructor(probe: string, status: number) {
		super(`${probe} failed with status ${status}`);
		this.name = 'ProbeError';
		this.status = status;
	}
}

/** A record the decoder doesn't know. */
export class RecordError extends Error {
	readonly kind: number;
	readonly offset: number;
	constructor(kind: number, offset: number) {
		super(`unknown record kind ${kind} at ${offset}`);
		this.name = 'RecordError';
		this.kind = kind;
		this.offset = offset;
	}
}

/** Compiles a `property: value` declaration and decodes its value, or returns null when the engine rejects it. */
export function compile(x: Probe, declaration: string): Value | null {
	const r = x.probeValue(input(x, declaration));
	if (r < -1) throw new ProbeError('probeValue', r);
	return r < 0 ? null : decode(x, r);
}

/** Whether a `property: value` declaration would pass @supports. */
export function supports(x: ValueProbe, declaration: string): boolean {
	const r = x.probeDeclSupported(input(x, declaration));
	if (r < 0) throw new ProbeError('probeDeclSupported', r);
	return r === 1;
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

function channel(v: number, none: boolean): string {
	return none ? 'none' : num(v);
}

// The epsilon keeps a channel computed as 127.49999999999999 from rounding down.
const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255 + 1e-9);

function color(v: Extract<Value, { kind: 'color' }>): string {
	const [a, b, c] = v.channels;
	const n = (i: number) => (v.none & (1 << i)) !== 0;
	const alpha = n(3) ? ' / none' : v.alpha === 1 ? '' : ` / ${num(v.alpha)}`;
	if (v.name) return v.name;
	if (v.legacy) {
		const [r, g, bl] = legacySrgb(v.space, v.channels);
		const rgb = `${byte(r)}, ${byte(g)}, ${byte(bl)}`;
		return v.alpha === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${num(v.alpha)})`;
	}
	const pct = v.space === 'hsl' || v.space === 'hwb' ? '%' : '';
	const chans = `${channel(a, n(0))} ${channel(b, n(1))}${n(1) ? '' : pct} ${channel(c, n(2))}${n(2) ? '' : pct}`;
	if (
		v.space === 'hsl' ||
		v.space === 'hwb' ||
		['lab', 'lch', 'oklab', 'oklch'].includes(v.space)
	) {
		return `${v.space}(${chans}${alpha})`;
	}
	return `color(${v.space} ${chans}${alpha})`;
}

const MATH_SYMBOL: Record<string, string> = { sum: ' + ', product: ' * ' };

export function css(v: Value | null): string {
	if (v === null) return '(invalid)';
	switch (v.kind) {
		case 'num':
			if (v.constant) return v.constant;
			return Number.isFinite(v.value) || v.unit === ''
				? `${num(v.value)}${v.unit}`
				: `${num(v.value)} * 1${v.unit}`;
		case 'keyword':
			return v.hash ? `#${v.name}` : v.name;
		case 'wide':
			return v.name;
		case 'string':
			return JSON.stringify(v.text);
		case 'url':
			return `url(${JSON.stringify(v.text)})`;
		case 'unparsed':
			return v.text;
		case 'color':
			return color(v);
		case 'list':
			return v.items.map(css).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(css).join(', ')}${close}`;
		}
		case 'math': {
			const args = v.args.map((a) => (a === null ? 'none' : css(a)));
			if (v.op === 'calc') return `calc(${args[0]})`;
			if (v.op === 'negate') return `(-1 * ${args[0]})`;
			if (v.op === 'invert') return `(1 / ${args[0]})`;
			if (MATH_SYMBOL[v.op]) return `(${args.join(MATH_SYMBOL[v.op])})`;
			const strategy =
				v.op === 'round' && v.strategy
					? `${['nearest', 'up', 'down', 'to-zero'][v.strategy]}, `
					: '';
			return `${v.op}(${strategy}${args.join(', ')})`;
		}
		case 'mix': {
			const method =
				v.space === 'oklab' ? '' : `in ${v.space}${v.hue !== 'shorter' ? ` ${v.hue} hue` : ''}, `;
			// Color 5 §9.1: omitted percentages share what the given ones leave of 100%; none are written when all
			// are 100% / N, or all equal and above it. Math functions are unknown.
			const n = v.items.length;
			const lit = (p: Value | null) => (p?.kind === 'num' ? p.value : null);
			const anyMath = v.items.some((i) => i.pct?.kind === 'math');
			const given = v.items.map((i) => lit(i.pct)).filter((p) => p !== null);
			const omitted = v.items.filter((i) => i.pct === null).length;
			const share =
				(100 -
					Math.min(
						100,
						given.reduce((t, p) => t + p, 0),
					)) /
				omitted;
			const eff = v.items.map((i) => (i.pct === null ? (anyMath ? null : share) : lit(i.pct)));
			const drop =
				eff.every((p) => p !== null) &&
				(eff.every((p) => Math.abs(p! - 100 / n) <= 0.0000005) ||
					eff.every((p) => p === eff[0] && p! > 100 / n));
			const items = v.items.map((i) => {
				if (drop) return css(i.color);
				if (i.pct) return `${css(i.color)} ${css(i.pct)}`;
				return anyMath ? css(i.color) : `${css(i.color)} ${num(share)}%`;
			});
			return `color-mix(${method}${items.join(', ')})`;
		}
		case 'color-fn': {
			const from = v.origin ? `from ${css(v.origin)} ` : '';
			const alpha = v.alpha ? ` / ${css(v.alpha)}` : '';
			if (v.form & 2) return `alpha(${from.trimEnd()}${alpha})`;
			const chans = v.channels.map((c) => (c ? css(c) : 'none')).join(' ');
			if (v.form & 1) return `color(${from}${v.space} ${chans}${alpha})`;
			const name = v.space === 'srgb' ? 'rgb' : v.space;
			return `${name}(${from}${chans}${alpha})`;
		}
		case 'contrast':
			return `contrast-color(${css(v.color)})`;
		case 'light-dark':
			return `light-dark(${css(v.light)}, ${css(v.dark)})`;
		case 'delim':
			return v.char;
	}
}

// ---- WPT case lists ----

export interface WptCase {
	file: string;
	property: string;
	value: string;
	valid: boolean;
	/** The serialization WPT expects, when it gives one. */
	expected?: string;
}

const STR = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60[^\x60$]*\x60)`;
const unquote = (s: string) => {
	const body = s.slice(1, -1);
	return s[0] === '`'
		? body
		: (JSON.parse(`"${body.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`) as string);
};

/**
 * Reads WPT parsing tests (which run through CSSOM) as case lists: direct test_valid_value, test_invalid_value and
 * fuzzy_test_valid_color calls, and `[value, expected]` arrays that a loop passes to one of them. Cases built from
 * template expressions are skipped.
 */
export function mineWpt(file: string, html: string): WptCase[] {
	const out: WptCase[] = [];
	const call = new RegExp(
		String.raw`(test_valid_value|test_invalid_value)\(\s*${STR}\s*,\s*${STR}(?!\s*\+)(?:\s*,\s*${STR})?`,
		'g',
	);
	for (const m of html.matchAll(call)) {
		const c: WptCase = {
			file,
			property: unquote(m[2]!),
			value: unquote(m[3]!),
			valid: m[1] === 'test_valid_value',
		};
		if (m[4]) c.expected = unquote(m[4]);
		out.push(c);
	}
	const fuzzy = new RegExp(String.raw`fuzzy_test_valid_color\(\s*${STR}(?:\s*,\s*${STR})?`, 'g');
	for (const m of html.matchAll(fuzzy)) {
		const c: WptCase = { file, property: 'color', value: unquote(m[1]!), valid: true };
		if (m[2]) c.expected = unquote(m[2]);
		out.push(c);
	}
	const loop =
		/(test_valid_value|test_invalid_value|fuzzy_test_valid_color)\(\s*(?:"([\w-]+)"\s*,\s*)?test\[0\]/.exec(
			html,
		);
	if (loop) {
		const valid = loop[1] !== 'test_invalid_value';
		const property = loop[2] ?? 'color';
		const entry = new RegExp(String.raw`^\s*\[\s*${STR}\s*(?:,\s*${STR}\s*)?\]`, 'gm');
		for (const m of html.matchAll(entry)) {
			const c: WptCase = { file, property, value: unquote(m[1]!), valid };
			if (valid && m[2]) c.expected = unquote(m[2]);
			out.push(c);
		}
	}
	return out;
}
