/* oxlint-disable bombshell-dev/max-params -- the helpers take WPT's (property, op, a, b, t) positionally. */
// Combining transforms (engine/anim-type-transform.zena, engine/anim-type-matrix.zena): `transform`, `rotate`, `scale`
// and `translate`, through animCombineProbe. The expected values are the WPT's (css/css-transforms/animation/*), which
// compare computed matrices rounded to two decimals; so do these: a result is read back as a matrix and compared with
// the matrix the expected text stands for, to within the rounding.
import { describe, expect, it } from 'vitest';
import { atomText, input } from './probe.ts';
import { css, decode, ProbeError, valueProbe } from './values.ts';
import type { ValueProbe } from './values.ts';

interface AnimProbe extends ValueProbe {
	animCombineProbe(prop: number, op: number, a: number, b: number): number;
}

const OP = { interp: 0, add: 1, accum: 2 } as const;
type Op = keyof typeof OP;

function setup() {
	const x = valueProbe() as AnimProbe;
	const ids = new Map<string, number>();
	input(x, ' ');
	for (let p = 0; p < x.probePropCount(); p++) ids.set(atomText(x, x.probePropName(p)), p);
	const value = (prop: string, text: string) => {
		const r = x.probeValue(input(x, `${prop}: ${text}`));
		if (r < 0) throw new ProbeError(`probeValue(${prop}: ${text})`, r);
		return r;
	};
	/** a and b of prop combined by op at t, as CSS text, or null when they don't combine. */
	const combine = (prop: string, op: Op, a: string, b: string, t: number): string | null => {
		const ra = value(prop, a);
		const rb = value(prop, b);
		new DataView(x.memory.buffer, x.inbuf(8), 8).setFloat64(0, t, true);
		const r = x.animCombineProbe(ids.get(prop)!, OP[op], ra, rb);
		if (r < -1) throw new ProbeError('animCombineProbe', r);
		return r < 0 ? null : css(decode(x, r));
	};
	return { combine, norm: (prop: string, text: string) => css(decode(x, value(prop, text))) };
}

// ---- A reference evaluator for transform lists (CSS Transforms 1 and 2's matrices of the functions) ----

type M = number[]; // 16 entries, column-major as matrix3d() lists them

const identity = (): M => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: M, b: M): M => {
	const r: number[] = Array.from({ length: 16 }, () => 0);
	for (let c = 0; c < 4; c++)
		for (let row = 0; row < 4; row++)
			for (let k = 0; k < 4; k++) r[c * 4 + row]! += a[k * 4 + row]! * b[c * 4 + k]!;
	return r;
};

function quantity(text: string): number {
	const m = /^(-?[\d.]+(?:e-?\d+)?)(deg|grad|rad|turn|px)?$/.exec(text.trim());
	if (!m) throw new ProbeError(`not a quantity: ${text}`, 0);
	const n = Number(m[1]);
	switch (m[2]) {
		case 'grad':
			return n * 0.9;
		case 'rad':
			return (n * 180) / Math.PI;
		case 'turn':
			return n * 360;
		default:
			return n;
	}
}

function rotation(x: number, y: number, z: number, deg: number): M {
	const len = Math.hypot(x, y, z);
	[x, y, z] = [x / len, y / len, z / len];
	const h = (deg * Math.PI) / 360;
	const sc = Math.sin(h) * Math.cos(h);
	const sq = Math.sin(h) * Math.sin(h);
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

function fn(name: string, args: string[]): M {
	const m = identity();
	const n = args.map((a) => (a === 'none' ? 0 : quantity(a)));
	switch (name.toLowerCase()) {
		case 'translate':
		case 'translate3d':
			[m[12], m[13], m[14]] = [n[0]!, n[1] ?? 0, n[2] ?? 0];
			return m;
		case 'translatex':
			m[12] = n[0]!;
			return m;
		case 'translatey':
			m[13] = n[0]!;
			return m;
		case 'translatez':
			m[14] = n[0]!;
			return m;
		case 'scale':
			[m[0], m[5]] = [n[0]!, n[1] ?? n[0]!];
			return m;
		case 'scale3d':
			[m[0], m[5], m[10]] = [n[0]!, n[1]!, n[2]!];
			return m;
		case 'scalex':
			m[0] = n[0]!;
			return m;
		case 'scaley':
			m[5] = n[0]!;
			return m;
		case 'scalez':
			m[10] = n[0]!;
			return m;
		case 'rotate':
		case 'rotatez':
			return rotation(0, 0, 1, n[0]!);
		case 'rotatex':
			return rotation(1, 0, 0, n[0]!);
		case 'rotatey':
			return rotation(0, 1, 0, n[0]!);
		case 'rotate3d':
			return rotation(n[0]!, n[1]!, n[2]!, n[3]!);
		case 'skew':
			[m[4], m[1]] = [Math.tan((n[0]! * Math.PI) / 180), Math.tan(((n[1] ?? 0) * Math.PI) / 180)];
			return m;
		case 'skewx':
			m[4] = Math.tan((n[0]! * Math.PI) / 180);
			return m;
		case 'skewy':
			m[1] = Math.tan((n[0]! * Math.PI) / 180);
			return m;
		case 'matrix':
			[m[0], m[1], m[4], m[5], m[12], m[13]] = n as [
				number,
				number,
				number,
				number,
				number,
				number,
			];
			return m;
		case 'matrix3d':
			return n;
		case 'perspective':
			// A distance under 1px is 1px; none is no perspective.
			m[11] = n[0] === 0 && args[0] === 'none' ? 0 : -1 / Math.max(n[0]!, 1);
			return m;
	}
	throw new ProbeError(`unknown function ${name}`, 0);
}

/** The matrix a transform list stands for. */
function matrixOf(text: string): M {
	let m = identity();
	for (const f of text.matchAll(/([a-zA-Z0-9]+)\(([^()]*)\)/g))
		m = mul(m, fn(f[1]!, f[2]!.split(',')));
	return m;
}

/** What `rotate` stands for: none, an angle, an axis name and an angle, or three numbers and an angle. */
function rotateMatrix(text: string): M {
	const t = text.trim().split(/\s+/);
	if (t[0] === 'none') return identity();
	const axes: Record<string, [number, number, number]> = {
		x: [1, 0, 0],
		y: [0, 1, 0],
		z: [0, 0, 1],
	};
	if (t.length === 1) return rotation(0, 0, 1, quantity(t[0]!));
	if (t.length === 2) return rotation(...axes[t[0]!]!, quantity(t[1]!));
	return rotation(Number(t[0]), Number(t[1]), Number(t[2]), quantity(t[3]!));
}

// The WPT rounds to two decimals; 0.011 is that and a hair.
const close = (a: number[], b: number[], tol = 0.011) =>
	a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= tol);

