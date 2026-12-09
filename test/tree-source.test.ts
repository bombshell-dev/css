/* oxlint-disable bombshell-dev/max-params -- fixture builders mirror the DOM's (name, value, namespace, prefix) shape. */
import { describe, expect, it } from 'vitest';
import { loadTree, NodeType, State, StoreError, Tree } from '../src/tree-source.ts';
import type { Attribute, SourceAttribute, TreeSink, TreeSource } from '../src/tree-source.ts';
import { serializeChildren, serializeNode } from './html/serialize.ts';
import { checkLinks, matchProbe } from './match.ts';

// A plain-object tree in @bomb.sh/html's shape (src/tree.ts there), read by a TreeSource with only the required
// methods plus the two optional css additions.
type Plain =
	| { type: 'document'; mode: 'no-quirks' | 'limited-quirks' | 'quirks'; children: Plain[] }
	| { type: 'fragment'; children: Plain[] }
	| {
			type: 'element';
			name: string;
			namespace: string;
			attributes: SourceAttribute[];
			children: Plain[];
			content?: Plain;
			hover?: boolean;
	  }
	| { type: 'text'; data: string }
	| { type: 'comment'; data: string }
	| { type: 'doctype'; name: string };

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const TYPE = { document: 9, fragment: 11, element: 1, text: 3, comment: 8, doctype: 10 } as const;

const source: TreeSource<Plain> = {
	type: (n) => TYPE[n.type],
	children: (n) => ('children' in n ? n.children : []),
	name: (n) => (n.type === 'element' || n.type === 'doctype' ? n.name : ''),
	namespace: (n) => (n.type === 'element' ? n.namespace : null),
	attributes: (n) => (n.type === 'element' ? n.attributes : []),
	data: (n) => (n.type === 'text' || n.type === 'comment' ? n.data : ''),
	content: (n) => (n.type === 'element' ? (n.content ?? null) : null),
	state: (n) => (n.type === 'element' && n.hover ? State.Hover : 0),
	mode: (n) => (n.type === 'document' ? n.mode : 'no-quirks'),
};

const attr = (
	localName: string,
	value: string,
	namespace: string | null = null,
	prefix: string | null = null,
): SourceAttribute => ({ namespace, prefix, localName, value });
// An attribute as html's parser passes it to a TreeSink, with its qualified name.
const named = (a: SourceAttribute): Attribute => ({ ...a, name: a.localName });
const element = (name: string, attributes: SourceAttribute[], ...children: Plain[]): Plain => ({
	type: 'element',
	name,
	namespace: HTML,
	attributes,
	children,
});

const sample: Plain = {
	type: 'document',
	mode: 'quirks',
	children: [
		{ type: 'doctype', name: 'html' },
		{ type: 'comment', data: 'c' },
		element(
			'html',
			[],
			element('head', []),
			element(
				'body',
				[attr('class', 'a  b')],
				{ type: 'text', data: 'héllo & <bye>' },
				{
					type: 'element',
					name: 'svg',
					namespace: SVG,
					attributes: [
						attr('viewBox', '0 0 1 1'),
						attr('href', '#x', XLINK, 'xlink'),
						attr('xlink', XLINK, XMLNS, 'xmlns'),
					],
					children: [
						{
							type: 'element',
							name: 'foreignObject',
							namespace: SVG,
							attributes: [],
							children: [],
						},
					],
					hover: true,
				},
				{
					type: 'element',
					name: 'template',
					namespace: HTML,
					attributes: [],
					children: [],
					content: { type: 'fragment', children: [element('b', [], { type: 'text', data: 't' })] },
				},
				element('br', []),
			),
		),
	],
};

const EXPECTED =
	'<!DOCTYPE html><!--c--><html><head></head><body class="a  b">héllo &amp; &lt;bye&gt;' +
	'<svg viewBox="0 0 1 1" xlink:href="#x" xmlns:xlink="http://www.w3.org/1999/xlink"><foreignObject></foreignObject></svg>' +
	'<template><b>t</b></template><br></body></html>';

