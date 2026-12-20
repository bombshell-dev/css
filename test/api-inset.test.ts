import { expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const SIDES = ['top', 'right', 'bottom', 'left'];

it.each(SIDES)('inset-%s sets only its own side', (side) => {
	const d = new StyleDocument();
	const el = d.tree.createElement('div', 'http://www.w3.org/1999/xhtml', []);
	d.tree.insert(0, el, null);
	d.tree.setAttribute(el, { localName: 'style', value: `position: absolute; inset-${side}: 3px` });
	const style = d.computedStyle(el);
	for (const s of SIDES) expect(style.getPropertyValue(s)).toBe(s === side ? '3px' : 'auto');
});

it.each(['block-start', 'block-end', 'inline-start', 'inline-end'])(
	'inset-%s takes anchor() and anchor-size()',
	(side) => {
		const d = new StyleDocument();
		const el = d.tree.createElement('div', 'http://www.w3.org/1999/xhtml', []);
		d.tree.insert(0, el, null);
		for (const value of ['anchor(top)', 'anchor-size(width)', '1px', 'auto']) {
			d.tree.setAttribute(el, { localName: 'style', value: `inset-${side}: ${value}` });
			expect(d.computedStyle(el).getPropertyValue(`inset-${side}`)).toBe(value);
		}
	},
);
