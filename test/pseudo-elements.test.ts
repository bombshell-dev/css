// Pseudo-elements' styles (CSS Pseudo 4), through StyleDocument.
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
	page.document.computedStyle(page.id(el), { pseudo })?.getPropertyValue(property);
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
			::picker-icon { width: 3px } ::marker { width: 4px } ::-webkit-resizer { width: 5px }`;
		const p = page(
			[
				'body',
				{},
				['p', { id: 'p' }],
				['select', { id: 'select' }, ['option', { id: 'option' }]],
				['textarea', { id: 'textarea' }],
				['input', { id: 'input' }],
			],
			{ css },
		);
		const parts = {
			'::placeholder': '1px',
			'::checkmark': '2px',
			'::picker-icon': '3px',
			'::-webkit-resizer': '5px',
		};
		for (const [name, width] of Object.entries(parts)) {
			const pseudo = name as PseudoElement;
			for (const el of ['select', 'option', 'textarea', 'input'])
				expect(read(p, { property: 'width', pseudo, el })).toBe(width);
			expect(read(p, { property: 'width', pseudo })).toBeUndefined();
		}
		expect(read(p, { property: 'width', el: 'input' })).toBeUndefined();
		expect(read(p, { property: 'width' })).toBeUndefined();
		expect(read(p, { property: 'width', pseudo: '::after' })).toBeUndefined();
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
		expect(read(p, { property: 'content' })).toBeUndefined();
		p.document.setContainerSize(p.id('p'), { width: 100, height: 10 });
		p.document.update();
		expect(read(p, { property: 'content' })).toBe('"wide"');
	});

	it('drop their style when a container query that sets content stops applying', () => {
		const p = small(`
			p { container-type: inline-size }
			p::before { width: 1px }
			@container (width > 50px) { p::before { content: 'wide' } }
		`);
		const resize = (width: number) => {
			p.document.setContainerSize(p.id('p'), { width, height: 10 });
			p.document.update();
			return read(p, { property: 'width' });
		};
		p.document.update();
		expect(resize(100)).toBe('1px');
		expect(resize(10)).toBeUndefined();
	});

	it('read only their own values without inheritance', () => {
		const p = small(`p { color: red; --v: 1px } p::before { content: ''; width: var(--v) }`);
		const style = p.document.computedStyle(p.id('p'), { pseudo: '::before', inherit: false });
		expect(style?.get('color')).toBeUndefined();
		expect(style?.getPropertyValue('width')).toBe('1px');
	});

	it('are not animated with their element', () => {
		const p = small(`
			p { animation: a 1s linear infinite; transition: height 1s }
			p::before { content: ''; width: 5px }
			@keyframes a { from { width: 0 } to { width: 100px } }
		`);
		p.document.setTime(0);
		p.document.update();
		p.document.setTime(0);
		p.document.setTime(500);
		p.document.update();
		expect(p.text('p', 'width')).toBe('50px');
		expect(read(p, { property: 'width' })).toBe('5px');
	});

	it('are forgotten when their element is released', () => {
		const p = small(`p::before { content: 'a' }`);
		const { tree } = p.document;
		p.document.update();
		tree.remove(p.id('p'));
		tree.release(p.id('p'));
		const reused = tree.createElement('b', 'http://www.w3.org/1999/xhtml', []);
		expect(reused).toBe(p.id('p'));
		tree.insert(p.id('d'), reused, null);
		p.document.update();
		expect(p.document.computedStyle(reused, { pseudo: '::before' })).toBeUndefined();
	});

	it('have no style when the name is not one the engine computes', () => {
		const p = page(['ul', { id: 'ul' }, ['li', { id: 'a' }], ['li', { id: 'b' }]], {
			css: `li::before, li::after { content: 'x' }`,
		});
		p.document.update();
		// @ts-expect-error: not a PseudoElement
		expect(p.document.computedStyle(p.id('b'), { pseudo: '::marker' })).toBeUndefined();
		// @ts-expect-error: not a PseudoElement
		expect(p.document.computedStyle(p.id('a'), { pseudo: 'before' })).toBeUndefined();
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
			{ css: `p::before { content: var(--t); width: var(--w) }` },
		);
		for (let k = 0; k < 60; k++) {
			for (let i = k % 3; i < 40; i += 3) {
				const n = k * 100 + i;
				p.setAttribute(`p${i}`, 'style', `--t: '${n}'; --w: ${n}px`);
			}
			p.document.update();
		}
		for (let i = 0; i < 40; i++) {
			const k = 57 + (i % 3);
			expect(read(p, { property: 'content', el: `p${i}` })).toBe(`"${k * 100 + i}"`);
			expect(read(p, { property: 'width', el: `p${i}` })).toBe(`${k * 100 + i}px`);
		}
	});
});

it('pseudo-elements read light-dark() against their own color scheme, and set system colors', () => {
	const p = page(['p', { id: 'a' }], {
		css: `p { color-scheme: dark } p::before { content: 'x'; color: light-dark(red, accentcolor) }
			p::after { content: 'y'; color-scheme: light; color: light-dark(red, blue) }`,
		environment: { systemColors: { accentcolor: 0x00ff00 } },
	});
	p.document.update();
	const color = (pseudo: '::before' | '::after') =>
		p.document.computedStyle(p.id('a'), { pseudo })?.getPropertyValue('color');
	expect(color('::before')).toBe('rgb(0, 255, 0)');
	expect(color('::after')).toBe('red');
});
