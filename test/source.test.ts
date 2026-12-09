import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { input } from './probe.ts';
import { Dirty, Tree } from '../src/tree-source.ts';
import { bytesAt, checkLinks, matchProbe } from './match.ts';
import type { MatchProbe } from './match.ts';

const names = JSON.parse(
	readFileSync(new URL('../scripts/gen/html-atoms.json', import.meta.url), 'utf8'),
) as string[];

/** Writes s as input and returns its byte length (at offset 0). */
const put = (x: MatchProbe, s: string) => input(x, s);

describe('html atom table', () => {
	it('is what scripts/gen/atoms.mjs writes', async () => {
		const { generate, OUTPUT } = await import('../scripts/gen/atoms.mjs');
		expect(readFileSync(OUTPUT, 'utf8')).toBe(generate());
	});

	it('vendors html-atoms.json with its commit', () => {
		expect(
			readFileSync(new URL('../scripts/gen/html-atoms.md', import.meta.url), 'utf8'),
		).toContain('167886b08d48ed90338f82415b38be79e9eeab9b');
		expect(names).toHaveLength(559);
	});

	it('finds every name at its pinned id, exactly', () => {
		const x = matchProbe();
		names.forEach((name, i) => {
			expect(x.nameLookup(0, put(x, name))).toBe(i + 1);
			expect(bytesAt(x, x.nameText(i + 1), x.nameTextLen(i + 1))).toBe(name);
		});
	});

	it('pins the ids html documents', () => {
		const x = matchProbe();
		const id = (s: string) => x.nameLookup(0, put(x, s));
		expect([id('a'), id('html'), id('head'), id('body'), id('p'), id('class')]).toEqual([
			1, 60, 56, 19, 93, 222,
		]);
		// An SVG spelling is its lowercase name's id plus one.
		expect(id('foreignObject')).toBe(id('foreignobject') + 1);
		expect(id('viewBox')).toBe(id('viewbox') + 1);
	});

	it('finds nothing for other names, other cases and empty or long names', () => {
		const x = matchProbe();
		for (const s of [
			'DIV',
			'Div',
			'foreignObjecT',
			'my-element',
			'',
			'x'.repeat(300),
			'divv',
			'di',
		]) {
			expect(x.nameLookup(0, put(x, s))).toBe(0);
		}
	});
});

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';

describe('names', () => {
	it('interns names past the atoms in order, once each', () => {
		const x = matchProbe();
		new Tree(x).createRoot(false);
		const name = (s: string) => x.storeName(0, put(x, s));
		expect(name('div')).toBe(names.indexOf('div') + 1);
		expect([name('my-element'), name('data-x'), name('my-element'), name('DIV')]).toEqual([
			560, 561, 560, 562,
		]);
		expect(x.nameLookup(0, put(x, 'data-x'))).toBe(561);
		expect(x.nameLookup(0, put(x, 'data-y'))).toBe(0);
		expect(bytesAt(x, x.nameText(562), x.nameTextLen(562))).toBe('DIV');
		expect(x.nameTotal()).toBe(563);
	});

	it('gives the same ids under any seed, through rehashing', () => {
		const ids = (seed: number[]) => {
			const x = matchProbe();
			expect(x.storeSeed(seed[0]!, seed[1]!, seed[2]!, seed[3]!)).toBe(1);
			new Tree(x).createRoot(false);
			const got = Array.from({ length: 3000 }, (_, i) => x.storeName(0, put(x, `n-${i}`)));
			Array.from({ length: 3000 }, (_, i) =>
				expect(x.nameLookup(0, put(x, `n-${i}`))).toBe(got[i]),
			);
			return got;
		};
		const a = ids([1, 2, 3, 4]);
		expect(ids([0x9e3779b9, -1, 77, 0])).toEqual(a);
		expect(a[2999]).toBe(560 + 2999);
	});

	it('takes a seed only while the table is empty, and forgets names on reset', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		x.storeName(0, put(x, 'x-a'));
		expect(x.storeSeed(5, 6, 7, 8)).toBe(0);
		tree.createRoot(false);
		expect(x.nameLookup(0, put(x, 'x-a'))).toBe(0);
		expect(x.storeSeed(5, 6, 7, 8)).toBe(1);
	});
});

