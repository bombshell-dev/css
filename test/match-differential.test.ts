// Differential fuzz: random trees and random selectors, the engine's matcher against the reference matcher
// (test/reference-match.ts, written from Selectors 4 without reading the engine). Selectors compile through slice
// B and the reference reads B's decoded records, so a difference is a matching difference.
import { describe, expect, it } from 'vitest';
import { refClosest, refMatches, refQueryAll } from './reference-match.ts';
import { compileDecoded, elements, load, matchProbe, out } from './match.ts';
import { rng, selector, tree } from './match-fuzz.ts';

describe('matcher against the reference', () => {
	it('agrees on random trees and selectors', () => {
		const x = matchProbe();
		let compared = 0;
		let invalid = 0;
		for (let t = 0; t < 400; t++) {
			const r = rng(1000 + t);
			const { root, quirks } = tree(r);
			const { node } = load(x, root, quirks);
			const all = elements(root);
			const idOf = new Map(node.map((n, i) => [n, i]));
			for (let k = 0; k < 40; k++) {
				const sel = selector(r);
				const { index, list } = compileDecoded(x, sel);
				if (!list) {
					invalid++;
					continue;
				}
				const where = `tree ${t}, selector ${JSON.stringify(sel)}`;
				const got = out(x, x.probeQueryAll(index, 0)).map((i) => node[i]);
				const want = refQueryAll(list, root, { quirks, scope: root });
				expect(got, where).toEqual(want);
				for (const e of all) {
					const m = x.probeMatches(index, idOf.get(e)!, -1) === 1;
					expect(m, `${where}, element ${e.name}`).toBe(
						refMatches(list, e, { quirks, scope: null }),
					);
				}
				if (all.length > 0) {
					const e = all[r.int(all.length)]!;
					const c = x.probeClosest(index, idOf.get(e)!, idOf.get(e)!);
					expect(c < 0 ? null : node[c], `${where}, closest`).toBe(
						refClosest(list, e, { quirks, scope: e }),
					);
				}
				compared++;
			}
		}
		// The generator should mostly write valid selectors.
		expect(compared).toBeGreaterThan(invalid);
		expect(compared).toBeGreaterThan(10_000);
	});
});
