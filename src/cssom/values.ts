/* oxlint-disable bombshell-dev/max-params -- decodeValue reads a record at (engine, offset, base) as test/values.ts does. */
// Slice D's value records (engine/values.zena) read back as plain values, and serialized as CSSOM serializes
// specified values. The record layout is documented in engine/values.zena, values-color.zena and values-math.zena.
import type { ColorRecordValue } from './color.ts';
import { decodeColorRecord, serializeColorRecord } from './color.ts';
import type { Engine } from './engine.ts';
import { R_CREC, R_VAL } from './engine.ts';
import { serializeIdent, serializeNumber, serializeString, serializeUrl } from './serialize.ts';
import type { PreludePart } from './image.ts';
import { GRADIENT, gradientText } from './image.ts';

export { GRADIENT as GRADIENT_NAME } from './image.ts';

export type { ColorValue } from './color.ts';
export { serializeColor } from './color.ts';

// values-core.zena's UNITS, from index 2.
const UNITS =
	'px cm mm q in pt pc em rem ex rex cap rcap ch rch ic ric lh rlh vw vh vi vb vmin vmax svw svh svi svb svmin svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax cqw cqh cqi cqb cqmin cqmax deg grad rad turn s ms hz khz dpi dpcm dppx x fr'.split(
		' ',
	);
const OPS =
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer'];
const CONSTS = ['', 'e', 'pi', 'infinity', '-infinity', 'NaN'];
const ROUNDING = ['nearest', 'up', 'down', 'to-zero'];

export type Value =
	| { kind: 'num'; value: number; unit: string; int: boolean; constant?: string }
	| { kind: 'keyword'; name: string; hash?: boolean }
	| { kind: 'wide'; name: string }
	| { kind: 'string' | 'url' | 'unparsed'; text: string }
	| ColorRecordValue
	/** flags: LIST_POSITION and LIST_PRELUDE (engine/values-image.zena); 0 is left out. */
	| { kind: 'list'; sep: ' ' | ','; items: Value[]; flags?: number }
	| { kind: 'func'; name: string; form: number; args: Value[] }
	| { kind: 'math'; op: string; type: number; strategy: number; args: (Value | null)[] }
	| { kind: 'delim'; char: string };

/** A record the decoder doesn't know: the layout and this decoder disagree. */
export class RecordError extends Error {
	constructor(kind: number, offset: number) {
		super(`css: unknown value record kind ${kind} at ${offset}`);
		this.name = 'RecordError';
	}
}

/**
 * Decodes the value record at byte offset off in R_VAL, or in the bytes at `base` when given (a computed style
 * record's body in R_CREC, whose colors then carry their source for resolving).
 */
export function decodeValue(engine: Engine, off: number, base?: number): Value {
	const x = engine.x;
	const at = base ?? x.region(R_VAL);
	const body = base === undefined ? -1 : base - x.region(R_CREC);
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
			case 8: {
				const v: Value = {
					kind: 'list',
					sep: sub === 1 ? ',' : ' ',
					items: Array.from({ length: w(o, 1) }, (_, i) => go(w(o, 2 + i))),
				};
				if (flags & (LIST_POSITION | LIST_PRELUDE))
					v.flags = flags & (LIST_POSITION | LIST_PRELUDE);
				return v;
			}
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
			case 13:
				return { kind: 'delim', char: String.fromCharCode(w(o, 1)) };
		}
		const color = decodeColorRecord(engine, kind, o, w, f, go);
		if (color) {
			if (body >= 0) color.src = { reg: R_CREC, base: body, off: o };
			return color;
		}
		throw new RecordError(kind, o);
	};
	return go(off);
}

/** values-image.zena's list flags: a <position>, and a gradient's prelude. */
export const LIST_POSITION = 2;
export const LIST_PRELUDE = 4;

type Serialize = (v: Value) => string;

/** Whether a <position> list is the center: `center center` as specified, `50% 50%` as computed. */
function isCenter(v: Value): boolean {
	return (
		v.kind === 'list' &&
		v.items.length === 2 &&
		v.items.every(
			(i) =>
				(i.kind === 'keyword' && i.name === 'center') ||
				(i.kind === 'num' && i.unit === '%' && i.value === 50),
		)
	);
}

/**
 * Whether a stop's color is sRGB-interpolating (CSS Color 4 §12.1): it computes to a legacy rgb() (a legacy form
 * without missing components), or is currentcolor, transparent or a system color. A resolved computed color is text.
 */
function srgbInterpolating(v: Value): boolean {
	switch (v.kind) {
		case 'color':
			return v.legacy && v.none === 0;
		case 'keyword':
			return true;
		case 'light-dark':
			return srgbInterpolating(v.light) && srgbInterpolating(v.dark);
		case 'unparsed':
			return /^(?:rgba?\(|currentcolor$|transparent$)/.test(v.text.trim());
		default:
			return false;
	}
}

/** A gradient function as CSS Images 4 serializes it (image.ts), its components serialized by ser. */
export function gradientFuncText(v: Extract<Value, { kind: 'func' }>, ser: Serialize): string {
	const first = v.args[0];
	const prelude =
		first?.kind === 'list' && first.flags !== undefined && first.flags & LIST_PRELUDE
			? first
			: null;
	const stops = prelude ? v.args.slice(1) : v.args;
	const parts = prelude?.items.map((p) => {
		const part: PreludePart = { text: ser(p) };
		if (p.kind === 'keyword') part.keyword = p.name;
		if (isCenter(p)) part.center = true;
		return part;
	});
	const srgb = stops.every((s) => {
		const c = s.kind === 'list' ? s.items[0]! : s;
		return c.kind === 'num' || c.kind === 'math' || srgbInterpolating(c);
	});
	return gradientText({ name: v.name, prelude: parts ?? null, stops: stops.map(ser), srgb });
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
		case 'color-fn':
		case 'mix':
		case 'light-dark':
		case 'contrast':
			return serializeColorRecord(v, serializeValue);
		case 'list':
			return v.items.map(serializeValue).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			if (GRADIENT.test(v.name)) return gradientFuncText(v, serializeValue);
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(serializeValue).join(', ')}${close}`;
		}
		case 'math':
			return mathText(v, true);
		case 'delim':
			return v.char;
	}
}
