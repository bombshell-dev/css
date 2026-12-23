import { expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

function tree(parentStyle: string, childStyle: string) {
	const d = new StyleDocument();
	const parent = d.tree.createElement('div', HTML, []);
	const child = d.tree.createElement('div', HTML, []);
	d.tree.insert(0, parent, null);
	d.tree.insert(parent, child, null);
	d.tree.setAttribute(parent, { localName: 'style', value: parentStyle });
	d.tree.setAttribute(child, { localName: 'style', value: childStyle });
	return { d, child };
}

it('leaves inherited properties the element does not set undefined with inherit: false', () => {
	const { d, child } = tree('color: red; letter-spacing: 2px; padding: 3px', 'cursor: pointer');
	const own = d.computedStyle(child, { inherit: false });
	expect(own.get('color')).toBeUndefined();
	expect(own.getPropertyValue('color')).toBe('');
	expect(own.usedLength('letter-spacing')).toBeNaN();
	expect(own.getPropertyValue('cursor')).toBe('pointer');
	// Properties that don't inherit read as before.
	expect(own.getPropertyValue('padding-top')).toBe('0px');
	expect(d.computedStyle(child).getPropertyValue('color')).toBe('red');
});

it('reads values the element sets itself with inherit: false', () => {
	const { d, child } = tree('color: red', 'color: blue; letter-spacing: 1px');
	const own = d.computedStyle(child, { inherit: false });
	expect(own.getPropertyValue('color')).toBe('blue');
	expect(own.usedLength('letter-spacing')).toBe(1);
});

it('resolves properties listed in environment.inherited with inherit: false', () => {
	const { d, child } = tree('color: red', '');
	d.setEnvironment({ inherited: ['color'] });
	expect(d.computedStyle(child, { inherit: false }).getPropertyValue('color')).toBe('red');
});

it('restyles a disconnected element after an update', () => {
	const d = new StyleDocument();
	const parent = d.tree.createElement('div', HTML, []);
	const child = d.tree.createElement('div', HTML, []);
	d.tree.insert(parent, child, null);
	d.tree.setAttribute(child, { localName: 'style', value: 'padding-left: 2px' });
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('2px');
	d.update();
	d.tree.setAttribute(child, { localName: 'style', value: 'padding-left: 4px' });
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('4px');
});
