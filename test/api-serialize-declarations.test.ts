import { describe, expect, it } from 'vitest';
import { parseStyleAttribute, serializeDeclarations, StyleDocument } from '../src/index.ts';

const css = (text: string) => serializeDeclarations(parseStyleAttribute(text));

describe('serializeDeclarations', () => {
	// What Chromium 156, Firefox 157 and WebKit 27.2 all give as style.cssText.
	it.each([
		['', ''],
		['gap: 1px', 'gap: 1px;'],
		['padding-top:1px;padding-right:1px;padding-bottom:1px;padding-left:1px', 'padding: 1px;'],
		['padding: 1px; padding-top: 2px', 'padding: 2px 1px 1px;'],
		[
			'padding: 1px; padding-top: 2px !important',
			'padding-right: 1px; padding-bottom: 1px; padding-left: 1px; padding-top: 2px !important;',
		],
		['padding: 1px !important', 'padding: 1px !important;'],
		['flex: 1', 'flex: 1 1 0%;'],
		['flex-flow: row wrap', 'flex-flow: wrap;'],
		['border: 1px solid', 'border: 1px solid;'],
		[
			'border: 1px solid red; border-top-color: blue',
			'border-width: 1px; border-style: solid; border-color: blue red red; border-image: none;',
		],
		['background: red', 'background: red;'],
		['transition: color 1s', 'transition: color 1s;'],
		['list-style: none', 'list-style: none;'],
		['gap: var(--x)', 'gap: var(--x);'],
		['gap: inherit', 'gap: inherit;'],
		['color: red; all: unset', 'all: unset;'],
		['color: red; gap: 1px; color: blue', 'gap: 1px; color: blue;'],
		['--a:  x  ; --B: {p;q}', '--a: x; --B: {p;q};'],
		['unknown: 1; color: nope; gap: 3px', 'gap: 3px;'],
	])('serializes %j as browsers do', (text, expected) => {
		expect(css(text)).toBe(expected);
	});

	it.each([
		'animation: 1s x',
		'font: bold 12px / 1.5 serif',
		'grid-area: a',
		'outline: red solid 1px',
		'columns: 2',
	])('writes %j as most browsers do', (text) => {
		expect(css(text)).toBe(`${text};`);
	});

	it('keeps a var() shorthand that a longhand overrides', () => {
		expect(css('gap: var(--x); row-gap: 1px')).toBe('gap: var(--x); row-gap: 1px;');
		expect(css('row-gap: 1px !important; gap: var(--x)')).toBe(
			'row-gap: 1px !important; gap: var(--x);',
		);
	});

	it("doesn't fold across a declaration whose order matters", () => {
		for (const text of [
			'padding-top: 1px; padding-inline-start: 2px; padding-right: 1px; padding-bottom: 1px; padding-left: 1px;',
			'border-top-width: 1px; border-style: var(--y); border-top-style: hidden; border-top-color: red;',
		]) {
			expect(css(text)).toBe(text);
		}
	});

	it('closes what the end of the input closed', () => {
		expect(css('--x: 5px; width: var(--x')).toBe('--x: 5px; width: var(--x);');
		expect(css('--x: {[(')).toBe('--x: {[()]};');
		expect(css('--x: ("(" url(a[b) \\(')).toBe('--x: ("(" url(a[b) \\();');
		expect(css('--x: url("a"')).toBe('--x: url("a");');
	});

	it('writes sRGB colors with none as rgb()', () => {
		for (const text of [
			'color: rgb(none 1 2);',
			'color: rgb(1 2 3 / none);',
			'color: light-dark(rgb(none 1 2), red);',
			'color: color-mix(in srgb, rgb(none 1 2), red);',
			'color: rgb(from rgb(none 1 2) r g calc(2 * b) / 50%);',
			'background: linear-gradient(rgb(none 1 2), red);',
		]) {
			expect(css(text)).toBe(text);
		}
	});

	it('drops what all overrides', () => {
		expect(css('--a: 1; color: red; all: unset')).toBe('--a: 1; all: unset;');
		expect(css('color: red !important; all: unset')).toBe('color: red !important; all: unset;');
		expect(css('all: unset !important; padding: var(--x)')).toBe('all: unset !important;');
	});

	it('escapes identifiers and strings', () => {
		for (const text of [
			'--a\\:b: 1;',
			'animation-name: \\31 a;',
			'background-image: url("a\\"b");',
		]) {
			expect(css(text)).toBe(text);
		}
	});

	it('computes to the same styles as the text it came from', () => {
		const pool = [
			'padding: 1px 2px',
			'padding-left: 3px',
			'padding-inline: 4px',
			'border: 1px solid red',
			'border-top: none',
			'border-style: var(--s)',
			'border-color: blue lime',
			'gap: var(--x)',
			'row-gap: 2px',
			'all: unset',
			'background: linear-gradient(red, blue) no-repeat',
			'background-position: right 2px top 3px',
			'font: bold 12px/1.5 serif',
			'grid-area: a / b',
			'transition: color 1s 2s',
			'flex: none',
			'margin: auto',
			'margin-block: 1px',
		].flatMap((d) => [d, `${d} !important`]);
		const d = new StyleDocument();
		const el = d.tree.createElement('div', 'http://www.w3.org/1999/xhtml', []);
		d.tree.insert(0, el, null);
		const names = ['', ...pool].flatMap((x) => parseStyleAttribute(x).map((y) => y.property));
		const computed = (value: string) => {
			d.tree.setAttribute(el, { localName: 'style', value: `--x: 5px; --s: dashed; ${value}` });
			const style = d.computedStyle(el);
			return Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n)]));
		};
		for (const a of pool) {
			for (const b of pool) {
				const text = `${a}; color: red; ${b}`;
				expect([text, computed(css(text))]).toEqual([text, computed(text)]);
			}
		}
	});
});
