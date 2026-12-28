// light-dark() (CSS Color 5 §8) and the color scheme it reads (CSS Color Adjust 1 §2.2).
import { describe, expect, it } from 'vitest';
import { Dirty } from '../src/index.ts';
import { computes, page, small } from './page.ts';
import type { Page } from './page.ts';

const inScheme = (css: string, colorScheme: 'light' | 'dark') =>
	page(['body', { id: 'body' }, ['div', { id: 'd' }, ['p', { id: 'p' }]]], {
		css,
		environment: { colorScheme },
	});
const clear = ({ document }: Page) =>
	document.update().forEach((el) => document.tree.clearDirty(el, Dirty.Build));

describe('light-dark()', () => {
	it.each([
		'',
		'color-scheme: normal',
		'color-scheme: light dark',
		'color-scheme: dark light only',
	])("takes the environment's scheme with `%s`", (scheme) => {
		const css = `p { ${scheme}; color: light-dark(red, blue) }`;
		expect(inScheme(css, 'light').text('p', 'color')).toBe('red');
		expect(inScheme(css, 'dark').text('p', 'color')).toBe('blue');
	});

	it.each([
		['light', 'red'],
		['dark', 'blue'],
		['only dark', 'blue'],
		['DARK', 'blue'],
		['other dark', 'blue'],
		['var(--s)', 'blue'],
	])('takes the one `color-scheme: %s` picks', (scheme, want) => {
		const css = `p { --s: dark; color: light-dark(red, blue); color-scheme: ${scheme} }`;
		expect(inScheme(css, 'light').text('p', 'color')).toBe(want);
		expect(inScheme(css, 'dark').text('p', 'color')).toBe(want);
	});

	it('inherits the scheme', () => {
		const get = (own: string) =>
			computes(`${own}; color: light-dark(red, blue)`, 'color-scheme: dark')('color');
		expect(get('')).toBe('blue');
		expect(get('color-scheme: inherit')).toBe('blue');
		expect(get('color-scheme: unset')).toBe('blue');
		expect(get('color-scheme: initial')).toBe('red');
		expect(get('color-scheme: light')).toBe('red');
	});

	it('resolves inside other values', () => {
		const get = computes(`
			color-scheme: dark;
			--c: light-dark(red, blue);
			background-image: linear-gradient(light-dark(red, light-dark(lime, blue)), green);
			box-shadow: 1px 1px light-dark(red, blue);
			background-color: color-mix(in srgb, light-dark(red, blue), white);
			border-top-color: color-mix(in srgb, light-dark(red, blue), currentcolor);
			outline-color: var(--c);
		`);
		expect(get('background-image')).toBe('linear-gradient(blue, green)');
		expect(get('box-shadow')).toBe('blue 1px 1px');
		expect(get('background-color')).toBe('color(srgb 0.5 0.5 1)');
		expect(get('border-top-color')).toBe('color-mix(in srgb, blue, currentcolor)');
		expect(get('outline-color')).toBe('blue');
	});

	it('takes currentcolor and system colors', () => {
		const get = computes(
			`background-color: light-dark(currentcolor, red); border-top-color: light-dark(canvas, red);
			color: light-dark(currentcolor, red)`,
			'color: lime',
		);
		expect(get('background-color')).toBe('currentcolor');
		expect(get('border-top-color')).toBe('canvas');
		expect(get('color')).toBe('lime');
	});

	it('is shared only between elements in the same scheme', () => {
		const p = page(
			[
				'body',
				{ id: 'body' },
				['div', {}, ['p', { id: 'a' }]],
				['section', {}, ['p', { id: 'b' }]],
				['div', {}, ['p', { id: 'c' }]],
			],
			{ css: 'section { color-scheme: dark } p { color: light-dark(red, blue) }' },
		);
		p.document.update();
		expect(['a', 'b', 'c'].map((id) => p.text(id, 'color'))).toEqual(['red', 'blue', 'red']);
	});
});

describe('update() with light-dark()', () => {
	it('restyles when the scheme it reads changes', () => {
		const p = small('p { color: light-dark(red, blue) }');
		clear(p);
		p.document.setEnvironment({ colorScheme: 'dark' });
		expect(p.document.update()).toEqual([p.id('body'), p.id('d'), p.id('p')]);
		expect(p.text('p', 'color')).toBe('blue');
		clear(p);
		p.document.setEnvironment({ colorScheme: 'light' });
		expect(p.text('p', 'color')).toBe('red');
	});

	it('restyles nothing when no element reads the environment', () => {
		const p = small('p { color: light-dark(red, blue); color-scheme: dark }');
		clear(p);
		p.document.setEnvironment({ colorScheme: 'dark' });
		expect(p.document.update()).toEqual([]);
	});

	it('restyles below an element whose color-scheme changes', () => {
		const p = small('.dark { color-scheme: dark } p { color: light-dark(red, blue) }');
		clear(p);
		p.setAttribute('body', 'class', 'dark');
		expect(p.document.update()).toContain(p.id('p'));
		expect(p.text('p', 'color')).toBe('blue');
	});

	it('transitions and animates between schemes', () => {
		const p = small(`
			p { color: light-dark(rgb(0 0 0), rgb(200 0 0)); transition: color 1s linear }
			span { animation: a 1s linear infinite }
			@keyframes a { from, to { color: light-dark(red, blue) } }
		`);
		p.document.setTime(0);
		clear(p);
		expect(p.text('s', 'color')).toBe('rgb(255, 0, 0)');
		p.document.setEnvironment({ colorScheme: 'dark' });
		p.document.update();
		// The transition starts at the first frame after the change.
		p.document.setTime(1000);
		p.document.setTime(1500);
		p.document.update();
		expect(p.text('p', 'color')).toBe('rgb(100, 0, 0)');
		expect(p.text('s', 'color')).toBe('rgb(0, 0, 255)');
	});
});
