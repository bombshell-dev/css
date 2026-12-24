// Pseudo-elements' styles (CSS Pseudo 4) and attr() (CSS Values 5 §7.7), through StyleDocument.
import { describe, expect, it } from 'vitest';
import { Dirty, State } from '../src/index.ts';
import type { PseudoElement } from '../src/index.ts';
import { page, small } from './page.ts';
import type { Page, SheetSource } from './page.ts';

interface Of {
	property: string;
	pseudo?: PseudoElement;
	el?: string;
}
const read = (page: Page, { property, pseudo = '::before', el = 'p' }: Of) =>
	page.document.computedStyle(page.id(el), pseudo)?.getPropertyValue(property);
const before =
	(css: string | SheetSource[], attrs?: Record<string, string>) => (property: string) =>
		read(small(css, attrs), { property });

describe('pseudo-elements', () => {
	it('take the rules whose subject ends with them, in cascade order', () => {
		const get = before(`
			p::before { content: 'a'; width: 1px; height: 1px }
			#p::before { width: 2px }
			p::before { width: 3px; height: 3px }
			p::after { content: 'z'; width: 4px }
			p { width: 5px }
			span::before { content: 's'; width: 6px }
		`);
		expect(get('content')).toBe('"a"');
		expect(get('width')).toBe('2px');
		expect(get('height')).toBe('3px');
	});

	it('leave their element alone', () => {
		const p = small(`p::before { content: ''; width: 1px }`);
		expect(p.text('p', 'width')).toBe('auto');
		expect(p.query('p::before')).toEqual([]);
	});

	it('match through combinators, nesting, and with one colon', () => {
		expect(before(`div > p::before { content: 'x' }`)('content')).toBe('"x"');
		expect(before(`body p:first-child:before { content: 'x' }`)('content')).toBe('"x"');
		expect(before(`div { p { &::before { content: 'x' } } }`)('content')).toBe('"x"');
		expect(before(`section p::before { content: 'x' }`)('content')).toBeUndefined();
		expect(before(`p::before:hover { content: 'x' }`)('content')).toBeUndefined();
		expect(before(`p::part(a)::before { content: 'x' }`)('content')).toBeUndefined();
	});

	it('have no style without content, except the parts of form controls', () => {
		const css = `*, ::before, ::after { box-sizing: border-box } ::placeholder { width: 1px } ::checkmark { width: 2px }
			::picker-icon { width: 3px } ::marker { width: 4px }`;
		const p = page(['body', {}, ['p', { id: 'p' }], ['input', { id: 'input' }]], { css });
		const input = (pseudo: PseudoElement) => read(p, { property: 'width', pseudo, el: 'input' });
		expect(read(p, { property: 'width' })).toBeUndefined();
		expect(input('::before')).toBeUndefined();
		expect(input('::placeholder')).toBe('1px');
		expect(input('::checkmark')).toBe('2px');
		expect(input('::picker-icon')).toBe('3px');
		expect(read(p, { property: 'width', pseudo: '::after' })).toBeUndefined();
		expect(read(p, { property: 'width', pseudo: '::placeholder' })).toBeUndefined();
		expect(read(p, { property: 'width', pseudo: '::checkmark' })).toBeUndefined();
		expect(read(p, { property: 'width', pseudo: '::picker-icon' })).toBeUndefined();
	});

	it('inherit from their element', () => {
		const get = before(`
			div { color: blue; --v: 1px }
			p { color: red; width: 7px; font-size: 20px; --v: 2px }
			p::before { content: ''; width: inherit; height: var(--v); padding-left: 2em; margin-left: 1px }
		`);
		expect(get('color')).toBe('red');
		expect(get('width')).toBe('7px');
		expect(get('height')).toBe('2px');
		expect(get('padding-left')).toBe('40px');
		expect(get('font-size')).toBe('20px');
	});

	it('leave their font metrics out of what children inherit', () => {
		const p = small(`div::before { content: ''; font-size: 40px } p { width: 1em }`);
		expect(p.text('p', 'width')).toBe('16px');
	});

	it('take origins, layers and !important', () => {
		expect(
			before([
				{ origin: 'user-agent', css: `p::before { content: 'ua'; width: 1px !important }` },
				{ origin: 'author', css: `p::before { width: 2px } @layer { p::before { content: 'l' } }` },
			])('width'),
		).toBe('1px');
	});

	it('query containers from their element', () => {
		const p = small(`
			p { container-type: inline-size }
			@container (width > 50px) { p::before { content: 'wide' } }
		`);
		p.document.update();
		p.document.setContainerSize(p.id('p'), { width: 100, height: 10 });
		p.document.update();
		expect(read(p, { property: 'content' })).toBe('"wide"');
	});

	it('follow @media', () => {
		const p = small(`@media (width < 500px) { p::before { content: 'narrow' } }`);
		expect(read(p, { property: 'content' })).toBeUndefined();
		p.document.setEnvironment({ width: 400, height: 300 });
		expect(read(p, { property: 'content' })).toBe('"narrow"');
	});
});

