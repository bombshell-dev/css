// Building and styling a tree costs time in proportion to its size, whatever its shape: no tree write and no
// per-element step of a cascade walks to the root. Each case times the same work at two sizes and bounds the ratio, so
// a slow machine doesn't fail it and a walk per node (the ratio squared) does.
import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';
import { Dirty } from '../src/tree-source.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const SMALL = 4000;
const LARGE = 16000;
// Linear work gives LARGE / SMALL = 4, a walk per node 16.
const LIMIT = 9;

const CSS = `
	html, body, div, span { display: block; margin: 0 }
	div > div > div { opacity: 1 }
	nav div, .x .y span, #none > span { color: blue }
	.w { width: 10cqw }
`;

type Shape = 'deep' | 'comb';

interface Built {
	document: StyleDocument;
	body: number;
	elements: number[];
}

function attr(name: string, value: string) {
	return { name, namespace: null, prefix: null, localName: name, value };
}

/** A chain of `n` nested divs; `comb` gives every level a second child after the nested one. */
function build(shape: Shape, n: number): Built {
	const document = new StyleDocument({ environment: { width: 800, height: 600 } });
	document.addStyleSheet(CSS);
	const { tree } = document;
	const html = tree.createElement('html', HTML, []);
	tree.insert(0, html, null);
	const body = tree.createElement('body', HTML, []);
	tree.insert(html, body, null);
	const elements: number[] = [];
	let parent = body;
	for (let i = 0; i < n; i++) {
		const el = tree.createElement('div', HTML, []);
		tree.insert(parent, el, null);
		elements.push(el);
		if (shape === 'comb') {
			const leaf = tree.createElement('span', HTML, []);
			tree.insert(parent, leaf, null);
			elements.push(leaf);
		}
		parent = el;
	}
	return { document, body, elements };
}

function update(document: StyleDocument): number {
	let count = 0;
	for (const node of document.update()) {
		document.tree.clearDirty(node, Dirty.Build);
		count++;
	}
	return count;
}

function time(run: () => void): number {
	const start = performance.now();
	run();
	return performance.now() - start;
}

/** The best of five runs of `work` at size `n`, in ms: the best run is the one a busy machine interrupted least. */
function best(n: number, work: (n: number) => () => void): number {
	let min = Infinity;
	for (let i = 0; i < 5; i++) {
		const timed = work(n);
		min = Math.min(min, time(timed));
	}
	return min;
}

function ratio(work: (n: number) => () => void): number {
	// Below a few milliseconds the clock and the scheduler decide the ratio.
	return best(LARGE, work) / Math.max(best(SMALL, work), 2);
}

describe.each<Shape>(['deep', 'comb'])('a %s tree', (shape) => {
	it('builds and styles in linear time', () => {
		expect(
			ratio((n) => () => {
				const { document } = build(shape, n);
				update(document);
			}),
		).toBeLessThan(LIMIT);
	});

	it('finds no match for a descendant selector in linear time', () => {
		expect(
			ratio((n) => {
				const { document } = build(shape, n);
				return () => {
					expect(document.querySelectorAll(0, 'nav div, .x .y span')).toEqual([]);
				};
			}),
		).toBeLessThan(LIMIT);
	});

	it('marks every element for rebuild in linear time', () => {
		expect(
			ratio((n) => {
				const { document, elements } = build(shape, n);
				update(document);
				return () => {
					for (const el of elements) document.tree.markDirty(el, Dirty.Build);
					update(document);
				};
			}),
		).toBeLessThan(LIMIT);
	});

	it('restyles a moved subtree under a size container in linear time', () => {
		expect(
			ratio((n) => {
				const { document, body, elements } = build(shape, n);
				document.tree.setAttribute(body, attr('style', 'container-type: inline-size'));
				document.setContainerSize(body, { width: 100, height: 50 });
				update(document);
				return () => {
					document.tree.remove(elements[0]!);
					document.tree.insert(body, elements[0]!, null);
					update(document);
				};
			}),
		).toBeLessThan(LIMIT);
	});
});

describe('dirty bits', () => {
	it('puts Build back on an ancestor the host cleared before a descendant', () => {
		const { document, body, elements } = build('deep', 4);
		const [outer, , , inner] = elements as [number, number, number, number];
		const { tree } = document;
		update(document);
		tree.markDirty(inner, Dirty.Build);
		expect(tree.dirty(outer) & Dirty.Build).toBe(Dirty.Build);
		// A host may clear in any order, and leave a descendant for later.
		tree.clearDirty(outer, Dirty.Build);
		tree.clearDirty(body, Dirty.Build);
		tree.markDirty(inner, Dirty.Build);
		expect(tree.dirty(outer) & Dirty.Build).toBe(Dirty.Build);
		expect(tree.dirty(body) & Dirty.Build).toBe(Dirty.Build);
		expect(tree.dirty(0) & Dirty.Build).toBe(Dirty.Build);
	});

	it('marks nothing on a detached subtree and everything once it is inserted', () => {
		const { document, body } = build('deep', 1);
		const { tree } = document;
		update(document);
		const outer = tree.createElement('div', HTML, []);
		const inner = tree.createElement('div', HTML, []);
		tree.insert(outer, inner, null);
		const leaf = tree.createElement('div', HTML, []);
		tree.insert(inner, leaf, null);
		for (const node of [outer, inner, leaf]) {
			tree.markDirty(node, Dirty.Style | Dirty.Build);
			expect(tree.dirty(node)).toBe(0);
		}
		tree.insert(body, outer, null);
		for (const node of [outer, inner, leaf])
			expect(tree.dirty(node) & Dirty.Style).toBe(Dirty.Style);
		update(document);
		tree.markDirty(leaf, Dirty.Build);
		expect(tree.dirty(outer) & Dirty.Build).toBe(Dirty.Build);
		tree.remove(outer);
		for (const node of [outer, inner, leaf]) {
			tree.markDirty(node, Dirty.Style | Dirty.Build);
			expect(tree.dirty(node)).toBe(0);
		}
	});

	it('refuses to insert a node under itself or its descendant', () => {
		const { document, elements } = build('deep', 3);
		const [outer, , inner] = elements as [number, number, number];
		expect(() => document.tree.insert(inner, outer, null)).toThrow();
		expect(() => document.tree.insert(outer, outer, null)).toThrow();
	});
});

