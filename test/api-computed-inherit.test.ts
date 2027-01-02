import { expect, it } from 'vitest';
import { Dirty, StyleDocument } from '../src/index.ts';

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

it('still reads inherited custom properties with inherit: false', () => {
	const { d, child } = tree('--gap: 1px', '');
	expect(d.computedStyle(child, { inherit: false }).getPropertyValue('--gap')).toBe('1px');
});

function styled(css: string) {
	const d = new StyleDocument();
	d.addStyleSheet(css);
	d.setTime(0);
	const append = (parent: number, name: string) => {
		const node = d.tree.createElement(name, HTML, []);
		d.tree.insert(parent, node, null);
		return node;
	};
	const flush = () => {
		const ids = d.update();
		for (const id of ids) d.tree.clearDirty(id, Dirty.Build);
		return ids;
	};
	return { d, append, flush };
}

it('reports an element whose changed style was read while it was outside the document', () => {
	const { d, append, flush } = styled('a > i { padding-left: 10px }');
	const a = append(0, 'a');
	const b = append(0, 'b');
	const child = append(a, 'i');
	flush();
	d.tree.remove(child);
	d.computedStyle(child);
	d.tree.insert(b, child, null);
	expect(flush()).toContain(child);
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('0px');
});

it('starts no transition from a style read outside the document', () => {
	const { d, append, flush } = styled(
		'i { padding-left: 10px; transition: padding-left 10s linear }',
	);
	const child = append(0, 'i');
	flush();
	d.tree.remove(child);
	d.computedStyle(child);
	d.tree.insert(0, child, null);
	flush();
	expect(d.animating).toBe(false);
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('10px');
});

it('starts no transition outside the document', () => {
	const { d } = styled('');
	const node = d.tree.createElement('i', HTML, []);
	for (const width of ['10px', '20px']) {
		const value = `padding-left: ${width}; transition: padding-left 1s linear`;
		d.tree.setAttribute(node, { localName: 'style', value });
		expect(d.computedStyle(node).getPropertyValue('padding-left')).toBe(width);
	}
	expect(d.animating).toBe(false);
});

it('starts an animation again once its element is back in the document, read outside it or not', () => {
	const { d, append, flush } = styled(
		'@keyframes k { from { padding-left: 0px } to { padding-left: 100px } } i { animation: k 10s linear }',
	);
	const child = append(0, 'i');
	flush();
	d.setTime(0);
	flush();
	d.setTime(5000);
	flush();
	d.tree.remove(child);
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('0px');
	d.tree.insert(0, child, null);
	flush();
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('0px');
	d.setTime(6000);
	flush();
	d.setTime(7000);
	flush();
	expect(d.computedStyle(child).getPropertyValue('padding-left')).toBe('10px');
});
