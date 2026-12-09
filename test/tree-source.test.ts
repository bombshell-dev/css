/* oxlint-disable bombshell-dev/max-params -- fixture builders mirror the DOM's (name, value, namespace, prefix) shape. */
import { describe, expect, it } from 'vitest';
import { loadTree, NodeType, State, StoreError } from '../src/tree-source.ts';
import type { SourceAttribute, TreeSource } from '../src/tree-source.ts';
import { bytesAt, matchProbe, writer } from './match.ts';
import type { MatchProbe } from './match.ts';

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
	| { type: 'comment'; data: string };

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const TYPE = { document: 9, fragment: 11, element: 1, text: 3, comment: 8 } as const;

const source: TreeSource<Plain> = {
	type: (n) => TYPE[n.type],
	children: (n) => ('children' in n ? n.children : []),
	name: (n) => (n.type === 'element' ? n.name : ''),
	namespace: (n) => (n.type === 'element' ? n.namespace : null),
	attributes: (n) => (n.type === 'element' ? n.attributes : []),
	data: (n) => (n.type === 'text' || n.type === 'comment' ? n.data : ''),
	content: (n) => (n.type === 'element' ? (n.content ?? null) : null),
	state: (n) => (n.type === 'element' && n.hover ? State.Hover : 0),
	quirksMode: (n) => (n.type === 'document' ? n.mode : 'no-quirks'),
};

const attr = (
	localName: string,
	value: string,
	namespace: string | null = null,
	prefix: string | null = null,
) => ({
	namespace,
	prefix,
	localName,
	value,
});
const element = (name: string, attributes: SourceAttribute[], ...children: Plain[]): Plain => ({
	type: 'element',
	name,
	namespace: HTML,
	attributes,
	children,
});

function dump(x: MatchProbe, id: number): string {
	const kind = x.nodeKind(id);
	if (kind === 3) return JSON.stringify(bytesAt(x, x.nodeNameAddr(id), x.nodeNameLen(id)));
	if (kind === 4) return '#other';
	let s =
		kind === 0
			? '#document'
			: kind === 1
				? '#fragment'
				: bytesAt(x, x.nodeNameAddr(id), x.nodeNameLen(id));
	if (kind === 2) {
		const ns = x.nodeQ(id) >> 16;
		if (ns) s = `${ns}:${s}`;
		for (let i = 0; i < x.nodeAttrCount(id); i++) {
			const name = bytesAt(x, x.nodeAttrNameAddr(id, i), x.nodeAttrNameLen(id, i));
			const value = bytesAt(x, x.nodeAttrValueAddr(id, i), x.nodeAttrValueLen(id, i));
			s += ` ${x.nodeAttrQ(id, i) >> 16}:${name}=${JSON.stringify(value)}`;
		}
		if (x.nodeState(id)) s += ` state=${x.nodeState(id)}`;
	}
	const kids: string[] = [];
	for (let c = x.nodeFirst(id); c >= 0; c = x.nodeNext(c)) {
		expect(x.nodeParent(c)).toBe(id);
		kids.push(dump(x, c));
	}
	return kids.length ? `${s}(${kids.join(' ')})` : s;
}

describe('loadTree', () => {
	it('replays a document top-down, ids in document order', () => {
		const x = matchProbe();
		const tree: Plain = {
			type: 'document',
			mode: 'quirks',
			children: [
				{ type: 'comment', data: 'c' },
				element(
					'html',
					[],
					element('body', [attr('class', 'a  b')], { type: 'text', data: 'héllo' }),
					{
						type: 'element',
						name: 'svg',
						namespace: SVG,
						attributes: [
							attr('viewBox', '0 0 1 1'),
							attr('href', '#x', 'http://www.w3.org/1999/xlink', 'xlink'),
						],
						children: [],
						hover: true,
					},
				),
			],
		};
		const nodes = loadTree(writer(x), { source, root: tree });
		expect(dump(x, 0)).toBe(
			'#document(#other html(body 0:class="a  b"("héllo") 1:svg 0:viewBox="0 0 1 1" 1:xlink:href="#x" state=1))',
		);
		expect(x.storeQuirksMode()).toBe(2);
		expect(nodes[0]).toBe(tree);
		// Pre-order: each node's id is one more than the node before it in document order.
		const names = nodes.map((n) => (n && n.type === 'element' ? n.name : n?.type));
		expect(names).toEqual(['document', 'comment', 'html', 'body', 'text', 'svg']);
	});

	it('keeps the svg and attribute atoms html assigns', () => {
		const x = matchProbe();
		loadTree(writer(x), {
			source,
			root: {
				type: 'fragment',
				children: [
					{ type: 'element', name: 'foreignObject', namespace: SVG, attributes: [], children: [] },
				],
			},
		});
		const fo = x.nodeFirst(0);
		const enc = new TextEncoder();
		const id = (s: string) => {
			const b = enc.encode(s);
			new Uint8Array(x.memory.buffer, x.inbuf(b.length), b.length).set(b);
			return x.htmlAtom(0, b.length);
		};
		expect(x.nodeQ(fo)).toBe(id('foreignObject') | (1 << 16));
		expect(x.nodeKind(0)).toBe(1);
	});

	it('loads an element root as a parentless element', () => {
		const x = matchProbe();
		const root = element('ul', [], element('li', []), element('li', []));
		const nodes = loadTree(writer(x), { source, root });
		expect(nodes).toHaveLength(4);
		expect(nodes[0]).toBeUndefined();
		expect(nodes[1]).toBe(root);
		expect(x.nodeParent(1)).toBe(-1);
		expect(x.nodeFirst(0)).toBe(-1);
		expect(dump(x, 1)).toBe('ul(li li)');
	});

	it('leaves template contents out', () => {
		const x = matchProbe();
		const tpl: Plain = {
			type: 'element',
			name: 'template',
			namespace: HTML,
			attributes: [],
			children: [],
			content: { type: 'fragment', children: [element('p', [])] },
		};
		loadTree(writer(x), { source, root: { type: 'fragment', children: [tpl] } });
		expect(dump(x, 0)).toBe('#fragment(template)');
	});

	it('reloading replaces the tree', () => {
		const x = matchProbe();
		loadTree(writer(x), {
			source,
			root: {
				type: 'fragment',
				children: [element('a', []), element('b', [])],
			},
		});
		loadTree(writer(x), {
			source,
			root: {
				type: 'document',
				mode: 'no-quirks',
				children: [element('c', [])],
			},
		});
		expect(dump(x, 0)).toBe('#document(c)');
		expect(x.nodeTotal()).toBe(2);
	});

	it('takes long strings and deep trees', () => {
		const x = matchProbe();
		const long = 'x'.repeat(100_000);
		let deep: Plain = element('i', [attr('title', long)]);
		for (let i = 0; i < 20_000; i++) deep = element('b', [], deep);
		loadTree(writer(x), { source, root: { type: 'fragment', children: [deep] } });
		expect(x.nodeTotal()).toBe(20_002);
		expect(x.nodeAttrValueLen(20_001, 0)).toBe(100_000);
	});

	it('throws StoreError when a writer fails', () => {
		const x = matchProbe();
		const w = { ...writer(x), element: () => -1 };
		expect(() =>
			loadTree(w, { source, root: { type: 'fragment', children: [element('a', [])] } }),
		).toThrow(StoreError);
	});

	it('uses DOM nodeType values', () => {
		expect(NodeType).toEqual({
			Element: 1,
			Text: 3,
			ProcessingInstruction: 7,
			Comment: 8,
			Document: 9,
			Doctype: 10,
			Fragment: 11,
		});
	});
});
