// Colors (CSS Color 4 and 5): what each syntax computes to, and how color-mix() converts and interpolates.
import { describe, expect, it } from 'vitest';
import { computes } from './page.ts';

const color = (value: string) => computes(`color: ${value}`)('color');

/** Compares a color's text with its numbers each within `eps`. */
function expectClose(got: string, { want, eps = 0.0001 }: { want: string; eps?: number }) {
	const number = /-?[\d.]+(?:e-?\d+)?/g;
	expect(got.replaceAll(number, '#')).toBe(want.replaceAll(number, '#'));
	const wanted = want.match(number)!.map(Number);
	got.match(number)!.forEach((n, i) => {
		expect(Math.abs(Number(n) - wanted[i]!), `${got}, expected ${want}`).toBeLessThanOrEqual(eps);
	});
}

describe('color syntax', () => {
	it.each([
		['#f00', 'rgb(255, 0, 0)'],
		['#f008', 'rgba(255, 0, 0, 0.533333)'],
		['#123456', 'rgb(18, 52, 86)'],
		['#12345680', 'rgba(18, 52, 86, 0.501961)'],
		['rgb(1, 2, 3)', 'rgb(1, 2, 3)'],
		['rgba(1, 2, 3, 0.5)', 'rgba(1, 2, 3, 0.5)'],
		['rgb(1 2 3 / 50%)', 'rgba(1, 2, 3, 0.5)'],
		['rgb(50% 0 300)', 'rgb(128, 0, 255)'],
		['hsl(120 100% 50%)', 'rgb(0, 255, 0)'],
		['hsl(240deg 100% 25%)', 'rgb(0, 0, 128)'],
		['hsl(-60 50% 50% / 50%)', 'rgba(191, 64, 191, 0.5)'],
		['hsl(0.5turn 100% 50%)', 'rgb(0, 255, 255)'],
		['hwb(120 20% 40%)', 'rgb(51, 153, 51)'],
		// Whiteness and blackness past 100% make a gray.
		['hwb(40 60% 60%)', 'rgb(128, 128, 128)'],
		['lab(50 10 20)', 'lab(50 10 20)'],
		['lab(50% 100% -100%)', 'lab(50 125 -125)'],
		['lch(50 20 400)', 'lch(50 20 40)'],
		['oklab(50% 100% 0)', 'oklab(0.5 0.4 0)'],
		['oklch(50% 100% 90)', 'oklch(0.5 0.4 90)'],
		['oklch(0.5 0.1 none)', 'oklch(0.5 0.1 none)'],
		['RED', 'red'],
		['rebeccapurple', 'rebeccapurple'],
	])('computes %s to %s', (value, want) => {
		expect(color(value)).toBe(want);
	});

	it.each(['#12', '#12345', '#ggg', 'rgb(1 2)', 'rgb(1, 2 3)', 'hsl(1 2px 3)', 'nonsense', '1px'])(
		'rejects %s',
		(value) => {
			expect(color(`lime; color: ${value}`)).toBe('lime');
		},
	);

	it('keeps light-dark(), system colors and currentcolor for the host to resolve', () => {
		for (const value of ['light-dark(red, blue)', 'canvas', 'linktext', '-ansi-red'])
			expect(color(value)).toBe(value);
		expect(computes('background-color: currentcolor')('background-color')).toBe('currentcolor');
	});
});

describe('color-mix()', () => {
	it.each([
		['in srgb, red, blue', 'color(srgb 0.5 0 0.5)'],
		['in srgb, red 25%, blue', 'color(srgb 0.25 0 0.75)'],
		['in srgb, red, blue 25%', 'color(srgb 0.75 0 0.25)'],
		// Under 100% in total scales alpha, over 100% normalizes.
		['in srgb, red 30%, blue 30%', 'color(srgb 0.5 0 0.5 / 0.6)'],
		['in srgb, red 75%, blue 75%', 'color(srgb 0.5 0 0.5)'],
		['in srgb, rgb(255 0 0 / 0.2), blue', 'color(srgb 0.166667 0 0.833333 / 0.6)'],
		['in srgb, peru 40%, palegoldenrod', 'color(srgb 0.8816 0.7545 0.4988)'],
		['in lab, lab(50 10 20), lab(70 30 40)', 'lab(60 20 30)'],
		['in lch, peru 40%, palegoldenrod', 'lch(79.7256 40.448 84.771)'],
		['in hsl, red, blue', 'color(srgb 1 0 1)'],
		// Missing components take the other color's.
		['in hsl, hsl(none 50% 50%), hsl(120deg 50% 50%)', 'color(srgb 0.25 0.75 0.25)'],
		['in oklch, oklch(0.5 0.1 none), oklch(0.7 0.2 none)', 'oklch(0.6 0.15 none)'],
	])('%s', (mix, want) => {
		expectClose(color(`color-mix(${mix})`), { want, eps: want.startsWith('lch') ? 0.01 : 0.0001 });
	});

	it.each([
		['shorter hue', 350, 10, 0],
		['longer hue', 350, 10, 180],
		['increasing hue', 350, 10, 0],
		['decreasing hue', 350, 10, 180],
		['shorter hue', 40, 60, 50],
		['longer hue', 40, 60, 230],
		['increasing hue', 60, 40, 230],
		['decreasing hue', 60, 40, 50],
	])('takes the %s from %d to %d through %d', (method, from, to, want) => {
		expect(
			color(`color-mix(in oklch ${method}, oklch(0.5 0.1 ${from}), oklch(0.5 0.1 ${to}))`),
		).toBe(`oklch(0.5 0.1 ${want})`);
	});

	it('takes the shorter hue by default', () => {
		expect(color('color-mix(in oklch, oklch(0.5 0.1 350), oklch(0.5 0.1 10))')).toBe(
			'oklch(0.5 0.1 0)',
		);
	});

	// sRGB red in each space, from CSS Color 4's sample conversion code. Mixing red with itself converts it.
	it.each([
		['srgb-linear', 'color(srgb-linear 1 0 0)'],
		['xyz', 'color(xyz-d65 0.412391 0.212639 0.019331)'],
		['lab', 'lab(54.2905 80.8049 69.891)'],
		['lch', 'lch(54.2905 106.837 40.8577)'],
		['oklab', 'oklab(0.627955 0.224863 0.125846)'],
		['oklch', 'oklch(0.627955 0.257683 29.2339)'],
	])('converts red to %s', (space, want) => {
		expectClose(color(`color-mix(in ${space}, red, red)`), { want, eps: 0.001 });
	});
});
