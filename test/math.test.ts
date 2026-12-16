// Hand cases for math functions (CSS Values 4 §10, CSS Values 5): parse-time simplification and §10.13's
// serialization of specified values, and their computed values. The WPT run covers the specs' own tests.
import { describe, expect, it } from 'vitest';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';
import { createHTMLDocument, Window } from './wpt-run/dom.ts';

function specified(property: string, value: string): string {
	const d = new CSSStyleDeclaration();
	d.setProperty(property, value);
	return d.getPropertyValue(property);
}

// oxlint-disable-next-line bombshell-dev/max-params -- (declarations, property) plus where the element sits.
function computed(css: string, property: string, at = { siblings: 1, index: 0 }): string {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	const style = doc.createElement('style');
	style.textContent = `p { font-size: 10px; ${css} }`;
	doc.head!.appendChild(style);
	const ps = Array.from({ length: at.siblings }, () =>
		doc.body!.appendChild(doc.createElement('p')),
	);
	return win.getComputedStyle(ps[at.index]!).getPropertyValue(property);
}

describe('specified math', () => {
	it('simplifies and sorts sums and products', () => {
		expect(specified('width', 'calc(1px + 2em + 3% + 4px)')).toBe('calc(3% + 2em + 5px)');
		expect(specified('width', 'calc(2 * (1em + 1px))')).toBe('calc(2em + 2px)');
		expect(specified('width', 'calc(1in + 1px)')).toBe('calc(97px)');
		expect(specified('width', 'calc(1em - (2px + 3vw))')).toBe('calc(1em - 2px - 3vw)');
	});

	it('keeps function roots and drops calc() around them', () => {
		expect(specified('width', 'min(1px)')).toBe('calc(1px)');
		expect(specified('width', 'calc(min(1px, 1em))')).toBe('min(1px, 1em)');
		expect(specified('width', 'min(1%, 2%, 3%)')).toBe('min(1%, 2%, 3%)');
		expect(specified('width', 'clamp(none, 1em, 2px)')).toBe('clamp(none, 1em, 2px)');
	});

	it('writes infinities and NaN with a unit', () => {
		expect(specified('width', 'calc(infinity * 1px)')).toBe('calc(infinity * 1px)');
		expect(specified('width', 'calc(-infinity * 1px)')).toBe('calc(-infinity * 1px)');
		expect(specified('opacity', 'calc(NaN)')).toBe('calc(NaN)');
	});

	it('folds trigonometry with constants', () => {
		expect(specified('opacity', 'sin(90deg)')).toBe('calc(1)');
		expect(specified('rotate', 'atan2(1, 1)')).toBe('calc(45deg)');
	});

	it("serializes Values 5's functions", () => {
		expect(specified('opacity', 'progress(5px, 0px, 10px)')).toBe('calc(0.5)');
		expect(specified('opacity', 'progress(1em, 0px, 10px)')).toBe('progress(1em, 0px, 10px)');
		expect(specified('width', 'calc-mix(10px, 30px)')).toBe('calc(20px)');
		expect(specified('width', 'random(0px, 100px)')).toBe(
			'random(element-scoped ua-width-1, 0px, 100px)',
		);
		expect(specified('width', 'random(fixed 0.5, 0px, 100px)')).toBe('calc(50px)');
		expect(specified('width', 'random(--a, 0px, 100px)')).toBe('random(--a, 0px, 100px)');
		expect(specified('z-index', 'calc(sibling-index())')).toBe('sibling-index()');
		expect(specified('width', 'calc-size(fit-content, 30px + size / 2)')).toBe(
			'calc-size(fit-content, 30px + (0.5 * size))',
		);
		expect(specified('max-width', 'calc-size(auto, size)')).toBe('');
	});

	it('rejects invalid types', () => {
		expect(specified('width', 'calc(1px * 1px)')).toBe('');
		expect(specified('opacity', 'progress(10px * 10px, 10px * 10px, 10px * 10px)')).toBe('');
		expect(specified('width', 'calc(1px + 1)')).toBe('');
	});
});

