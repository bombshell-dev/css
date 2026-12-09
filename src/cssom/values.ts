/* oxlint-disable bombshell-dev/max-params -- decodeValue reads a record at (engine, offset, base) as test/values.ts does. */
// Slice D's value records (engine/values.zena) read back as plain values, and serialized as CSSOM serializes
// specified values. The record layout is documented in engine/values.zena, values-color.zena and values-math.zena.
import type { Engine } from './engine.ts';
import { R_VAL } from './engine.ts';
import { serializeIdent, serializeNumber, serializeString, serializeUrl } from './serialize.ts';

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
];
const OPS =
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer'];
const CONSTS = ['', 'e', 'pi', 'infinity', '-infinity', 'NaN'];
const HUES = ['shorter', 'longer', 'increasing', 'decreasing'];
const ROUNDING = ['nearest', 'up', 'down', 'to-zero'];

export type Value =
	| { kind: 'num'; value: number; unit: string; int: boolean; constant?: string }
	| { kind: 'keyword'; name: string; hash?: boolean }
	| { kind: 'wide'; name: string }
	| { kind: 'string' | 'url' | 'unparsed'; text: string }
	| ColorValue
	| { kind: 'list'; sep: ' ' | ','; items: Value[] }
	| { kind: 'func'; name: string; form: number; args: Value[] }
	| { kind: 'math'; op: string; type: number; strategy: number; args: (Value | null)[] }
	| { kind: 'mix'; space: string; hue: string; items: { color: Value; pct: number | null }[] }
	| { kind: 'light-dark'; light: Value; dark: Value }
	| { kind: 'delim'; char: string };

export interface ColorValue {
	kind: 'color';
	space: string;
	channels: [number, number, number];
	alpha: number;
	/** Bit n set when channel n (3 is alpha) is `none`. */
	none: number;
	legacy: boolean;
	name?: string;
}

/** A record the decoder doesn't know: the layout and this decoder disagree. */
export class RecordError extends Error {
	constructor(kind: number, offset: number) {
		super(`css: unknown value record kind ${kind} at ${offset}`);
		this.name = 'RecordError';
	}
}

/**
 * Decodes the value record at byte offset off in R_VAL, or in the bytes at `base` when given (a computed style
 * record's body).
 */
export function decodeValue(engine: Engine, off: number, base?: number): Value {
	const x = engine.x;
	const at = base ?? x.region(R_VAL);
	const view = new DataView(x.memory.buffer);
	const w = (o: number, i: number) => view.getInt32(at + o + i * 4, true);
	const f = (o: number, b: number) => view.getFloat64(at + o + b, true);
	const text = (o: number) => engine.text(at + o + 8, w(o, 1));
	const go = (o: number): Value => {
		const h = w(o, 0);
		const kind = h & 0xff;
		const sub = (h >> 8) & 0xff;
		const flags = h >>> 16;
		switch (kind) {
			case 1: {
				const unit =
					sub === 0 ? '' : sub === 1 ? '%' : sub === 255 ? engine.atom(w(o, 1)) : UNITS[sub - 2]!;
				const v: Value = { kind: 'num', value: f(o, 8), unit, int: (flags & 1) !== 0 };
				if (flags & 2) v.constant = CONSTS[w(o, 1)]!;
				return v;
			}
			case 2:
				return sub === 1
					? { kind: 'keyword', name: engine.atom(w(o, 1)), hash: true }
					: { kind: 'keyword', name: engine.atom(w(o, 1)) };
			case 3:
				return { kind: 'wide', name: WIDE[sub]! };
			case 4:
				return { kind: 'string', text: text(o) };
			case 5:
				return { kind: 'url', text: text(o) };
			case 6:
				return { kind: 'unparsed', text: text(o) };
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
					name: w(o, 1) < 0 ? '' : engine.atom(w(o, 1)),
					form: sub,
					args: args.kind === 'list' && args.sep === ',' ? args.items : [args],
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
					hue: HUES[flags]!,
					items: Array.from({ length: w(o, 1) }, (_, i) => {
						const pct = f(o, 8 + i * 16 + 8);
						return { color: go(w(o, 2 + i * 4)), pct: Number.isNaN(pct) ? null : pct };
					}),
				};
			case 12:
				return { kind: 'light-dark', light: go(w(o, 1)), dark: go(w(o, 2)) };
			case 13:
				return { kind: 'delim', char: String.fromCharCode(w(o, 1)) };
		}
		throw new RecordError(kind, o);
	};
	return go(off);
}

// The epsilon keeps a channel computed as 127.49999999999999 from rounding down.
const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255 + 1e-9);

