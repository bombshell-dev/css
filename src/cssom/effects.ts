// Canonical forms of filter and backdrop-filter (Filter Effects 1): a specified value clamps the literal amounts
// of the functions that stop at 1 and puts a drop-shadow's color first; a computed value has every amount as a
// number inside its range, an omitted argument at its default, and a drop-shadow's color and blur written out.
import type { Value } from './values.ts';

type Num = Extract<Value, { kind: 'num' }>;
type Func = Extract<Value, { kind: 'func' }>;

const num = (value: number, unit: string): Num => ({ kind: 'num', value, unit, int: false });
const isNum = (v: Value | undefined): v is Num => v?.kind === 'num' && !v.constant;
const round = (n: number): number => Number.parseFloat(n.toPrecision(12));

/** The functions whose amount is a <number [0,inf]> or percentage, and those that stop at 1. */
const UNBOUNDED = new Set(['brightness', 'contrast', 'saturate']);
const BOUNDED = new Set(['grayscale', 'invert', 'opacity', 'sepia']);

function amount(f: Func, computed: boolean): Func {
	const a = f.args[0];
	if (a === undefined) return computed ? { ...f, args: [num(1, '')] } : f;
	if (!isNum(a)) return f;
	const percent = a.unit === '%';
	let value = percent ? round(a.value / 100) : a.value;
	if (value < 0) value = 0;
	if (BOUNDED.has(f.name) && value > 1) value = 1;
	if (computed) return { ...f, args: [num(value, '')] };
	// A specified literal keeps its unit.
	return { ...f, args: [percent ? num(round(value * 100), '%') : num(value, '')] };
}

/** drop-shadow(): the color first, then the lengths; computed, the color is written out and the blur is 0px. */
function dropShadow(f: Func, computed: boolean): Func {
	const inner = f.args[0];
	const items = inner?.kind === 'list' ? inner.items : inner ? [inner] : [];
	const isLength = (i: Value) => i.kind === 'num' || i.kind === 'math';
	const lengths = items.filter(isLength);
	const color = items.find((i) => !isLength(i));
	if (computed && lengths.length === 2) lengths.push(num(0, 'px'));
	const out: Value[] = [];
	if (color) out.push(color);
	else if (computed) out.push({ kind: 'keyword', name: 'currentcolor' });
	out.push(...lengths);
	return { ...f, args: [{ kind: 'list', sep: ' ', items: out }] };
}

function filterFunction(f: Func, computed: boolean): Func {
	switch (f.name) {
		case 'hue-rotate': {
			const a = f.args[0];
			if (a === undefined) return computed ? { ...f, args: [num(0, 'deg')] } : f;
			return isNum(a) && a.unit === '' && a.value === 0 ? { ...f, args: [num(0, 'deg')] } : f;
		}
		case 'blur':
			return computed && f.args.length === 0 ? { ...f, args: [num(0, 'px')] } : f;
		case 'drop-shadow':
			return dropShadow(f, computed);
	}
	return UNBOUNDED.has(f.name) || BOUNDED.has(f.name) ? amount(f, computed) : f;
}

/** A filter or backdrop-filter value in its canonical form. */
export function filterValue(v: Value, computed: boolean): Value {
	if (v.kind === 'func') return filterFunction(v, computed);
	if (v.kind === 'list') return { ...v, items: v.items.map((i) => filterValue(i, computed)) };
	return v;
}
