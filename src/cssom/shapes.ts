// Canonical forms of basic shapes (CSS Shapes 1, CSS Masking 1, Motion Path 1) in clip-path, shape-outside and
// offset-path: defaults left out (`nonzero`, a `closest-side` radius, a zero `round`, the property's default
// geometry-box), the shape before its box, ray() in grammar order, path() data in one normal form, and for a
// computed value rect() and xywh() as inset() (CSS Shapes 1 §3.3). Also the repeat and size shorthands of backgrounds
// and masks, and offset-rotate.
import { serializeNumber } from './serialize.ts';
import type { Value } from './values.ts';
import { serializeValue } from './values.ts';

type Num = Extract<Value, { kind: 'num' }>;
type Func = Extract<Value, { kind: 'func' }>;

const num = (value: number, unit: string): Num => ({ kind: 'num', value, unit, int: false });
const kw = (name: string): Value => ({ kind: 'keyword', name });
const isNum = (v: Value | undefined): v is Num => v?.kind === 'num' && !v.constant;
const isKw = (v: Value | undefined, ...names: string[]): boolean =>
	v?.kind === 'keyword' && (names.length === 0 || names.includes(v.name));
const flat = (v: Value | undefined): Value[] =>
	v === undefined ? [] : v.kind === 'list' && v.sep === ' ' ? v.items : [v];
const spaced = (items: Value[]): Value => ({ kind: 'list', sep: ' ', items });
const isZeroLength = (v: Value | undefined): boolean =>
	isNum(v) && v.value === 0 && v.unit !== '%' && v.unit !== '';

const BOXES = [
	'border-box',
	'padding-box',
	'content-box',
	'margin-box',
	'fill-box',
	'stroke-box',
	'view-box',
];
const SHAPES = new Set(['inset', 'circle', 'ellipse', 'polygon', 'rect', 'xywh', 'path', 'shape', 'ray']);
const RADIUS_KEYWORDS = ['closest-side', 'farthest-side'];

/** The geometry-box a shape is on when none is written: the one a computed value leaves out. */
const DEFAULT_BOX: Record<string, string> = {
	'clip-path': 'border-box',
	'offset-path': 'border-box',
	'shape-outside': 'margin-box',
};

// ---- Length-percentage arithmetic: a percentage and px, for rect() and xywh() as inset() ----

interface LP {
	pct: number;
	px: number;
	/** Whether a percentage term was written, so that it prints even when it sums to 0%. */
	hasPct: boolean;
}

function lengthPercentage(v: Value | undefined): LP | null {
	if (!v) return null;
	if (isNum(v)) {
		if (v.unit === '%') return { pct: v.value, px: 0, hasPct: true };
		return v.unit === 'px' ? { pct: 0, px: v.value, hasPct: false } : null;
	}
	if (v.kind !== 'math') return null;
	if (v.op === 'calc') return lengthPercentage(v.args[0] ?? undefined);
	if (v.op === 'negate') {
		const a = lengthPercentage(v.args[0] ?? undefined);
		return a && { pct: -a.pct, px: -a.px, hasPct: a.hasPct };
	}
	if (v.op === 'sum') {
		const total: LP = { pct: 0, px: 0, hasPct: false };
		for (const a of v.args) {
			const t = lengthPercentage(a ?? undefined);
			if (!t) return null;
			total.pct += t.pct;
			total.px += t.px;
			total.hasPct ||= t.hasPct;
		}
		return total;
	}
	return null;
}

const add = (a: LP, b: LP): LP => ({ pct: a.pct + b.pct, px: a.px + b.px, hasPct: a.hasPct || b.hasPct });
const negate = (a: LP): LP => ({ pct: -a.pct, px: -a.px, hasPct: a.hasPct });
const FULL: LP = { pct: 100, px: 0, hasPct: true };
const round = (n: number): number => Number.parseFloat(n.toPrecision(12));

function lpValue(a: LP): Value {
	const pct = round(a.pct);
	const px = round(a.px);
	if (!a.hasPct) return num(px, 'px');
	if (px === 0) return num(pct, '%');
	const sign = px < 0 ? '-' : '+';
	return {
		kind: 'unparsed',
		text: `calc(${serializeNumber(pct)}% ${sign} ${serializeNumber(Math.abs(px))}px)`,
	};
}

/** A calc() of a percentage and 0px (or the other way) is the one term that isn't zero. */
function dropZeroTerms(v: Value): Value {
	const a = lengthPercentage(v);
	if (!a || v.kind !== 'math') return v;
	if (a.px === 0 && a.hasPct) return num(round(a.pct), '%');
	if (a.pct === 0 && a.px !== 0) return num(round(a.px), 'px');
	return v;
}

