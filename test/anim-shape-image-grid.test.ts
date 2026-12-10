/* oxlint-disable bombshell-dev/max-params -- the helpers keep the probe's positional (prop, a, b, t) shape. */
// Combining shapes, images, track lists, fit-content(), visual boxes and corner shapes (engine/anim-type-*.zena),
// through the probe's animCombineProbe. Expected values are the ones the WPT interpolation files give, ported
// per rule; where the engine's computed form differs from a browser's serialization (calc() term order, zero terms
// dropped, `inset(10px)` kept short) the expectation is the engine's own compile of the same value.
import { describe, expect, it } from 'vitest';
import { atomText, input } from './probe.ts';
import { css, decode, ProbeError, valueProbe } from './values.ts';
import type { ValueProbe } from './values.ts';

interface AnimProbe extends ValueProbe {
	animCombineProbe(prop: number, op: number, a: number, b: number): number;
}

const OP = { interp: 0, add: 1, accum: 2 } as const;

function setup() {
	const x = valueProbe() as AnimProbe;
	const ids = new Map<string, number>();
	// The regions are placed by the first inbuf.
	input(x, ' ');
	for (let p = 0; p < x.probePropCount(); p++) ids.set(atomText(x, x.probePropName(p)), p);
	// fill-image and stroke-image take an <image> in Fill and Stroke 3, which the engine's <paint> grammar doesn't yet:
	// their values are parsed as background-image's, which is the same <image>#.
	const parsedAs = (prop: string) =>
		prop === 'fill-image' || prop === 'stroke-image' ? 'background-image' : prop;
	const value = (prop: string, text: string) => {
		const r = x.probeValue(input(x, `${parsedAs(prop)}: ${text}`));
		if (r < 0) throw new ProbeError(`probeValue(${prop}: ${text})`, r);
		return r;
	};
	/** text as the engine compiles and serializes it. */
	const norm = (prop: string, text: string) => css(decode(x, value(prop, text)));
	/** Combines a and b of prop by op at t, as CSS text, or null when they don't combine. */
	const run = (prop: string, op: keyof typeof OP, a: string, b: string, t: number) => {
		const ra = value(prop, a);
		const rb = value(prop, b);
		new DataView(x.memory.buffer, x.inbuf(8), 8).setFloat64(0, t, true);
		const r = x.animCombineProbe(ids.get(prop)!, OP[op], ra, rb);
		if (r < -1) throw new ProbeError('animCombineProbe', r);
		return r < 0 ? null : css(decode(x, r));
	};
	/** at(prop, from, to) gives f(t): the interpolation at t as CSS text, null when the pair doesn't combine. */
	const interp = (prop: string, a: string, b: string) => (t: number) =>
		run(prop, 'interp', a, b, t);
	/** Asserts each [t, expected text] of the interpolation, expected as the engine compiles it. */
	const expectAt = (prop: string, a: string, b: string, rows: [number, string][]) => {
		const f = interp(prop, a, b);
		for (const [t, want] of rows) expect([t, f(t)]).toEqual([t, norm(prop, want)]);
	};
	/** Asserts the pair doesn't combine at any t. */
	const expectDiscrete = (prop: string, a: string, b: string) => {
		for (const t of [-0.5, 0, 0.3, 0.5, 0.7, 1, 1.5])
			expect([t, run(prop, 'interp', a, b, t)]).toEqual([t, null]);
	};
	const expectAdd = (prop: string, a: string, b: string, want: string | null, t = 1) =>
		expect(run(prop, 'add', a, b, t)).toEqual(want === null ? null : norm(prop, want));
	return { norm, run, interp, expectAt, expectDiscrete, expectAdd };
}

const { run, norm, expectAt, expectDiscrete, expectAdd } = setup();

describe('corner-shape', () => {
	// css-borders/corner-shape/corner-shape-interpolation.html, to the two decimals WPT compares at.
	const k = (prop: string, a: string, b: string, t: number) => {
		const text = run(prop, 'interp', a, b, t);
		expect(text).not.toBeNull();
		// An end's own value stays as written: the keywords are their K.
		const KEYWORD: Record<string, string> = {
			bevel: 'superellipse(0)',
			round: 'superellipse(1)',
			scoop: 'superellipse(-1)',
			squircle: 'superellipse(2)',
			square: 'superellipse(infinity)',
			notch: 'superellipse(-infinity)',
		};
		const m = /^superellipse\((.*)\)$/.exec(KEYWORD[text!] ?? text!);
		expect(m).not.toBeNull();
		return m![1] === 'infinity' || m![1] === '-infinity' ? m![1] : Number(Number(m![1]).toFixed(2));
	};

	it('interpolates the normalized half corner of K', () => {
		const p = 'corner-top-left-shape';
		expect([-0.3, 0, 0.6, 1, 1.5].map((t) => k(p, 'round', 'bevel', t))).toEqual([
			1.4, 1, 0.36, 0, -0.46,
		]);
		expect([-0.3, 0, 0.5, 0.6, 1, 1.5].map((t) => k(p, 'round', 'scoop', t))).toEqual([
			1.91, 1, 0, -0.18, -1, -2.95,
		]);
		expect([-0.3, 0, 0.6, 1, 1.5].map((t) => k(p, 'bevel', 'squircle', t))).toEqual([
			-0.45,
			0,
			0.98,
			2,
			'infinity',
		]);
	});

	it('reaches the infinite shapes and clamps there', () => {
		const p = 'corner-top-right-shape';
		expect([-0.3, 0, 0.6, 1, 1.5].map((t) => k(p, 'bevel', 'square', t))).toEqual([
			-0.69,
			0,
			1.64,
			'infinity',
			'infinity',
		]);
		expect([-0.3, 0, 0.5, 0.8, 1, 1.5].map((t) => k(p, 'notch', 'square', t))).toEqual([
			'-infinity',
			'-infinity',
			0,
			1.64,
			'infinity',
			'infinity',
		]);
		expect(
			[-0.3, 0, 0.5, 0.8, 1, 1.1].map((t) => k(p, 'superellipse(3)', 'superellipse(-2)', t)),
		).toEqual(['infinity', 3, 0.16, -0.9, -2, -2.99]);
	});

	it('takes the second value for addition and accumulation', () => {
		expect(run('corner-top-left-shape', 'add', 'round', 'bevel', 1)).toBeNull();
		expect(run('corner-top-left-shape', 'accum', 'round', 'bevel', 2)).toBeNull();
	});
});