function expectMatrix(actual: string | null, expected: string, label = expected) {
	expect(actual, `no result for ${label}`).not.toBeNull();
	const got = matrixOf(actual!);
	const want = matrixOf(expected);
	expect(
		close(got, want),
		`${label}: got ${actual} = ${got.map((v) => +v.toFixed(3))}, want ${want.map((v) => +v.toFixed(3))}`,
	).toBe(true);
}

const { combine, norm } = setup();
const at = (a: string, b: string, t: number, prop = 'transform') =>
	combine(prop, 'interp', a, b, t);

/** CSS Animations' composite step for one keyframe: the underlying value with the keyframe's added or accumulated. */
function composited(
	prop: string,
	underlying: string,
	how: 'add' | 'accum' | 'replace',
	value: string,
): string {
	if (how === 'replace') return value;
	return combine(prop, how, underlying, value, 1) ?? value;
}

describe('transform lists', () => {
	// css/css-transforms/animation/list-interpolation.html, at 0.25.
	const list: [string, string, string, string][] = [
		[
			'none -> something',
			'none',
			'translate(200px) rotate(720deg)',
			'translate(50px) rotate(180deg)',
		],
		[
			'something -> none',
			'translate(200px) rotate(720deg)',
			'none',
			'translate(150px) rotate(540deg)',
		],
		[
			'from is shorter, common part matches',
			'translate(100px)',
			'translate(200px) rotate(720deg)',
			'translate(125px) rotate(180deg)',
		],
		[
			'to is shorter, common part matches',
			'translate(100px) rotate(720deg)',
			'translate(200px)',
			'translate(125px) rotate(540deg)',
		],
		[
			'perfect match',
			'scale(2) rotate(360deg) translate(100px) matrix(1, 0, 0, 1, 100, 0) skew(0deg)',
			'scale(3) rotate(1080deg) translate(200px) matrix(1, 0, 0, 1, 0, 200) skew(720deg)',
			'scale(2.25) rotate(540deg) translate(125px) matrix(1, 0, 0, 1, 75, 50) skew(180deg)',
		],
		[
			'matches on primitives',
			'translateX(100px) scaleX(3) translate(500px) scale(2)',
			'translateY(200px) scale(5) translateX(100px) scaleY(3)',
			'translate(75px, 50px) scale(3.5, 2) translate(400px, 0px) scale(1.75, 2.25)',
		],
		[
			'match on rotation vector',
			'rotateX(90deg) translateX(100px)',
			'rotate3d(50, 0, 0, 180deg) translateY(200px)',
			'rotateX(112.5deg) translate(75px, 50px)',
		],
		[
			'match on rotation due to 0deg angle',
			'rotateX(90deg) translateX(100px)',
			'rotateY(0deg) translateY(200px)',
			'rotateX(67.5deg) translate(75px, 50px)',
		],
		[
			'collinear rotation axes',
			'rotate3d(1, 1, 1, -60deg) translateX(100px)',
			'rotate3d(2, 2, 2, 60deg) translateY(200px)',
			'rotate3d(1, 1, 1, -30deg) translate(75px, 50px)',
		],
		[
			'rotation with spherical interpolation',
			'rotate3d(1, 0, 0, 360deg) translateX(100px)',
			'rotate3d(0, 1, 0, -720deg) translateY(200px)',
			'rotate3d(0, 0, 1, 0deg) translate(75px, 50px)',
		],
		[
			'common prefix',
			'rotate(0deg) translate(100px)',
			'rotate(720deg) scale(2) translate(200px)',
			'rotate(180deg) matrix(1.25, 0, 0, 1.25, 175, 0)',
		],
		[
			'complete mismatch (except length)',
			'scale(2) rotate(0deg) translate(100px)',
			'rotate(720deg) scale(2) translate(200px)',
			'matrix(2, 0, 0, 2, 250, 0)',
		],
		[
			'complete mismatch including length',
			'scale(2) rotate(0deg)',
			'rotate(720deg) scale(2) translate(200px)',
			'matrix(2, 0, 0, 2, 100, 0)',
		],
		[
			'from is shorter, partial match',
			'rotate(0deg) scaleX(1)',
			'rotate(720deg) translateX(0px) scaleX(2)',
			'rotate(180deg) matrix(1.25, 0, 0, 1, 0, 0)',
		],
		[
			'to is shorter, partial match',
			'rotate(720deg) translateX(0px) scaleX(2)',
			'rotate(0deg) scaleX(1)',
			'rotate(540deg) matrix(1.75, 0, 0, 1, 0, 0)',
		],
		[
			'from is shorter, partial match on primitive',
			'scaleX(-3) scaleY(2)',
			'scaleY(-3) translateX(0px) scaleX(2)',
			'scale(-2, 0) matrix(1.25, 0, 0, 1.75, 0, 0)',
		],
		[
			'to is shorter, partial match on primitive',
			'scaleY(-3) translateX(0px) scaleX(2)',
			'scaleX(-3) scaleY(2)',
			'scale(0, -2) matrix(1.75, 0, 0, 1.25, 0, 0)',
		],
		[
			'common prefix on primitive',
			'scaleY(-3) translateX(0px)',
			'scaleX(-3) scaleY(2)',
			'scale(0, -2) matrix(1, 0, 0, 1.25, 0, 0)',
		],
	];
	for (const [name, from, to, expected] of list) {
		it(name, () => expectMatrix(at(from, to, 0.25), expected));
	}

	it('keeps what the pair keeps: none, equal names, and the primitive otherwise', () => {
		expect(at('none', 'none', 0.25)).toBe('none');
		expect(at('none', 'translate(200px) rotate(720deg)', 0.25)).toBe(
			norm('transform', 'translate(50px) rotate(180deg)'),
		);
		expect(at('translateX(100px)', 'translateX(200px)', 0.5)).toBe(
			norm('transform', 'translateX(150px)'),
		);
		expect(at('translateX(100px)', 'translateY(200px)', 0.5)).toBe(
			norm('transform', 'translate(50px, 100px)'),
		);
		expect(at('scaleX(2)', 'scaleY(4)', 0.5)).toBe(norm('transform', 'scale(1.5, 2.5)'));
		expect(at('rotateX(10deg)', 'rotateX(30deg)', 0.5)).toBe(norm('transform', 'rotateX(20deg)'));
		expect(at('rotate(10deg)', 'rotateZ(30deg)', 0.5)).toBe(norm('transform', 'rotate(20deg)'));
		expect(at('translate(10px)', 'translateZ(20px)', 0.5)).toBe(
			norm('transform', 'translate3d(5px, 0px, 10px)'),
		);
		expect(at('skewX(10deg)', 'skewX(30deg)', 0.5)).toBe(norm('transform', 'skewX(20deg)'));
	});

	it('mixes lengths and percentages inside functions as calc()', () => {
		expect(at('translateX(50px)', 'translateX(50%)', 0.5)).toBe(
			norm('transform', 'translateX(calc(25% + 25px))'),
		);
		expect(at('translate(10%, 20px)', 'translate(30%, 40px)', 0.5)).toBe(
			norm('transform', 'translate(20%, 30px)'),
		);
	});

	it('is discrete when a matrix would need a percentage, or can not be decomposed', () => {
		expect(at('translateX(50%) scale(2)', 'rotate(10deg) scale(3)', 0.5)).toBeNull();
		expect(at('matrix(1, 1, 0, 0, 0, 100)', 'matrix(1, 0, 0, 1, 200, 0)', 0.5)).toBeNull();
		expect(at('matrix(1, 1, 0, 0, 0, 100)', 'rotate(10deg)', 0.5)).toBeNull();
	});

	it('extrapolates', () => {
		expectMatrix(at('translateX(100px)', 'translateX(200px)', 2), 'translateX(300px)');
		expectMatrix(
			at('rotate(10deg) scale(2)', 'rotate(20deg) scale(3)', -1),
			'rotate(0deg) scale(1)',
		);
	});

	it('takes a unit-less zero, grad, rad and turn angles', () => {
		expectMatrix(at('rotate(0)', 'rotate(0.5turn)', 0.5), 'rotate(90deg)');
		expectMatrix(at('rotate(100grad)', 'rotate(3.141592653589793rad)', 0.5), 'rotate(135deg)');
	});
});

