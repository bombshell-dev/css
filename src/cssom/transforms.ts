// Canonical forms of the transform properties (CSS Transforms 1 and 2): what CSSOM serializes for a specified or
// computed `transform`, `rotate`, `scale`, `translate`, `transform-origin` and `-webkit-perspective`, from the values
// the engine records (engine/values-grammar.zena keeps them as written), and the resolved values that only need the
// element's own width and height: origins in px and a transform list as one matrix (CSS Transforms 1 §3.2).
import { filterValue } from './effects.ts';
import { bgSize, clipValue, offsetRotate, repeatStyle, shapeValue, threshold } from './shapes.ts';
import { serializeIdent } from './serialize.ts';
import type { Value } from './values.ts';

type Num = Extract<Value, { kind: 'num' }>;
type Func = Extract<Value, { kind: 'func' }>;

const num = (value: number, unit: string): Num => ({ kind: 'num', value, unit, int: false });
const itemsOf = (v: Value): Value[] => (v.kind === 'list' && v.sep === ' ' ? v.items : [v]);
const space = (items: Value[]): Value =>
	items.length === 1 ? items[0]! : { kind: 'list', sep: ' ', items };
const isNum = (v: Value | undefined, unit?: string): v is Num =>
	v?.kind === 'num' && !v.constant && (unit === undefined || v.unit === unit);
const isKeyword = (v: Value | undefined, ...names: string[]): boolean =>
	v?.kind === 'keyword' && names.includes(v.name);
const ANGLE = /^(deg|grad|rad|turn)$/;
/** A length: a dimension, not a bare number or a percentage. */
const isLength = (v: Value | undefined): v is Num =>
	isNum(v) && v.unit !== '' && v.unit !== '%' && !ANGLE.test(v.unit);
const round = (n: number): number => Number.parseFloat(n.toPrecision(12));

/** An angle with a unit: CSS Values 4 serializes a zero angle with its unit. */
const angle = (v: Value): Value => (isNum(v, '') && v.value === 0 ? num(0, 'deg') : v);
/** A percentage as the number it stands for. */
const factor = (v: Value): Value => (isNum(v, '%') ? num(round(v.value / 100), '') : v);

/** Function names as CSS Transforms serializes them: translateX() and the like keep their capital. */
const FUNCTION_NAMES: Record<string, string> = {
	translatex: 'translateX',
	translatey: 'translateY',
	translatez: 'translateZ',
};

function transformFunction(f: Func): Func {
	const name = FUNCTION_NAMES[f.name] ?? f.name;
	let args = f.args;
	switch (f.name) {
		case 'rotate':
		case 'rotatex':
		case 'rotatey':
		case 'rotatez':
		case 'skewx':
		case 'skewy':
			args = args.map(angle);
			break;
		case 'skew':
			args = args.map(angle);
			// skew(ax, 0) is skew(ax): the omitted second angle is zero.
			if (args.length === 2 && isNum(args[1], 'deg') && args[1].value === 0) args = [args[0]!];
			break;
		case 'rotate3d':
			args = args.map((a, i) => (i === 3 ? angle(a) : a));
			break;
		case 'scale':
		case 'scalex':
		case 'scaley':
		case 'scalez':
		case 'scale3d':
			args = args.map(factor);
			break;
		case 'perspective':
			args = args.map((a) => (isNum(a, '') && a.value !== 0 ? num(a.value, 'px') : a));
			break;
	}
	return { ...f, name, args };
}

function transformList(v: Value): Value {
	if (v.kind === 'func') return transformFunction(v);
	if (v.kind === 'list') return { ...v, items: v.items.map(transformList) };
	return v;
}