/** A color as CSS Color 4 serializes it (legacy sRGB forms as rgb()/rgba()). */
export function serializeColor(v: ColorValue, keepName = true): string {
	if (v.name && keepName) return v.name;
	const [a, b, c] = v.channels;
	const none = (i: number) => (v.none & (1 << i)) !== 0;
	const channel = (x: number, i: number) => (none(i) ? 'none' : serializeNumber(x));
	if (v.legacy && v.none === 0) {
		const rgb = `${byte(a)}, ${byte(b)}, ${byte(c)}`;
		return v.alpha >= 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${serializeNumber(v.alpha)})`;
	}
	const alpha = none(3) ? ' / none' : v.alpha >= 1 ? '' : ` / ${serializeNumber(v.alpha)}`;
	if (v.space === 'srgb' && v.legacy) {
		// rgb() with `none`: modern syntax, channels as 0-255.
		const ch = (x: number, i: number) => (none(i) ? 'none' : serializeNumber(x * 255));
		return `rgb(${ch(a, 0)} ${ch(b, 1)} ${ch(c, 2)}${alpha})`;
	}
	if (v.space === 'hsl' || v.space === 'hwb') {
		const pct = (x: number, i: number) => (none(i) ? 'none' : `${serializeNumber(x)}%`);
		return `${v.space}(${channel(a, 0)} ${pct(b, 1)} ${pct(c, 2)}${alpha})`;
	}
	const chans = `${channel(a, 0)} ${channel(b, 1)} ${channel(c, 2)}`;
	if (['lab', 'lch', 'oklab', 'oklch'].includes(v.space)) return `${v.space}(${chans}${alpha})`;
	return `color(${v.space} ${chans}${alpha})`;
}

const MATH_SYMBOL: Record<string, string> = { sum: ' + ', product: ' * ' };

function mathText(v: Extract<Value, { kind: 'math' }>, top: boolean): string {
	const args = v.args.map((a) => (a === null ? 'none' : mathArg(a)));
	switch (v.op) {
		case 'calc': {
			const a = v.args[0]!;
			const inner =
				a.kind === 'math' ? mathText(a, true).replace(/^calc\((.*)\)$/s, '$1') : args[0]!;
			return top ? `calc(${inner})` : `(${inner})`;
		}
		case 'negate':
			return `-1 * ${args[0]}`;
		case 'invert':
			return `1 / ${args[0]}`;
		case 'sum': {
			let out = args[0]!;
			for (let i = 1; i < v.args.length; i++) {
				const a = v.args[i]!;
				if (a.kind === 'math' && a.op === 'negate') out += ` - ${mathArg(a.args[0]!)}`;
				else if (a.kind === 'num' && a.value < 0)
					out += ` - ${serializeValue({ ...a, value: -a.value })}`;
				else out += ` + ${args[i]}`;
			}
			return top ? `calc(${out})` : `(${out})`;
		}
		case 'product': {
			let out = args[0]!;
			for (let i = 1; i < v.args.length; i++) {
				const a = v.args[i]!;
				if (a.kind === 'math' && a.op === 'invert') out += ` / ${mathArg(a.args[0]!)}`;
				else out += `${MATH_SYMBOL.product}${args[i]}`;
			}
			return top ? `calc(${out})` : out;
		}
	}
	const strategy = v.op === 'round' && v.strategy ? `${ROUNDING[v.strategy]}, ` : '';
	return `${v.op}(${strategy}${args.join(', ')})`;
}

function mathArg(v: Value): string {
	return v.kind === 'math' ? mathText(v, false) : serializeValue(v);
}

/** A value as CSSOM serializes a specified value. */
export function serializeValue(v: Value): string {
	switch (v.kind) {
		case 'num':
			return v.constant ?? `${serializeNumber(v.value)}${v.unit}`;
		case 'keyword':
			return v.hash ? `#${serializeIdent(v.name)}` : v.name;
		case 'wide':
			return v.name;
		case 'string':
			return serializeString(v.text);
		case 'url':
			return serializeUrl(v.text);
		case 'unparsed':
			return v.text.trim();
		case 'color':
			return serializeColor(v);
		case 'list':
			return v.items.map(serializeValue).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(serializeValue).join(', ')}${close}`;
		}
		case 'math':
			return mathText(v, true);
		case 'mix': {
			// Color 5: omitted percentages share what the given ones leave of 100%, and percentages that are all
			// equal and sum to 100% are dropped. The default method, in oklab, is dropped.
			const given = v.items.filter((i) => i.pct !== null);
			const rest = Math.max(0, 100 - given.reduce((s, i) => s + i.pct!, 0));
			const share = rest / (v.items.length - given.length);
			let pcts = v.items.map((i) => i.pct ?? (given.length === 0 ? null : share));
			const total = pcts.reduce((s: number, p) => s + (p ?? 0), 0);
			if (
				pcts.every((p) => p === null) ||
				(pcts.every((p) => p === pcts[0]) && Math.abs(total - 100) < 1e-9)
			) {
				pcts = pcts.map(() => null);
			}
			const method =
				v.space === 'oklab' && v.hue === 'shorter'
					? ''
					: `in ${v.space}${v.hue !== 'shorter' ? ` ${v.hue} hue` : ''}, `;
			const items = v.items.map(
				(i, k) =>
					`${serializeValue(i.color)}${pcts[k] === null ? '' : ` ${serializeNumber(pcts[k]!)}%`}`,
			);
			return `color-mix(${method}${items.join(', ')})`;
		}
		case 'light-dark':
			return `light-dark(${serializeValue(v.light)}, ${serializeValue(v.dark)})`;
		case 'delim':
			return v.char;
	}
}
