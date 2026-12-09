import { describe, expect, it } from 'vitest';
import { R_ATOM, R_ASTR } from './probe.ts';
import { refMatches } from './reference-match.ts';
import type { RefElement } from './reference-match.ts';
import {
	compile,
	compileDecoded,
	doc,
	el,
	elements,
	frag,
	load,
	MatchTestError,
	matchProbe,
	out,
} from './match.ts';
import type { MatchProbe } from './match.ts';
import { rng, selector, tree } from './match-fuzz.ts';
import type { List } from './selectors.ts';

function index(x: MatchProbe, selectors: string[]): void {
	x.probeRiReset();
	selectors.forEach((s, i) => {
		const list = compile(x, s);
		if (list < 0) throw new MatchTestError(`invalid selector ${s}`);
		x.probeRiAdd(list, 100 + i);
	});
}

/** The payloads of node's candidates (unconfirmed) and matches, in the order the index lists them. */
const candidates = (x: MatchProbe, node: number) =>
	out(x, x.probeRiCandidates(node)).map((e) => x.probeRiPayload(e));
const matching = (x: MatchProbe, node: number) =>
	out(x, x.probeRiMatches(node, -1)).map((e) => x.probeRiPayload(e));

describe('rule index', () => {
	it('buckets by the subject compound: id, then class, then type, else universal', () => {
		const x = matchProbe();
		const { id } = load(
			x,
			frag(
				el('div', { id: 'main', class: 'card big' }),
				el('p', { class: 'card' }),
				el('svg:foreignObject', {}),
			),
		);
		const [div, p, fo] = [1, 2, 3];
		index(x, [
			'#main', // 100
			'.card', // 101
			'div', // 102
			'*', // 103
			'span.card', // 104: class bucket
			'p > div.big#other', // 105: id bucket "other"
			'.big:hover', // 106
			':is(div)', // 107: universal
			'foreignObject', // 108: tag bucket, lowercased
			'.CARD', // 109: class bucket, lowercased
			'div::before', // 110: tag bucket, matches nothing
		]);
		expect(id.size).toBe(4);
		expect(candidates(x, div)).toEqual([100, 101, 102, 103, 104, 106, 107, 109, 110]);
		expect(matching(x, div)).toEqual([100, 101, 102, 103, 107]);
		expect(candidates(x, p)).toEqual([101, 103, 104, 107, 109]);
		expect(matching(x, p)).toEqual([101, 103]);
		expect(candidates(x, fo)).toEqual([103, 107, 108]);
		expect(matching(x, fo)).toEqual([103, 108]);
		expect(x.probeRiCount()).toBe(11);
	});

	it('adds every complex selector of a list, in order, with the same payload', () => {
		const x = matchProbe();
		load(x, frag(el('a', { class: 'q' })));
		x.probeRiReset();
		const first = x.probeRiAdd(compile(x, '.q, a, b, *'), 7);
		expect(first).toBe(0);
		expect(x.probeRiAdd(compile(x, 'a'), 8)).toBe(4);
		expect(out(x, x.probeRiMatches(1, -1))).toEqual([0, 1, 3, 4]);
		expect([x.probeRiPayload(0), x.probeRiPayload(4)]).toEqual([7, 8]);
	});

	it('lists a class once when the element repeats it', () => {
		const x = matchProbe();
		load(x, frag(el('a', { class: 'q q\tq' })));
		index(x, ['.q', '.q.q']);
		expect(candidates(x, 1)).toEqual([100, 101]);
	});

	it('quirks mode: class and id buckets are case-folded', () => {
		const x = matchProbe();
		load(x, doc(el('html', { id: 'Top', class: 'Main' })), true);
		index(x, ['.main', '#TOP', '.MAIN']);
		expect(matching(x, 1)).toEqual([100, 101, 102]);
		load(x, doc(el('html', { id: 'Top', class: 'Main' })), false);
		index(x, ['.main', '#TOP', '.Main']);
		expect(candidates(x, 1)).toEqual([100, 101, 102]);
		expect(matching(x, 1)).toEqual([102]);
	});

	it('interns nothing when looking up attribute bytes', () => {
		const x = matchProbe();
		load(x, frag(el('never-seen', { id: 'unseen-id', class: 'unseen-a unseen-b' })));
		index(x, ['.a', '#b', 'p']);
		const atoms = x.regionLen(R_ATOM);
		const text = x.regionLen(R_ASTR);
		expect(candidates(x, 1)).toEqual([]);
		expect(matching(x, 1)).toEqual([]);
		expect([x.regionLen(R_ATOM), x.regionLen(R_ASTR)]).toEqual([atoms, text]);
	});

	it('is empty before anything is added and after a reset', () => {
		const x = matchProbe();
		load(x, frag(el('a')));
		expect(candidates(x, 1)).toEqual([]);
		index(x, ['a']);
		x.probeRiReset();
		expect(candidates(x, 1)).toEqual([]);
		expect(candidates(x, 0)).toEqual([]);
	});

	it('grows its bucket table', () => {
		const x = matchProbe();
		load(x, frag(el('a', { class: 'c399' })));
		x.probeRiReset();
		for (let i = 0; i < 400; i++) x.probeRiAdd(compile(x, `.c${i}, #i${i}, t${i}`), i);
		expect(x.probeRiCount()).toBe(1200);
		expect(matching(x, 1)).toEqual([399]);
	});
});

describe('rule index against the reference', () => {
	it('lists, in insertion order, exactly the selectors that match', () => {
		const x = matchProbe();
		let checked = 0;
		for (let t = 0; t < 150; t++) {
			const r = rng(5000 + t);
			const { root, quirks } = tree(r);
			const { id } = load(x, root, quirks);
			x.probeRiReset();
			// One entry per complex selector, in insertion order.
			const entries: List[] = [];
			for (let k = 0; k < 30; k++) {
				const { index: list, list: decoded } = compileDecoded(x, selector(r));
				if (!decoded) continue;
				x.probeRiAdd(list, k);
				for (const c of decoded.selectors) entries.push({ ...decoded, selectors: [c] });
			}
			for (const e of elements(root) as RefElement[]) {
				const want = entries.flatMap((l, i) =>
					refMatches(l, e, { quirks, scope: null }) ? [i] : [],
				);
				const got = out(x, x.probeRiMatches(id.get(e)!, -1));
				expect(got, `tree ${t}`).toEqual(want);
				const cands = out(x, x.probeRiCandidates(id.get(e)!));
				expect(cands.filter((c) => want.includes(c))).toEqual(want);
				expect([...cands].sort((a, b) => a - b)).toEqual(cands);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(1000);
	});
});
