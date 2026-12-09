/* oxlint-disable bombshell-dev/max-params -- assertion helpers take (value, expected, tolerance) positionally. */
// Color math in the engine (engine/values-color-*.zena): conversions, interpolation, relative colors and the math
// functions channels use, against CSS Color 4/5's sample code and examples and WPT's expectations.
import { describe, expect, it } from 'vitest';
import { resolvedColorText } from '../src/cssom/color.ts';
import { input, probe, R_VAL } from './probe.ts';
import type { Probe } from './probe.ts';

interface ColorProbe extends Probe {
	colorCurrent(
		space: number,
		c0: number,
		c1: number,
		c2: number,
		alpha: number,
		none: number,
	): number;
	colorContext(scheme: number, em: number, rem: number): number;
	colorResolve(reg: number, base: number, off: number): number;
	colorOut(i: number): number;
	colorConvert(
		space: number,
		c0: number,
		c1: number,
		c2: number,
		alpha: number,
		none: number,
		dst: number,
	): number;
}

const x = probe() as ColorProbe;
const SPACES = [
	'srgb',
	'hsl',
	'hwb',
	'lab',
	'lch',
	'oklab',
	'oklch',
	'srgb-linear',
	'display-p3',
	'a98-rgb',
];
const space = (name: string) =>
	[...SPACES, 'prophoto-rgb', 'rec2020', 'xyz-d50', 'xyz-d65', 'display-p3-linear'].indexOf(name);

const out = () => ({
	space: x.colorOut(4),
	channels: [x.colorOut(0), x.colorOut(1), x.colorOut(2)] as [number, number, number],
	alpha: x.colorOut(3),
	none: x.colorOut(5),
});

/** The computed color of `text`, with currentcolor rebeccapurple, the given scheme and 16px fonts. */
function computed(text: string, scheme = 0): string {
	const off = x.probeValue(input(x, `color: ${text}`));
	if (off < 0) return 'invalid';
	x.colorCurrent(0, 0.4, 0.2, 0.6, 1, 0);
	x.colorContext(scheme, 16, 16);
	return x.colorResolve(R_VAL, 0, off) === 1 ? resolvedColorText(out()) : 'unresolved';
}

function convert(from: string, c: number[], to: string): number[] {
	x.colorConvert(space(from), c[0]!, c[1]!, c[2]!, 1, 0, space(to));
	return [x.colorOut(0), x.colorOut(1), x.colorOut(2)];
}

/** Whether got's numbers are each within eps of want's, the rest of the text equal. */
function close(got: string, want: string, eps = 0.0001): boolean {
	const num = /([-+]?[\d.]+(?:e[-+]?\d+)?)/;
	const a = got.split(num);
	const b = want.split(num);
	return (
		a.length === b.length &&
		a.every((s, i) => (i % 2 === 0 ? s === b[i] : Math.abs(Number(s) - Number(b[i])) <= eps))
	);
}

function expectColor(text: string, want: string, eps = 0.0001, scheme = 0): void {
	const got = computed(text, scheme);
	expect(close(got, want, eps), `${text}: ${got}, expected ${want}`).toBe(true);
}

describe('color conversion', () => {
	// sRGB red in every space, from CSS Color 4's sample conversion code (§18).
	const red: [string, number[]][] = [
		['srgb-linear', [1, 0, 0]],
		['xyz-d65', [0.4123908, 0.212639, 0.01933082]],
		['xyz-d50', [0.4360657, 0.2224932, 0.01392392]],
		['lab', [54.29054, 80.80493, 69.89096]],
		['lch', [54.29054, 106.8372, 40.85766]],
		['oklab', [0.6279554, 0.2248631, 0.1258463]],
		['oklch', [0.6279554, 0.2576833, 29.23388]],
		['display-p3', [0.9174876, 0.2002868, 0.1385606]],
		['display-p3-linear', [0.822462, 0.0331942, 0.01708263]],
		['a98-rgb', [0.8585916, 0, 0]],
		['prophoto-rgb', [0.7022481, 0.2757205, 0.1035477]],
		['rec2020', [0.8234641, 0.3284294, 0.1803393]],
		['hsl', [0, 100, 50]],
		['hwb', [0, 0, 0]],
	];
	it.each(red)('converts sRGB red to %s and back', (name, want) => {
		const got = convert('srgb', [1, 0, 0], name);
		got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 3));
		convert(name, got, 'srgb').forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i]!, 9));
	});

	it('marks powerless hues missing (CSS Color 4 §4.4.1)', () => {
		x.colorConvert(space('srgb'), 0.5, 0.5, 0.5, 1, 0, space('lch'));
		expect(x.colorOut(5) & 4).toBe(4);
		x.colorConvert(space('srgb'), 0.5, 0.5, 0.5, 1, 0, space('hsl'));
		expect(x.colorOut(5) & 1).toBe(1);
		// Whiteness and blackness summing past 100 make an achromatic hwb color.
		expect(convert('hwb', [0, 200, 100], 'srgb')).toEqual([2 / 3, 2 / 3, 2 / 3]);
	});
});