describe('tree store', () => {
	function build() {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const div = tree.createElement('div', HTML, [
			{ namespace: null, prefix: null, localName: 'id', value: 'd' },
		]);
		const span = tree.createElement('my-el', HTML);
		const t = tree.createText('hello');
		const c = tree.createComment('note');
		tree.insert(0, div, null);
		tree.insert(div, t, null);
		tree.insert(div, span, t);
		tree.insert(div, c, null);
		return { x, tree, div, span, t, c };
	}

	it('links children both ways', () => {
		const { x, div, span, t, c } = build();
		checkLinks(x);
		expect(x.nodeTotal()).toBe(5);
		expect([x.nodeKind(0), x.nodeKind(div), x.nodeKind(t), x.nodeKind(c)]).toEqual([0, 2, 3, 4]);
		expect([x.nodeFirst(div), x.nodeNext(span), x.nodeNext(t), x.nodeNext(c)]).toEqual([
			span,
			t,
			c,
			-1,
		]);
		expect([x.nodeLast(div), x.nodePrev(c), x.nodePrev(t), x.nodePrev(span)]).toEqual([
			c,
			t,
			span,
			-1,
		]);
	});

	it('keeps css kinds for every node type', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(true);
		const kinds = [
			tree.createElement('p', HTML),
			tree.createText('t'),
			tree.createComment('c'),
			tree.createDoctype('html', 'pub', 'sys'),
			tree.createProcessingInstruction('xml-stylesheet', 'href="a"'),
			x.storeFragment(),
		].map((id) => x.nodeKind(id));
		expect([x.nodeKind(0), ...kinds]).toEqual([1, 2, 3, 4, 5, 6, 1]);
		const dt = 4;
		expect(bytesAt(x, x.nodeNameAddr(dt), x.nodeNameLen(dt))).toBe('html');
		expect(bytesAt(x, x.nodeDataAddr(dt), x.nodeDataLen(dt))).toBe('pub');
		expect(bytesAt(x, x.nodeSystemAddr(dt), x.nodeSystemLen(dt))).toBe('sys');
	});

	it('names elements by id, with the namespace above', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const fo = tree.createElement('foreignObject', SVG);
		const odd = tree.createElement('thing', 'http://example.org/ns');
		expect(x.nodeQ(fo)).toBe((names.indexOf('foreignObject') + 1) | (1 << 16));
		expect(x.nodeQ(odd) >> 16).toBe(3);
		expect(tree.source.namespace(odd)).toBe('http://example.org/ns');
		expect(bytesAt(x, x.nodeNameAddr(odd), x.nodeNameLen(odd))).toBe('thing');
	});

	it('moves, removes and moves children', () => {
		const { x, tree, div, span, t, c } = build();
		tree.remove(t);
		expect([x.nodeNext(span), x.nodePrev(c), x.nodeParent(t)]).toEqual([c, span, -1]);
		tree.insert(div, t, span);
		expect([x.nodeFirst(div), x.nodeNext(t)]).toEqual([t, span]);
		// Inserting a node that has a parent moves it; before itself means where it is.
		tree.insert(div, t, null);
		tree.insert(div, c, c);
		expect([x.nodeFirst(div), x.nodeLast(div), x.nodeNext(c)]).toEqual([span, t, t]);
		const p = tree.createElement('p', HTML);
		tree.insert(0, p, null);
		tree.moveChildren(div, p);
		expect([x.nodeFirst(div), x.nodeFirst(p), x.nodeLast(p)]).toEqual([-1, span, t]);
		checkLinks(x);
	});

	it('refuses trees it does not allow', () => {
		const { x, tree, div, span, t } = build();
		const status = (f: () => void) => {
			try {
				f();
			} catch (e) {
				return (e as { status: number }).status;
			}
			return 0;
		};
		expect(status(() => tree.insert(t, span, null))).toBe(3);
		expect(status(() => tree.insert(span, div, null))).toBe(3);
		expect(status(() => tree.insert(div, span, 0))).toBe(3);
		expect(status(() => tree.insert(div, 0, null))).toBe(3);
		expect(status(() => tree.insert(div, x.storeFragment(), null))).toBe(3);
		expect(status(() => tree.moveChildren(0, div))).toBe(3);
		expect(status(() => tree.release(0))).toBe(3);
		expect(status(() => tree.insert(div, 99, null))).toBe(3);
		checkLinks(x);
	});

	it('releases subtrees and reuses their ids', () => {
		const { x, tree, div, span, t, c } = build();
		const live = x.nodeLive();
		tree.release(div);
		expect(x.nodeLive()).toBe(live - 4);
		expect([div, span, t, c].map((n) => x.nodeIsLive(n))).toEqual([0, 0, 0, 0]);
		expect([x.nodeKind(div), x.nodeFirst(0)]).toEqual([7, -1]);
		checkLinks(x);
		expect(() => tree.setData(t, 'x')).toThrow();
		const again = [
			tree.createText('a'),
			tree.createText('b'),
			tree.createText('c'),
			tree.createText('d'),
		];
		expect(again.toSorted()).toEqual([div, span, t, c].toSorted());
		expect(tree.createText('e')).toBe(5);
	});

	it('keeps template contents with their template', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const tpl = tree.createElement('template', HTML);
		const contents = tree.templateContents(tpl);
		expect(tree.templateContents(tpl)).toBe(contents);
		tree.insert(contents, tree.createElement('b', HTML), null);
		expect(tree.source.content!(tpl)).toBe(contents);
		expect(() => tree.release(contents)).toThrow();
		tree.release(tpl);
		expect(x.nodeLive()).toBe(1);
	});

	it('sets, replaces, adds and removes attributes, keeping their order', () => {
		const { tree, div } = build();
		const attrs = () =>
			Array.from(tree.source.attributes(div), (a) => [a.namespace, a.prefix, a.localName, a.value]);
		tree.setAttribute(div, { localName: 'class', value: 'a b' });
		tree.setAttribute(div, {
			localName: 'href',
			namespace: 'http://www.w3.org/1999/xlink',
			value: '#t',
		});
		tree.setAttribute(div, { localName: 'title', namespace: 'urn:x', prefix: 'x', value: '1' });
		tree.setAttribute(div, { localName: 'id', value: 'longer value' });
		tree.addAttributes(div, [
			{ namespace: null, prefix: null, localName: 'class', value: 'ignored' },
			{ namespace: null, prefix: null, localName: 'lang', value: 'en' },
		]);
		tree.setAttribute(div, { localName: 'title', namespace: 'urn:x', prefix: 'y', value: '2' });
		tree.setAttribute(div, { localName: 'title', namespace: 'urn:z', value: '3' });
		expect(attrs()).toEqual([
			[null, null, 'id', 'longer value'],
			[null, null, 'class', 'a b'],
			['http://www.w3.org/1999/xlink', 'xlink', 'href', '#t'],
			['urn:x', 'y', 'title', '2'],
			[null, null, 'lang', 'en'],
			['urn:z', null, 'title', '3'],
		]);
		expect(tree.removeAttribute(div, { localName: 'class' })).toBe(true);
		expect(tree.removeAttribute(div, { localName: 'class' })).toBe(false);
		expect(tree.removeAttribute(div, { localName: 'never-seen' })).toBe(false);
		expect(tree.removeAttribute(div, { localName: 'title', namespace: 'urn:x' })).toBe(true);
		expect(attrs().map((a) => a[2])).toEqual(['id', 'href', 'lang', 'title']);
	});

	it('compacts strings and attribute runs, keeping every id and value', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const els = Array.from({ length: 50 }, () => tree.createElement('p', HTML));
		const texts = els.map((e) => {
			const t = tree.createText('t');
			tree.insert(e, t, null);
			return t;
		});
		let compacted = false;
		for (let round = 0; round < 40; round++) {
			els.forEach((e, i) => {
				tree.setAttribute(e, { localName: 'data-v', value: `${round}-${i}-${'x'.repeat(round)}` });
				for (let k = 0; k < (round % 7) + 1; k++)
					tree.setAttribute(e, { localName: `a${k}`, value: `${k}` });
				for (let k = 0; k < (round % 7) + 1; k++) tree.removeAttribute(e, { localName: `a${k}` });
			});
			texts.forEach((t, i) => tree.setData(t, `${'y'.repeat(round)}${i}`));
			if (x.storeStringWaste() < 4096) compacted = true;
		}
		expect(compacted).toBe(true);
		const check = () =>
			els.forEach((e, i) => {
				expect(tree.source.attributes(e)).toEqual([
					{
						namespace: null,
						prefix: null,
						localName: 'data-v',
						value: `39-${i}-${'x'.repeat(39)}`,
					},
				]);
				expect(tree.source.data(texts[i]!)).toBe(`${'y'.repeat(39)}${i}`);
			});
		check();
		x.storeCompactProbe();
		expect([x.storeStringWaste(), x.storeAttrWaste()]).toEqual([0, 0]);
		check();
		tree.appendText(texts[0]!, '+more');
		expect(tree.source.data(texts[0]!)).toBe(`${'y'.repeat(39)}0+more`);
	});
});

