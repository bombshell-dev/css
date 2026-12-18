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

const CSS =
	'html, body, div, span { display: block; margin: 0 } div > div > div { opacity: 1 } .w { width: 10cqw }';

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

/** The best of three runs of `work` at size `n`, in ms. */
function best(n: number, work: (n: number) => () => void): number {
	let min = Infinity;
	for (let i = 0; i < 3; i++) {
		const timed = work(n);
		min = Math.min(min, time(timed));
	}
	return min;
}

function ratio(work: (n: number) => () => void): number {
	// Below a millisecond the clock decides the ratio.
	return best(LARGE, work) / Math.max(best(SMALL, work), 0.5);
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