/** rotate: `[ x | y | z | <number>{3} ]? && <angle>` as the axis then the angle, the z axis left out. */
function rotate(v: Value): Value {
	const items = itemsOf(v);
	const i = items.findIndex((x) => isNum(x) && ANGLE.test(x.unit));
	if (i < 0) return isNum(items[0], '') && items.length === 1 ? angle(v) : v;
	const a = items[i] as Num;
	const rest = items.filter((_, j) => j !== i);
	if (rest.length === 0) return a;
	if (rest.length === 1 && rest[0]!.kind === 'keyword') {
		const axis = rest[0]!.name;
		return axis === 'z' ? a : space([rest[0]!, a]);
	}
	if (rest.length === 3 && rest.every((x) => isNum(x, ''))) {
		const [x, y, z] = rest.map((n) => (n as Num).value) as [number, number, number];
		const nonzero = [x, y, z].filter((n) => n !== 0).length;
		if (nonzero === 1) {
			const axis = x ? 'x' : y ? 'y' : 'z';
			const sign = x + y + z < 0 ? -1 : 1;
			const turned = sign < 0 ? num(-a.value, a.unit) : a;
			return axis === 'z' ? turned : space([{ kind: 'keyword', name: axis }, turned]);
		}
		return space([...rest, a]);
	}
	return v;
}

/** scale: numbers, a percentage as the number it is; a third 1 and a second equal to the first are left out. */
function scale(v: Value): Value {
	const items = itemsOf(v).map(factor);
	if (items.length === 3 && isNum(items[2], '') && items[2].value === 1) items.pop();
	if (
		items.length === 2 &&
		isNum(items[0], '') &&
		isNum(items[1], '') &&
		items[0].value === items[1].value
	)
		items.pop();
	return space(items);
}

/** translate: a zero y after nothing but x, and a zero z, are left out; a bare 0 is 0px. */
function translate(v: Value): Value {
	const items = itemsOf(v).map((x) => (isNum(x, '') && x.value === 0 ? num(0, 'px') : x));
	const zero = (x: Value | undefined) => isLength(x) && x.value === 0;
	if (items.length === 3 && zero(items[2])) items.pop();
	if (items.length === 2 && zero(items[1])) items.pop();
	return space(items);
}

/** transform-origin: horizontal then vertical (a lone vertical keyword or offset fills the other axis with center). */
function origin(v: Value): Value {
	const items = itemsOf(v);
	if (items.length === 1) {
		const only = items[0]!;
		const center: Value = { kind: 'keyword', name: 'center' };
		return space(isKeyword(only, 'top', 'bottom') ? [center, only] : [only, center]);
	}
	const [a, b, ...rest] = items as [Value, Value, ...Value[]];
	if (isKeyword(a, 'top', 'bottom') || isKeyword(b, 'left', 'right')) return space([b, a, ...rest]);
	return v;
}

/** The canonical form of a specified or computed value of property `name`. */
function canonical(v: Value, on: { name: string; computed: boolean }): Value {
	const { computed } = on;
	switch (on.name) {
		case 'clip-path':
		case 'shape-outside':
		case 'offset-path':
			return shapeValue(v, on);
		case 'background-repeat':
		case 'mask-repeat':
			return repeatStyle(v);
		case 'background-size':
		case 'mask-size':
			return bgSize(v);
		case 'shape-image-threshold':
			return threshold(v);
		case 'clip':
			return clipValue(v);
		case 'offset-rotate':
			return offsetRotate(v, computed);
		case 'filter':
		case 'backdrop-filter':
			return filterValue(v, computed);
		case 'transform':
		case '-webkit-transform':
			return transformList(v);
		case 'rotate':
			return rotate(v);
		case 'scale':
			return scale(v);
		case 'translate':
			return translate(v);
		case 'transform-origin':
		case '-webkit-transform-origin':
			return origin(v);
		case 'animation-name':
			return animationName(v);
		case 'animation-range-start':
			return rangeOffset(v, 0);
		case 'animation-range-end':
			return rangeOffset(v, 100);
		case 'animation-timing-function':
		case 'transition-timing-function':
			return easing(v);
		case '-webkit-perspective':
		case 'perspective':
			return isNum(v, '') && v.value !== 0 ? num(v.value, 'px') : v;
	}
	return v;
}

const RESERVED_NAMES = new Set([
	'none',
	'initial',
	'inherit',
	'unset',
	'revert',
	'revert-layer',
	'default',
]);

