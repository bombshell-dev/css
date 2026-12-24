import { expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** What `filter` reads a quarter and three quarters through a linear transition between two values. */
function halfway(from: string, to: string) {
	const doc = new StyleDocument();
	const { tree } = doc;
	doc.addStyleSheet(
		`div { transition: filter 100ms linear; filter: ${from} } .to { filter: ${to} }`,
	);
	const html = tree.createElement('html', HTML, []);
	tree.insert(0, html, null);
	const node = tree.createElement('div', HTML, []);
	tree.insert(html, node, null);
	const at = (ms: number) => {
		doc.setTime(ms);
		doc.update();
		return doc.computedStyle(node).getPropertyValue('filter');
	};
	at(0);
	tree.setAttribute(node, {
		name: 'class',
		namespace: null,
		prefix: null,
		localName: 'class',
		value: 'to',
	});
	at(0);
	at(0);
	return [at(25), at(75), at(200)];
}

it('interpolates blur() with blur() and with none', () => {
	expect(halfway('blur(4px)', 'blur(8px)')).toEqual(['blur(5px)', 'blur(7px)', 'blur(8px)']);
	expect(halfway('none', 'blur(8px)')).toEqual(['blur(2px)', 'blur(6px)', 'blur(8px)']);
	expect(halfway('blur(8px)', 'none')).toEqual(['blur(6px)', 'blur(2px)', 'none']);
	expect(halfway('none', 'blur()').at(-1)).toMatch(/^blur\((0px)?\)$/);
});

it('jumps between filters it cannot combine', () => {
	const end = halfway('none', 'brightness(0.5)').at(-1);
	expect(halfway('none', 'brightness(0.5)')).toEqual([end, end, end]);
	const list = halfway('blur(4px)', 'blur(8px) brightness(0.5)');
	expect(new Set(list).size).toBe(1);
});
