import { describe, expect, it } from 'vitest';
import { Dirty, StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

function setup(css: string) {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const el = doc.tree.createElement('div', HTML, [attr('class', 'a')]);
	doc.tree.insert(html, el, null);
	const frame = (t: number) => {
		doc.setTime(t);
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const px = (p: string) => Number.parseFloat(doc.computedStyle(el).getPropertyValue(p));
	return { doc, el, frame, px };
}

describe('StyleDocument animation clock', () => {
	it('starts with no time and nothing animating', () => {
		const { doc } = setup('');
		expect(doc.time).toBeNaN();
		expect(doc.animating).toBe(false);
	});

	it('runs a CSS animation from the time the host gives it', () => {
		const { doc, el, frame, px } = setup(
			'@keyframes w { from { width: 0px } to { width: 100px } } .a { animation: w 1000ms linear }',
		);
		frame(0); // created here; its play commits at the next frame, which is its start time
		frame(100);
		expect(doc.time).toBe(100);
		expect(doc.animating).toBe(true);
		expect(px('width')).toBe(0);
		frame(600);
		expect(px('width')).toBe(50);
		frame(1100);
		expect(doc.animating).toBe(false);
		expect(doc.computedStyle(el).getPropertyValue('width')).toBe('auto'); // no fill: back to the base value
	});

	it('holds style still between two setTime calls', () => {
		const { frame, px } = setup(
			'@keyframes w { from { width: 0px } to { width: 100px } } .a { animation: w 1s linear }',
		);
		frame(0);
		frame(0);
		frame(250);
		expect(px('width')).toBe(25);
		expect(px('width')).toBe(25);
	});

	it('starts a transition when a restyle changes the property, and rebuilds only what changed', () => {
		const { doc, el, frame, px } = setup(
			'.a { margin-left: 0px; transition: margin-left 400ms linear } .a.b { margin-left: 40px }',
		);
		frame(0);
		expect(frame(50)).toEqual([]);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(100); // the transition starts here
		frame(200); // and its play commits here
		frame(300);
		expect(px('margin-left')).toBe(10);
		frame(700);
		expect(px('margin-left')).toBe(40);
		expect(doc.animating).toBe(false);
	});
});