/** animation-name: a string that is a valid identifier serializes as one (CSS Animations 1 §3, <keyframes-name>). */
function animationName(v: Value): Value {
	if (v.kind === 'list') return { ...v, items: v.items.map(animationName) };
	if (v.kind === 'keyword') return { ...v, name: serializeIdent(v.name) };
	if (v.kind !== 'string' || RESERVED_NAMES.has(v.text.toLowerCase()) || v.text === '') return v;
	return { kind: 'keyword', name: serializeIdent(v.text) };
}

/** step-start, step-end and steps(): the shortest form of steps() (CSS Easing 1 §2.3). */
function easing(v: Value): Value {
	if (v.kind === 'list') return { ...v, items: v.items.map(easing) };
	if (v.kind === 'keyword' && (v.name === 'step-start' || v.name === 'step-end')) {
		const args: Value[] = [{ kind: 'num', value: 1, unit: '', int: true }];
		if (v.name === 'step-start') args.push({ kind: 'keyword', name: 'start' });
		return { kind: 'func', name: 'steps', form: 0, args };
	}
	if (v.kind === 'func' && v.name === 'steps' && v.args[1]?.kind === 'keyword') {
		const pos = v.args[1].name;
		if (pos === 'end' || pos === 'jump-end') return { ...v, args: [v.args[0]!] };
	}
	return v;
}

/**
 * animation-range-start and -end: a range name's offset is omitted when it is the default, 0% for the start and 100%
 * for the end (Scroll-driven Animations 1), so `cover 0%` is `cover`. A bare offset, or a math function that isn't
 * computed to a number, stays.
 */
function rangeOffset(v: Value, omit: number): Value {
	if (v.kind === 'list' && v.sep === ',') {
		return { ...v, items: v.items.map((i) => rangeOffset(i, omit)) };
	}
	if (v.kind !== 'list' || v.items.length !== 2) return v;
	const [name, offset] = v.items as [Value, Value];
	if (name.kind === 'keyword' && isNum(offset, '%') && offset.value === omit) return name;
	return v;
}

/** The specified form of property `name`'s value. */
export function canonicalValue(name: string, v: Value): Value {
	return canonical(v, { name, computed: false });
}

/** The computed form of property `name`'s value. */
export function computedValue(name: string, v: Value): Value {
	return canonical(v, { name, computed: true });
}

// ---- Resolved values that need the element's size ----

export interface Box {
	width: number;
	height: number;
}

/** A length-percentage as px against `basis`, or null when it isn't a plain sum of lengths and percentages. */
export function resolveLength(v: Value | undefined, basis: number): number | null {
	if (!v) return null;
	if (isNum(v)) {
		if (v.unit === '%') return (v.value * basis) / 100;
		return v.unit === 'px' ? v.value : null;
	}
	if (v.kind === 'math' && v.op === 'calc' && v.args[0]) return resolveLength(v.args[0], basis);
	if (v.kind === 'math' && v.op === 'sum') {
		let total = 0;
		for (const a of v.args) {
			const n = resolveLength(a ?? undefined, basis);
			if (n === null) return null;
			total += n;
		}
		return total;
	}
	if (v.kind === 'math' && v.op === 'negate' && v.args[0]) {
		const n = resolveLength(v.args[0], basis);
		return n === null ? null : -n;
	}
	return null;
}

const PERCENT: Record<string, number> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 };

/**
 * transform-origin's computed value (CSS Transforms 1): keywords as percentages, and with a box, every offset as px.
 * Without one the percentages stay.
 */
export function originValue(v: Value, box: Box | null): Value {
	const items = itemsOf(origin(v)).map((i) =>
		i.kind === 'keyword' && i.name in PERCENT ? num(PERCENT[i.name]!, '%') : i,
	);
	if (!box) return space(items);
	const basis = [box.width, box.height];
	return space(
		items.map((item, i) => {
			if (i > 1) return item;
			const px = resolveLength(item, basis[i]!);
			return px === null ? item : num(round(px), 'px');
		}),
	);
}