/** A <position> with each calc() that sums to one term as that term. */
function simplifyPosition(p: Value): Value {
	return p.kind === 'list' ? { ...p, items: p.items.map(dropZeroTerms) } : p;
}

// ---- Shapes ----

/** `round <radii>` of inset(), rect() and xywh(): left out when every radius is zero. */
function dropZeroRound(items: Value[]): Value[] {
	const at = items.findIndex((i) => isKw(i, 'round'));
	if (at < 0) return items;
	const radii = items.slice(at + 1);
	return radii.every(isZeroLength) ? items.slice(0, at) : items;
}

function toInset(f: Func): Func | null {
	const items = flat(f.args[0]);
	const at = items.findIndex((i) => isKw(i, 'round'));
	const edges = at < 0 ? items : items.slice(0, at);
	const radii = at < 0 ? [] : items.slice(at);
	if (edges.length !== 4) return null;
	const lp = edges.map((e) => (isKw(e, 'auto') ? null : lengthPercentage(e)));
	if (lp.some((x, i) => x === null && !isKw(edges[i], 'auto'))) return null;
	const zero: LP = { pct: 0, px: 0, hasPct: true };
	let top: LP;
	let right: LP;
	let bottom: LP;
	let left: LP;
	if (f.name === 'rect') {
		top = lp[0] ?? zero;
		left = lp[3] ?? zero;
		right = lp[1] ? add(FULL, negate(lp[1])) : zero;
		bottom = lp[2] ? add(FULL, negate(lp[2])) : zero;
	} else {
		const [x, y, w, h] = lp as [LP, LP, LP, LP];
		top = y;
		left = x;
		right = add(FULL, negate(add(x, w)));
		bottom = add(FULL, negate(add(y, h)));
	}
	const out = shortest([top, right, bottom, left].map(lpValue));
	return { kind: 'func', name: 'inset', form: 0, args: [spaced([...out, ...dropZeroRound(radii)])] };
}

/** Four box values as the shortest form that means the same (CSS Values 4's top, right, bottom, left shorthand). */
function shortest(v: Value[]): Value[] {
	const [t, r, b, l] = v.map(serializeValue);
	if (l !== r) return v;
	if (t !== b) return v.slice(0, 3);
	return t !== r ? v.slice(0, 2) : v.slice(0, 1);
}

function clampRadius(v: Value): Value {
	if (isNum(v) && v.value < 0) return num(0, v.unit);
	return v;
}

function circleOrEllipse(f: Func, computed: boolean): Func {
	const items = flat(f.args[0]);
	const at = items.findIndex((i) => isKw(i, 'at'));
	let radii = at < 0 ? items : items.slice(0, at);
	const position = at < 0 ? [] : items.slice(at);
	if (computed) radii = radii.map(clampRadius);
	if (radii.every((r) => isKw(r, 'closest-side'))) radii = [];
	const out = [...radii, ...position.map((p) => (computed ? simplifyPosition(p) : p))];
	return { ...f, args: out.length ? [spaced(out)] : [] };
}

function polygon(f: Func): Func {
	const [first, ...rest] = f.args;
	const head = flat(first);
	// The first argument holds the fill rule and `round <length>` unless it is the first point.
	if (!isKw(head[0], 'nonzero', 'evenodd', 'round')) return f;
	const kept: Value[] = [];
	for (let i = 0; i < head.length; i++) {
		const h = head[i]!;
		if (isKw(h, 'nonzero')) continue;
		if (isKw(h, 'round')) {
			if (!isZeroLength(head[i + 1])) kept.push(h, head[i + 1]!);
			i++;
			continue;
		}
		kept.push(h);
	}
	return { ...f, args: kept.length ? [spaced(kept), ...rest] : rest };
}

// SVG path data (SVG 2 §9.3): a command letter then numbers; the arc's flags are one digit each.
const COUNTS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const PATH_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

interface Segment {
	letter: string;
	sets: number[][];
}

