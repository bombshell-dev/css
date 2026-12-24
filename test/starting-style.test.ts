import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** A document of `<html><div id=p><div id=a><div id=b>`, with class attributes from `classes`. */
function setup(css: string, classes: { p?: string; a?: string; b?: string } = {}) {
	const doc = new StyleDocument();
	const { tree } = doc;
	const set = (node: number, value: string) =>
		tree.setAttribute(node, {
			name: 'class',
			namespace: null,
			prefix: null,
			localName: 'class',
			value,
		});
	const make = (parent: number, value = '') => {
		const node = tree.createElement('div', HTML, []);
		set(node, value);
		tree.insert(parent, node, null);
		return node;
	};
	doc.addStyleSheet(`div { display: block } .none { display: none } ${css}`);
	const html = tree.createElement('html', HTML, []);
	tree.insert(0, html, null);
	const p = make(html, classes.p);
	const a = make(p, classes.a);
	const b = make(p, classes.b);
	let now = 0;
	const frame = (ms = 0) => {
		now += ms;
		doc.setTime(now);
		doc.update();
	};
	/** A change starts its transitions on the frame after it. */
	const settle = () => {
		frame();
		frame();
	};
	const get = (node: number, property: string) =>
		doc.computedStyle(node).getPropertyValue(property);
	const opacity = (node: number) => Number(Number(get(node, 'opacity')).toFixed(3));
	return { doc, tree, html, p, a, b, set, make, frame, settle, get, opacity };
}

const FADE = '.t { opacity: 1; transition: opacity 100ms linear }';
const ENTER = `${FADE} @starting-style { .t { opacity: 0 } }`;