// ---- transform as a matrix (CSS Transforms 1 §3.2, and §7 for each function's matrix) ----

type Matrix = number[];

const identity = (): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a × b, in the column-major order of matrix3d(). */
function multiply(a: Matrix, b: Matrix): Matrix {
	const out = Array.from({ length: 16 }, () => 0);
	for (let col = 0; col < 4; col++)
		for (let row = 0; row < 4; row++)
			for (let k = 0; k < 4; k++) out[col * 4 + row]! += a[k * 4 + row]! * b[col * 4 + k]!;
	return out;
}

const RAD: Record<string, number> = {
	deg: Math.PI / 180,
	grad: Math.PI / 200,
	rad: 1,
	turn: 2 * Math.PI,
	'': 0,
};

function radians(v: Value | undefined): number | null {
	if (!isNum(v)) return null;
	return RAD[v.unit] === undefined ? null : v.value * RAD[v.unit]!;
}

const plain = (v: Value | undefined): number | null => (isNum(v, '') ? v.value : null);

function lengthPx(v: Value | undefined, basis: number): number | null {
	return resolveLength(v, basis);
}

/** One function's matrix, or null when it holds something not known without layout. */
function functionMatrix(f: Func, box: Box | null): Matrix | null {
	const m = identity();
	const a = f.args;
	const w = box?.width ?? Number.NaN;
	const h = box?.height ?? Number.NaN;
	const tx = (v: Value | undefined) => (v === undefined ? 0 : lengthPx(v, w));
	const ty = (v: Value | undefined) => (v === undefined ? 0 : lengthPx(v, h));
	switch (f.name) {
		case 'matrix': {
			const n = a.map(plain);
			if (n.length !== 6 || n.some((x) => x === null)) return null;
			const [A, B, C, D, E, F] = n as number[];
			return [A!, B!, 0, 0, C!, D!, 0, 0, 0, 0, 1, 0, E!, F!, 0, 1];
		}
		case 'matrix3d': {
			const n = a.map(plain);
			return n.length === 16 && n.every((x) => x !== null) ? (n as number[]) : null;
		}
		case 'translate':
		case 'translatex':
		case 'translatey':
		case 'translatez':
		case 'translate3d': {
			let x: number | null = 0;
			let y: number | null = 0;
			let z: number | null = 0;
			if (f.name === 'translate' || f.name === 'translate3d') {
				x = tx(a[0]);
				y = ty(a[1]);
				z = f.name === 'translate3d' ? lengthPx(a[2], 0) : 0;
			} else if (f.name === 'translatex') x = tx(a[0]);
			else if (f.name === 'translatey') y = ty(a[0]);
			else z = lengthPx(a[0], 0);
			if (x === null || y === null || z === null || [x, y].some(Number.isNaN)) return null;
			m[12] = x;
			m[13] = y;
			m[14] = z;
			return m;
		}
		case 'scale':
		case 'scalex':
		case 'scaley':
		case 'scalez':
		case 'scale3d': {
			const n = a.map((x) => plain(x));
			if (n.some((x) => x === null)) return null;
			let [sx, sy, sz] = [1, 1, 1];
			if (f.name === 'scale') [sx, sy, sz] = [n[0]!, n[1] ?? n[0]!, 1];
			else if (f.name === 'scalex') sx = n[0]!;
			else if (f.name === 'scaley') sy = n[0]!;
			else if (f.name === 'scalez') sz = n[0]!;
			else [sx, sy, sz] = [n[0]!, n[1]!, n[2]!];
			m[0] = sx;
			m[5] = sy;
			m[10] = sz;
			return m;
		}
		case 'rotate':
		case 'rotatez':
		case 'rotatex':
		case 'rotatey':
		case 'rotate3d': {
			const k = f.name === 'rotate3d' ? 3 : 0;
			const t = radians(a[k]);
			if (t === null) return null;
			let [x, y, z] = [0, 0, 1];
			if (f.name === 'rotatex') [x, y, z] = [1, 0, 0];
			else if (f.name === 'rotatey') [x, y, z] = [0, 1, 0];
			else if (f.name === 'rotate3d') {
				const n = a.slice(0, 3).map(plain);
				if (n.some((v) => v === null)) return null;
				[x, y, z] = n as [number, number, number];
			}
			const len = Math.hypot(x, y, z);
			if (len === 0) return m;
			[x, y, z] = [x / len, y / len, z / len];
			const sc = Math.sin(t / 2) * Math.cos(t / 2);
			const sq = Math.sin(t / 2) ** 2;
			return [
				1 - 2 * (y * y + z * z) * sq,
				2 * (x * y * sq + z * sc),
				2 * (x * z * sq - y * sc),
				0,
				2 * (x * y * sq - z * sc),
				1 - 2 * (x * x + z * z) * sq,
				2 * (y * z * sq + x * sc),
				0,
				2 * (x * z * sq + y * sc),
				2 * (y * z * sq - x * sc),
				1 - 2 * (x * x + y * y) * sq,
				0,
				0,
				0,
				0,
				1,
			];
		}
		case 'skew':
		case 'skewx':
		case 'skewy': {
			const ax = radians(a[0]);
			const ay = f.name === 'skew' ? (a[1] === undefined ? 0 : radians(a[1])) : 0;
			if (ax === null || ay === null) return null;
			if (f.name === 'skewy') {
				m[1] = Math.tan(ax);
			} else {
				m[4] = Math.tan(ax);
				m[1] = Math.tan(ay);
			}
			return m;
		}
		case 'perspective': {
			if (isKeyword(a[0], 'none')) return m;
			const d = lengthPx(a[0], 0);
			if (d === null) return null;
			m[11] = d > 0 ? -1 / d : 0;
			return m;
		}
	}
	return null;
}