describe('container query units', () => {
	const width = (document: StyleDocument, el: number) =>
		document.computedStyle(el).getPropertyValue('width');

	it('follow the nearest container as containers, sizes and the tree change', () => {
		const { document, body, elements } = build('comb', 3);
		const { tree } = document;
		const [outer, , middle, , , leaf] = elements as [
			number,
			number,
			number,
			number,
			number,
			number,
		];
		tree.setAttribute(leaf, attr('class', 'w'));
		tree.setAttribute(body, attr('style', 'container-type: inline-size'));
		document.setContainerSize(body, { width: 100, height: 50 });
		update(document);
		expect(width(document, leaf)).toBe('10px');

		tree.setAttribute(middle, attr('style', 'container-type: inline-size'));
		document.setContainerSize(middle, { width: 300, height: 50 });
		update(document);
		expect(width(document, leaf)).toBe('30px');

		document.setContainerSize(middle, { width: 400, height: 50 });
		update(document);
		expect(width(document, leaf)).toBe('40px');

		tree.setAttribute(middle, attr('style', ''));
		update(document);
		expect(width(document, leaf)).toBe('10px');

		tree.setAttribute(outer, attr('style', 'container-type: size'));
		document.setContainerSize(outer, { width: 200, height: 50 });
		update(document);
		expect(width(document, leaf)).toBe('20px');

		tree.remove(leaf);
		tree.insert(body, leaf, null);
		update(document);
		expect(width(document, leaf)).toBe('10px');
	});
});

describe('the ancestor filter', () => {
	// body > div#top.a > div.b > span.c, then body > section > p
	function page() {
		const document = new StyleDocument({ environment: { width: 800, height: 600 } });
		document.addStyleSheet('.on .b span { color: rgb(0, 128, 0) }');
		const { tree } = document;
		const el = (name: string, parent: number) => {
			const node = tree.createElement(name, HTML, []);
			tree.insert(parent, node, null);
			return node;
		};
		const html = el('html', 0);
		const body = el('body', html);
		const a = el('div', body);
		tree.setAttribute(a, attr('id', 'top'));
		tree.setAttribute(a, attr('class', 'a'));
		const b = el('div', a);
		tree.setAttribute(b, attr('class', 'b extra'));
		const c = el('span', b);
		tree.setAttribute(c, attr('class', 'c'));
		const section = el('section', body);
		const p = el('p', section);
		return { document, tree, body, a, b, c, section, p };
	}

	it('rejects only selectors no ancestor can match', () => {
		const { document, a, b, c, p } = page();
		const all = (selector: string) => document.querySelectorAll(0, selector);
		expect(all('.a span')).toEqual([c]);
		expect(all('.extra span, .missing span')).toEqual([c]);
		expect(all('DIV span')).toEqual([c]);
		expect(all('.A span')).toEqual([]);
		expect(all('#top .c')).toEqual([c]);
		expect(all('#none .c')).toEqual([]);
		expect(all('.a > .c')).toEqual([]);
		expect(all('.b > .c')).toEqual([c]);
		expect(all('section span')).toEqual([]);
		expect(all('body :is(.a .c, section span)')).toEqual([c]);
		expect(all('span:not(section span)')).toEqual([c]);
		expect(all('span:not(.a span)')).toEqual([]);
		expect(all('.a ~ section p')).toEqual([p]);
		expect(all('.b ~ section p')).toEqual([]);
		// Inside :has() the compound is below the subject, where the subject's ancestors say nothing.
		expect(all('div:has(.b span)')).toEqual([a]);
		expect(all('div:has(> .c)')).toEqual([b]);
		expect(document.matches(c, '.a .b span')).toBe(true);
		expect(document.matches(c, 'section .b span')).toBe(false);
		expect(document.closest(c, '.a div')).toBe(b);
		expect(document.closest(c, 'section div')).toBe(null);
	});

	it('follows attribute and tree changes', () => {
		const { document, tree, body, a, c, section } = page();
		const all = (selector: string) => document.querySelectorAll(0, selector);
		const color = () => document.computedStyle(c).getPropertyValue('color');
		for (const node of document.update()) tree.clearDirty(node, Dirty.Build);
		expect(all('.z span')).toEqual([]);
		expect(color()).not.toBe('rgb(0, 128, 0)');

		tree.setAttribute(a, attr('class', 'z'));
		expect(all('.z span')).toEqual([c]);
		expect(all('.a span')).toEqual([]);

		tree.setAttribute(body, attr('class', 'on'));
		document.update();
		expect(color()).toBe('rgb(0, 128, 0)');
		tree.removeAttribute(body, attr('class', ''));
		document.update();
		expect(color()).not.toBe('rgb(0, 128, 0)');

		expect(all('section span')).toEqual([]);
		tree.remove(c);
		tree.insert(section, c, null);
		expect(all('section span')).toEqual([c]);
		expect(all('.z span')).toEqual([]);
	});
});
