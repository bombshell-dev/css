/* oxlint-disable bombshell-dev/max-params -- the helpers keep the (prop, a, b, t) shape of the WPT test_interpolation tables they port. */
// Combining sizes with calc-size(), and the discrete types with an exception: visibility, display, content-visibility,
// font-style and dynamic-range-limit (engine/anim-type-*.zena), through animCombineProbe. Expected values are from the
// WPT interpolation files each describe names. What needs the animated element's interpolate-size (a keyword with a
// length) is discrete outside sampling, so those cases wait for the cascade wiring.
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
	input(x, ' ');
	for (let p = 0; p < x.probePropCount(); p++) ids.set(atomText(x, x.probePropName(p)), p);
	const value = (prop: string, text: string) => {
		const r = x.probeValue(input(x, `${prop}: ${text}`));
		if (r < 0) throw new ProbeError(`probeValue(${prop}: ${text})`, r);
		return r;
	};
	/** text as the engine compiles and serializes it. */
	const norm = (prop: string, text: string) => css(decode(x, value(prop, text)));
	/** a and b of prop combined by op at t, as CSS text, or null when they don't combine. */
	const combine = (
		prop: string,
		a: string,
		b: string,
		t: number,
		op: keyof typeof OP = 'interp',
	) => {
		const ra = value(prop, a);
		const rb = value(prop, b);
		new DataView(x.memory.buffer, x.inbuf(8), 8).setFloat64(0, t, true);
		const r = x.animCombineProbe(ids.get(prop)!, OP[op], ra, rb);
		if (r < -1) throw new ProbeError('animCombineProbe', r);
		return r < 0 ? null : css(decode(x, r));
	};
	return { combine, norm };
}

const { combine, norm } = setup();

/** Expects every [t, value] of a pair of one property; the same text means the endpoint, null a discrete pair. */
function table(prop: string, a: string, b: string, rows: [number, string | null][]) {
	for (const [t, expected] of rows) {
		const got = combine(prop, a, b, t);
		expect(got, `${prop}: ${a} to ${b} at ${t}`).toBe(
			expected === null ? null : norm(prop, expected),
		);
	}
}

describe('calc-size() (css-values/calc-size/animation/calc-size-width-interpolation.html)', () => {
	const at = (a: string, b: string, t: number) => combine('width', a, b, t);

	it('combines the calculations of one basis', () => {
		expect(at('calc-size(auto, size)', 'calc-size(auto, size * 2)', 0.5)).toBe(
			norm('width', 'calc-size(auto, size * 1.5)'),
		);
		expect(at('calc-size(auto, size)', 'calc-size(auto, size * 2)', -0.25)).toBe(
			norm('width', 'calc-size(auto, size * 0.75)'),
		);
		expect(at('calc-size(min-content, 0px)', 'calc-size(min-content, size)', 0.25)).toBe(
			norm('width', 'calc-size(min-content, size * 0.25)'),
		);
	});

	it('turns a length basis into any and a percentage basis into 100%', () => {
		expect(at('calc-size(20px, size)', 'calc-size(60px, size)', 0.5)).toBe(
			norm('width', 'calc-size(any, 40px)'),
		);
		expect(at('calc-size(50%, size)', 'calc-size(60px, size)', 0.5)).toBe(
			norm('width', 'calc-size(100%, 30px + size * 0.25)'),
		);
		expect(at('calc-size(37px, 200px)', 'calc-size(37px, size * 2 + 12px)', 0.5)).toBe(
			norm('width', 'calc-size(any, 143px)'),
		);
	});

	it('lets any match every basis, and no other bases match', () => {
		expect(at('calc-size(any, 50px)', 'calc-size(auto, size * 2)', 0.5)).toBe(
			norm('width', 'calc-size(auto, 25px + size)'),
		);
		expect(at('calc-size(max-content, size)', 'calc-size(any, 50px)', 0.5)).toBe(
			norm('width', 'calc-size(max-content, 25px + size * 0.5)'),
		);
		expect(at('calc-size(auto, size)', 'calc-size(min-content, size)', 0.5)).toBeNull();
		expect(at('calc-size(auto, size)', 'calc-size(50%, size)', 0.5)).toBeNull();
	});

	it('flattens a nested calc-size()', () => {
		expect(
			at('calc-size(calc-size(auto, size * 2), size + 10px)', 'calc-size(auto, size)', 0.5),
		).toBe(norm('width', 'calc-size(auto, 5px + size * 1.5)'));
	});

	it('counts a keyword as calc-size(keyword, size) next to a calc-size()', () => {
		expect(at('auto', 'calc-size(auto, size * 2)', 0.5)).toBe(
			norm('width', 'calc-size(auto, size * 1.5)'),
		);
		expect(at('calc-size(any, 50px)', 'min-content', 0.5)).toBe(
			norm('width', 'calc-size(min-content, 25px + size * 0.5)'),
		);
		expect(at('auto', 'calc-size(min-content, size * 2)', 0.5)).toBeNull();
	});

	it('counts a length as calc-size(any, length) next to a calc-size()', () => {
		expect(at('10px', 'calc-size(auto, size * 3)', 0.5)).toBe(
			norm('width', 'calc-size(auto, 5px + size * 1.5)'),
		);
		expect(at('calc-size(max-content, size)', '20%', 0.5)).toBe(
			norm('width', 'calc-size(max-content, 10% + size * 0.5)'),
		);
	});

	it('adds and accumulates', () => {
		expect(
			combine('width', 'calc-size(auto, size)', 'calc-size(auto, 10px + size)', 1, 'add'),
		).toBe(norm('width', 'calc-size(auto, 10px + size * 2)'));
		expect(combine('width', 'calc-size(auto, size)', 'calc-size(auto, size)', 3, 'accum')).toBe(
			norm('width', 'calc-size(auto, size * 4)'),
		);
		expect(
			combine('width', 'calc-size(auto, size)', 'calc-size(min-content, size)', 1, 'add'),
		).toBeNull();
	});

	it('combines lengths and keeps keywords discrete without allow-keywords', () => {
		expect(at('10px', '20px', 0.5)).toBe('15px');
		expect(at('10px', '20%', 0.5)).toBe(norm('width', 'calc(10% + 5px)'));
		expect(at('auto', 'auto', 0.5)).toBe('auto');
		expect(at('auto', '100px', 0.5)).toBeNull();
		expect(at('min-content', '100px', 0.5)).toBeNull();
		expect(at('auto', 'min-content', 0.5)).toBeNull();
		expect(at('fit-content(10px)', 'calc-size(auto, size)', 0.5)).toBeNull();
	});

	it('animates the logical and min and max properties alike', () => {
		for (const p of ['height', 'min-width', 'max-height', 'inline-size', 'min-block-size']) {
			expect(
				combine(p, 'calc-size(min-content, size)', 'calc-size(min-content, size * 3)', 0.5),
				p,
			).toBe(norm(p, 'calc-size(min-content, size * 2)'));
		}
		expect(combine('max-width', 'none', 'calc-size(min-content, size)', 0.5)).toBeNull();
	});
});

