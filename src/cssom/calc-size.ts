// The used value of calc-size() where nothing waits for layout (CSS Box Sizing 4 §7.1): the basis is `any` or a px
// length, so substituting it for `size` leaves a calculation of px and numbers. getComputedStyle's resolved value of
// a box size is the used value (CSSOM §resolved-values), so it serializes as that length. A basis that is an
// intrinsic keyword or a percentage, and a calculation that holds a percentage, need the box's layout and stay.
import type { Value } from './values.ts';

/** The size properties whose resolved value is the used value. */
const SIZES = /^(min-|max-)?(width|height|inline-size|block-size)$/;

const CONSTANTS: Record<string, number> = {
	e: Math.E,
	pi: Math.PI,
	infinity: Infinity,
	'-infinity': -Infinity,
	NaN: NaN,
};

/** A calculation's value: a number, with the exponent of px it carries (0 for a number, 1 for a length). */
interface Quantity {
	n: number;
	dim: number;
}

function sameDimension(xs: Quantity[]): boolean {
	return xs.every((x) => x.dim === xs[0]!.dim);
}

function evaluate(v: Value, size: Quantity | null): Quantity | null {
	if (v.kind === 'num') {
		if (v.constant !== undefined) return { n: CONSTANTS[v.constant] ?? NaN, dim: 0 };
		if (v.unit === '') return { n: v.value, dim: 0 };
		if (v.unit === 'px') return { n: v.value, dim: 1 };
		return null;
	}
	if (v.kind !== 'math') return null;
	if (v.op === 'size') return size;
	const kids = v.args as Value[];
	if (v.op === 'calc') return evaluate(kids[0]!, size);
	const q = kids.map((k) => evaluate(k, size));
	if (q.some((x) => x === null)) return null;
	const xs = q as Quantity[];
	const first = xs[0]!;
	switch (v.op) {
		case 'negate':
			return { n: -first.n, dim: first.dim };
		case 'invert':
			return { n: 1 / first.n, dim: -first.dim };
		case 'sum':
			return sameDimension(xs) ? { n: xs.reduce((s, x) => s + x.n, 0), dim: first.dim } : null;
		case 'product':
			return { n: xs.reduce((s, x) => s * x.n, 1), dim: xs.reduce((s, x) => s + x.dim, 0) };
		case 'min':
			return sameDimension(xs) ? { n: Math.min(...xs.map((x) => x.n)), dim: first.dim } : null;
		case 'max':
			return sameDimension(xs) ? { n: Math.max(...xs.map((x) => x.n)), dim: first.dim } : null;
		case 'abs':
			return { n: Math.abs(first.n), dim: first.dim };
		case 'sign':
			return { n: Math.sign(first.n), dim: 0 };
	}
	return null;
}

/** The basis' used size, or null when it is `any` or needs layout: a calculation that uses `size` then waits too. */
function basisSize(basis: Value): Quantity | null {
	if (basis.kind === 'math' && basis.op === 'calc-size') {
		const inner = usedCalcSize(basis);
		return inner ? { n: inner.value, dim: 1 } : null;
	}
	const q = basis.kind === 'keyword' ? null : evaluate(basis, null);
	return q && q.dim === 1 ? q : null;
}

/** calc-size() v as the px length it is used as, or null when that needs layout. */
function usedCalcSize(v: Value): Extract<Value, { kind: 'num' }> | null {
	if (v.kind !== 'math' || v.op !== 'calc-size') return null;
	const r = evaluate(v.args[1]!, basisSize(v.args[0]!));
	if (!r || r.dim !== 1) return null;
	return { kind: 'num', value: r.n, unit: 'px', int: false };
}

/** The resolved value of size property `name` when its computed value v is a calc-size() with a known used size. */
export function resolvedCalcSize(name: string, v: Value): Value {
	if (!SIZES.test(name)) return v;
	const used = usedCalcSize(v);
	if (!used) return v;
	// A box size is never negative; NaN acts as 0 and an infinity as the largest finite value (Values 4 §10.9).
	const n = Number.isNaN(used.value) ? 0 : Math.max(0, used.value);
	return { ...used, value: Math.min(n, 3.4028234663852886e38) };
}
