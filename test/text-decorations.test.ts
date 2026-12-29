// The text decorations in effect on each element (CSS Text Decoration 4 §2.1), through ComputedStyle.textDecorations.
import { describe, expect, it } from 'vitest';
import { Dirty, serializeValue, StyleDocument, type ComputedStyle } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** Each element as `tag.class`, nested under the one before it unless a `/` starts a new branch from `html`. */
function setup(css: string, ...paths: string[][]) {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const nodes: Record<string, number> = { html };
	for (const path of paths) {
		let parent = html;
		for (const name of path) {
			const node = nodes[name] ?? doc.tree.createElement('div', HTML, []);
			if (nodes[name] === undefined) {
				doc.tree.setAttribute(node, { localName: 'class', value: name });
				doc.tree.insert(parent, node, null);
				nodes[name] = node;
			}
			parent = node;
		}
	}
	const flush = () => {
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const decorations = (name: string, style?: ComputedStyle) =>
		(style ?? doc.computedStyle(nodes[name]!, { inherit: false })).textDecorations.map(
			({ lines, style, color, thickness }) =>
				`${lines.join(' ')} ${style} ${serializeValue(color)} ${serializeValue(thickness)}`,
		);
	return { doc, nodes, flush, decorations };
}

describe('text decorations', () => {
	it('are none where no box sets one', () => {
		const { decorations } = setup('', ['a', 'b']);
		expect(decorations('a')).toEqual([]);
		expect(decorations('b')).toEqual([]);
	});

	it('propagate to every in-flow descendant, outermost first', () => {
		const { decorations } = setup(
			`.a { text-decoration: underline red }
			.b { text-decoration: line-through dotted blue 2px }`,
			['a', 'b', 'c'],
		);
		expect(decorations('a')).toEqual(['underline solid red auto']);
		expect(decorations('b')).toEqual(['underline solid red auto', 'line-through dotted blue 2px']);
		expect(decorations('c')).toEqual(['underline solid red auto', 'line-through dotted blue 2px']);
	});

	it('keep each line a box sets in one entry', () => {
		const { decorations } = setup('.a { text-decoration: underline overline wavy green }', ['a']);
		expect(decorations('a')).toEqual(['underline overline wavy green auto']);
	});

	it("can't be removed by a descendant", () => {
		const { decorations } = setup(
			'.a { text-decoration: underline } .b { text-decoration: none }',
			['a', 'b'],
		);
		expect(decorations('b')).toEqual(['underline solid currentcolor auto']);
	});

	it("take the decorating box's color for currentcolor", () => {
		const { decorations } = setup(
			`.a { color: red; text-decoration: underline }
			.b { color: blue }
			.c { text-decoration: overline }`,
			['a', 'b', 'c'],
		);
		expect(decorations('b')).toEqual(['underline solid red auto']);
		expect(decorations('c')).toEqual(['underline solid red auto', 'overline solid blue auto']);
	});

	it('keep currentcolor when the decorating box takes the renderer\u2019s color', () => {
		const { decorations } = setup('.a { text-decoration: underline } .b { color: red }', [
			'a',
			'b',
		]);
		expect(decorations('b')).toEqual(['underline solid currentcolor auto']);
	});

	it('stop at atomic inlines, which draw only their own', () => {
		const { decorations } = setup(
			`.a { text-decoration: underline }
			.b, .d { display: inline-block }
			.c { display: inline flex }
			.d { text-decoration: overline }`,
			['a', 'b', 'b1'],
			['a', 'c'],
			['a', 'd'],
		);
		expect(decorations('b')).toEqual([]);
		expect(decorations('b1')).toEqual([]);
		expect(decorations('c')).toEqual([]);
		expect(decorations('d')).toEqual(['overline solid currentcolor auto']);
	});

	it('pass through inline and block boxes', () => {
		const { decorations } = setup(
			'.a { text-decoration: underline } .b { display: inline } .c { display: block flow-root }',
			['a', 'b'],
			['a', 'c'],
		);
		expect(decorations('b')).toEqual(['underline solid currentcolor auto']);
		expect(decorations('c')).toEqual(['underline solid currentcolor auto']);
	});

	it('skip out-of-flow elements, which draw only their own', () => {
		const { decorations } = setup(
			`.a { text-decoration: underline }
			.b { position: absolute }
			.c { position: fixed; text-decoration: overline }
			.d { float: left }
			.e { position: relative }`,
			['a', 'b'],
			['a', 'c'],
			['a', 'd'],
			['a', 'e'],
		);
		expect(decorations('b')).toEqual([]);
		expect(decorations('c')).toEqual(['overline solid currentcolor auto']);
		expect(decorations('d')).toEqual([]);
		expect(decorations('e')).toEqual(['underline solid currentcolor auto']);
	});

	it('pass through display: contents, which has no box to decorate', () => {
		const { decorations } = setup(
			'.a { text-decoration: underline } .b { display: contents; text-decoration: overline }',
			['a', 'b', 'c'],
		);
		expect(decorations('b')).toEqual(['underline solid currentcolor auto']);
		expect(decorations('c')).toEqual(['underline solid currentcolor auto']);
	});

	it('reach pseudo-elements from their element', () => {
		const { doc, nodes, decorations } = setup(
			".a { text-decoration: underline } .b::before { content: 'x' }",
			['a', 'b'],
		);
		const before = doc.computedStyle(nodes.b!, { pseudo: '::before', inherit: false });
		expect(decorations('b', before)).toEqual(['underline solid currentcolor auto']);
	});

	it('ignore declarations of the property that holds them', () => {
		const { decorations } = setup(
			'.a { -internal-applied-text-decorations: underline solid red auto }',
			['a'],
		);
		expect(decorations('a')).toEqual([]);
	});

	it('follow a change to a decorating ancestor', () => {
		const { doc, nodes, flush, decorations } = setup('.a.on { text-decoration: underline }', [
			'a',
			'b',
			'c',
		]);
		flush();
		doc.tree.setAttribute(nodes.a!, { localName: 'class', value: 'a on' });
		expect(flush()).toEqual(expect.arrayContaining([nodes.a, nodes.b, nodes.c]));
		expect(decorations('c')).toEqual(['underline solid currentcolor auto']);
		doc.tree.setAttribute(nodes.a!, { localName: 'class', value: 'a' });
		flush();
		expect(decorations('c')).toEqual([]);
	});

	it("don't share a style between cousins whose ancestors decorate differently", () => {
		const { decorations } = setup(
			'.a { text-decoration: underline }',
			['a', 'p1', 'x'],
			['b', 'p2', 'y'],
		);
		expect(decorations('x')).toEqual(['underline solid currentcolor auto']);
		expect(decorations('y')).toEqual([]);
	});

	it('cost the same at any depth', () => {
		const doc = new StyleDocument();
		doc.addStyleSheet(':root { text-decoration: underline }');
		let parent = 0;
		const chain: number[] = [];
		for (let i = 0; i < 5000; i++) {
			const el = doc.tree.createElement('div', HTML, []);
			doc.tree.insert(parent, el, null);
			chain.push(el);
			parent = el;
		}
		doc.update();
		for (const el of chain) {
			expect(doc.computedStyle(el, { inherit: false }).textDecorations).toHaveLength(1);
		}
	});
});