const text = (n: number): string => {
	const r = round(Object.is(n, -0) ? 0 : n);
	return String(Math.abs(r) < 1e-12 ? 0 : r);
};

/**
 * `transform`'s resolved value: the list as one matrix() or matrix3d() (CSS Transforms 1 §3.2), or null when it
 * holds something that needs layout (a percentage and no box). `none` is left to the caller.
 */
export function transformMatrix(v: Value, box: Box | null): string | null {
	const fs = v.kind === 'func' ? [v] : v.kind === 'list' ? v.items : [];
	if (fs.length === 0 || fs.some((f) => f.kind !== 'func')) return null;
	let total = identity();
	for (const f of fs as Func[]) {
		const m = functionMatrix(f, box);
		if (!m) return null;
		total = multiply(total, m);
	}
	const flat =
		total[2] === 0 &&
		total[3] === 0 &&
		total[6] === 0 &&
		total[7] === 0 &&
		total[8] === 0 &&
		total[9] === 0 &&
		total[10] === 1 &&
		total[11] === 0 &&
		total[14] === 0 &&
		total[15] === 1;
	if (flat) {
		const [A, B, , , C, D, , , , , , , E, F] = total as [
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
		];
		return `matrix(${[A, B, C, D, E, F].map(text).join(', ')})`;
	}
	return `matrix3d(${total.map(text).join(', ')})`;
}

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const BARE_NUMBER = new RegExp(`^\\s*(${NUMBER})\\s*$`, 'i');
const PERSPECTIVE_NUMBER = new RegExp(String.raw`perspective\(\s*(${NUMBER})\s*\)`, 'gi');

/**
 * The Compatibility Standard's -webkit-perspective and -webkit-transform's perspective() take a bare number as px;
 * the unprefixed ones don't, and share a grammar with these aliases.
 */
export function legacyPerspective(rawName: string, value: string): string {
	const name = rawName.toLowerCase();
	if (name === '-webkit-perspective') return BARE_NUMBER.test(value) ? `${value.trim()}px` : value;
	if (name === '-webkit-transform') return value.replace(PERSPECTIVE_NUMBER, 'perspective($1px)');
	return value;
}
