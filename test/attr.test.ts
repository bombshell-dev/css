// attr() (CSS Values 5 §7.7), through StyleDocument.
import { describe, expect, it } from 'vitest';
import { Dirty } from '../src/index.ts';
import { page, small } from './page.ts';

describe('attr()', () => {
	const width = (value: string, attrs: Record<string, string>) =>
		small(`p { width: 9px; width: ${value} }`, attrs).text('p', 'width');

	it('gives an attribute as a string', () => {
		const content = (attrs: Record<string, string>, value = 'attr(title)') =>
			small(`p { content: ${value} }`, attrs).text('p', 'content');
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
		expect(width('attr(size ch, 20ch)', { size: '30' })).toBe(width('30ch', {}));
		expect(width('attr(size ch, 20ch)', {})).toBe(width('20ch', {}));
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

	it('ends a value that does not parse as a whole with the attribute', () => {
		for (const size of ['1) ; color: red', '1/**/', '1;', '\\31 '])
			expect(width('attr(size px, 3px)', { size })).toMatch(/^[13]px$/);
	});

	it('restyles when the attribute changes, also through what inherits it', () => {
		const p = small('div { --w: attr(size px, 1px) } p { width: var(--w) } span { width: 2px }');
		p.document.update().forEach((el) => p.document.tree.clearDirty(el, Dirty.Build));
		p.setAttribute('d', 'size', '8');
		expect(p.document.update()).toEqual([p.id('body'), p.id('d'), p.id('p'), p.id('s')]);
		expect(p.text('p', 'width')).toBe('8px');
	});

	it('is unknown to @supports with a type it does not have', () => {
		expect(small('@supports (width: attr(x px)) { p { width: 1px } }').text('p', 'width')).toBe(
			'1px',
		);
	});

	it('goes through custom properties', () => {
		expect(
			small(`p { --w: attr(size px); width: var(--w) }`, { size: '6' }).text('p', 'width'),
		).toBe('6px');
	});
});

it('attr() in a pseudo-element reads its element, also between matching siblings', () => {
	const p = page(['div', {}, ['a', { id: 'a', title: 'one' }], ['a', { id: 'b', title: 'two' }]], {
		css: `a::before { content: attr(title) }`,
	});
	p.document.update();
	const content = (id: string) =>
		p.document.computedStyle(p.id(id), { pseudo: '::before' })?.getPropertyValue('content');
	expect([content('a'), content('b')]).toEqual(['"one"', '"two"']);
	p.setAttribute('b', 'title', 'three');
	expect(p.document.update()).toContain(p.id('b'));
	expect(content('b')).toBe('"three"');
});