describe('computed colors', () => {
	it('serializes legacy colors as rgb() and others in their space', () => {
		expectColor('hsl(120 100% 50%)', 'rgb(0, 255, 0)');
		expectColor('hwb(120 20% 50% / 0.5)', 'rgba(51, 128, 51, 0.5)');
		expectColor('#00800080', 'rgba(0, 128, 0, 0.5)');
		expectColor('rgb(128 none none)', 'color(srgb 0.501961 none none)');
		expectColor('hsl(none 50% 50%)', 'hsl(none 50% 50%)');
		expectColor('lch(10 20 1.28rad)', 'lch(10 20 73.3386)');
		expectColor('lch(50 calc(infinity) 0)', 'lch(50 calc(infinity) 0)');
		expectColor('color(xyz 0.1 0.2 0.3)', 'color(xyz-d65 0.1 0.2 0.3)');
	});

	it('mixes colors (CSS Color 5 §3)', () => {
		// The spec's examples (§3.1), whose figures agree to two decimals.
		expectColor('color-mix(in lch, peru 40%, palegoldenrod)', 'lch(79.7256 40.448 84.771)', 0.01);
		expectColor(
			'color-mix(in srgb, peru 40%, palegoldenrod)',
			'color(srgb 0.8816 0.7545 0.4988)',
			0.0001,
		);
		// Percentages summing under 100% scale alpha; over 100% normalize.
		expectColor('color-mix(in srgb, red 30%, blue 30%)', 'color(srgb 0.5 0 0.5 / 0.6)');
		expectColor('color-mix(in srgb, red 75%, blue 75%)', 'color(srgb 0.5 0 0.5)');
		expectColor('color-mix(in srgb, red, blue, lime)', 'color(srgb 0.333333 0.333333 0.333333)');
		// Premultiplied alpha, hue methods, missing components.
		expectColor(
			'color-mix(in srgb, rgb(255 0 0 / 0.2), blue)',
			'color(srgb 0.166667 0 0.833333 / 0.6)',
		);
		expectColor(
			'color-mix(in hsl longer hue, hsl(40deg 50% 50%), hsl(60deg 50% 50%))',
			'color(srgb 0.25 0.333333 0.75)',
		);
		expectColor(
			'color-mix(in hsl, hsl(none 50% 50%), hsl(120deg 50% 50%))',
			'color(srgb 0.25 0.75 0.25)',
		);
		expectColor(
			'color-mix(in oklch, oklch(0.5 0.1 none), oklch(0.7 0.2 none))',
			'oklch(0.6 0.15 none)',
		);
	});

	it('resolves relative colors (CSS Color 5 §4)', () => {
		expectColor('rgb(from rebeccapurple r g b)', 'color(srgb 0.4 0.2 0.6)');
		expectColor('rgb(from currentcolor b g r / 0.5)', 'color(srgb 0.6 0.2 0.4 / 0.5)');
		expectColor('hsl(from rebeccapurple calc(h + 180) s l)', 'color(srgb 0.4 0.6 0.2)');
		expectColor('lab(from lab(50 -30 40) calc(l - 20) a b)', 'lab(30 -30 40)');
		// The sample code's display-p3 to XYZ.
		expectColor(
			'color(from color(display-p3 0.7 0.5 0.3) xyz x y z)',
			'color(xyz-d65 0.289359 0.256445 0.086114)',
		);
		expectColor('hsl(from hsl(180 0 50%) h s l)', 'color(srgb 0.5 0.5 0.5)');
		expectColor('hsl(from lch(20 0.0015 180) h s l)', 'hsl(none 0% 18.937575%)');
		expectColor('alpha(from red / 0.5)', 'color(srgb 1 0 0 / 0.5)');
		expectColor(
			'alpha(from hsl(120 50% 50%) / calc(alpha / 2))',
			'color(srgb 0.25 0.75 0.25 / 0.5)',
		);
	});

	it('evaluates math functions in channels', () => {
		// WPT's color-computed-relative-color.
		expectColor(
			'hsl(from hsl(200 50 50) h s calc((sin(l) + 2) * 20))',
			'color(srgb 0.173763 0.405446 0.521288)',
		);
		const want = [Math.exp(0.5), Math.log(3) / Math.log(10), (Math.atan2(1, 2) * 180) / Math.PI];
		expectColor(
			'color(srgb calc(exp(0.5)) calc(log(3, 10)) calc(atan2(1, 2) / 1deg))',
			`color(srgb ${want.map((v) => Number(v.toPrecision(6))).join(' ')})`,
			0.000001,
		);
		expectColor(
			'color(srgb calc(pow(2, 0.5)) calc(sqrt(0.25)) calc(cos(60deg)))',
			'color(srgb 1.41421 0.5 0.5)',
		);
		expectColor(
			'color(srgb calc(mod(-7, 3) / 10) calc(rem(-7, 3) / 10) calc(round(up, 0.25, 0.5)))',
			'color(srgb 0.2 -0.1 0.5)',
		);
		expectColor('hsl(calc(50deg + (10deg * sign(1em - 10px))) 100% 50%)', 'rgb(255, 255, 0)');
	});

	it('resolves light-dark(), contrast-color() and system colors by scheme', () => {
		expectColor('light-dark(red, blue)', 'rgb(255, 0, 0)');
		expectColor('light-dark(red, blue)', 'rgb(0, 0, 255)', 0, 1);
		expectColor('contrast-color(white)', 'rgb(0, 0, 0)');
		expectColor('contrast-color(navy)', 'rgb(255, 255, 255)');
		expect(computed('Canvas')).toBe('rgb(255, 255, 255)');
		expect(computed('Canvas', 1)).not.toBe('rgb(255, 255, 255)');
		// Deprecated system colors compute to their replacements (CSS Color 4 Appendix A).
		expect(computed('ActiveBorder')).toBe(computed('ButtonBorder'));
		expect(computed('InfoText', 1)).toBe(computed('CanvasText', 1));
		expect(computed('-ansi-red')).toBe('unresolved');
	});
});