describe('transform matrices', () => {
	it('slerps quaternions with a dot product of -1 (matrix-interpolation.html)', () => {
		expectMatrix(at('rotateY(360deg)', 'rotateX(720deg)', 0.5), 'matrix(1, 0, 0, 1, 0, 0)');
	});

	// css/css-transforms/animation/transform-interpolation-*.html: [start, midpoint, end], the midpoint what t = 0.5
	// gives, or t = -1 for the two perspective cases with a midpoint of -1.
	const triples: Record<
		string,
		([string, string, string] | { test: [string, string, string]; midpoint: number })[]
	> = {
		translate: [
			['translateX(0px)', 'translateX(25px)', 'translateX(50px)'],
			['translateY(0px)', 'translateY(25px)', 'translateY(50px)'],
			['translateX(50px)', 'translate(25px, 25px)', 'translateY(50px)'],
			[
				'translateX(50px)',
				'translate(25px, 25px) translateX(0px)',
				'translateY(50px) translateX(0px)',
			],
		],
		rotate: [
			['rotate(30deg)', 'rotate(60deg)', 'rotate(90deg)'],
			['rotateX(30deg)', 'rotateX(60deg)', 'rotateX(90deg)'],
			['rotateY(30deg)', 'rotateY(60deg)', 'rotateY(90deg)'],
			['rotate(30deg)', 'rotate(60deg)', 'rotateZ(90deg)'],
			['rotate(0deg)', 'rotate(180deg)', 'rotate(360deg)'],
			['rotate3d(7, 8, 9, 0deg)', 'rotate3d(7, 8, 9, 45deg)', 'rotate3d(7, 8, 9, 90deg)'],
			['rotate3d(1, 2, 3, 0deg)', 'rotate3d(3, 6, 9, 45deg)', 'rotate3d(2, 4, 6, 90deg)'],
			['rotateX(0deg)', 'rotate(45deg)', 'rotate(90deg)'],
			['rotateX(90deg)', 'rotateX(45deg)', 'rotate(0deg)'],
		],
		rotateSlerp: [
			['rotateX(360deg)', 'rotateZ(45deg)', 'rotateZ(90deg)'],
			['rotate(45deg)', 'rotate(0deg)', 'rotate3d(0, 0, -1, 45deg)'],
			['rotate(45deg)', 'rotate(0deg)', 'rotate(-45deg)'],
			['rotateX(90deg)', 'rotate3d(1, 1, 0, 70.5288deg)', 'rotateY(90deg)'],
			[
				'rotate3d(1, 1, 0, 90deg)',
				'rotate3d(0.3365568, 0.8125199, 0.4759632, 129.094547486deg)',
				'rotate3d(0, 1, 1, 180deg)',
			],
		],
		scale: [
			['scaleX(0.5)', 'scaleX(0.75)', 'scaleX(1)'],
			['scaleY(0.5)', 'scaleY(0.75)', 'scaleY(1)'],
			['scale(0.5)', 'scale(0.75)', 'scale(1)'],
			['scaleX(0.5)', 'scale(0.75)', 'scaleY(0.5)'],
			['scale3d(0.5, 1, 2)', 'scale3d(0.75, 0.75, 3)', 'scale3d(1, 0.5, 4)'],
		],
		skew: [
			['skewX(0deg)', 'skewX(30deg)', 'skewX(60deg)'],
			['skewY(0deg)', 'skewY(30deg)', 'skewY(60deg)'],
			['skew(60deg, 0deg)', 'skew(30deg, 30deg)', 'skew(0deg, 60deg)'],
			['skewX(0deg) rotate(0deg)', 'skewX(0deg) rotate(180deg)', 'skewX(0deg) rotate(360deg)'],
			['skewX(0deg) rotate(0deg)', 'matrix(1, 0, 0, 1, 0, 0)', 'skewY(0deg) rotate(360deg)'],
		],
		matrix: [
			[
				'matrix(1,0,0,1,0,0) rotate(0deg)',
				'matrix(1.5,0,0,1.5,0,0) rotate(180deg)',
				'matrix(2,0,0,2,0,0) rotate(360deg)',
			],
		],
		perspective: [
			[
				'perspective(none) translateZ(15px)',
				'perspective(none) translateZ(15px)',
				'perspective(none) translateZ(15px)',
			],
			[
				'perspective(100px) translateZ(50px)',
				'perspective(200px) translateZ(50px)',
				'perspective(none) translateZ(50px)',
			],
			[
				'perspective(none) translateZ(15px)',
				'perspective(50px) translateZ(15px)',
				'perspective(25px) translateZ(15px)',
			],
			[
				'perspective(100px) translateZ(15px)',
				'perspective(40px) translateZ(15px)',
				'perspective(25px) translateZ(15px)',
			],
			[
				'perspective(0.1px) translateZ(0.25px)',
				'perspective(1px) translateZ(0.25px)',
				'perspective(0.1px) translateZ(0.25px)',
			],
			[
				'perspective(0px) translateZ(0.25px)',
				'perspective(1px) translateZ(0.25px)',
				'perspective(0px) translateZ(0.25px)',
			],
			[
				'perspective(0px) translateZ(0.5px)',
				'perspective(1.5px) translateZ(0.5px)',
				'perspective(3px) translateZ(0.5px)',
			],
			{
				test: [
					'perspective(10px) translateZ(0.5px)',
					'translateZ(0.5px)',
					'perspective(1px) translateZ(0.5px)',
				],
				midpoint: -1,
			},
			{
				test: [
					'perspective(1px) translateZ(0.5px)',
					'perspective(1px) translateZ(0.5px)',
					'perspective(10px) translateZ(0.5px)',
				],
				midpoint: -1,
			},
		],
	};
	for (const [group, cases] of Object.entries(triples)) {
		for (const c of cases) {
			const [from, mid, to] = Array.isArray(c) ? c : c.test;
			const t = Array.isArray(c) ? 0.5 : c.midpoint;
			it(`${group}: ${from} to ${to} at ${t}`, () => expectMatrix(at(from, to, t), mid));
		}
	}

	it('keeps matrices the pair matched pair by pair, and decomposes the rest', () => {
		// The matched matrix() pair interpolates by decomposition, so a rotation in it turns the short way.
		expectMatrix(
			at(
				`matrix(${matrixOf('rotate(170deg)').filter((_, i) => [0, 1, 4, 5, 12, 13].includes(i))})`,
				`matrix(${matrixOf('rotate(-170deg)').filter((_, i) => [0, 1, 4, 5, 12, 13].includes(i))})`,
				0.5,
			),
			'rotate(180deg)',
		);
		expectMatrix(
			at('matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,0, 10,20,30,1)', 'translate3d(30px, 60px, 90px)', 0.5),
			'translate3d(20px, 40px, 60px)',
		);
		// A 3D matrix with a perspective part decomposes and recomposes.
		expectMatrix(
			at('perspective(100px) rotateY(40deg)', 'perspective(50px) rotateY(80deg)', 0.5),
			'perspective(66.666667px) rotateY(60deg)',
		);
	});
});

