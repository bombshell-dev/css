// Differential fuzz: random sheets (origins, layers, media, !important, CSS-wide keywords, var() with fallbacks and
// cycles), random trees with style attributes, random environments and resolved sets. The engine's records, read in
// normal form, must equal the reference cascade's (test/reference-cascade.ts) for every element.
import { describe, expect, it } from 'vitest';
import { CascadeEngine, diff, elementsOf } from './cascade.ts';
import { randomCase } from './cascade-fuzz.ts';
import type { Case } from './cascade-fuzz.ts';
import { rng } from './match-fuzz.ts';
import { CascadeOracleError, referenceCascade } from './reference-cascade.ts';

const CASES = 400;

export function describeCase(c: Case): string {
	return JSON.stringify(
		{ sheets: c.sheets, env: c.env, resolved: [...c.resolved], quirks: c.quirks },
		null,
		1,
	);
}

/** Runs one case through both cascades; returns the first mismatch or null (undefined when the oracle declines). */
export function runCase(c: Case): string | null | undefined {
	let ref;
	try {
		ref = referenceCascade({
			sheets: c.sheets,
			root: c.root,
			quirks: c.quirks,
			env: c.env,
			resolved: (p) => c.resolved.has(p),
		});
	} catch (e) {
		if (e instanceof CascadeOracleError) return undefined;
		throw e;
	}
	const e = new CascadeEngine();
	e.env(c.env);
	for (const s of c.sheets) e.sheet(s.origin, s.css);
	for (const p of c.resolved) e.resolve(p);
	const { id } = e.load(c.root, c.quirks);
	e.full();
	for (const el of elementsOf(c.root)) {
		const d = diff(e.normal(e.record(id.get(el)!)), e.normalRef(ref.get(el)!));
		if (d) return `<${el.name} ${el.attrs.map((a) => `${a.name}="${a.value}"`).join(' ')}> ${d}`;
	}
	return null;
}

describe('cascade differential', () => {
	it(`matches the reference over ${CASES} random cases`, () => {
		let declined = 0;
		for (let seed = 1; seed <= CASES; seed++) {
			const c = randomCase(rng(seed));
			const d = runCase(c);
			if (d === undefined) declined++;
			else if (d !== null) expect.fail(`seed ${seed}: ${d}\n${describeCase(c)}`);
		}
		expect(declined).toBeLessThan(CASES / 10);
	});
});
