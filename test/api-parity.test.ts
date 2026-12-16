// The shipped ABI (build/full.wasm through src/engine.ts) and the test engine (build/probe.wasm) agree: on random
// cascade cases, every element's record bytes and packed bytes are the same, and so are the results of random
// selectors. The probe is what every slice's tests check, so this carries their coverage over to the shipped ABI;
// test/subset.test.ts carries it on to the engine that ships, which has fewer features.
import { describe, expect, it } from 'vitest';
import { write, type Exports } from '../src/engine.ts';
import { loadTree, Tree } from '../src/tree-source.ts';
import { CascadeEngine, CascadeEngineError, elementsOf } from './cascade.ts';
import { randomCase, type Case } from './cascade-fuzz.ts';
import { DEFAULT_ENV } from './conditions.ts';
import { instantiate } from './full.ts';
import { rng, selector } from './match-fuzz.ts';
import { refSource, R_MOUT } from './match.ts';
import { input } from './probe.ts';

const CASES = 100;
const ORIGIN = { 'user-agent': 0, user: 1, author: 2 } as const;

function check(r: number, call: string): number {
	if (r < 0) throw new CascadeEngineError(call, r);
	return r;
}

/** The shipped ABI set up as CascadeEngine sets up the probe, so atoms intern in the same order. */
function shipped(c: Case) {
	const x = instantiate();
	const count = x.propertyCount();
	const names = Array.from({ length: count }, (_, p) => x.propertyName(p));
	for (let p = 1; p < count; p++) x.propertyInitial(p);
	const tree = new Tree({ ...x, storeResetProbe: (kind) => x.storeReset(kind) });
	const env = { ...DEFAULT_ENV, ...c.env };
	const v = new DataView(x.memory.buffer, x.env(), 36);
	v.setFloat64(0, env.width, true);
	v.setFloat64(8, env.height, true);
	v.setFloat64(16, env.dppx, true);
	v.setInt32(24, env.scheme === 'dark' ? 1 : 0, true);
	v.setInt32(28, env.reducedMotion ? 1 : 0, true);
	v.setInt32(32, env.media === 'print' ? 1 : 0, true);
	const text = (a: number) =>
		new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.atomAddr(a), x.atomLen(a)));
	for (const name of c.resolved)
		x.resolveInherited(
			names.findIndex((a) => text(a) === name),
			1,
		);
	for (const s of c.sheets) check(x.sheetAdd(write(x, s.css)[1], ORIGIN[s.origin]), 'sheetAdd');
	const nodes = loadTree(tree, { source: refSource(c.quirks), root: c.root });
	check(x.update(), 'update');
	return { x, nodes };
}

const bytes = (x: Exports, rec: number) =>
	Buffer.from(new Uint8Array(x.memory.buffer, x.recordAddr(rec), x.recordSize(rec))).toString(
		'hex',
	);
const packed = (x: Exports, rec: number) => {
	// Packing can grow memory, so read the buffer after it.
	const n = check(x.pack(rec), 'pack');
	return Buffer.from(new Uint8Array(x.memory.buffer, x.packed(), n)).toString('hex');
};

describe('shipped ABI and probe', () => {
	it(`agree on records, packed bytes and queries over ${CASES} random cases`, () => {
		const r = rng(1729);
		let elements = 0;
		let queries = 0;
		for (let i = 0; i < CASES; i++) {
			const c = randomCase(r);
			const e = new CascadeEngine();
			e.env(c.env);
			for (const p of c.resolved) e.resolve(p);
			for (const s of c.sheets) e.sheet(s.origin, s.css);
			const { id } = e.load(c.root, c.quirks);
			e.update();
			const { x, nodes } = shipped(c);

			for (const el of elementsOf(c.root)) {
				const n = id.get(el)!;
				expect(nodes[n]).toBe(el);
				const mine = x.recordOf(n);
				const theirs = e.record(n);
				expect(bytes(x, mine), `case ${i} node ${n}`).toBe(
					Buffer.from(e.bytes(theirs)).toString('hex'),
				);
				expect(packed(x, mine), `case ${i} node ${n}`).toBe(
					Buffer.from(e.pack(theirs)).toString('hex'),
				);
				elements++;
			}

			for (let k = 0; k < 5; k++) {
				const sel = selector(r);
				const list = e.x.probeSelector(input(e.x, sel));
				const count = x.selectorQueryAll(write(x, sel)[1], 0);
				if (list < 0) {
					expect(count, sel).toBe(-4);
					continue;
				}
				// The query can move the results region, so read its address after it.
				const n = e.x.probeQueryAll(list, 0);
				const want = Array.from(new Int32Array(e.x.memory.buffer, e.x.region(R_MOUT), n));
				expect(
					Array.from(new Int32Array(x.memory.buffer, x.results(), check(count, sel))),
					sel,
				).toEqual(want);
				queries++;
			}
		}
		expect(elements).toBeGreaterThan(CASES);
		expect(queries).toBeGreaterThan(CASES);
	});

	it('leaves nothing behind after a query', () => {
		const x = instantiate();
		const tree = new Tree({ ...x, storeResetProbe: (kind) => x.storeReset(kind) });
		tree.createRoot(false);
		tree.insert(0, tree.createElement('html', 'http://www.w3.org/1999/xhtml'), null);
		const sel = Array.from(
			{ length: 40 },
			(_, i) => `:is(.c${i % 4}, #i > p ~ [data-x="${i % 3}"])`,
		).join(', ');
		x.selectorQueryAll(write(x, sel)[1], 0);
		const size = x.memory.buffer.byteLength;
		// Each compile of this list takes kilobytes of selector records; kept, 5000 of them would grow memory.
		for (let i = 0; i < 5000; i++) check(x.selectorQueryAll(write(x, sel)[1], 0), 'query');
		expect(x.memory.buffer.byteLength).toBe(size);
	});
});