describe('transform composition', () => {
	/** test_composition for transform: each keyframe composited with the underlying value, then interpolated. */
	const compose = (
		underlying: string,
		from: ['add' | 'accum' | 'replace', string],
		to: ['add' | 'accum' | 'replace', string],
		expected: [number, string][],
		prop = 'transform',
	) => {
		const a = composited(prop, underlying, from[0], from[1]);
		const b = composited(prop, underlying, to[0], to[1]);
		// A pair that doesn't combine flips at 0.5.
		for (const [t, want] of expected)
			expectMatrix(at(a, b, t, prop) ?? (t < 0.5 ? a : b), want, `at ${t}: ${want}`);
	};

	it('adds by concatenating (transform-composition.html)', () => {
		expect(combine('transform', 'add', 'rotate(10deg)', 'translateX(5px)', 1)).toBe(
			norm('transform', 'rotate(10deg) translateX(5px)'),
		);
		expect(combine('transform', 'add', 'none', 'translateX(5px)', 1)).toBe(
			norm('transform', 'translateX(5px)'),
		);
		expect(combine('transform', 'add', 'translateX(5px)', 'none', 1)).toBe(
			norm('transform', 'translateX(5px)'),
		);
		compose(
			'rotateX(100deg) rotateY(100deg)',
			['add', 'translate(10px, 20px)'],
			['replace', 'rotateX(200deg) rotateY(200deg) translate(110px, 220px)'],
			[
				[-0.5, 'rotateX(50deg) rotateY(50deg) translate(-40px, -80px)'],
				[0, 'rotateX(100deg) rotateY(100deg) translate(10px, 20px)'],
				[0.25, 'rotateX(125deg) rotateY(125deg) translate(35px, 70px)'],
				[1, 'rotateX(200deg) rotateY(200deg) translate(110px, 220px)'],
				[1.5, 'rotateX(250deg) rotateY(250deg) translate(160px, 320px)'],
			],
		);
	});

	it('pads the shorter list with identity functions', () => {
		compose(
			'rotateX(45deg)',
			['add', 'none'],
			['add', 'rotateY(360deg)'],
			[
				[-0.5, 'rotateX(45deg) rotateY(-180deg)'],
				[0.25, 'rotateX(45deg) rotateY(90deg)'],
				[1, 'rotateX(45deg) rotateY(360deg)'],
				[1.5, 'rotateX(45deg) rotateY(540deg)'],
			],
		);
	});

	it('falls back to matrix interpolation (transform-composition.html)', () => {
		compose(
			'rotateX(90deg)',
			['add', 'translate(100px, 100px)'],
			['add', 'scale(2)'],
			[
				[
					-0.5,
					'matrix3d(0.5, 0, 0, 0, 0, 1.11022e-16, 0.5, 0, 0, -1, 2.22045e-16, 0, 150, 9.18485e-15, 150, 1)',
				],
				[
					0,
					'matrix3d(1, 0, 0, 0, 0, 6.12323e-17, 1, 0, 0, -1, 6.12323e-17, 0, 100, 6.12323e-15, 100, 1)',
				],
				[
					0.5,
					'matrix3d(1.5, 0, 0, 0, 0, 3.33067e-16, 1.5, 0, 0, -1, 2.22045e-16, 0, 50, 3.06162e-15, 50, 1)',
				],
				[1, 'matrix3d(2, 0, 0, 0, 0, 1.22465e-16, 2, 0, 0, -1, 6.12323e-17, 0, 0, 0, 0, 1)'],
				[
					1.5,
					'matrix3d(2.5, 0, 0, 0, 0, 5.55112e-16, 2.5, 0, 0, -1, 2.22045e-16, 0, -50, -3.06162e-15, -50, 1)',
				],
			],
		);
		compose(
			'rotateX(45deg)',
			['add', 'scaleX(1)'],
			['add', 'rotateY(360deg)'],
			[-0.5, 0, 0.25, 0.5, 1, 1.5].map((t) => [t, 'rotateX(45deg)'] as [number, string]),
		);
	});

	it('adds perspective by concatenating, accumulates by adding reciprocals', () => {
		const want = (v: [number, string][]) => v;
		compose(
			'perspective(10px)',
			['add', 'perspective(10px)'],
			['add', 'perspective(50px)'],
			want([
				[-0.5, 'perspective(4.12px)'],
				[0, 'perspective(5px)'],
				[0.25, 'perspective(5.45px)'],
				[0.5, 'perspective(6.15px)'],
				[0.75, 'perspective(7.06px)'],
				[1, 'perspective(8.33px)'],
				// The second perspective would be perspective(-50px): it is none, and the first stays.
				[1.5, 'perspective(10px)'],
			]),
		);
		compose(
			'perspective(10px)',
			['accum', 'perspective(10px)'],
			['accum', 'perspective(50px)'],
			want([
				[-0.5, 'perspective(4.12px)'],
				[0, 'perspective(5px)'],
				[0.5, 'perspective(6.15px)'],
				[1, 'perspective(8.33px)'],
				[1.5, 'perspective(12.5px)'],
			]),
		);
	});

	it('multiplies scales on addition and sums them around 1 on accumulation', () => {
		for (const axis of ['X', 'Y', 'Z']) {
			compose(
				`scale${axis}(2)`,
				['add', `scale${axis}(3)`],
				['add', `scale${axis}(4)`],
				[
					[-0.5, `scale${axis}(5)`],
					[0, `scale${axis}(6)`],
					[0.25, `scale${axis}(6.5)`],
					[1, `scale${axis}(8)`],
					[1.5, `scale${axis}(9)`],
				],
			);
			compose(
				`scale${axis}(2)`,
				['accum', `scale${axis}(3)`],
				['accum', `scale${axis}(4)`],
				[
					[-0.5, `scale${axis}(3.5)`],
					[0, `scale${axis}(4)`],
					[1, `scale${axis}(5)`],
					[1.5, `scale${axis}(5.5)`],
				],
			);
		}
		// scale and scaleZ share the scale3d primitive.
		compose(
			'scale(2, 4)',
			['accum', 'scaleZ(3)'],
			['accum', 'scaleZ(4)'],
			[
				[-0.5, 'scale3d(2, 4, 2.5)'],
				[0, 'scale3d(2, 4, 3)'],
				[1, 'scale3d(2, 4, 4)'],
				[1.5, 'scale3d(2, 4, 4.5)'],
			],
		);
		expect(combine('transform', 'accum', 'scale(2, 4)', 'scaleZ(3)', 1)).toBe(
			norm('transform', 'scale3d(2, 4, 3)'),
		);
	});

	it('accumulates rotations by adding angles, and across axes by composing', () => {
		for (const axis of ['X', 'Y', 'Z']) {
			compose(
				`rotate${axis}(20deg)`,
				['add', `rotate${axis}(40deg)`],
				['add', `rotate${axis}(60deg)`],
				[
					[-0.5, `rotate${axis}(50deg)`],
					[0, `rotate${axis}(60deg)`],
					[1, `rotate${axis}(80deg)`],
					[1.5, `rotate${axis}(90deg)`],
				],
			);
			compose(
				`rotate${axis}(20deg)`,
				['accum', `rotate${axis}(40deg)`],
				['accum', `rotate${axis}(60deg)`],
				[
					[-0.5, `rotate${axis}(50deg)`],
					[0, `rotate${axis}(60deg)`],
					[1, `rotate${axis}(80deg)`],
					[1.5, `rotate${axis}(90deg)`],
				],
			);
		}
		compose(
			'rotate(45deg) skew(10deg, 20deg)',
			['add', 'rotate(45deg)'],
			['add', 'rotate(225deg)'],
			[
				[-0.5, 'rotate(45deg) skew(10deg, 20deg) rotate(-45deg)'],
				[0, 'rotate(45deg) skew(10deg, 20deg) rotate(45deg)'],
				[0.75, 'rotate(45deg) skew(10deg, 20deg) rotate(180deg)'],
				[1.5, 'rotate(45deg) skew(10deg, 20deg) rotate(315deg)'],
			],
		);
		compose(
			'rotate(45deg) skew(10deg, 20deg)',
			['accum', 'rotate(45deg)'],
			['accum', 'rotate(225deg)'],
			[
				[-0.5, 'rotate(0deg) skew(10deg, 20deg)'],
				[0, 'rotate(90deg) skew(10deg, 20deg)'],
				[0.5, 'rotate(180deg) skew(10deg, 20deg)'],
				[1.5, 'rotate(360deg) skew(10deg, 20deg)'],
			],
		);
		// The rotate functions share the rotate3d primitive: different axes compose, as concatenation does.
		compose(
			'rotateX(45deg)',
			['accum', 'rotateY(30deg)'],
			['accum', 'rotateY(70deg)'],
			[
				[-0.5, 'rotateX(45deg) rotateY(10deg)'],
				[0, 'rotateX(45deg) rotateY(30deg)'],
				[0.5, 'rotateX(45deg) rotateY(50deg)'],
				[1.5, 'rotateX(45deg) rotateY(90deg)'],
			],
		);
	});

	it('adds skews by concatenation and accumulates their angles', () => {
		compose(
			'skewX(10deg)',
			['add', 'skewX(30deg)'],
			['add', 'skewX(50deg)'],
			[
				[-0.5, 'skewX(10deg) skewX(20deg)'],
				[0.5, 'skewX(10deg) skewX(40deg)'],
				[1.5, 'skewX(10deg) skewX(60deg)'],
			],
		);
		compose(
			'skew(10deg, 20deg)',
			['add', 'skew(30deg, 10deg)'],
			['add', 'skew(50deg, 50deg)'],
			[
				[-0.5, 'skew(10deg, 20deg) skew(20deg, -10deg)'],
				[0.5, 'skew(10deg, 20deg) skew(40deg, 30deg)'],
				[1.5, 'skew(10deg, 20deg) skew(60deg, 70deg)'],
			],
		);
		compose(
			'skewX(45deg)',
			['accum', 'skewX(30deg)'],
			['accum', 'skewX(70deg)'],
			[
				[-0.5, 'skewX(55deg)'],
				[0, 'skewX(75deg)'],
				[1, 'skewX(115deg)'],
				[1.5, 'skewX(135deg)'],
			],
		);
		compose(
			'skew(10deg, 45deg)',
			['accum', 'skew(20deg, 30deg)'],
			['accum', 'skew(40deg, 70deg)'],
			[
				[-0.5, 'skew(20deg, 55deg)'],
				[0, 'skew(30deg, 75deg)'],
				[1.5, 'skew(60deg, 135deg)'],
			],
		);
		// skewX and skewY are different primitives: they accumulate as matrices.
		compose(
			'skewX(45deg)',
			['accum', 'skewY(45deg)'],
			['accum', 'skewY(45deg)'],
			[[0.5, 'matrix(1, 1, 0.5, 1.5, 0, 0)']],
		);
	});

	it('adds translations by concatenation and accumulates their lengths', () => {
		compose(
			'translate(10px, 20px)',
			['add', 'translate(100px, 200px)'],
			['add', 'translate(200px, 400px)'],
			[
				[-0.5, 'translate(60px, 120px)'],
				[0.25, 'translate(135px, 270px)'],
				[1.5, 'translate(260px, 520px)'],
			],
		);
		compose(
			'translateX(100px) rotate(90deg)',
			['add', 'translateX(100px)'],
			['add', 'translateX(200px)'],
			[
				[-0.5, 'translateX(100px) rotate(90deg) translateX(50px)'],
				[1, 'translateX(100px) rotate(90deg) translateX(200px)'],
			],
		);
		for (const axis of ['X', 'Y', 'Z']) {
			compose(
				`translate${axis}(100px)`,
				['accum', `translate${axis}(50px)`],
				['accum', `translate${axis}(250px)`],
				[
					[-0.5, `translate${axis}(50px)`],
					[0, `translate${axis}(150px)`],
					[1, `translate${axis}(350px)`],
					[1.5, `translate${axis}(450px)`],
				],
			);
		}
		// translate and translateZ share the translate3d primitive.
		compose(
			'translate(100px, 50px)',
			['accum', 'translateZ(50px)'],
			['accum', 'translateZ(250px)'],
			[
				[-0.5, 'translate3d(100px, 50px, -50px)'],
				[0, 'translate3d(100px, 50px, 50px)'],
				[1.5, 'translate3d(100px, 50px, 350px)'],
			],
		);
		compose(
			'translateX(100px) rotate(90deg)',
			['accum', 'translateX(100px)'],
			['accum', 'translateX(200px)'],
			[
				[-0.5, 'translateX(150px) rotate(90deg)'],
				[0, 'translateX(200px) rotate(90deg)'],
				[1.5, 'translateX(350px) rotate(90deg)'],
			],
		);
	});

	it('adds matrices by concatenation and accumulates them by decomposition', () => {
		compose(
			'matrix(0, 1, -1, 0, 100, 0)',
			['add', 'matrix(1, 0, 0, 1, 100, 0)'],
			['add', 'matrix(1, 0, 0, 1, 200, 0)'],
			[
				[-0.5, 'matrix(0, 1, -1, 0, 100, 50)'],
				[0, 'matrix(0, 1, -1, 0, 100, 100)'],
				[1.5, 'matrix(0, 1, -1, 0, 100, 250)'],
			],
		);
		compose(
			'matrix(0, 1, -1, 0, 100, 0)',
			['accum', 'matrix(1, 0, 0, 1, 100, 0)'],
			['accum', 'matrix(1, 0, 0, 1, 200, 0)'],
			[
				[-0.5, 'matrix(0, 1, -1, 0, 150, 0)'],
				[0, 'matrix(0, 1, -1, 0, 200, 0)'],
				[1.5, 'matrix(0, 1, -1, 0, 350, 0)'],
			],
		);
		// matrix3d with a rotation about an arbitrary axis.
		const underlying = `matrix3d(${matrixOf('translateX(100px) rotate3d(1, 1, 0, 45deg)').join(',')})`;
		compose(
			underlying,
			['accum', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1)'],
			['accum', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 200, 0, 0, 1)'],
			[
				[-0.5, 'translateX(150px) rotate3d(1, 1, 0, 45deg)'],
				[0, 'translateX(200px) rotate3d(1, 1, 0, 45deg)'],
				[1.5, 'translateX(350px) rotate3d(1, 1, 0, 45deg)'],
			],
		);
		compose(
			underlying,
			['add', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1)'],
			['add', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 200, 0, 0, 1)'],
			[
				[-0.5, 'translateX(100px) rotate3d(1, 1, 0, 45deg) translateX(50px)'],
				[1.5, 'translateX(100px) rotate3d(1, 1, 0, 45deg) translateX(250px)'],
			],
		);
		// A non-invertible matrix can't be accumulated: the keyframe's value replaces the underlying one.
		expect(
			combine('transform', 'accum', 'matrix(1, 1, 0, 0, 0, 100)', 'matrix(1, 0, 0, 1, 100, 0)', 1),
		).toBeNull();
		compose(
			'matrix(1, 1, 0, 0, 0, 100)',
			['accum', 'matrix(1, 0, 0, 1, 100, 0)'],
			['accum', 'matrix(1, 0, 0, 1, 200, 0)'],
			[
				[-0.5, 'matrix(1, 0, 0, 1, 50, 0)'],
				[1, 'matrix(1, 0, 0, 1, 200, 0)'],
				[1.5, 'matrix(1, 0, 0, 1, 250, 0)'],
			],
		);
		// Addition is concatenation, so it holds for a non-invertible matrix too.
		compose(
			'matrix(1, 1, 0, 0, 0, 100)',
			['add', 'matrix(1, 0, 0, 1, 100, 0)'],
			['add', 'matrix(1, 0, 0, 1, 200, 0)'],
			[[0, 'matrix(1, 1, 0, 0, 100, 200)']],
		);
	});

	it('turns the iteration composite into an accumulation of t copies', () => {
		expectMatrix(
			combine('transform', 'accum', 'translateX(10px)', 'translateX(10px)', 3),
			'translateX(40px)',
		);
		expectMatrix(combine('transform', 'accum', 'scale(2)', 'scale(3)', 3), 'scale(8)');
		expectMatrix(
			combine('transform', 'accum', 'rotate(10deg)', 'rotate(10deg)', 3),
			'rotate(40deg)',
		);
		expectMatrix(combine('transform', 'accum', 'none', 'translateX(10px)', 3), 'translateX(30px)');
		expectMatrix(combine('transform', 'accum', 'translateX(10px)', 'none', 3), 'translateX(10px)');
		expectMatrix(
			combine('transform', 'accum', 'translateX(10px)', 'translateX(10px) rotate(10deg)', 2),
			'translateX(30px) rotate(20deg)',
		);
	});
});

