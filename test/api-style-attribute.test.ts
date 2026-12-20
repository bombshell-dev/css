import { describe, expect, it } from 'vitest';
import {
	parseStyleAttribute,
	serializeValue,
	StyleDocument,
	type Declaration,
} from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

const line = ({ property, value, important }: Declaration) =>
	`${property}: ${serializeValue(value)}${important ? ' !important' : ''}`;
const lines = (css: string) => parseStyleAttribute(css).map(line);

describe('parseStyleAttribute', () => {
	it('returns typed values in source order', () => {
		expect(parseStyleAttribute('padding-top: 2px; display: flex')).toEqual([
			{
				property: 'padding-top',
				value: { type: 'number', value: 2, unit: 'px', integer: true },
				important: false,
			},
			{ property: 'display', value: { type: 'keyword', value: 'flex' }, important: false },
		]);
	});

	it('returns nothing for text without declarations', () => {
		for (const css of ['', '  ', ';;', '/* color: red */', 'nonsense', '}']) {
			expect(parseStyleAttribute(css)).toEqual([]);
		}
	});

	it('reads !important in any case and spacing, keeping source order', () => {
		expect(lines('color: red ! IMPORTANT; gap: 1px')).toEqual([
			'color: red !important',
			'row-gap: 1px',
			'column-gap: 1px',
		]);
	});

	it('drops unknown properties, invalid values and malformed declarations', () => {
		expect(
			lines('unknown: 1; color: nope; padding-top: -1px; junk; : red; } x: y; row-gap: 3px; ;'),
		).toEqual(['row-gap: 3px']);
	});

	it('splits on the semicolons CSS does, not those in strings, urls, blocks or comments', () => {
		expect(lines('--a: "x;y"; --b: {p;q}; /* ; */ color: red')).toEqual([
			'--a: "x;y"',
			'--b: {p;q}',
			'color: red',
		]);
	});

	it('drops nested rules and at-rules', () => {
		expect(lines('color: red; &:hover { color: blue } @media all { color: green }')).toEqual([
			'color: red',
		]);
	});

	it('lowercases property names but keeps custom property names', () => {
		expect(lines('COLOR: Red; --Accent: Blue; --é: 1')).toEqual([
			'color: red',
			'--Accent: Blue',
			'--é: 1',
		]);
	});

	it('expands shorthands, with the longhands a shorthand leaves out at their initial value', () => {
		expect(lines('padding: 1px 2px')).toEqual([
			'padding-top: 1px',
			'padding-right: 2px',
			'padding-bottom: 1px',
			'padding-left: 2px',
		]);
		expect(lines('flex: 1')).toEqual(['flex-grow: 1', 'flex-shrink: 1', 'flex-basis: 0%']);
		expect(lines('border-top: 1px solid')).toEqual([
			'border-top-width: 1px',
			'border-top-style: solid',
			'border-top-color: currentcolor',
		]);
	});

	it('keeps one declaration per property: the last, unless an earlier one is important', () => {
		expect(lines('color: red; gap: 1px; color: blue')).toEqual([
			'row-gap: 1px',
			'column-gap: 1px',
			'color: blue',
		]);
		expect(lines('color: red !important; color: blue')).toEqual(['color: red !important']);
		expect(lines('color: red !important; color: blue !important')).toEqual([
			'color: blue !important',
		]);
		expect(lines('--a: 1; --b: 2; --a: 3')).toEqual(['--b: 2', '--a: 3']);
		expect(lines('color: red; color: nope')).toEqual(['color: red']);
	});

	it('keeps var() as text and names the shorthand it stands for', () => {
		const value = { type: 'unparsed', value: 'var(--x)' };
		expect(parseStyleAttribute('color: var(--x)')).toEqual([
			{ property: 'color', value, important: false },
		]);
		expect(parseStyleAttribute('gap: var(--x)')).toEqual([
			{ property: 'row-gap', value, important: false, shorthand: 'gap' },
			{ property: 'column-gap', value, important: false, shorthand: 'gap' },
		]);
	});

	it('keeps CSS-wide keywords and all', () => {
		expect(lines('gap: inherit; all: unset')).toEqual([
			'row-gap: inherit',
			'column-gap: inherit',
			'all: unset',
		]);
	});

	it('returns values that outlive later calls, whatever they parse', () => {
		const first = parseStyleAttribute('--a: one; color: rgb(1 2 3)');
		const copy = structuredClone(first);
		for (let i = 0; i < 2000; i++)
			parseStyleAttribute(`--b: ${'x'.repeat(500)}; border: 1px solid`);
		expect(first).toEqual(copy);
		expect(parseStyleAttribute('--a: one; color: rgb(1 2 3)')).toEqual(copy);
	});

	it('agrees with the cascade on a style attribute', () => {
		const css =
			'color: red !important; margin: 1px 2px; color: blue; border: 2px dashed lime; flex: 2 0 10px;' +
			'background: linear-gradient(red, blue); margin-left: 4px; --x: 1; transition: color 1s';
		const d = new StyleDocument();
		const el = d.tree.createElement('div', HTML, []);
		d.tree.insert(0, el, null);
		d.tree.setAttribute(el, { localName: 'style', value: css });
		const computed = d.computedStyle(el);
		const declarations = parseStyleAttribute(css);
		expect(declarations.length).toBeGreaterThan(20);
		for (const { property, value } of declarations) {
			// currentcolor and the like compute to something else; everything here is absolute.
			expect([property, computed.getPropertyValue(property)]).toEqual([
				property,
				serializeValue(value),
			]);
		}
	});
});