describe('Tree', () => {
	it('is a TreeSink', () => {
		const sink: TreeSink<number> = new Tree(matchProbe());
		expect(sink.createRoot(false)).toBe(0);
	});

	it("builds through TreeSink calls a parse makes, and html's serializer reads it back", () => {
		const x = matchProbe();
		const tree = new Tree(x);
		const root = tree.createRoot(false);
		tree.setQuirksMode('no-quirks');
		tree.insert(root, tree.createDoctype('html', '', ''), null);
		const html = tree.createElement('html', HTML, []);
		tree.insert(root, html, null);
		const head = tree.createElement('head', HTML, []);
		const body = tree.createElement('body', HTML, []);
		tree.insert(html, head, null);
		tree.insert(html, body, null);
		const p = tree.createElement('p', HTML, [named(attr('id', 'x'))]);
		tree.insert(body, p, null);
		const t = tree.createText('a');
		tree.insert(p, t, null);
		tree.appendText(t, 'b');
		tree.addAttributes(body, [named(attr('class', 'late')), named(attr('class', 'ignored'))]);
		const tpl = tree.createElement('template', HTML, []);
		tree.insert(head, tpl, null);
		tree.insert(tree.templateContents(tpl), tree.createComment('in'), null);
		const div = tree.createElement('div', HTML, []);
		tree.insert(body, div, null);
		tree.moveChildren(p, div);
		tree.remove(p);
		tree.insert(body, tree.createProcessingInstruction('php', 'x'), null);
		expect(serializeNode(root, { source: tree.source })).toBe(
			'<!DOCTYPE html><html><head><template><!--in--></template></head><body class="late"><div>ab</div><?php x?></body></html>',
		);
		expect(serializeChildren(tpl, { source: tree.source })).toBe('<!--in-->');
		expect(tree.source.mode!(root)).toBe('no-quirks');
		checkLinks(x);
	});

	it('reads DOM mutations back', () => {
		const tree = new Tree(matchProbe());
		tree.createRoot(true);
		const a = tree.createElement('a', HTML, [attr('href', '#1')]);
		tree.insert(0, a, null);
		const t = tree.createText('one');
		tree.insert(a, t, null);
		tree.setAttribute(a, { localName: 'href', value: '#2' });
		tree.setAttribute(a, { localName: 'title', value: 'T' });
		tree.removeAttribute(a, { localName: 'href' });
		tree.setData(t, 'two');
		tree.setState(a, State.Hover | State.Focus);
		expect(serializeChildren(0, { source: tree.source })).toBe('<a title="T">two</a>');
		expect(tree.source.state!(a)).toBe(State.Hover | State.Focus);
		tree.release(a);
		expect(serializeChildren(0, { source: tree.source })).toBe('');
		expect(() => tree.source.type(a)).toThrow(StoreError);
	});

	it('keeps a prefix and namespace for elements and attributes outside html', () => {
		const tree = new Tree(matchProbe());
		tree.createRoot(true);
		const x = tree.createElement('thing', 'urn:x', [attr('k', 'v', 'urn:y', 'y')]);
		tree.insert(0, x, null);
		expect(tree.source.namespace(x)).toBe('urn:x');
		expect(tree.source.prefix!(x)).toBe(null);
		expect(Array.from(tree.source.attributes(x))).toEqual([attr('k', 'v', 'urn:y', 'y')]);
		expect(serializeChildren(0, { source: tree.source })).toBe('<thing y:k="v"></thing>');
	});

	it('throws StoreError with the status for a tree it refuses', () => {
		const tree = new Tree(matchProbe());
		tree.createRoot(true);
		const t = tree.createText('t');
		const e = tree.createElement('p', HTML);
		const thrown = (() => {
			try {
				tree.insert(t, e, null);
			} catch (err) {
				return err;
			}
			return null;
		})();
		expect(thrown).toBeInstanceOf(StoreError);
		expect((thrown as StoreError).status).toBe(3);
	});
});

describe('loadTree', () => {
	it('copies any TreeSource, and serializes the same as the source it came from', () => {
		const tree = new Tree(matchProbe());
		const nodes = loadTree(tree, { source, root: sample });
		expect(serializeNode(sample, { source })).toBe(EXPECTED);
		expect(serializeNode(0, { source: tree.source })).toBe(EXPECTED);
		expect(tree.source.mode!(0)).toBe('quirks');
		expect(nodes[0]).toBe(sample);
		// Pre-order ids: the doctype is 1, the comment 2, html 3.
		expect(tree.source.name(1)).toBe('html');
		expect(tree.source.type(2)).toBe(NodeType.Comment);
		expect((nodes[3] as { name: string }).name).toBe('html');
		const svg = nodes.findIndex((n) => n?.type === 'element' && n.name === 'svg');
		expect(tree.source.state!(svg)).toBe(State.Hover);
	});

	it('loads an element root beside an empty fragment at 0', () => {
		const tree = new Tree(matchProbe());
		const p = element('p', [], { type: 'text', data: 'x' });
		const nodes = loadTree(tree, { source, root: p });
		expect(nodes[0]).toBeUndefined();
		expect(nodes[1]).toBe(p);
		expect(tree.source.children(0)).toHaveLength(0);
		expect(serializeNode(1, { source: tree.source })).toBe('<p>x</p>');
	});

	it('copies trees deeper than the JS stack', () => {
		let deep: Plain = { type: 'text', data: 'leaf' };
		for (let i = 0; i < 20000; i++) deep = element('div', [], deep);
		const tree = new Tree(matchProbe());
		loadTree(tree, { source, root: { type: 'fragment', children: [deep] } });
		expect(tree.source.data(20001)).toBe('leaf');
	});
});
