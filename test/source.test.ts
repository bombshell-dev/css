/* oxlint-disable bombshell-dev/max-params -- helpers mirror the store writers' positional arguments. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { input } from './probe.ts';
import { bytesAt, matchProbe, R_NODE } from './match.ts';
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
			expect(x.htmlAtom(0, put(x, name))).toBe(i + 1);
			expect(bytesAt(x, x.htmlAtomText(i + 1), x.htmlAtomTextLen(i + 1))).toBe(name);
		});
	});

	it('pins the ids html documents', () => {
		const x = matchProbe();
		const id = (s: string) => x.htmlAtom(0, put(x, s));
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
			expect(x.htmlAtom(0, put(x, s))).toBe(0);
		}
	});
});

describe('tree store', () => {
	function build(x: MatchProbe) {
		put(x, ' ');
		x.storeResetProbe(0);
		const name = (s: string) => put(x, s);
		const n = name('div');
		const div = x.storeElement(0, 0, 0, n);
		const span = x.storeElement(0, 0, 0, name('my-el'));
		const t = x.storeText(0, name('hello'));
		const c = x.storeOther();
		x.storeInsert(div, 0, -1);
		x.storeInsert(t, div, -1);
		x.storeInsert(span, div, t);
		x.storeInsert(c, div, -1);
		return { div, span, t, c };
	}

	it('starts with the root and links children both ways', () => {
		const x = matchProbe();
		const { div, span, t, c } = build(x);
		expect(x.nodeTotal()).toBe(5);
		expect([x.nodeKind(0), x.nodeKind(div), x.nodeKind(t), x.nodeKind(c)]).toEqual([0, 2, 3, 4]);
		expect([x.nodeFirst(0), x.nodeLast(0), x.nodeParent(div), x.nodeParent(0)]).toEqual([
			div,
			div,
			0,
			-1,
		]);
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

	it('names atom elements by their atom and others by their bytes', () => {
		const x = matchProbe();
		const { div, span, t } = build(x);
		expect(x.nodeQ(div)).toBe(x.htmlAtom(0, put(x, 'div')));
		expect(x.nodeQ(span)).toBe(0);
		expect(bytesAt(x, x.nodeNameAddr(span), x.nodeNameLen(span))).toBe('my-el');
		expect(bytesAt(x, x.nodeNameAddr(div), x.nodeNameLen(div))).toBe('div');
		expect(bytesAt(x, x.nodeNameAddr(t), x.nodeNameLen(t))).toBe('hello');
	});

	it('keeps the namespace in the qualified atom, and maps unknown namespaces to 3', () => {
		const x = matchProbe();
		put(x, ' ');
		x.storeResetProbe(1);
		const rect = x.storeElement(1, 0, 0, put(x, 'foreignObject'));
		const odd = x.storeElement(9, 0, 0, put(x, 'thing'));
		expect(x.nodeQ(rect)).toBe(x.htmlAtom(0, put(x, 'foreignObject')) | (1 << 16));
		expect(x.nodeQ(odd)).toBe(3 << 16);
		expect(x.nodeKind(0)).toBe(1);
	});

	it('removes and reinserts', () => {
		const x = matchProbe();
		const { div, span, t, c } = build(x);
		x.storeRemove(t);
		expect([x.nodeNext(span), x.nodePrev(c), x.nodeParent(t)]).toEqual([c, span, -1]);
		x.storeInsert(t, div, span);
		expect([x.nodeFirst(div), x.nodeNext(t)]).toEqual([t, span]);
		// Inserting a node that has a parent moves it.
		x.storeInsert(t, div, -1);
		expect([x.nodeFirst(div), x.nodeLast(div), x.nodeNext(c)]).toEqual([span, t, t]);
	});

	it('copies attributes, keeps them contiguous and resolves their atoms', () => {
		const x = matchProbe();
		const { div, span } = build(x);
		const attr = (el: number, ns: number, name: string, value: string) => {
			const nn = Buffer.byteLength(name);
			const total = put(x, name + value);
			x.storeAttribute(el, ns << 16, 0, nn, nn, total - nn);
		};
		attr(div, 0, 'class', 'a b');
		attr(span, 0, 'data-x', '1');
		// div's records are no longer last: adding one moves them.
		attr(div, 1, 'xlink:href', '#t');
		attr(div, 0, 'ID', 'Q');
		const read = (el: number) =>
			Array.from({ length: x.nodeAttrCount(el) }, (_, i) => [
				x.nodeAttrQ(el, i),
				bytesAt(x, x.nodeAttrNameAddr(el, i), x.nodeAttrNameLen(el, i)),
				bytesAt(x, x.nodeAttrValueAddr(el, i), x.nodeAttrValueLen(el, i)),
			]);
		const id = (s: string) => x.htmlAtom(0, put(x, s));
		expect(read(div)).toEqual([
			[id('class'), 'class', 'a b'],
			[id('xlink:href') | (1 << 16), 'xlink:href', '#t'],
			[0, 'ID', 'Q'],
		]);
		expect(read(span)).toEqual([[0, 'data-x', '1']]);
	});

	it('keeps state bits and quirks mode', () => {
		const x = matchProbe();
		const { div } = build(x);
		x.storeState(div, 5);
		x.storeQuirks(2);
		expect([x.nodeState(div), x.nodeState(0), x.storeQuirksMode()]).toEqual([5, 0, 2]);
		x.storeResetProbe(0);
		expect([x.nodeTotal(), x.storeQuirksMode()]).toEqual([1, 0]);
	});

	it('survives growth: records move, ids and bytes stay', () => {
		const x = matchProbe();
		put(x, ' ');
		x.storeResetProbe(0);
		let parent = 0;
		for (let i = 0; i < 5000; i++) {
			const e = x.storeElement(0, 0, 0, put(x, `e${i}`));
			x.storeInsert(e, parent, -1);
			parent = e;
		}
		expect(x.regionLen(R_NODE)).toBe(5001 * 48);
		expect(bytesAt(x, x.nodeNameAddr(1), x.nodeNameLen(1))).toBe('e0');
		expect(bytesAt(x, x.nodeNameAddr(5000), x.nodeNameLen(5000))).toBe('e4999');
		expect(x.nodeParent(5000)).toBe(4999);
	});
});