/** Path data as its segments, or null when it isn't valid path data. */
function parsePath(data: string): Segment[] | null {
	const out: Segment[] = [];
	let i = 0;
	const skip = () => {
		while (i < data.length && /[\s,]/.test(data[i]!)) i++;
	};
	skip();
	if (i >= data.length) return null;
	while (i < data.length) {
		const letter = data[i]!;
		const count = COUNTS[letter.toLowerCase()];
		if (count === undefined) return null;
		if (out.length === 0 && letter.toLowerCase() !== 'm') return null;
		i++;
		const seg: Segment = { letter, sets: [] };
		out.push(seg);
		skip();
		if (count === 0) continue;
		// One or more argument sets; a set repeats the command.
		while (i < data.length && !/[a-zA-Z]/.test(data[i]!)) {
			const set: number[] = [];
			for (let k = 0; k < count; k++) {
				skip();
				if (letter.toLowerCase() === 'a' && (k === 3 || k === 4)) {
					if (data[i] !== '0' && data[i] !== '1') return null;
					set.push(Number(data[i]));
					i++;
					continue;
				}
				const m = PATH_NUMBER.exec(data.slice(i));
				if (!m) return null;
				set.push(Number.parseFloat(m[0]));
				i += m[0].length;
			}
			seg.sets.push(set);
			skip();
		}
		if (seg.sets.length === 0) return null;
	}
	return out;
}

/** The segments with every command absolute (SVG 2 §9.3.4): each relative one from the current point. */
function absolute(segments: Segment[]): Segment[] {
	let [x, y, startX, startY] = [0, 0, 0, 0];
	return segments.map(({ letter, sets }) => {
		const rel = letter === letter.toLowerCase();
		const upper = letter.toUpperCase();
		if (upper === 'Z') {
			[x, y] = [startX, startY];
			return { letter: 'Z', sets };
		}
		const out = sets.map((set) => {
			const s = set.slice();
			const dx = rel ? x : 0;
			const dy = rel ? y : 0;
			switch (upper) {
				case 'H':
					s[0]! += dx;
					x = s[0]!;
					break;
				case 'V':
					s[0]! += dy;
					y = s[0]!;
					break;
				case 'A':
					s[5]! += dx;
					s[6]! += dy;
					[x, y] = [s[5]!, s[6]!];
					break;
				default:
					for (let k = 0; k < s.length; k += 2) {
						s[k]! += dx;
						s[k + 1]! += dy;
					}
					[x, y] = [s[s.length - 2]!, s[s.length - 1]!];
					if (upper === 'M') [startX, startY] = [x, y];
			}
			return s;
		});
		return { letter: upper, sets: out };
	});
}

function pathText(segments: Segment[]): string {
	const out: string[] = [];
	for (const { letter, sets } of segments) {
		out.push(letter === 'z' ? 'Z' : letter);
		for (const set of sets) out.push(...set.map((n) => serializeNumber(round(n))));
	}
	return out.join(' ');
}

/** Path data in one normal form (absolute commands when asked), or null when it isn't valid path data. */
export function normalizePath(data: string, toAbsolute = false): string | null {
	const segments = parsePath(data);
	if (!segments) return null;
	return pathText(toAbsolute ? absolute(segments) : segments);
}

function pathFunction(f: Func, computed: boolean): Func {
	const args = f.args.filter((a) => !isKw(a, 'nonzero'));
	const last = args[args.length - 1];
	if (last?.kind !== 'string') return { ...f, args };
	const text = normalizePath(last.text, computed);
	return { ...f, args: [...args.slice(0, -1), { kind: 'string', text: text ?? last.text }] };
}


/** shape(): `nonzero` is the default fill rule; an arc's `ccw`, `small` and `rotate 0deg` are its defaults. */
function shapeFunction(f: Func): Func {
	const args = f.args.map((a, i) => {
		if (i === 0) return spaced(flat(a).filter((x) => !isKw(x, 'nonzero')));
		const items = flat(a);
		if (!isKw(items[0], 'arc')) return a;
		const out: Value[] = [];
		for (let k = 0; k < items.length; k++) {
			const it = items[k]!;
			if (isKw(it, 'ccw', 'small')) continue;
			if (isKw(it, 'rotate') && isNum(items[k + 1]) && (items[k + 1] as Num).value === 0) {
				k++;
				continue;
			}
			out.push(it);
		}
		return spaced(out);
	});
	return { ...f, args };
}

const RAY_SIZES = ['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner', 'sides'];

/** ray(): the angle, the size unless closest-side, `contain`, then `at <position>`. */
function ray(f: Func, computed: boolean): Func {
	const items = flat(f.args[0]);
	const at = items.findIndex((i) => isKw(i, 'at'));
	const pos = at < 0 ? [] : [items[at]!, items[at + 1]!];
	const rest = items.filter((_, i) => at < 0 || (i !== at && i !== at + 1));
	const angle = rest.find((i) => isKw(i) === false);
	const size = rest.find((i) => isKw(i, ...RAY_SIZES));
	const contain = rest.find((i) => isKw(i, 'contain'));
	const out: Value[] = [];
	if (angle) out.push(angle);
	if (size && !isKw(size, 'closest-side')) out.push(size);
	if (contain) out.push(contain);
	out.push(...pos.map((p) => (computed && p ? simplifyPosition(p) : p)));
	return { ...f, args: [spaced(out)] };
}

