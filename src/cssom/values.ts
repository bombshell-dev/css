/* oxlint-disable bombshell-dev/max-params -- decodeValue reads a record at (engine, offset, base) as test/values.ts does. */
// Slice D's value records (engine/values.zena) read back as plain values, and serialized as CSSOM serializes
// specified values. The record layout is documented in engine/values.zena, values-color.zena and values-math.zena.
import type { ColorRecordValue } from './color.ts';
import { decodeColorRecord, serializeColorRecord } from './color.ts';
import type { Engine } from './engine.ts';
import { R_CREC, R_VAL } from './engine.ts';
import { serializeIdent, serializeNumber, serializeString, serializeUrl } from './serialize.ts';
import { paletteMixText } from './text-values.ts';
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
	'calc sum negate product invert min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp progress calc-mix random sibling-index sibling-count calc-size size random-key'.split(
		' ',
	);
const WIDE = ['initial', 'inherit', 'unset', 'revert', 'revert-layer', 'revert-rule'];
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
	/** A random() key: its dashed ident, element-scoped, its ua ident (generated ones written out), or `fixed`. */
	| {
			kind: 'random-key';
			dashed: string | null;
			element: boolean;
			ua: string | null;
			fixed: Value | null;
	  }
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
	// engine/values-math.zena's random key: RK_ELEMENT 1, RK_FIXED 2, RK_GEN 4 (the ua ident is generated from a
	// property name and an index); children dashed, ua, index, fixed.
	const randomKey = (o: number, flags: number): Value => {
		const part = (i: number) => (w(o, 2 + i) < 0 ? null : w(w(o, 2 + i), 1));
		const ua = part(1);
		const index = w(o, 4) < 0 ? 0 : f(w(o, 4), 8);
		let uaText: string | null = ua === null ? null : engine.atom(ua);
		if (flags & 4) uaText = `ua-${uaText ?? ''}${index > 0 ? `-${index}` : ''}`;
		const dashed = part(0);
		return {
			kind: 'random-key',
			dashed: dashed === null ? null : engine.atom(dashed),
			element: (flags & 1) !== 0,
			ua: uaText,
			fixed: flags & 2 ? go(w(o, 5)) : null,
		};
	};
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
				if (sub === 32) return randomKey(o, flags);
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

// CSS Values 4 §10.13: serializing a calculation tree. A sum or product is parenthesized, and a function argument or
// a calc()'s calculation drops those outer parentheses again.
const strip = (s: string) => (s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s);

type MathValue = Extract<Value, { kind: 'math' }>;
type NumValue = Extract<Value, { kind: 'num' }>;

/** A numeric leaf: an infinite or NaN value as `infinity * 1px`. */
function leafText(v: NumValue): string {
	if (Number.isFinite(v.value) || v.unit === '') return `${serializeNumber(v.value)}${v.unit}`;
	return `${serializeNumber(v.value)} * 1${v.unit}`;
}

/** §10.13's sort: the number, the percentage, dimensions by unit, then everything else in order. */
function sortTerms(nodes: Value[]): Value[] {
	const nums = nodes.filter((v): v is NumValue => v.kind === 'num');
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
		...nodes.filter((v) => v.kind !== 'num'),
	];
}

function treeText(v: Value): string {
	if (v.kind === 'num') return leafText(v);
	if (v.kind !== 'math') return serializeValue(v);
	const kids = v.args as Value[];
	switch (v.op) {
		case 'negate':
			return `(-1 * ${treeText(kids[0]!)})`;
		case 'invert':
			return `(1 / ${treeText(kids[0]!)})`;
		case 'sum': {
			const [first, ...rest] = sortTerms(kids);
			let out = treeText(first!);
			for (const a of rest) {
				if (a.kind === 'math' && a.op === 'negate') out += ` - ${treeText(a.args[0]!)}`;
				else if (a.kind === 'num' && a.value < 0)
					out += ` - ${leafText({ ...a, value: -a.value })}`;
				else out += ` + ${treeText(a)}`;
			}
			return `(${out})`;
		}
		case 'product': {
			const [first, ...rest] = sortTerms(kids);
			let out = treeText(first!);
			for (const a of rest) {
				if (a.kind === 'math' && a.op === 'invert') out += ` / ${treeText(a.args[0]!)}`;
				else out += ` * ${treeText(a)}`;
			}
			return `(${out})`;
		}
		case 'size':
			return 'size';
	}
	return mathText(v);
}

function argText(a: Value | null): string {
	return a === null ? 'none' : strip(treeText(a));
}

/** A random() key (CSS Values 5 §9.4), as engine/values-math.zena records it. */
function randomKeyText(k: Value): string {
	if (k.kind !== 'random-key') return serializeValue(k);
	if (k.fixed) return `fixed ${serializeValue(k.fixed)}`;
	return [k.dashed, k.element ? 'element-scoped' : null, k.ua].filter((p) => p !== null).join(' ');
}

/** A math function: calc() around its calculation, or the function the tree's root is. */
function mathText(v: MathValue): string {
	const args = v.args;
	switch (v.op) {
		case 'calc':
			return `calc(${argText(args[0]!)})`;
		case 'sibling-index':
		case 'sibling-count':
			return `${v.op}()`;
		case 'round': {
			const strategy = v.strategy ? `${ROUNDING[v.strategy]}, ` : '';
			return `round(${strategy}${args.map(argText).join(', ')})`;
		}
		case 'progress':
			return `progress(${v.strategy & 1 ? 'no-clamp ' : ''}${args.map(argText).join(', ')})`;
		case 'calc-mix': {
			const items: string[] = [];
			for (let i = 0; i < args.length; i += 2) {
				const w = args[i + 1];
				items.push(w ? `${argText(args[i]!)} ${serializeValue(w)}` : argText(args[i]!));
			}
			return `calc-mix(${items.join(', ')})`;
		}
		case 'random': {
			const key = randomKeyText(args[0]!);
			return `random(${[key, ...args.slice(1).map(argText)].filter((t) => t !== '').join(', ')})`;
		}
		case 'calc-size': {
			const basis = args[0]!;
			const b =
				basis.kind === 'math' && basis.op === 'calc-size' ? mathText(basis) : argText(basis);
			return `calc-size(${b}, ${argText(args[1]!)})`;
		}
	}
	return `${v.op}(${args.map(argText).join(', ')})`;
}

/** A value as CSSOM serializes a specified value. */
export function serializeValue(v: Value): string {
	switch (v.kind) {
		case 'num':
			return v.constant ?? `${serializeNumber(v.value)}${v.unit}`;
		case 'keyword':
			return v.hash ? `#${serializeIdent(v.name)}` : serializeIdent(v.name);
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
		case 'layers':
			return serializeColorRecord(v, serializeValue);
		case 'list':
			return v.items.map(serializeValue).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			if (GRADIENT.test(v.name)) return gradientFuncText(v, serializeValue);
			if (v.name === 'palette-mix') return paletteMixText(v.args, serializeValue);
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(serializeValue).join(', ')}${close}`;
		}
		case 'math':
			return mathText(v);
		case 'random-key':
			return randomKeyText(v);
		case 'delim':
			return v.char;
	}
}