describe('update() with pseudo-elements', () => {
	const clear = ({ document }: Page) =>
		document.update().forEach((el) => document.tree.clearDirty(el, Dirty.Build));

	it('reports the element when one appears, changes or goes', () => {
		const p = small(
			`p.a::before { content: 'a' } p:hover::before { content: 'b' } span { width: 1px }`,
		);
		const path = [p.id('body'), p.id('d'), p.id('p')];
		clear(p);
		p.setAttribute('p', 'class', 'a');
		expect(p.document.update()).toEqual(path);
		clear(p);
		p.document.tree.setState(p.id('p'), State.Hover);
		expect(p.document.update()).toEqual(path);
		expect(read(p, { property: 'content' })).toBe('"b"');
		clear(p);
		p.document.tree.setState(p.id('p'), 0);
		p.setAttribute('p', 'class', '');
		expect(p.document.update()).toEqual(path);
		expect(read(p, { property: 'content' })).toBeUndefined();
		clear(p);
		p.setAttribute('p', 'class', 'other');
		expect(p.document.update()).toEqual([]);
	});

	it('keeps records through many changes', () => {
		const p = page(
			[
				'body',
				{ id: 'body' },
				...Array.from({ length: 40 }, (_, i): ['p', { id: string }] => ['p', { id: `p${i}` }]),
			],
			{ css: `p::before { content: attr(title); width: attr(title px) }` },
		);
		for (let k = 0; k < 60; k++) {
			for (let i = k % 3; i < 40; i += 3) p.setAttribute(`p${i}`, 'title', `${k * 100 + i}`);
			p.document.update();
		}
		for (let i = 0; i < 40; i++) {
			const k = 57 + (i % 3);
			expect(read(p, { property: 'content', el: `p${i}` })).toBe(`"${k * 100 + i}"`);
			expect(read(p, { property: 'width', el: `p${i}` })).toBe(`${k * 100 + i}px`);
		}
	});
});

describe('attr()', () => {
	const width = (value: string, attrs: Record<string, string>) =>
		small(`p { width: 9px; width: ${value} }`, attrs).text('p', 'width');

	it('gives an attribute as a string', () => {
		const content = (attrs: Record<string, string>, value = 'attr(title)') =>
			before(`p::before { content: ${value} }`, attrs)('content');
		expect(content({ title: 'a "b" \\ c' })).toBe('"a \\"b\\" \\\\ c"');
		expect(content({ title: '1' }, '"[" attr(TITLE) "]"')).toBe('"[" "1" "]"');
		expect(content({})).toBe('""');
		expect(content({}, 'attr(title, "none")')).toBe('"none"');
	});

	it('gives a number with a unit', () => {
		expect(width('attr(size px)', { size: '12' })).toBe('12px');
		expect(width('attr(size px)', { size: ' 1.5 ' })).toBe('1.5px');
		expect(width('attr(size %)', { size: '50' })).toBe('50%');
		expect(width('attr(size em, 3px)', { size: '2' })).toBe('32px');
		expect(width('calc(attr(size number) * 2px)', { size: '4' })).toBe('8px');
	});

	it('takes the fallback for anything else', () => {
		for (const size of ['', 'x', '2px', '1 2', '10%'])
			expect(width('attr(size px, 3px)', { size })).toBe('3px');
		expect(width('attr(size px, 3px)', {})).toBe('3px');
		expect(width('attr(size px, attr(cols px, 4px))', { cols: '5' })).toBe('5px');
	});

	it('is invalid at computed-value time without one', () => {
		expect(width('attr(size px)', { size: 'x' })).toBe('auto');
		expect(width('attr(size nounit, 3px)', { size: '1' })).toBe('auto');
		expect(width('attr(size type(<length>), 3px)', { size: '1px' })).toBe('auto');
	});

	it('goes through custom properties', () => {
		expect(
			small(`p { --w: attr(size px); width: var(--w) }`, { size: '6' }).text('p', 'width'),
		).toBe('6px');
	});
});