describe('@starting-style', () => {
	it('transitions a new element from it', () => {
		const { a, frame, settle, opacity } = setup(ENTER, { a: 't' });
		settle();
		expect(opacity(a)).toBe(0);
		frame(25);
		expect(opacity(a)).toBe(0.25);
		frame(75);
		expect(opacity(a)).toBe(1);
	});

	it('styles each of several siblings that share a style', () => {
		const { a, b, frame, settle, opacity } = setup(ENTER, { a: 't', b: 't' });
		settle();
		frame(50);
		expect([opacity(a), opacity(b)]).toEqual([0.5, 0.5]);
	});

	it('does nothing without a transition, or to an element that was there', () => {
		const { a, b, set, frame, settle, opacity } = setup(
			`${ENTER} .u { opacity: 1 } @starting-style { .u { opacity: 0 } }`,
			{ a: 'u' },
		);
		settle();
		expect(opacity(a)).toBe(1);
		set(b, 't');
		settle();
		frame(10);
		expect(opacity(b)).toBe(1);
	});

	it.each([
		[
			'nested in the rule',
			`.t { opacity: 1; transition: opacity 100ms linear; @starting-style { opacity: 0 } }`,
		],
		[
			'nested with &',
			`.t { opacity: 1; transition: opacity 100ms linear; @starting-style { & { opacity: 0 } } }`,
		],
		['in @media', `${FADE} @media all { @starting-style { .t { opacity: 0 } } }`],
		['around @media', `${FADE} @starting-style { @media all { .t { opacity: 0 } } }`],
		['in @supports', `${FADE} @supports (color: red) { @starting-style { .t { opacity: 0 } } }`],
		['!important', `@starting-style { .t { opacity: 0 !important } } ${FADE}`],
	])('applies %s', (_, css) => {
		const { a, frame, settle, opacity } = setup(css, { a: 't' });
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it.each([
		['before a rule that overrides it', `@starting-style { .t { opacity: 0 } } ${FADE}`],
		['in a layer', `${FADE} @layer l { @starting-style { .t { opacity: 0 } } }`],
		['with a prelude', `${FADE} @starting-style foo { .t { opacity: 0 } }`],
		[
			'in @media that does not match',
			`${FADE} @media print { @starting-style { .t { opacity: 0 } } }`,
		],
	])('does not apply %s', (_, css) => {
		const { a, frame, settle, opacity } = setup(css, { a: 't' });
		settle();
		frame(50);
		expect(opacity(a)).toBe(1);
	});

	it('reads the initial value of a property only it sets', () => {
		const { a, frame, settle, opacity } = setup(
			'.t { transition: opacity 100ms linear } @starting-style { .t { opacity: 0.5 } }',
			{ a: 't' },
		);
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.75);
	});

	it('resolves var() and em with its own values, and leaves the element its own', () => {
		const { a, frame, settle, get } = setup(
			`.t { --w: 100px; font-size: 10px; width: var(--w); height: 1em; transition: width 100ms linear, height 100ms linear }
			@starting-style { .t { --w: 300px; font-size: 20px } }`,
			{ a: 't' },
		);
		settle();
		frame(50);
		expect([get(a, 'width'), get(a, 'height'), get(a, 'font-size')]).toEqual([
			'200px',
			'15px',
			'10px',
		]);
	});

	it('runs again when the element comes back from display: none', () => {
		const { a, set, frame, settle, opacity, get } = setup(ENTER, { a: 't' });
		settle();
		frame(100);
		set(a, 't none');
		settle();
		expect(get(a, 'display')).toBe('none');
		set(a, 't');
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it('runs when an ancestor comes back from display: none', () => {
		const { p, a, set, frame, settle, opacity, make } = setup(ENTER, { p: 'none', a: '' });
		const deep = make(a, 't');
		settle();
		frame(50);
		for (const _ of [1, 2]) {
			set(p, '');
			settle();
			frame(50);
			expect(opacity(deep)).toBe(0.5);
			frame(100);
			expect(opacity(deep)).toBe(1);
			set(p, 'none');
			settle();
		}
	});

	it('runs for an element inserted again or moved', () => {
		const { tree, p, a, b, frame, settle, opacity } = setup(ENTER, { a: 't', b: 't' });
		settle();
		frame(200);
		tree.insert(p, b, a);
		settle();
		frame(50);
		expect([opacity(a), opacity(b)]).toEqual([1, 0.5]);
		tree.remove(a);
		settle();
		frame(200);
		tree.insert(p, a, null);
		settle();
		frame(50);
		expect([opacity(a), opacity(b)]).toEqual([0.5, 1]);
	});

	it('enters and exits with a discrete display, and turns back from where it is', () => {
		const { a, set, frame, settle, opacity, get } = setup(
			`.t { opacity: 1; transition: opacity 100ms linear, display 100ms allow-discrete }
			.t.none { opacity: 0; display: none }
			@starting-style { .t { opacity: 0 } }`,
			{ a: 't none' },
		);
		settle();
		expect(get(a, 'display')).toBe('none');
		set(a, 't');
		settle();
		frame(100);
		expect([opacity(a), get(a, 'display')]).toEqual([1, 'block']);
		set(a, 't none');
		settle();
		frame(50);
		expect([opacity(a), get(a, 'display')]).toEqual([0.5, 'block']);
		set(a, 't');
		settle();
		expect([opacity(a), get(a, 'display')]).toEqual([0.5, 'block']);
		frame(50);
		expect(opacity(a)).toBe(1);
		set(a, 't none');
		settle();
		frame(100);
		expect(get(a, 'display')).toBe('none');
	});
});

describe('the before-change style', () => {
	const rules = `${FADE} .half { opacity: 0.5 }`;

	it('is absent under a hidden ancestor, so nothing transitions there or as it is shown', () => {
		const { doc, p, a, set, frame, settle, opacity } = setup(rules, { p: 'none', a: 't' });
		settle();
		set(a, 't half');
		settle();
		expect(doc.animating).toBe(false);
		set(p, '');
		set(a, 't');
		settle();
		frame(10);
		expect(opacity(a)).toBe(1);
		set(a, 't half');
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.75);
	});

	it('goes with the running transitions when the element or an ancestor is hidden', () => {
		for (const [name, target] of [
			['itself', 'a'],
			['its parent', 'p'],
		] as const) {
			const t = setup(rules, { a: 't' });
			t.settle();
			t.set(t.a, 't half');
			t.settle();
			t.frame(50);
			t.set(t[target], target === 'a' ? 't half none' : 'none');
			t.settle();
			expect(t.doc.animating, name).toBe(false);
			t.set(t[target], target === 'a' ? 't half' : '');
			t.settle();
			expect(t.opacity(t.a), name).toBe(0.5);
		}
	});

	it('is absent for a moved element', () => {
		const { tree, p, a, b, set, settle, frame, opacity } = setup(rules, { b: 't' });
		settle();
		tree.insert(p, b, a);
		set(b, 't half');
		settle();
		frame(50);
		expect(opacity(b)).toBe(0.5);
	});
});