describe('rotate, scale and translate', () => {
	const rot = (a: string, b: string, t: number) => {
		const r = at(a, b, t, 'rotate');
		expect(r, `rotate ${a} to ${b} at ${t}`).not.toBeNull();
		return r!;
	};
	const rotCase = (a: string, b: string, cases: [number, string][]) =>
		it(`rotate: ${a} to ${b}`, () => {
			for (const [t, want] of cases)
				expect(close(rotateMatrix(rot(a, b, t)), rotateMatrix(want))).toBe(true);
		});

	// css/css-transforms/animation/rotate-interpolation.html
	rotCase('100deg', '180deg', [
		[-1, '20deg'],
		[0.125, '110deg'],
		[0.875, '170deg'],
		[2, '260deg'],
	]);
	rotCase('45deg', '-1 1 0 60deg', [
		[-1, '0.447214 -0.447214 0.774597 104.478deg'],
		[0.125, '-0.136456 0.136456 0.981203 40.6037deg'],
		[0.875, '-0.70246 0.70246 0.114452 53.1994deg'],
		[1, '-0.71 0.71 0 60deg'],
		[2, '-0.637897 0.637897 -0.431479 124.975deg'],
	]);
	rotCase('none', '7 -8 9 400grad', [
		[-1, '0.5 -0.57 0.65 -400grad'],
		[0, '0.5 -0.57 0.65 0deg'],
		[0.125, '0.5 -0.57 0.65 50grad'],
		[2, '0.5 -0.57 0.65 800grad'],
	]);
	rotCase('none', '30deg', [
		[-1, '-30deg'],
		[0.25, '7.5deg'],
		[2, '60deg'],
	]);
	rotCase('100deg', '-100deg', [
		[-1, '300deg'],
		[0.25, '50deg'],
		[2, '-300deg'],
	]);
	rotCase('0 1 0 100deg', '0 1 0 -100deg', [
		[-1, '0 1 0 300deg'],
		[0.25, '0 1 0 50deg'],
		[2, '0 1 0 -300deg'],
	]);
	rotCase('1 -2.5 3.64 100deg', '1 -2.5 3.64 -100deg', [
		[-1, '0.22 -0.55 0.8 300deg'],
		[0.25, '0.22 -0.55 0.8 50deg'],
		[2, '0.22 -0.55 0.8 -300deg'],
	]);
	// The axis of the non-zero angle is used, (0, 0, 1) when both are zero.
	rotCase('1 0 0 0deg', '0 1 0 10deg', [
		[-1, '0 1 0 -10deg'],
		[0.25, '0 1 0 2.5deg'],
		[2, '0 1 0 20deg'],
	]);
	rotCase('1 1 0 90deg', '0 1 1 135deg', [
		[-1, '0.67 -0.06 -0.74 124.97deg'],
		[0.25, '0.54 0.8 0.26 94.83deg'],
		[0.75, '0.17 0.78 0.61 118.68deg'],
		[2, '0.52 -0.29 -0.81 151.04deg'],
	]);
	rotCase('0 1 0 0deg', '1 0 0 450deg', [
		[-1, '1 0 0 -450deg'],
		[0.25, '1 0 0 112.5deg'],
		[2, '1 0 0 900deg'],
	]);
	rotCase('1 0 0 450deg', '0 1 0 0deg', [
		[0.25, '1 0 0 337.5deg'],
		[2, '1 0 0 -450deg'],
	]);
	rotCase('x 90deg', 'y 90deg', [[0.5, '1 1 0 70.5288deg']]);

	it('rotate: none and the identity, and the shape of the result', () => {
		expect(at('none', 'none', 0.5, 'rotate')).toBe('none');
		expect(at('100deg', '180deg', 0.5, 'rotate')).toBe('140deg');
		expect(at('x 0deg', 'x 90deg', 0.5, 'rotate')).toBe(norm('rotate', '1 0 0 45deg'));
	});

	// css/css-transforms/animation/rotate-composition.html: addition composes the rotations.
	const rotAdd = (underlying: string, add: string, expected: string) =>
		expect(
			close(rotateMatrix(combine('rotate', 'add', underlying, add, 1)!), rotateMatrix(expected)),
			`${underlying} + ${add}`,
		).toBe(true);
	it('rotate: adds by composing', () => {
		rotAdd('100deg', '10deg', '110deg');
		rotAdd('1 0 0 200deg', '1 0 0 -100deg', '1 0 0 100deg');
		rotAdd('1 2 3 40deg', '2 4 6 10deg', '0.27 0.53 0.8 50deg');
		rotAdd('1 2 3 270deg', '1 2 3 90deg', '0deg');
		rotAdd('x 90deg', 'y 90deg', '0.57735 0.57735 0.57735 120deg');
		rotAdd('none', '2 4 6 270deg', '0.27 0.53 0.8 270deg');
		rotAdd('1 2 3 90deg', 'none', '1 2 3 90deg');
	});

	const sc = (a: string, b: string, t: number) => at(a, b, t, 'scale')!;
	it('scale: pads missing factors with 1 (scale-interpolation.html)', () => {
		expect(sc('-10 5', '10 -5', 0.25)).toBe(norm('scale', '-5 2.5'));
		expect(sc('2 30 400', '10 110 1200', 0.125)).toBe(norm('scale', '3 40 500'));
		expect(sc('2 30 400', '10 110 1200', -1)).toBe(norm('scale', '-6 -50 -400'));
		expect(sc('26 17 9', '2 1', 0.125)).toBe(norm('scale', '23 15 8'));
		expect(sc('26 17 9', '2 1', 2)).toBe(norm('scale', '-22 -15 -7'));
		expect(sc('1', '10 -5 0', 0.25)).toBe(norm('scale', '3.25 -0.5 0.75'));
		expect(sc('1', '10 -5 0', 2)).toBe(norm('scale', '19 -11 -1'));
		expect(sc('-10 5 1', '1', 0.25)).toBe(norm('scale', '-7.25 4'));
		expect(sc('-10 5 1', '1', -1)).toBe(norm('scale', '-21 9'));
		expect(sc('none', 'none', 0.5)).toBe('none');
		expect(sc('none', '4 3 2', 0.125)).toBe(norm('scale', '1.375 1.25 1.125'));
		expect(sc('none', '4 3 2', 0)).toBe(norm('scale', '1'));
		expect(sc('4 3 2', 'none', 1)).toBe(norm('scale', '1'));
		expect(sc('2 0.5 1', 'none', 0.25)).toBe(norm('scale', '1.75 0.625'));
	});

	it('scale: adds by multiplying and accumulates around 1 (scale-composition.html)', () => {
		const add = (a: string, b: string) => combine('scale', 'add', a, b, 1);
		expect(add('2 1', '3 1')).toBe(norm('scale', '6 1'));
		expect(add('1 2 3', '4 5 6')).toBe(norm('scale', '4 10 18'));
		expect(add('none', '4 5 6')).toBe(norm('scale', '4 5 6'));
		expect(add('1 2 3', 'none')).toBe(norm('scale', '1 2 3'));
		expect(combine('scale', 'accum', '2 3', '4 5', 1)).toBe(norm('scale', '5 7'));
		expect(combine('scale', 'accum', '2', '3', 3)).toBe(norm('scale', '8'));
		expect(at(add('1 2 3', '4 5 6')!, '7 8 9', -0.5, 'scale')).toBe(norm('scale', '2.5 11 22.5'));
		expect(at(add('1 2 3', '4 5 6')!, 'none', 1.5, 'scale')).toBe(norm('scale', '-0.5 -3.5 -7.5'));
	});

	const tr = (a: string, b: string, t: number) => at(a, b, t, 'translate')!;
	/** translate with the zero y and z the serializer leaves out removed, to compare with the WPT's text. */
	const trimmed = (text: string) => text.replace(/( 0px)+$/, '');
	it('translate: pads missing lengths with 0px (translate-interpolation.html)', () => {
		expect(trimmed(tr('-100px', '100px', 0.25))).toBe('-50px');
		expect(trimmed(tr('-100%', '100%', 0.25))).toBe('-50%');
		expect(trimmed(tr('-100px -50px', '100px 50px', 0.25))).toBe('-50px -25px');
		expect(tr('220px 240px 260px', '300px 400px 500px', 0.125)).toBe('230px 260px 290px');
		expect(tr('0px', '-100px -50px 100px', 0.25)).toBe('-25px -12.5px 25px');
		expect(tr('-100px -50px 100px', '0px', 0.75)).toBe('-25px -12.5px 25px');
		expect(tr('480px 400px 320px', '240% 160%', 0.125)).toBe(
			norm('translate', 'calc(30% + 420px) calc(20% + 350px) 280px'),
		);
		expect(tr('480px 400px 320px', '240% 160%', 2)).toBe(
			norm('translate', 'calc(480% - 480px) calc(320% - 400px) -320px'),
		);
		expect(trimmed(tr('none', 'none', 0.5))).toBe('none');
		expect(trimmed(tr('none', '8px 80% 800px', 0))).toBe('0px 0%');
		expect(tr('none', '8px 80% 800px', 2)).toBe(norm('translate', '16px 160% 1600px'));
		expect(trimmed(tr('none', '20px', 0.25))).toBe('5px');
		expect(trimmed(tr('200px 100px 400px', 'none', 1))).toBe('0px');
	});

	it('translate: adds the lengths (translate-composition.html)', () => {
		const add = (a: string, b: string) => combine('translate', 'add', a, b, 1)!;
		// WPT keeps the zero percentage term (calc(50px + 0%)); combineCalc drops it, which lays out the same.
		expect(add('100px 200px 300px', '-50px 50%')).toBe(
			norm('translate', '50px calc(50% + 200px) 300px'),
		);
		expect(trimmed(add('none', '100px'))).toBe('100px');
		expect(add('80px 20px', '0px 40px 60px')).toBe('80px 60px 60px');
		expect(add('100px 200px 300px', '200px 50% 100px')).toBe(
			norm('translate', '300px calc(50% + 200px) 400px'),
		);
	});
});
