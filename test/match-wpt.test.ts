// wpt/dom/nodes/ParentNode-querySelector-All.html's valid and invalid selector tests, run against the engine in the
// suite's four contexts (document, detached element, fragment, in-document element), as its harness runs them.
import { describe, expect, it } from 'vitest';
import type { RefElement, RefNode, RefParent } from './reference-match.ts';
import { compile, load, matchProbe, out } from './match.ts';
import type { MatchProbe } from './match.ts';
import { byId, clone, loadScriptTest, loadSuite, setupSpecialElements } from './match-wpt.ts';

const suite = loadSuite();

// Cases the engine fails, each with why. Every other case must pass, and every case here must still fail, so the list
// stays exact.
const KNOWN: Record<string, string> = {
	// Pseudo-classes the matcher doesn't implement: they need document state or HTML semantics the store lacks.
	':target': 'no URL fragment in the store',
	':lang': ':lang() is not implemented',
	':enabled': ':enabled is not implemented',
	':disabled': ':disabled is not implemented',
	// setupSpecialElements sets a title attribute in the example.org namespace, which the plain tree can't hold.
	'[*|TiTlE]': "attribute in a namespace outside html's four",
};

function knownGap(selector: string): string | undefined {
	for (const [key, why] of Object.entries(KNOWN)) if (selector.includes(key)) return why;
	return undefined;
}

function idOf(n: RefNode | undefined): string | null {
	if (!n || n.kind !== 'element') return null;
	return n.attrs.find((a) => a.name === 'id')?.value ?? null;
}

interface Context {
	name: 'document' | 'detached' | 'fragment' | 'element';
	tree: RefNode;
	root: (id: Map<RefNode, number>) => number;
}

function contexts(): Context[] {
	const doc = suite.doc;
	const root = byId(doc, 'root');
	setupSpecialElements(root);
	const detached = clone(root);
	const fragment: RefParent = { kind: 'fragment', parent: null, children: [] };
	const inFragment = clone(root);
	inFragment.parent = fragment;
	fragment.children.push(inFragment);
	// The in-document element context runs after a clone of #root, every element marked data-clone, joins the body.
	const withClone = clone(doc);
	const outOfScope = clone(byId(withClone, 'root'));
	const mark = (n: RefNode) => {
		if (n.kind !== 'element') return;
		n.attrs.push({ ns: 'none', name: 'data-clone', value: '' });
		n.children.forEach(mark);
	};
	mark(outOfScope);
	const body = byId(withClone, 'body');
	outOfScope.parent = body;
	body.children.push(outOfScope);
	const docRoot = byId(withClone, 'root');
	return [
		{ name: 'document', tree: doc, root: () => 0 },
		{ name: 'detached', tree: detached, root: () => 1 },
		{ name: 'fragment', tree: fragment, root: () => 0 },
		{ name: 'element', tree: withClone, root: (id) => id.get(docRoot)! },
	];
}

function run(x: MatchProbe, ctx: Context) {
	const { id, node } = load(x, ctx.tree);
	const root = ctx.root(id);
	const passed: string[] = [];
	const failed: { selector: string; got: (string | null)[]; want: string[] }[] = [];
	for (const s of suite.valid) {
		if (!(s.testType & suite.TEST_QSA)) continue;
		if (s.exclude && (s.exclude.includes(ctx.name) || s.exclude.includes('html'))) continue;
		const list = compile(x, s.selector);
		const want = s.expect ?? [];
		const got =
			list < 0 ? ['<invalid>'] : out(x, x.probeQueryAll(list, root)).map((i) => idOf(node[i]));
		const clean =
			list >= 0 &&
			out(x, x.probeQueryAll(list, root)).every(
				(i) => !(node[i] as RefElement).attrs.some((a) => a.name === 'data-clone'),
			);
		if (clean && JSON.stringify(got) === JSON.stringify(want)) passed.push(s.selector);
		else failed.push({ selector: s.selector, got, want });
	}
	return { passed, failed };
}

describe('wpt dom/nodes selectors-API', () => {
	const x = matchProbe();
	for (const ctx of contexts()) {
		it(`querySelectorAll from a ${ctx.name}`, () => {
			const { passed, failed } = run(x, ctx);
			const unexplained = failed.filter((f) => !knownGap(f.selector));
			expect(unexplained).toEqual([]);
			// Each known gap still fails somewhere: when one starts passing, take it off the list.
			expect(passed.filter((s) => knownGap(s) && failed.some((f) => f.selector === s))).toEqual([]);
			expect(passed.length).toBeGreaterThan(failed.length * 4);
		});
	}

	it('rejects every invalid selector', () => {
		const accepted = suite.invalid
			.filter((s) => compile(x, s.selector) >= 0)
			.map((s) => s.selector);
		expect(accepted).toEqual([]);
	});

	it('every known gap still fails in some context', () => {
		const x2 = matchProbe();
		const failing = new Set<string>();
		for (const ctx of contexts()) for (const f of run(x2, ctx).failed) failing.add(f.selector);
		for (const key of Object.keys(KNOWN)) {
			expect(
				[...failing].some((s) => s.includes(key)),
				key,
			).toBe(true);
		}
	});
});

describe('wpt css/selectors script tests', () => {
	for (const file of ['has-basic.html', 'has-relative-argument.html', 'is-where-basic.html']) {
		it(file, () => {
			const { doc, cases } = loadScriptTest(file);
			const x = matchProbe();
			const { id, node } = load(x, doc);
			const main = id.get(byId(doc, 'main'))!;
			const at = (s: string) => id.get(byId(doc, s))!;
			const sorted = (xs: (string | null)[]) => [...xs].sort();
			for (const c of cases) {
				const list = compile(x, c.selector);
				const where = `${file}: ${c.selector}`;
				if (c.kind === 'all') {
					// These tests compare sorted id lists.
					expect(list, where).toBeGreaterThanOrEqual(0);
					expect(
						sorted(out(x, x.probeQueryAll(list, main)).map((i) => idOf(node[i]))),
						where,
					).toEqual(sorted(c.expect));
				} else if (c.kind === 'first') {
					expect(
						out(x, x.probeQueryAll(list, main)).map((i) => idOf(node[i]))[0] ?? null,
						where,
					).toBe(c.expect);
				} else if (c.kind === 'closest') {
					const r = x.probeClosest(list, at(c.from), at(c.from));
					expect(r < 0 ? null : idOf(node[r]), where).toBe(c.expect);
				} else {
					expect(x.probeMatches(list, at(c.at), at(c.at)) === 1, where).toBe(c.expect);
				}
			}
			expect(cases.length).toBeGreaterThan(10);
		});
	}
});