describe('dirty bits', () => {
	const { Style, ChildStyle, Build } = Dirty;

	function setup() {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const html = tree.createElement('html', HTML);
		const body = tree.createElement('body', HTML);
		const a = tree.createElement('a', HTML);
		const b = tree.createElement('b', HTML);
		const c = tree.createElement('i', HTML);
		const t = tree.createText('x');
		tree.insert(0, html, null);
		tree.insert(html, body, null);
		tree.insert(body, a, null);
		tree.insert(body, b, null);
		tree.insert(body, c, null);
		tree.insert(b, t, null);
		const all = [0, html, body, a, b, c, t];
		const clear = () => all.forEach((n) => tree.clearDirty(n, Style | ChildStyle | Build));
		const bits = () => all.map((n) => tree.dirty(n));
		clear();
		return { x, tree, html, body, a, b, c, t, all, clear, bits };
	}

	it('stays off detached nodes, and marks every node of a subtree inserted into the document', () => {
		const x = matchProbe();
		const tree = new Tree(x);
		tree.createRoot(false);
		const ul = tree.createElement('ul', HTML);
		const li = tree.createElement('li', HTML);
		tree.insert(ul, li, null);
		tree.setAttribute(li, { localName: 'class', value: 'x' });
		tree.setState(li, 1);
		tree.markDirty(li, Style | Build);
		expect([tree.dirty(ul), tree.dirty(li)]).toEqual([0, 0]);
		tree.insert(0, ul, null);
		expect([tree.dirty(0), tree.dirty(ul), tree.dirty(li)]).toEqual([
			Style | ChildStyle,
			Style | ChildStyle,
			Style,
		]);
	});

	it('marks the element an attribute or state change touches, and ChildStyle up to the root', () => {
		const { tree, b, clear, bits } = setup();
		tree.setAttribute(b, { localName: 'id', value: 'q' });
		expect(bits()).toEqual([ChildStyle, ChildStyle, ChildStyle, 0, Style, 0, 0]);
		clear();
		tree.setState(b, 0);
		expect(bits()).toEqual([0, 0, 0, 0, 0, 0, 0]);
		tree.setState(b, 4);
		expect(bits()).toEqual([ChildStyle, ChildStyle, ChildStyle, 0, Style, 0, 0]);
		clear();
		tree.removeAttribute(b, { localName: 'nope' });
		expect(bits()).toEqual([0, 0, 0, 0, 0, 0, 0]);
	});

	it('marks a text change and the text node parent (for :empty)', () => {
		const { tree, t, clear, bits } = setup();
		tree.setData(t, '');
		expect(bits()).toEqual([ChildStyle, ChildStyle, ChildStyle, 0, Style | ChildStyle, 0, Style]);
		clear();
		tree.appendText(t, 'y');
		expect(bits()).toEqual([ChildStyle, ChildStyle, ChildStyle, 0, Style | ChildStyle, 0, Style]);
	});

	it('marks the parent and the siblings either side of a removal, and clears the removed subtree', () => {
		const { tree, b, t, clear, bits } = setup();
		tree.markDirty(t, Style);
		tree.remove(b);
		expect(bits()).toEqual([ChildStyle, ChildStyle, Style | ChildStyle, Style, 0, Style, 0]);
		clear();
		tree.insert(0, tree.createComment('end'), null);
		expect(bits().slice(0, 3)).toEqual([Style | ChildStyle, Style, 0]);
	});

	it('propagates Build up, and marks everything on a quirks change', () => {
		const { tree, a, clear, bits } = setup();
		tree.markDirty(a, Build);
		expect(bits()).toEqual([Build, Build, Build, Build, 0, 0, 0]);
		clear();
		tree.setQuirksMode('quirks');
		expect(bits()).toEqual([
			Style | ChildStyle,
			Style | ChildStyle,
			Style | ChildStyle,
			Style,
			Style | ChildStyle,
			Style,
			Style,
		]);
	});
});