describe('computed math', () => {
	it('resolves relative lengths and keeps percentages', () => {
		expect(computed('width: calc(10% - 1em + 2px)', 'width')).toBe('calc(10% - 8px)');
		// Percentages may resolve against a negative basis, so they stay uncompared (CSS Values 4 §10.9.1).
		expect(computed('width: min(20%, max(10%, 15%))', 'width')).toBe('min(20%, max(10%, 15%))');
	});

	it('censors infinities and NaN', () => {
		expect(computed('opacity: calc(NaN)', 'opacity')).toBe('0');
		expect(computed('z-index: calc(infinity)', 'z-index')).toBe('2147483647');
	});

	it('resolves sibling-index() and sibling-count() from the tree', () => {
		expect(computed('z-index: sibling-index()', 'z-index', { siblings: 3, index: 1 })).toBe('2');
		expect(computed('z-index: sibling-count()', 'z-index', { siblings: 3, index: 1 })).toBe('3');
	});

	it('counts each element among its own element siblings, again after the tree changes', () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const style = doc.createElement('style');
		style.textContent = 'p { z-index: calc(10 * sibling-index() + sibling-count()) }';
		doc.head!.appendChild(style);
		const z = (el: Element) => win.getComputedStyle(el).getPropertyValue('z-index');
		const add = () => {
			doc.body!.appendChild(doc.createTextNode('text'));
			return doc.body!.appendChild(doc.createElement('p'));
		};
		const [a, b] = [add(), add()];
		const inner = b.appendChild(doc.createElement('p'));
		expect([a, b, inner].map(z)).toEqual(['12', '22', '11']);
		const c = add();
		expect([a, b, inner, c].map(z)).toEqual(['13', '23', '11', '33']);
		a.remove();
		expect([b, inner, c].map(z)).toEqual(['12', '11', '22']);
	});

	it("restores the element's position after a container query reads the container's", () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const style = doc.createElement('style');
		style.textContent =
			'div { --n: 1 } @container style(--n: 1) { p { z-index: sibling-index(); order: sibling-count() } }';
		doc.head!.appendChild(style);
		const div = doc.body!.appendChild(doc.createElement('div'));
		const ps = Array.from({ length: 3 }, () => div.appendChild(doc.createElement('p')));
		const read = (el: Element) => {
			const cs = win.getComputedStyle(el);
			return [cs.getPropertyValue('z-index'), cs.getPropertyValue('order')];
		};
		expect(ps.map(read)).toEqual([
			['1', '3'],
			['2', '3'],
			['3', '3'],
		]);
	});

	it('keys random() as §9.4 says', () => {
		const fixed = computed('width: random(fixed 0.5, 0px, 100px, 3px)', 'width');
		expect(fixed).toBe('51px');
		// One document: the random cache name includes the document, so another one draws its own base.
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const style = doc.createElement('style');
		style.textContent = 'p { width: random(--k, 0px, 1000px); height: random(--k, 0px, 1000px) }';
		doc.head!.appendChild(style);
		const p = doc.body!.appendChild(doc.createElement('p'));
		const cs = win.getComputedStyle(p);
		expect(cs.getPropertyValue('width')).toBe(cs.getPropertyValue('height'));
		const other = createHTMLDocument();
		const otherWin = Window.init(Object.create(Window.prototype) as Window, other);
		const otherStyle = other.createElement('style');
		otherStyle.textContent = style.textContent;
		other.head!.appendChild(otherStyle);
		const q = other.body!.appendChild(other.createElement('p'));
		expect(otherWin.getComputedStyle(q).getPropertyValue('width')).not.toBe(
			cs.getPropertyValue('width'),
		);
		expect(computed('width: random(10%, 100%)', 'width')).toMatch(
			/^random\(fixed [\d.]+, 10%, 100%\)$/,
		);
	});
});