describe('basic shapes', () => {
	const clip = (a: string, b: string, rows: [number, string][]) =>
		expectAt('clip-path', a, b, rows);
	const none = (a: string, b: string) => expectDiscrete('clip-path', a, b);

	// css-masking/animations/clip-path-interpolation-001.html
	it('interpolates circle() and ellipse() radii and position', () => {
		clip('circle(100% at 0% 0%)', 'circle(50% at 25% 25%)', [
			[-0.3, 'circle(115% at -7.5% -7.5%)'],
			[0.3, 'circle(85% at 7.5% 7.5%)'],
			[1.5, 'circle(25% at 37.5% 37.5%)'],
		]);
		clip('ellipse(100% 100% at 0% 0%)', 'ellipse(50% 50% at 25% 25%)', [
			[0.6, 'ellipse(70% 70% at 15% 15%)'],
		]);
	});

	// clip-path-interpolation-002.html: keywords in the position, a negative radius.
	it('reads positions as offsets from the top left, and raises radii to zero', () => {
		clip('circle(10px at 25px 75%)', 'circle(50px at 50px center)', [
			[-0.3, 'circle(0px at 17.5px 82.5%)'],
			[0.3, 'circle(22px at 32.5px 67.5%)'],
			[1, 'circle(50px at 50px 50%)'],
		]);
		clip('ellipse(10px 20px at 25px 75px)', 'ellipse(50px 100px at 50px 50px)', [
			[-0.3, 'ellipse(0px 0px at 17.5px 82.5px)'],
			[1.5, 'ellipse(70px 140px at 62.5px 37.5px)'],
		]);
		// clip-path-interpolation-001.html: an edge offset is measured from the far edge.
		clip('circle(25% at right 5% bottom 15px)', 'circle(45% at right 25% bottom 35px)', [
			[0.25, 'circle(30% at 90% calc(100% - 20px))'],
		]);
	});

	it('never combines a keyword radius', () => {
		none('circle(farthest-side at 25px 75%)', 'circle(farthest-side at 50px center)');
		none('circle(closest-side at 10px 20px)', 'circle(farthest-side at 30px 40px)');
		none('circle(50px at 10px 20px)', 'circle(farthest-side at 30px 40px)');
		none(
			'ellipse(closest-side farthest-side at 10px 20px)',
			'ellipse(farthest-side closest-side at 30px 40px)',
		);
		none('ellipse(50px closest-side at 10px 20px)', 'ellipse(150px farthest-side at 30px 40px)');
	});

	it('combines inset() with its radii, and mixes units as calc()', () => {
		clip('inset(100%)', 'inset(120%)', [
			[-0.3, 'inset(94%)'],
			[1.5, 'inset(130%)'],
		]);
		clip(
			'inset(1px 2px 3px 4px round 10px 20px 30px 40px / 50px 60px 70px 80px)',
			'inset(101px 102px 103px 104px round 110px 120px 130px 140px / 150px 160px 170px 180px)',
			[
				[-0.3, 'inset(-29px -28px -27px -26px round 0px 0px 0px 10px / 20px 30px 40px 50px)'],
				[0.3, 'inset(31px 32px 33px 34px round 40px 50px 60px 70px / 80px 90px 100px 110px)'],
			],
		);
		clip('inset(1px 2px round 100px 200px)', 'inset(101px 102px 101px 102px)', [
			[-0.3, 'inset(-29px -28px round 130px 260px)'],
			[0.3, 'inset(31px 32px round 70px 140px)'],
			[1, 'inset(101px 102px)'],
			[1.5, 'inset(151px 152px)'],
		]);
		clip('inset(20px)', 'inset(40%)', [
			[0.3, 'inset(calc(14px + 12%))'],
			[1, 'inset(40%)'],
		]);
	});

	it('computes rect() and xywh() to inset()', () => {
		clip('xywh(5px 5px 150% 150%)', 'xywh(10px 10px 100% 100%)', [
			[0, 'inset(5px calc(100% - 5px - 150%) calc(100% - 5px - 150%) 5px)'],
			[1, 'inset(10px calc(0% - 10px) calc(0% - 10px) 10px)'],
		]);
		clip('rect(10px 100px 50% 10%)', 'rect(50px 200px 90% 50%)', [
			[0.125, 'inset(15px calc(100% - 112.5px) 45% 15%)'],
			[2, 'inset(90px calc(100% - 300px) -30% 90%)'],
		]);
		clip('rect(auto auto auto auto)', 'rect(80% 20% 20% 80%)', [
			[0, 'inset(0%)'],
			[0.125, 'inset(10%)'],
			[-1, 'inset(-80%)'],
			[2, 'inset(160%)'],
		]);
		// Whether the pair is rect() or inset() doesn't matter.
		clip('inset(10px 20px 30px 40px)', 'rect(50px 80% 90% 100px)', [
			[1, 'inset(50px 20% 10% 100px)'],
		]);
	});

	it('combines polygon() with the same fill rule and vertex count', () => {
		clip(
			'polygon(nonzero, 0px 0px, 25px 25px, 50px 50px)',
			'polygon(nonzero, 25px 25px, 50px 50px, 75px 75px)',
			[
				[-0.3, 'polygon(nonzero, -7.5px -7.5px, 17.5px 17.5px, 42.5px 42.5px)'],
				[0.6, 'polygon(nonzero, 15px 15px, 40px 40px, 65px 65px)'],
			],
		);
		clip('polygon(10px 20%, 30px 40%)', 'polygon(110px 120%, 130px 140%)', [
			[-0.3, 'polygon(-20px -10%, 0px 10%)'],
			[1.5, 'polygon(160px 170%, 180px 190%)'],
		]);
		clip('polygon(evenodd, 10px 20px)', 'polygon(evenodd, 110px 120px)', [
			[0.3, 'polygon(evenodd, 40px 50px)'],
		]);
		clip(
			'polygon(round 10px, 0px 0px, 100px 0px, 100px 100px)',
			'polygon(round 30px, 50px 50px, 150px 50px, 150px 150px)',
			[
				[-0.3, 'polygon(round 4px, -15px -15px, 85px -15px, 85px 85px)'],
				[1.5, 'polygon(round 40px, 75px 75px, 175px 75px, 175px 175px)'],
			],
		);
		clip(
			'polygon(round 0px, 0px 0px, 100px 0px, 100px 100px)',
			'polygon(round 20px, 0px 0px, 100px 0px, 100px 100px)',
			[
				[0, 'polygon(0px 0px, 100px 0px, 100px 100px)'],
				[0.5, 'polygon(round 10px, 0px 0px, 100px 0px, 100px 100px)'],
			],
		);
		clip(
			'polygon(0px 0px, 100px 0px, 100px 100px)',
			'polygon(round 20px, 0px 0px, 100px 0px, 100px 100px)',
			[[0.5, 'polygon(round 10px, 0px 0px, 100px 0px, 100px 100px)']],
		);
		none('polygon(evenodd, 10px 20px)', 'polygon(nonzero, 110px 120px)');
		none('polygon(evenodd, 10px 20px)', 'polygon(110px 120px)');
		none('polygon(10px 20px, 30px 40px)', 'polygon(110px 120px)');
	});

	it('flips between different functions and non-shapes', () => {
		none('none', 'ellipse(100% 100% at 0% 0%)');
		none('url("/clip-source")', 'ellipse(100% 100% at 0% 0%)');
		none('circle(50% at 0% 0%)', 'ellipse(50% 50% at 0% 0%)');
		none('circle(50% at 0% 0%)', 'inset(10px)');
		none('inset(10px)', 'polygon(0px 0px)');
		expect(run('clip-path', 'interp', 'none', 'none', 0.5)).toBe('none');
	});

	// clip-path-geometry-box-interpolation.html
	it('needs the same reference box', () => {
		none('circle(10px) border-box', 'circle(30px) content-box');
		none('circle(20px)', 'circle(20px) padding-box');
		clip('circle(10px) margin-box', 'circle(30px) margin-box', [
			[-0.1, 'circle(8px) margin-box'],
			[0.4, 'circle(18px) margin-box'],
		]);
		// An omitted box is the default: border-box for clip-path, margin-box for shape-outside.
		clip('circle(10px)', 'circle(30px) border-box', [[0.5, 'circle(20px) border-box']]);
		expectAt('shape-outside', 'circle(10px)', 'circle(30px) margin-box', [
			[0.5, 'circle(20px) margin-box'],
		]);
		expectDiscrete('shape-outside', 'circle(10px)', 'circle(30px) border-box');
	});

	// css-shapes/animation/shape-outside-composition.html and clip-path-composition.html
	it('adds and accumulates componentwise', () => {
		expectAdd(
			'clip-path',
			'circle(100px at 25px 25%)',
			'circle(10px at 25px 75%)',
			'circle(110px at 50px 100%)',
		);
		expectAdd(
			'clip-path',
			'circle(100px at 20px 20%)',
			'circle(50px at 50px 50%)',
			'circle(150px at 70px 70%)',
		);
		expectAdd(
			'clip-path',
			'ellipse(10px 20px at 30px 40px)',
			'ellipse(40px 30px at 20px 10px)',
			'ellipse(50px 50px at 50px 50px)',
		);
		expectAdd('clip-path', 'inset(20px)', 'inset(20px)', 'inset(40px)');
		expectAdd(
			'clip-path',
			'inset(1px 2px round 100px 200px)',
			'inset(1px 2px round 100px 200px)',
			'inset(2px 4px round 200px 400px)',
		);
		expectAdd(
			'clip-path',
			'polygon(10px 20%, 30px 40%)',
			'polygon(10px 20%, 30px 40%)',
			'polygon(20px 40%, 60px 80%)',
		);
		// A keyword radius doesn't add, so the second value stays.
		expectAdd(
			'clip-path',
			'circle(farthest-side at 25px 75%)',
			'circle(farthest-side at 25px 75%)',
			null,
		);
		expectAdd('clip-path', 'ellipse(25px 75%)', 'ellipse()', null);
	});
});

