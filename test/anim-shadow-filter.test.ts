// Shadows, filters and stroke-dasharray (engine/anim-type-shadow.zena, anim-type-filter.zena,
// anim-type-dasharray.zena; docs/contracts.md#combining-values), through the probe's animCombineProbe. Cases ported
// from wpt/css/css-backgrounds/animations/box-shadow-{interpolation,composition}.html,
// wpt/css/css-transitions/animations/text-shadow-interpolation.html and
// wpt/css/filter-effects/animation/filter-{interpolation-001..004,composition-001}.html. The probe's values are
// parsed, not computed, so lengths are in px and currentcolor is set to green (0, 128, 0), as in those tests.
import { describe, expect, it } from 'vitest';
import { atomText, input } from './probe.ts';
import { css, decode, ProbeError, valueProbe } from './values.ts';
import type { ValueProbe } from './values.ts';

interface AnimProbe extends ValueProbe {
	animCombineProbe(prop: number, op: number, a: number, b: number): number;
	colorCurrent(
		space: number,
		c0: number,
		c1: number,
		c2: number,
		alpha: number,
		none: number,
	): number;
}

const OP = { interp: 0, add: 1, accum: 2 } as const;

function setup() {
	const x = valueProbe() as AnimProbe;
	const ids = new Map<string, number>();
	input(x, ' ');
	for (let p = 0; p < x.probePropCount(); p++) ids.set(atomText(x, x.probePropName(p)), p);
	x.colorCurrent(0, 0, 128 / 255, 0, 1, 16);
	const value = (prop: string, text: string) => {
		const r = x.probeValue(input(x, `${prop}: ${text}`));
		if (r < 0) throw new ProbeError(`probeValue(${prop}: ${text})`, r);
		return r;
	};
	const norm = (prop: string, text: string) => css(decode(x, value(prop, text)));
	/** Combines a and b of prop by op at t, as CSS text, or null when they don't combine. */
	// oxlint-disable-next-line bombshell-dev/max-params -- (prop, op, a, b, t) read as the combination they describe.
	const combine = (prop: string, op: keyof typeof OP, a: string, b: string, t: number) => {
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

/** The text of `prop: text` as the engine serializes it, to compare results with. */
const n = norm;
// oxlint-disable-next-line bombshell-dev/max-params -- (prop, a, b, t) read as the combination they describe.
const interp = (prop: string, a: string, b: string, t: number) => combine(prop, 'interp', a, b, t);

describe('animation types', () => {
	it('routes the properties of these types', () => {
		expect(interp('box-shadow', 'none', 'none', 0.5)).toBe('none');
		expect(interp('text-shadow', '1px 2px black', '3px 4px black', 0.5)).not.toBeNull();
		expect(interp('filter', 'blur(1px)', 'blur(3px)', 0.5)).not.toBeNull();
		expect(interp('backdrop-filter', 'blur(1px)', 'blur(3px)', 0.5)).not.toBeNull();
		expect(interp('stroke-dasharray', '1px 2px', '3px 4px', 0.5)).not.toBeNull();
	});
});

describe('box-shadow', () => {
	// box-shadow-interpolation.html
	it('interpolates every component and clamps the blur at 0', () => {
		const a = '15px 10px 5px 6px black';
		const b = '-15px -10px 25px -4px orange';
		expect(interp('box-shadow', a, b, -0.3)).toBe('rgb(0, 0, 0) 24px 16px 0px 9px');
		expect(interp('box-shadow', a, b, 0)).toBe('rgb(0, 0, 0) 15px 10px 5px 6px');
		expect(interp('box-shadow', a, b, 0.3)).toBe('rgb(77, 50, 0) 6px 4px 11px 3px');
		expect(interp('box-shadow', a, b, 0.6)).toBe('rgb(153, 99, 0) -3px -2px 17px 0px');
		expect(interp('box-shadow', a, b, 1)).toBe('rgb(255, 165, 0) -15px -10px 25px -4px');
		expect(interp('box-shadow', a, b, 1.5)).toBe('rgb(255, 248, 0) -30px -20px 35px -9px');
	});

	it('accepts the color first or last and keeps inset last', () => {
		expect(
			interp('box-shadow', 'black 15px 10px 5px 6px', 'orange -15px -10px 25px -4px', 0.3),
		).toBe('rgb(77, 50, 0) 6px 4px 11px 3px');
		expect(
			interp(
				'box-shadow',
				'15px 10px 5px 6px black inset',
				'-15px -10px 25px -4px orange inset',
				0.3,
			),
		).toBe('rgb(77, 50, 0) 6px 4px 11px 3px inset');
	});

	it('takes currentcolor for an omitted color', () => {
		expect(interp('box-shadow', '15px 10px 5px 6px black', '-15px -10px 25px -4px', 0.3)).toBe(
			'rgb(0, 38, 0) 6px 4px 11px 3px',
		);
		expect(
			interp('box-shadow', '10px 10px 10px 10px black', '10px 10px 10px 10px currentColor', 0.6),
		).toBe('rgb(0, 77, 0) 10px 10px 10px 10px');
	});

	it('pads the shorter list with transparent zero shadows', () => {
		const a = '10px 20px rgba(255, 255, 0, 0.5), inset 5px 10px #008000';
		expect(interp('box-shadow', a, 'none', 0)).toBe(
			'rgba(255, 255, 0, 0.5) 10px 20px 0px 0px, rgb(0, 128, 0) 5px 10px 0px 0px inset',
		);
		expect(interp('box-shadow', a, 'none', 0.6)).toBe(
			'rgba(255, 255, 0, 0.2) 4px 8px 0px 0px, rgba(0, 128, 0, 0.4) 2px 4px 0px 0px inset',
		);
		expect(interp('box-shadow', a, 'none', 1)).toBe(
			'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px inset',
		);
		expect(interp('box-shadow', 'none', '20px 20px 20px 20px black', 0.3)).toBe(
			'rgba(0, 0, 0, 0.3) 6px 6px 6px 6px',
		);
		expect(interp('box-shadow', 'none', '20px 20px 20px 20px black', -0.3)).toBe(
			'rgba(0, 0, 0, 0) -6px -6px 0px -6px',
		);
		expect(interp('box-shadow', 'none', 'none', 0.5)).toBe('none');
	});

	it('is discrete when inset differs', () => {
		expect(
			interp(
				'box-shadow',
				'10px 20px yellow, 5px 10px green',
				'inset 5px 10px green, 15px 20px blue',
				0.5,
			),
		).toBeNull();
	});

	it('interpolates calc() lengths', () => {
		expect(
			interp(
				'box-shadow',
				'inset 0 0 0 0 black',
				'inset 0 0 0 calc(max(10em, 20px) / 2) black',
				0.5,
			),
		).not.toBeNull();
	});

	it('interpolates other color types in Oklab', () => {
		expect(
			interp(
				'box-shadow',
				'10px 10px 10px 10px rgb(0 0 0)',
				'10px 10px 10px 10px color(srgb 1 1 1)',
				0.3,
			),
		).toBe('oklab(0.3 0 0) 10px 10px 10px 10px');
	});

	// box-shadow-composition.html
	it('adds by concatenating', () => {
		expect(
			combine(
				'box-shadow',
				'add',
				'rgb(10, 20, 30) 1px 2px 3px 4px',
				'rgb(100, 100, 100) 10px 20px 30px 40px',
				1,
			),
		).toBe('rgb(10, 20, 30) 1px 2px 3px 4px, rgb(100, 100, 100) 10px 20px 30px 40px');
		expect(
			combine(
				'box-shadow',
				'add',
				'rgb(10, 20, 30) 1px 2px 3px 4px, rgb(20, 40, 60) 2px 4px 6px 8px',
				'rgb(100, 100, 100) 10px 20px 30px 40px inset',
				1,
			),
		).toBe(
			'rgb(10, 20, 30) 1px 2px 3px 4px, rgb(20, 40, 60) 2px 4px 6px 8px, rgb(100, 100, 100) 10px 20px 30px 40px inset',
		);
		expect(combine('box-shadow', 'add', 'none', 'rgb(1, 2, 3) 1px 2px 3px 4px', 1)).toBe(
			'rgb(1, 2, 3) 1px 2px 3px 4px',
		);
		expect(combine('box-shadow', 'add', 'rgb(1, 2, 3) 1px 2px 3px 4px', 'none', 1)).toBe(
			'rgb(1, 2, 3) 1px 2px 3px 4px',
		);
	});

	it('adds the shadows scaled by t when t is not 1', () => {
		expect(
			combine(
				'box-shadow',
				'add',
				'rgb(10, 20, 30) 1px 2px 3px 4px',
				'rgb(100, 100, 100) 10px 20px 30px 40px',
				0.5,
			),
		).toBe('rgb(10, 20, 30) 1px 2px 3px 4px, rgba(100, 100, 100, 0.5) 5px 10px 15px 20px');
	});

	it('accumulates item by item', () => {
		expect(
			combine(
				'box-shadow',
				'accum',
				'rgb(10, 20, 30) 1px 2px 3px 4px',
				'rgb(10, 20, 30) 10px 20px 30px 40px',
				1,
			),
		).toBe('rgb(20, 40, 60) 11px 22px 33px 44px');
		expect(
			combine(
				'box-shadow',
				'accum',
				'rgb(10, 20, 30) 1px 2px 3px 4px',
				'rgb(10, 20, 30) 10px 20px 30px 40px inset',
				1,
			),
		).toBeNull();
	});
});

describe('text-shadow', () => {
	// text-shadow-interpolation.html
	it('interpolates three lengths', () => {
		const a = 'black 15px 10px 5px';
		const b = 'orange -15px -10px 25px';
		expect(interp('text-shadow', a, b, -0.3)).toBe('rgb(0, 0, 0) 24px 16px 0px');
		expect(interp('text-shadow', a, b, 0.3)).toBe('rgb(77, 50, 0) 6px 4px 11px');
		expect(interp('text-shadow', a, b, 1.5)).toBe('rgb(255, 248, 0) -30px -20px 35px');
	});

	it('pads none, and mixes a missing color with currentcolor', () => {
		expect(interp('text-shadow', 'none', 'green 20px 20px 20px', 0.3)).toBe(
			'rgba(0, 128, 0, 0.3) 6px 6px 6px',
		);
		expect(interp('text-shadow', 'none', 'green 20px 20px 20px', 1.5)).toBe(
			'rgb(0, 192, 0) 30px 30px 30px',
		);
		expect(interp('text-shadow', '10px 30px 10px', 'green 20px 20px 20px', 0)).toBe(
			'rgb(0, 128, 0) 10px 30px 10px',
		);
	});
});

describe('filter', () => {
	// filter-interpolation-001.html
	it('combines functions pairwise', () => {
		const a = 'hue-rotate(0deg) blur(6px)';
		const b = 'hue-rotate(180deg) blur(10px)';
		expect(interp('filter', a, b, -0.5)).toBe('hue-rotate(-90deg) blur(4px)');
		expect(interp('filter', a, b, 0.25)).toBe('hue-rotate(45deg) blur(7px)');
		expect(interp('filter', a, b, 1.5)).toBe('hue-rotate(270deg) blur(12px)');
	});

	it('converts angle units to degrees', () => {
		expect(interp('filter', 'hue-rotate(80deg)', 'hue-rotate(100grad)', 0.5)).toBe(
			'hue-rotate(85deg)',
		);
	});

	// filter-interpolation-002.html
	it('pads a shorter list and none with initial values', () => {
		expect(interp('filter', 'none', 'opacity(0.5) hue-rotate(180deg)', 0.25)).toBe(
			'opacity(0.875) hue-rotate(45deg)',
		);
		expect(interp('filter', 'blur(6px)', 'blur(10px) hue-rotate(180deg)', 0.25)).toBe(
			'blur(7px) hue-rotate(45deg)',
		);
		expect(interp('filter', 'hue-rotate(180deg)', 'none', 0.25)).toBe('hue-rotate(135deg)');
		expect(interp('filter', 'none', 'none', 0.25)).toBe('none');
	});

	it('is discrete for mismatched lists and url()', () => {
		expect(interp('filter', 'grayscale(0) blur(0px)', 'blur(10px)', 0.5)).toBeNull();
		expect(interp('filter', 'url("#svgfilter")', 'none', 0.5)).toBeNull();
		expect(interp('filter', 'url("#svgfilter")', 'blur(5px)', 0.5)).toBeNull();
	});

	it('combines drop-shadow() as a shadow', () => {
		expect(
			interp(
				'filter',
				'drop-shadow(0px 0px 0px currentcolor)',
				'drop-shadow(20px 10px black)',
				0.5,
			),
		).toBe('drop-shadow(rgb(0, 64, 0) 10px 5px 0px)');
		expect(interp('filter', 'drop-shadow(20px 10px blue)', 'drop-shadow(20px 10px green)', 0)).toBe(
			'drop-shadow(rgb(0, 0, 255) 20px 10px 0px)',
		);
	});

	// filter-interpolation-003.html
	it('clamps each function to its range', () => {
		expect(interp('filter', 'none', 'blur(10px)', -1)).toBe('blur(0px)');
		expect(interp('filter', 'none', 'blur(10px)', 0.5)).toBe('blur(5px)');
		expect(interp('filter', 'brightness(0)', 'none', 0.5)).toBe('brightness(0.5)');
		expect(interp('filter', 'brightness(0)', 'none', -1)).toBe('brightness(0)');
		expect(interp('filter', 'brightness(0)', 'none', 1.5)).toBe('brightness(1.5)');
		expect(interp('filter', 'none', 'grayscale(1)', 1.5)).toBe('grayscale(1)');
		expect(interp('filter', 'none', 'invert(1)', -1)).toBe('invert(0)');
		expect(interp('filter', 'opacity(0)', 'none', 1.5)).toBe('opacity(1)');
		expect(interp('filter', 'saturate(0)', 'none', 1.5)).toBe('saturate(1.5)');
		expect(interp('filter', 'none', 'sepia(1)', 1.5)).toBe('sepia(1)');
		expect(interp('filter', 'none', 'hue-rotate(360deg)', -1)).toBe('hue-rotate(-360deg)');
		expect(interp('filter', 'none', 'drop-shadow(20px 10px green)', 0.5)).toBe(
			'drop-shadow(rgba(0, 128, 0, 0.5) 10px 5px 0px)',
		);
	});

	it('takes percentages as numbers', () => {
		expect(interp('filter', 'opacity(50%)', 'opacity(0)', 0.5)).toBe('opacity(0.25)');
	});

	// filter-interpolation-004.html: omitted arguments compute to their defaults (Filter Effects 1 §6.1), so
	// the results list them where WPT serializes `blur()` and `brightness()` as written.
	it('computes omitted arguments to their defaults', () => {
		expect(interp('filter', 'blur()', 'blur(10px)', 0.5)).toBe('blur(5px)');
		expect(interp('filter', 'brightness(0)', 'brightness()', 0.5)).toBe('brightness(0.5)');
		expect(interp('filter', 'grayscale(0)', 'grayscale()', 1.5)).toBe('grayscale(1)');
		expect(interp('filter', 'hue-rotate()', 'hue-rotate(360deg)', 0.5)).toBe('hue-rotate(180deg)');
		expect(interp('filter', 'drop-shadow(0px 0px)', 'drop-shadow(20px 10px 30px black)', 0.5)).toBe(
			'drop-shadow(rgb(0, 64, 0) 10px 5px 15px)',
		);
	});

	it('applies to backdrop-filter', () => {
		expect(interp('backdrop-filter', 'blur(0px)', 'blur(10px)', 0.5)).toBe('blur(5px)');
	});

	// Addition and accumulation
	it('adds by concatenating', () => {
		expect(combine('filter', 'add', 'blur(0px)', 'sepia(1)', 1)).toBe('blur(0px) sepia(1)');
		expect(combine('filter', 'add', 'blur(0px) sepia(0.5)', 'blur(10px)', 1)).toBe(
			'blur(0px) sepia(0.5) blur(10px)',
		);
		expect(combine('filter', 'add', 'none', 'blur(10px)', 1)).toBe('blur(10px)');
		expect(combine('filter', 'add', 'blur(2px)', 'blur(10px)', 0.5)).toBe('blur(2px) blur(5px)');
		expect(combine('filter', 'add', 'url("#a")', 'blur(10px)', 1)).toBe('url("#a") blur(10px)');
	});

	// filter-composition-001.html
	it('accumulates matching functions', () => {
		expect(combine('filter', 'accum', 'grayscale(0.1)', 'grayscale(0.9)', 1)).toBe('grayscale(1)');
		expect(combine('filter', 'accum', 'grayscale(0.1)', 'grayscale(0.55)', 1)).toBe(
			'grayscale(0.65)',
		);
		expect(combine('filter', 'accum', 'invert(0.1)', 'invert(0.9)', 1.5)).toBe('invert(1.45)');
		expect(combine('filter', 'accum', 'grayscale(0.25)', 'grayscale(1.5)', 1)).toBe(
			'grayscale(1.25)',
		);
		expect(combine('filter', 'accum', 'opacity(0.25)', 'opacity(1.5)', 1)).toBe('opacity(0.25)');
		expect(
			combine('filter', 'accum', 'blur(2px) hue-rotate(10deg)', 'blur(3px) hue-rotate(20deg)', 1),
		).toBe('blur(5px) hue-rotate(30deg)');
		expect(combine('filter', 'accum', 'brightness(1.5)', 'brightness(1.25)', 1)).toBe(
			'brightness(1.75)',
		);
		expect(combine('filter', 'accum', 'blur(2px)', 'sepia(1)', 1)).toBeNull();
	});
});

describe('stroke-dasharray', () => {
	it('repeats both lists to their least common multiple length', () => {
		expect(interp('stroke-dasharray', '10px 20px', '30px 40px 50px', 0.5)).toBe(
			'20px 30px 30px 25px 25px 35px',
		);
		expect(interp('stroke-dasharray', '10px', '20px 40px', 0.5)).toBe('15px 25px');
		expect(interp('stroke-dasharray', '10px', '30px', 0.5)).toBe('20px');
	});

	it('extrapolates and clamps at 0', () => {
		expect(interp('stroke-dasharray', '10px 20px', '20px 10px', -2)).toBe('0px 40px');
		expect(interp('stroke-dasharray', '10px 20px', '20px 10px', 1.5)).toBe('25px 5px');
	});

	it('mixes lengths, percentages and numbers', () => {
		expect(interp('stroke-dasharray', '10% 5', '20% 15', 0.5)).toBe('15% 10');
		expect(interp('stroke-dasharray', '10px', '20%', 0.5)).toBe(
			n('stroke-dasharray', 'calc(10% + 5px)'),
		);
		expect(interp('stroke-dasharray', '10px 2', '20px 4px', 0.5)).toBe('15px 3px');
	});

	it('is discrete for none', () => {
		expect(interp('stroke-dasharray', 'none', '10px', 0.5)).toBeNull();
		expect(interp('stroke-dasharray', '10px', 'none', 0.5)).toBeNull();
		expect(interp('stroke-dasharray', 'none', 'none', 0.5)).toBe('none');
	});

	it('adds and accumulates item by item', () => {
		expect(combine('stroke-dasharray', 'add', '10px 20px', '1px 2px 3px', 1)).toBe(
			'11px 22px 13px 21px 12px 23px',
		);
		expect(combine('stroke-dasharray', 'accum', '10px', '1px', 3)).toBe('13px');
	});
});