function shapeCanonical(f: Func, computed: boolean): Value {
	switch (f.name) {
		case 'circle':
		case 'ellipse':
			return circleOrEllipse(f, computed);
		case 'polygon':
			return polygon(f);
		case 'path':
			return pathFunction(f, computed);
		case 'shape':
			return shapeFunction(f);
		case 'ray':
			return ray(f, computed);
		case 'inset': {
			const items = dropZeroRound(flat(f.args[0]));
			return { ...f, args: [spaced(items)] };
		}
		case 'rect':
		case 'xywh': {
			if (computed) return toInset(f) ?? f;
			return { ...f, args: [spaced(dropZeroRound(flat(f.args[0])))] };
		}
	}
	return f;
}

/** clip-path, shape-outside or offset-path in its canonical form. */
export function shapeValue(name: string, v: Value, computed: boolean): Value {
	const items = flat(v);
	const shape = items.find((i): i is Func => i.kind === 'func' && SHAPES.has(i.name));
	if (!shape) return v;
	const box = items.find((i) => isKw(i, ...BOXES));
	const out: Value[] = [shapeCanonical(shape, computed)];
	if (box && !isKw(box, DEFAULT_BOX[name] ?? '')) out.push(box);
	return out.length === 1 ? out[0]! : spaced(out);
}

/** Whether a path() in the value has data that isn't valid path data. */
export function hasInvalidPath(v: Value): boolean {
	return flat(v).some((i) => {
		if (i.kind !== 'func' || i.name !== 'path') return false;
		const last = i.args[i.args.length - 1];
		return last?.kind === 'string' && normalizePath(last.text) === null;
	});
}

// ---- Backgrounds and masks ----

const layers = (v: Value, one: (layer: Value) => Value): Value =>
	v.kind === 'list' && v.sep === ',' ? { ...v, items: v.items.map(one) } : one(v);

/** background-repeat and mask-repeat: `repeat repeat` is `repeat`, `repeat no-repeat` is `repeat-x`. */
export function repeatStyle(v: Value): Value {
	return layers(v, (layer) => {
		const [a, b] = flat(layer);
		if (layer.kind !== 'list' || !isKw(a) || !isKw(b)) return layer;
		const x = (a as { name: string }).name;
		const y = (b as { name: string }).name;
		if (x === y) return a!;
		if (x === 'repeat' && y === 'no-repeat') return kw('repeat-x');
		if (x === 'no-repeat' && y === 'repeat') return kw('repeat-y');
		return layer;
	});
}

/** background-size and mask-size: a lone length-percentage has `auto` for its height; `auto auto` is `auto`. */
export function bgSize(v: Value): Value {
	return layers(v, (layer) => {
		const items = flat(layer);
		if (items.length === 1 && (isNum(layer) || layer.kind === 'math')) return spaced([layer, kw('auto')]);
		if (items.length === 2 && isKw(items[0], 'auto') && isKw(items[1], 'auto')) return items[0]!;
		return layer;
	});
}

/** shape-image-threshold: a percentage as the number it is. */
export function threshold(v: Value): Value {
	return isNum(v) && v.unit === '%' ? num(round(v.value / 100), '') : v;
}

/**
 * offset-rotate: `auto` or `reverse` then the angle, a zero angle left out; computed, `reverse` is `auto` and half a
 * turn more.
 */
export function offsetRotate(v: Value, computed: boolean): Value {
	const items = flat(v);
	const word = items.find((i) => isKw(i, 'auto', 'reverse'));
	const angle = items.find((i) => !isKw(i));
	if (!word) return v;
	const zero = isNum(angle) && angle.value === 0;
	if (computed) {
		const a = isNum(angle) ? angle.value : 0;
		const total = (word as { name: string }).name === 'reverse' ? a + 180 : a;
		return spaced([kw('auto'), num(total, 'deg')]);
	}
	return angle && !zero ? spaced([word, angle]) : word;
}

/** clip's rect(): its four edges are arguments, as the comma form has them, whichever form was written. */
export function clipValue(v: Value): Value {
	if (v.kind !== 'func' || v.name !== 'rect') return v;
	return v.args.length === 1 ? { ...v, args: flat(v.args[0]) } : v;
}