describe('shape() and path()', () => {
	const clip = (a: string, b: string, rows: [number, string][]) =>
		expectAt('clip-path', a, b, rows);
	const none = (a: string, b: string) => expectDiscrete('clip-path', a, b);

	// css-masking/animations/clip-path-interpolation-shape.html
	it('combines shape() commands of the same kind', () => {
		clip(
			'shape(from 5% 5px, hline to 5%, vline to -5px, close)',
			'shape(from 15% 15px, hline to 25%, vline to -15px, close)',
			[
				[-0.3, 'shape(from 2% 2px, hline to -1%, vline to -2px, close)'],
				[0.5, 'shape(from 10% 10px, hline to 15%, vline to -10px, close)'],
				[1.5, 'shape(from 20% 20px, hline to 35%, vline to -20px, close)'],
			],
		);
		clip(
			'shape(from 5% 5px, curve to 10% 10px with 0% 80px, curve to 30% 20px with 20% 50px / 25% 70px)',
			'shape(from 15% 15px, curve to 20% 0px with 10% 60px, curve to 20% 30px with 30% 40px / -5% 100px)',
			[
				[
					-0.3,
					'shape(from 2% 2px, curve to 7% 13px with -3% 86px, curve to 33% 17px with 17% 53px / 34% 61px)',
				],
				[
					0.5,
					'shape(from 10% 10px, curve to 15% 5px with 5% 70px, curve to 25% 25px with 25% 45px / 10% 85px)',
				],
			],
		);
		clip(
			'shape(from 5% 5px, curve by 10% 10px with 0% 80px)',
			'shape(from 15% 15px, curve by 20% 0px with 10% 60px)',
			[[0.5, 'shape(from 10% 10px, curve by 15% 5px with 5% 70px)']],
		);
		clip(
			'shape(from 5% 5px, smooth to 10% 10px with 0% 80px, smooth to 30% 20px)',
			'shape(from 15% 15px, smooth to 20% 0px with 10% 60px, smooth to 20% 30px)',
			[[0.5, 'shape(from 10% 10px, smooth to 15% 5px with 5% 70px, smooth to 25% 25px)']],
		);
		clip(
			'shape(from 5px -5%, hline to 10px, vline by 10rem, hline by 8.25px, close, vline by 3pt)',
			'shape(from -5px 5px, hline to 20px, vline by 10%, hline by 1em, close, vline by 6pt)',
			[],
		);
	});

	it('combines arcs, with cw and large for the progress between the ends', () => {
		clip(
			'shape(from 5% 5px, arc to 15% -15px of 10px 20px, arc by 15% -5px of 30px cw rotate 30deg large, arc to 25% 20px of 10px 5px small)',
			'shape(from 15% 15px, arc to 5% -25px of 20px 30px, arc by 25% -15px of 20px cw rotate 270deg small, arc to 25% 20px of 10px 5px small cw)',
			[
				[
					-0.3,
					'shape(from 2% 2px, arc to 18% -12px of 7px 17px, arc by 12% -2px of 33px cw large rotate -42deg, arc to 25% 20px of 10px 5px)',
				],
				[
					0.3,
					'shape(from 8% 8px, arc to 12% -18px of 13px 23px, arc by 18% -8px of 27px cw large rotate 102deg, arc to 25% 20px of 10px 5px cw)',
				],
				[
					1,
					'shape(from 15% 15px, arc to 5% -25px of 20px 30px, arc by 25% -15px of 20px cw rotate 270deg, arc to 25% 20px of 10px 5px cw)',
				],
			],
		);
	});

	it('needs the same commands, by or to, and control points', () => {
		none('shape(from 10px 10px, move to 10% 10%)', 'shape(from 10px 10px, close)');
		none('shape(from 10px 10px, line to 1px 1px)', 'shape(from 10px 10px, line by 1px 1px)');
		none('shape(from 10px 10px, line to 1px 1px)', 'shape(from 10px 10px, move to 1px 1px)');
		none(
			'shape(from 0px 0px, curve to 1px 1px with 2px 2px)',
			'shape(from 0px 0px, curve to 1px 1px with 2px 2px / 3px 3px)',
		);
		none('shape(nonzero from 10px 10px, move to 10% 10%)', 'path(evenodd, "M0 0 M20 20")');
		none('shape(evenodd from 10px 10px, close)', 'shape(from 10px 10px, close)');
		none('shape(from 10px 10px, move to 10% 10%)', 'path("M10 10 z")');
		none('path("M 10 10 M 10 10")', 'shape(from 10px 10px, close)');
		none('path("M 10 10 h 5")', 'shape(from 10px 10px, hline to 5px)');
	});

	it('takes the first, second and no arc flag the way the pair needs', () => {
		const f = (t: number) =>
			run(
				'clip-path',
				'interp',
				'shape(from 0px 0px, arc to 1px 1px of 5px ccw small)',
				'shape(from 0px 0px, arc to 1px 1px of 5px cw large)',
				t,
			);
		expect(f(-0.5)).toBe(norm('clip-path', 'shape(from 0px 0px, arc to 1px 1px of 5px)'));
		expect(f(0.5)).toBe(norm('clip-path', 'shape(from 0px 0px, arc to 1px 1px of 5px cw large)'));
		expect(f(1.5)).toBe(norm('clip-path', 'shape(from 0px 0px, arc to 1px 1px of 5px cw large)'));
		expectAdd(
			'clip-path',
			'shape(from 0px 0px, arc to 1px 1px of 5px)',
			'shape(from 0px 0px, arc to 1px 1px of 5px cw)',
			null,
		);
	});

	// css-shapes/animation/shape-outside-path-interpolation.html and clip-path-interpolation-shape.html
	it('combines path() with path() into path() data', () => {
		const so = (a: string, b: string, rows: [number, string][]) =>
			expectAt('shape-outside', a, b, rows);
		so('path("M 10 10 L 20 20 Z")', 'path("M 50 50 L 60 60 Z")', [
			[-0.3, 'path("M -2 -2 L 8 8 Z")'],
			[0.5, 'path("M 30 30 L 40 40 Z")'],
			[1.5, 'path("M 70 70 L 80 80 Z")'],
		]);
		so('path("M 50 60 H 70")', 'path("M 10 140 H 270")', [
			[-1, 'path("M 90 -20 H -130")'],
			[0.125, 'path("M 45 70 H 95")'],
			[2, 'path("M -30 220 H 470")'],
		]);
		so('path("M 12 34 C 5 5 45 67 89 123")', 'path("M 20 26 C 13 13 61 51 113 99")', [
			[0.5, 'path("M 16 30 C 9 9 53 59 101 111")'],
		]);
		so('path("M 12 34 S 45 67 89 123")', 'path("M 20 26 S 61 51 113 99")', [
			[0.5, 'path("M 16 30 S 53 59 101 111")'],
		]);
		so('path("M 12 34 Q 45 67 89 123")', 'path("M 20 26 Q 61 51 113 99")', [
			[0.5, 'path("M 16 30 Q 53 59 101 111")'],
		]);
		so('path("M 12 34 T 45 67")', 'path("M 20 26 T 61 51")', [[0.5, 'path("M 16 30 T 53 59")']]);
		so('path("M 5 5 A 10 20 0 0 0 15 -15")', 'path("M 15 15 A 20 30 0 0 0 5 -25")', [
			[0.5, 'path("M 10 10 A 15 25 0 0 0 10 -20")'],
		]);
		so('path("M 50 60 H 70") padding-box', 'path("M 10 140 H 270") padding-box', [
			[0.5, 'path("M 30 100 H 170") padding-box'],
		]);
		so('path("M 50 60 H 70")', 'path("M 10 140 H 270") margin-box', [
			[0.5, 'path("M 30 100 H 170") margin-box'],
		]);
		// Compact data: signs and dots separate numbers, flags need no separator, "5." is a number.
		so('path("M5,5l10-5.5.5.5")', 'path("M5,5l20-5.5 .5.5")', [
			[0.5, 'path("M 5 5 l 15 -5.5 l 0.5 0.5")'],
		]);
		so('path("M0 0 A1 1 0 1010 10")', 'path("M0 0 A3 3 0 1010 10")', [
			[0.5, 'path("M 0 0 A 2 2 0 1 0 10 10")'],
		]);
		so('path("M 0 0 L 5. 6")', 'path("M 0 0 L 7. 8")', [[0.5, 'path("M 0 0 L 6 7")']]);
		so('path("M 10 10 L 20 20")', 'path("M 10 10 L 20 20 Z")', []);
		expectDiscrete('shape-outside', 'path("M 10 10 L 20 20")', 'path("M 10 10 L 20 20 Z")');
		expectDiscrete('shape-outside', 'path("M 10 10 L 20 20")', 'path("M 10 10 H 20")');
		expectDiscrete('shape-outside', 'path(evenodd, "M 0 0 L 1 1")', 'path("M 0 0 L 1 1")');
		so('path(evenodd, "M 0 0 L 2 2")', 'path(evenodd, "M 0 0 L 4 4")', [
			[0.5, 'path(evenodd, "M 0 0 L 3 3")'],
		]);
	});

	it('combines path() with shape() into shape()', () => {
		clip(
			'shape(from 5px 5px, hline to 5px, vline to -5px, close)',
			'path("M 15 15 H 25 V -15 Z")',
			[
				[-0.3, 'shape(from 2px 2px, hline to -1px, vline to -2px, close)'],
				[0.5, 'shape(from 10px 10px, hline to 15px, vline to -10px, close)'],
				[1.5, 'shape(from 20px 20px, hline to 35px, vline to -20px, close)'],
			],
		);
		clip(
			'path("M 5 5 s 0 80 10 10 t 30 20")',
			'shape(from 15px 15px, smooth by 20px 0px with 10px 60px, smooth by 20px 30px)',
			[[0.5, 'shape(from 10px 10px, smooth by 15px 5px with 5px 70px, smooth by 25px 25px)']],
		);
		clip(
			'shape(from 5px 5px, arc to 15px -15px of 10px 20px, arc by 15px -5px of 30px cw rotate 30deg large, arc to 25px 20px of 10px 5px small)',
			'path("M 15 15 A 20,30 0 0,0 5,-25 a 20,20 270 0,1 25,-15 A 10,5 0 0,0 25 20")',
			[
				[
					0.5,
					'shape(from 10px 10px, arc to 10px -20px of 15px 25px, arc by 20px -10px of 25px 25px cw large rotate 150deg, arc to 25px 20px of 10px 5px)',
				],
			],
		);
	});
});