describe('visibility (CSS2/visufx/animation/visibility-interpolation.html)', () => {
	it('uses visible for the whole of (0, 1)', () => {
		table('visibility', 'visible', 'visible', [
			[-1, 'visible'],
			[0.5, 'visible'],
			[1.5, 'visible'],
		]);
		table('visibility', 'visible', 'hidden', [
			[-1, 'visible'],
			[0, 'visible'],
			[0.1, 'visible'],
			[0.9, 'visible'],
			[1, 'hidden'],
			[1.5, 'hidden'],
		]);
		table('visibility', 'hidden', 'visible', [
			[-1, 'hidden'],
			[0, 'hidden'],
			[0.1, 'visible'],
			[0.9, 'visible'],
			[1, 'visible'],
			[1.5, 'visible'],
		]);
		table('visibility', 'collapse', 'visible', [
			[-1, 'collapse'],
			[0, 'collapse'],
			[0.1, 'visible'],
			[1, 'visible'],
		]);
	});

	it('is discrete otherwise', () => {
		expect(combine('visibility', 'collapse', 'hidden', 0.4)).toBeNull();
		expect(combine('visibility', 'collapse', 'hidden', 0.6)).toBeNull();
		expect(combine('visibility', 'hidden', 'visible', 1, 'add')).toBeNull();
	});
});

describe('display (css-display/animations/display-interpolation-none.html)', () => {
	it('uses the value that is not none for the whole of (0, 1)', () => {
		table('display', 'flex', 'none', [
			[-1, 'flex'],
			[0, 'flex'],
			[0.3, 'flex'],
			[0.7, 'flex'],
			[1, 'none'],
		]);
		table('display', 'none', 'flex', [
			[-1, 'none'],
			[0, 'none'],
			[0.3, 'flex'],
			[0.5, 'flex'],
			[1, 'flex'],
			[2, 'flex'],
		]);
		table('display', 'none', 'inline flow-root', [
			[0, 'none'],
			[0.1, 'inline flow-root'],
		]);
		table('display', 'none', 'none', [[0.5, 'none']]);
	});

	it('is discrete between two boxes (css-display/animations/display-interpolation.html)', () => {
		expect(combine('display', 'grid', 'flex', 0.5)).toBeNull();
		expect(combine('display', 'none', 'flex', 1, 'add')).toBeNull();
	});

	it('animates overlay as display', () => {
		table('overlay', 'auto', 'none', [
			[0, 'auto'],
			[0.5, 'auto'],
			[1, 'none'],
		]);
	});
});