describe('grid track lists', () => {
	const cols = (a: string, b: string, rows: [number, string][]) =>
		expectAt('grid-template-columns', a, b, rows);
	const none = (a: string, b: string) => expectDiscrete('grid-template-columns', a, b);
	const add = (a: string, b: string, want: string | null) =>
		expectAdd('grid-template-columns', a, b, want);

	// css-grid/animation/grid-template-columns-interpolation.html
	it('does not combine lists of different length, or none', () => {
		none('1fr 1fr 1fr', '2fr 2fr');
		none('10px 20px 30px', '20px 30px');
		none('1fr 1fr 1fr', 'none');
		none('none', '20px 30px');
		none('subgrid [a]', '20px');
		none('1fr repeat(2, 2fr 30px) 1fr', '2fr repeat(2, 3fr 40px 50px) 2fr');
		none('1fr repeat(2, 2fr 30px) 1fr', '2fr repeat(3, 3fr 40px) 2fr');
		none('repeat(2, 2fr 30px)', 'repeat(4, 40px)');
		// An auto repeat has to be identical: how many tracks it makes depends on the size of the grid.
		none(
			'10px repeat(auto-fill, minmax(25px, 1fr)) 10px',
			'20px 20px repeat(auto-fill, minmax(30px, 1fr))',
		);
		none(
			'10px repeat(auto-fill, minmax(25px, 1fr)) 10px',
			'20px repeat(auto-fit, minmax(30px, 1fr)) 20px',
		);
		none(
			'10px repeat(auto-fill, minmax(25px, 1fr)) 10px',
			'20px repeat(auto-fill, minmax(35px, auto)) 20px',
		);
	});

	it('combines tracks one by one', () => {
		cols('10px 20px 30px', '20px 30px 40px', [
			[-1, '0px 10px 20px'],
			[0.4, '14px 24px 34px'],
			[2, '30px 40px 50px'],
		]);
		cols('10px 20px 30px', '20% 30% 40px', [
			[-1, 'calc(20px + -20%) calc(40px + -30%) 20px'],
			[0.4, 'calc(6px + 8%) calc(12px + 12%) 34px'],
			[2, 'calc(-10px + 40%) calc(-20px + 60%) 50px'],
		]);
		cols('1fr 1fr 1fr', '2fr auto 2fr', [
			[-1, '0fr 1fr 0fr'],
			[0.4, '1.4fr 1fr 1.4fr'],
			[0.6, '1.6fr auto 1.6fr'],
			[2, '3fr auto 3fr'],
		]);
		cols('fit-content(10px) fit-content(20px)', 'fit-content(20px) max-content', [
			[-1, 'fit-content(0px) fit-content(20px)'],
			[0.4, 'fit-content(14px) fit-content(20px)'],
			[0.6, 'fit-content(16px) max-content'],
			[2, 'fit-content(30px) max-content'],
		]);
		cols('minmax(10px, 1fr) minmax(20px, 2fr)', 'minmax(20px, 2fr) minmax(30px, auto)', [
			[-1, 'minmax(0px, 0fr) minmax(10px, 2fr)'],
			[0.4, 'minmax(14px, 1.4fr) minmax(24px, 2fr)'],
			[0.6, 'minmax(16px, 1.6fr) minmax(26px, auto)'],
			[2, 'minmax(30px, 3fr) minmax(40px, auto)'],
		]);
	});

	it('flips a track of another kind, as a whole', () => {
		cols('10px 10px 10px', '1fr fit-content(20px) minmax(20px, 2fr)', [
			[0.4, '10px 10px 10px'],
			[0.6, '1fr fit-content(20px) minmax(20px, 2fr)'],
		]);
		cols('1fr 1fr 1fr', '20px fit-content(20px) minmax(20px, 2fr)', [
			[0.4, '1fr 1fr 1fr'],
			[0.6, '20px fit-content(20px) minmax(20px, 2fr)'],
		]);
		cols('fit-content(10px)', 'minmax(20px, 2fr)', [
			[0.4, 'fit-content(10px)'],
			[0.6, 'minmax(20px, 2fr)'],
		]);
	});

	it('flips line names, and combines the tracks between them', () => {
		cols('1fr [a b] 1fr [d] 1fr', '2fr [c] auto 2fr', [
			[-1, '0fr [a b] 1fr [d] 0fr'],
			[0.4, '1.4fr [a b] 1fr [d] 1.4fr'],
			[0.6, '1.6fr [c] auto 1.6fr'],
			[2, '3fr [c] auto 3fr'],
		]);
	});

	it('combines repeat() of the same count and inner length', () => {
		cols('1fr repeat(2, 2fr auto 30px) 1fr', '2fr repeat(2, 3fr 30px 40px) 2fr', [
			[-1, '0fr repeat(2, 1fr auto 20px) 0fr'],
			[0.4, '1.4fr repeat(2, 2.4fr auto 34px) 1.4fr'],
			[0.6, '1.6fr repeat(2, 2.6fr 30px 36px) 1.6fr'],
			[2, '3fr repeat(2, 4fr 30px 50px) 3fr'],
		]);
		cols('repeat(auto-fill, 10px) 10px', 'repeat(auto-fill, 10px) 30px', [
			[0.5, 'repeat(auto-fill, 10px) 20px'],
		]);
	});

	it('works on grid-auto-columns', () => {
		expectAt('grid-auto-columns', '10px minmax(auto, 1fr)', '30px minmax(auto, 3fr)', [
			[0.5, '20px minmax(auto, 2fr)'],
		]);
		expectAt('grid-auto-rows', '10px', '30px', [[0.5, '20px']]);
	});

	// css-grid/animation/grid-template-columns-composition.html
	it('adds and accumulates track by track', () => {
		add('50px 10%', '100px 100px', '150px calc(100px + 10%)');
		add('1fr 1fr', '1fr 2fr', '2fr 3fr');
		add('1fr 1fr', '1fr auto', '2fr auto');
		add('1fr auto', '1fr 1fr', '2fr 1fr');
		add(
			'0fr repeat(2, 0fr 10px) 1fr',
			'1fr repeat(2, 1fr 20px) 1fr',
			'1fr repeat(2, 1fr 30px) 2fr',
		);
		add('1fr 1fr', '1fr [a b] 1fr [d]', '2fr [a b] 2fr [d]');
		add(
			'fit-content(5px) fit-content(20px)',
			'fit-content(5px) fit-content(20px)',
			'fit-content(10px) fit-content(40px)',
		);
		add(
			'minmax(5px, 1fr) minmax(10px, 2fr)',
			'minmax(15px, 3fr) minmax(30px, auto)',
			'minmax(20px, 4fr) minmax(40px, auto)',
		);
		add('1fr 1fr', 'none', null);
		add('1fr 1fr 1fr', '2fr 2fr', null);
		add('1fr', 'repeat(2, 3fr)', null);
		add('repeat(2, 2fr 30px)', 'repeat(3, 3fr 50px)', null);
		add('repeat(2, 2fr 30px)', 'repeat(2, 3fr)', null);
	});
});

describe('images', () => {
	const P = 'fill-image';
	const at = (a: string, b: string, rows: [number, string][]) => expectAt(P, a, b, rows);
	const none = (a: string, b: string) => expectDiscrete(P, a, b);

	it('interpolates linear gradients stop by stop', () => {
		at(
			'linear-gradient(90deg, rgb(0 0 0) 0%, rgb(255 0 0) 100%)',
			'linear-gradient(270deg, rgb(0 0 0) 20%, rgb(0 0 255) 100%)',
			[
				[0, 'linear-gradient(90deg, rgb(0 0 0) 0%, rgb(255 0 0) 100%)'],
				[0.5, 'linear-gradient(180deg, rgb(0 0 0) 10%, rgb(128 0 128) 100%)'],
				[1, 'linear-gradient(270deg, rgb(0 0 0) 20%, rgb(0 0 255) 100%)'],
			],
		);
		// The default direction is `to bottom`, and a side is its angle.
		at('linear-gradient(red, blue)', 'linear-gradient(to top, blue, red)', [
			[0.5, 'linear-gradient(90deg, rgb(128 0 128), rgb(128 0 128))'],
		]);
		at(
			'repeating-linear-gradient(0deg, red 0px, blue 10px)',
			'repeating-linear-gradient(90deg, red 0px, blue 30px)',
			[[0.5, 'repeating-linear-gradient(45deg, rgb(255 0 0) 0px, rgb(0 0 255) 20px)']],
		);
		// A hint is a number between two stops.
		at('linear-gradient(0deg, red, 20%, blue)', 'linear-gradient(0deg, red, 60%, blue)', [
			[0.5, 'linear-gradient(0deg, rgb(255 0 0), 40%, rgb(0 0 255))'],
		]);
		// A stop with two positions keeps both.
		at('linear-gradient(0deg, red 10% 20%, blue)', 'linear-gradient(0deg, red 30% 40%, blue)', [
			[0.5, 'linear-gradient(0deg, rgb(255 0 0) 20% 30%, rgb(0 0 255))'],
		]);
	});

	it('interpolates radial and conic gradients', () => {
		at(
			'radial-gradient(circle 10px at 10px 20px, red, blue)',
			'radial-gradient(circle 30px at 30px 40px, red, blue)',
			[[0.5, 'radial-gradient(circle 20px at 20px 30px, rgb(255 0 0), rgb(0 0 255))']],
		);
		at(
			'radial-gradient(10px 20px at left top, red, blue)',
			'radial-gradient(30px 40px at right bottom, red, blue)',
			[[0.5, 'radial-gradient(ellipse 20px 30px at 50% 50%, rgb(255 0 0), rgb(0 0 255))']],
		);
		at(
			'conic-gradient(from 0deg at 0% 0%, red, blue)',
			'conic-gradient(from 90deg at 100% 100%, red, blue)',
			[[0.5, 'conic-gradient(from 45deg at 50% 50%, rgb(255 0 0), rgb(0 0 255))']],
		);
		at('conic-gradient(red, blue)', 'conic-gradient(from 90deg at center, red, blue)', [
			[0.5, 'conic-gradient(from 45deg at 50% 50%, rgb(255 0 0), rgb(0 0 255))'],
		]);
	});

	it('cross-fades what it can not combine as gradients', () => {
		at('url(a.png)', 'url(b.png)', [
			[-1, 'url(a.png)'],
			[0.25, 'cross-fade(url(a.png) 75%, url(b.png) 25%)'],
			[2, 'url(b.png)'],
		]);
		at('url(a.png)', 'linear-gradient(red, blue)', [
			[0.5, 'cross-fade(url(a.png) 50%, linear-gradient(red, blue) 50%)'],
		]);
		// Different geometry or stops that don't line up.
		at('linear-gradient(red, blue)', 'linear-gradient(red, green, blue)', [
			[0.5, 'cross-fade(linear-gradient(red, blue) 50%, linear-gradient(red, green, blue) 50%)'],
		]);
		at('linear-gradient(to top left, red, blue)', 'linear-gradient(to top right, red, blue)', [
			[
				0.5,
				'cross-fade(linear-gradient(to top left, red, blue) 50%, linear-gradient(to top right, red, blue) 50%)',
			],
		]);
		at('linear-gradient(red, blue)', 'radial-gradient(circle 10px, red, blue)', [
			[
				0.5,
				'cross-fade(linear-gradient(red, blue) 50%, radial-gradient(circle 10px, red, blue) 50%)',
			],
		]);
		at('linear-gradient(in oklch, red, blue)', 'linear-gradient(in srgb, red, blue)', [
			[
				0.5,
				'cross-fade(linear-gradient(in oklch, red, blue) 50%, linear-gradient(in srgb, red, blue) 50%)',
			],
		]);
	});

	it('keeps a value that is the same, and flips none', () => {
		at('url(a.png)', 'url(a.png)', [[0.5, 'url(a.png)']]);
		none('none', 'url(a.png)');
		none('url(a.png)', 'none');
	});

	it('combines lists item by item, repeated to the same length', () => {
		at('url(a.png), url(b.png)', 'url(a.png), url(c.png)', [
			[0.5, 'url(a.png), cross-fade(url(b.png) 50%, url(c.png) 50%)'],
		]);
		at('url(a.png)', 'url(a.png), url(b.png)', [
			[0.5, 'url(a.png), cross-fade(url(a.png) 50%, url(b.png) 50%)'],
		]);
		none('url(a.png), none', 'url(a.png), url(b.png)');
	});

	it('does not add or accumulate images', () => {
		expectAdd(P, 'linear-gradient(red, blue)', 'linear-gradient(red, blue)', null);
		expectAdd(P, 'url(a.png)', 'url(b.png)', null);
	});
});

describe('visual-box', () => {
	const P = 'overflow-clip-margin-top';
	// The box has to match, and the length combines.
	it('combines the length of matching boxes', () => {
		expectAt(P, 'content-box 10px', 'content-box 30px', [
			[-1, 'content-box 0px'],
			[0.5, 'content-box 20px'],
			[2, 'content-box 50px'],
		]);
		expectAt(P, 'padding-box 10px', 'padding-box 30px', [[0.5, 'padding-box 20px']]);
		expectAt(P, '10px', '30px', [[0.5, 'padding-box 20px']]);
	});

	it('does not combine different boxes', () => {
		expectDiscrete(P, 'content-box 10px', 'padding-box 30px');
		expectDiscrete(P, 'border-box 10px', 'content-box 10px');
	});

	it('adds and accumulates the length', () => {
		expectAdd(P, 'content-box 10px', 'content-box 30px', 'content-box 40px');
		expectAdd(P, 'content-box 10px', 'padding-box 30px', null);
	});
});