describe('content-visibility (css-contain/content-visibility/content-visibility-interpolation.html)', () => {
	it('uses the other value for the whole of (0, 1) next to hidden', () => {
		table('content-visibility', 'visible', 'hidden', [
			[-1, 'visible'],
			[0.1, 'visible'],
			[0.9, 'visible'],
			[1, 'hidden'],
			[1.5, 'hidden'],
		]);
		table('content-visibility', 'hidden', 'visible', [
			[-1, 'hidden'],
			[0, 'hidden'],
			[0.1, 'visible'],
			[1.5, 'visible'],
		]);
		table('content-visibility', 'hidden', 'auto', [
			[0, 'hidden'],
			[0.5, 'auto'],
		]);
		table('content-visibility', 'hidden', 'hidden', [[0.5, 'hidden']]);
	});

	it('is discrete between auto and visible', () => {
		expect(combine('content-visibility', 'auto', 'visible', 0.5)).toBeNull();
	});
});

describe('font-style (css-fonts/animations/font-style-interpolation.html)', () => {
	it('interpolates oblique angles, normal being oblique 0deg', () => {
		table('font-style', 'normal', 'oblique 10deg', [
			[-2, 'oblique -20deg'],
			[-0.25, 'oblique -2.5deg'],
			[0, 'normal'],
			[0.3, 'oblique 3deg'],
			[0.6, 'oblique 6deg'],
			[1, 'oblique 10deg'],
			[1.5, 'oblique 15deg'],
		]);
		table('font-style', 'oblique 5deg', 'oblique 15deg', [
			[-2, 'oblique -15deg'],
			[0.3, 'oblique 8deg'],
			[1.5, 'oblique 20deg'],
		]);
		table('font-style', 'oblique 20deg', 'normal', [
			[-1, 'oblique 40deg'],
			[0.5, 'oblique 10deg'],
			[1, 'normal'],
			[1.5, 'oblique -10deg'],
		]);
	});

	it('clamps to 90 degrees', () => {
		table('font-style', 'oblique -90deg', 'oblique 90deg', [
			[-2, 'oblique -90deg'],
			[0.5, 'normal'],
			[1.5, 'oblique 90deg'],
		]);
	});

	it('takes a lone oblique as 14deg and converts angle units', () => {
		expect(combine('font-style', 'normal', 'oblique', 0.5)).toBe(
			norm('font-style', 'oblique 7deg'),
		);
		expect(combine('font-style', 'oblique 0.25turn', 'oblique 0deg', 0.5)).toBe(
			norm('font-style', 'oblique 45deg'),
		);
	});

	it('adds and accumulates angles', () => {
		expect(combine('font-style', 'oblique 10deg', 'oblique 5deg', 1, 'add')).toBe(
			norm('font-style', 'oblique 15deg'),
		);
		expect(combine('font-style', 'oblique 10deg', 'oblique 5deg', 3, 'accum')).toBe(
			norm('font-style', 'oblique 25deg'),
		);
	});

	it('keeps italic discrete', () => {
		expect(combine('font-style', 'italic', 'oblique 10deg', 0.5)).toBeNull();
		expect(combine('font-style', 'normal', 'italic', 0.5)).toBeNull();
	});
});

describe('dynamic-range-limit (css-color-hdr/interpolation.html)', () => {
	const mix = (s: string) => `dynamic-range-limit-mix(${s})`;
	it('mixes keywords', () => {
		table('dynamic-range-limit', 'no-limit', 'standard', [
			[0, 'no-limit'],
			[0.25, mix('standard 25%, no-limit 75%')],
			[0.75, mix('standard 75%, no-limit 25%')],
			[1, 'standard'],
		]);
		table('dynamic-range-limit', 'constrained', 'standard', [
			[0, 'constrained'],
			[0.5, mix('standard 50%, constrained 50%')],
			[1, 'standard'],
		]);
	});

	it('mixes a dynamic-range-limit-mix() in', () => {
		table('dynamic-range-limit', mix('standard 50%, no-limit 50%'), 'standard', [
			[0, mix('standard 50%, no-limit 50%')],
			[0.75, mix('standard 87.5%, no-limit 12.5%')],
			[1, 'standard'],
		]);
		table(
			'dynamic-range-limit',
			mix('standard 90%, no-limit 10%'),
			mix('standard 10%, no-limit 90%'),
			[
				[0.5, mix('standard 50%, no-limit 50%')],
				[1, mix('standard 10%, no-limit 90%')],
			],
		);
		table(
			'dynamic-range-limit',
			mix('constrained 90%, standard 10%'),
			mix('no-limit 10%, standard 90%'),
			[
				[0, mix('standard 10%, constrained 90%')],
				[0.5, mix('standard 50%, constrained 45%, no-limit 5%')],
				[1, mix('standard 90%, no-limit 10%')],
			],
		);
	});

	it("normalizes percentages that don't sum to 100%", () => {
		expect(combine('dynamic-range-limit', mix('standard 30%, no-limit 20%'), 'standard', 0.5)).toBe(
			norm('dynamic-range-limit', mix('standard 80%, no-limit 20%')),
		);
	});

	it('clamps extrapolation', () => {
		expect(combine('dynamic-range-limit', 'no-limit', 'standard', 1.5)).toBe('standard');
		expect(combine('dynamic-range-limit', 'no-limit', 'standard', -0.5)).toBe('no-limit');
	});
});
