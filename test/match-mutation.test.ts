// Mutation fuzz: random sequences of tree mutations through Tree (create, insert, move, remove, release, set and
// remove attributes, set state, set text, move children), applied to a plain tree the same way. After every step it
// checks the store's links and shape against the plain tree, the matcher against the reference matcher, and the
// dirty bits: every element whose match result changed is Style-dirty unless the rule index's dependency summary says
// the change escalates to the whole document, the conservative policy of @bomb.sh/ui's style RFC.
import { describe, expect, it } from 'vitest';
import { Dirty, loadTree, StoreError, Tree } from '../src/tree-source.ts';
import { refMatches, refQueryAll } from './reference-match.ts';
import type { RefAttr, RefElement, RefNode, RefParent } from './reference-match.ts';
import {
	checkLinks,
	comment,
	compileDecoded,
	matchProbe,
	NS_URI,
	out,
	refSource,
	sourceAttr,
	text,
} from './match.ts';
import type { MatchProbe } from './match.ts';
import { ATTR_NAMES, CLASSES, IDS, VALUES, element, rng, selector, tree } from './match-fuzz.ts';
import type { Rng } from './match-fuzz.ts';
import { input } from './probe.ts';
import type { List } from './selectors.ts';

// engine/ruleindex.zena's DEP_* flags.
const DEP_TREE = 4 | 8 | 16 | 32 | 64;
const DEP_HAS = 64;
const DEP_STATE_SHIFT = 8;

// Selectors that match on something other than the element a change touches.
const REACHING = [
	'[title] *',
	'.a > *',
	'#one *',
	':hover span',
	'[lang|=en] + *',
	'div ~ p',
	'p ~ *',
	'.a ~ *',
	'p:first-of-type',
	':nth-child(2)',
	':nth-last-of-type(2)',
	'p:last-child',
	':only-child',
	':empty',
	':has(.b)',
	':has(+ [data-x])',
	':not([data-x]) *',
	'[CLASS] a',
	':focus-within *',
	':checked ~ *',
	':link *',
	':is(.c, [href]) > *',
];

type Container = RefParent | RefElement;

function isContainer(n: RefNode): n is Container {
	return n.kind === 'document' || n.kind === 'fragment' || n.kind === 'element';
}

function detach(n: RefNode): void {
	const p = n.parent;
	if (!p) return;
	p.children.splice(p.children.indexOf(n), 1);
	n.parent = null;
}

function subtree(n: RefNode): RefNode[] {
	const all = [n];
	if (isContainer(n)) for (const c of n.children) all.push(...subtree(c));
	return all;
}

function connected(n: RefNode, root: RefParent): boolean {
	let c: RefNode = n;
	while (c.parent) c = c.parent;
	return c === root;
}

class Run {
	readonly x: MatchProbe;
	readonly tree: Tree;
	readonly root: RefParent;
	readonly quirks: boolean;
	readonly id = new Map<RefNode, number>();
	readonly live: RefNode[] = [];
	readonly released = new Set<number>();
	readonly sels: { index: number; list: List }[] = [];

	readonly r: Rng;

	constructor(r: Rng) {
		this.r = r;
		this.x = matchProbe();
		const { root, quirks } = tree(r);
		this.root = root;
		this.quirks = quirks;
		this.tree = new Tree(this.x);
		const nodes = loadTree(this.tree, { source: refSource(quirks), root });
		nodes.forEach((n, i) => {
			if (!n) return;
			this.id.set(n, i);
			if (n !== root) this.live.push(n);
		});
		this.x.probeRiReset();
		// Most runs take two selectors whose matches reach past the node a change touches, so the summary carries the
		// dirty bits; the rest take random ones.
		const targeted = r.chance(0.7);
		while (this.sels.length < (targeted ? 2 : 4)) {
			const { index, list } = compileDecoded(this.x, targeted ? r.pick(REACHING) : selector(r));
			if (list) {
				this.sels.push({ index, list });
				this.x.probeRiAdd(index, this.sels.length);
			}
		}
		this.clearDirty();
	}

	ctx(scope: RefNode | null) {
		return { quirks: this.quirks, scope };
	}

	containers(): Container[] {
		return [this.root, ...this.live.filter(isContainer)];
	}

	elements(): RefElement[] {
		return this.live.filter((n): n is RefElement => n.kind === 'element');
	}

	// Match results of every connected element, per selector.
	table(): Map<RefElement, string> {
		const t = new Map<RefElement, string>();
		for (const e of this.elements()) {
			if (connected(e, this.root))
				t.set(
					e,
					this.sels.map((s) => (refMatches(s.list, e, this.ctx(null)) ? '1' : '0')).join(''),
				);
		}
		return t;
	}

	clearDirty(): void {
		for (const n of [this.root, ...this.live]) this.tree.clearDirty(this.id.get(n)!, 7);
	}

	dependsOnAttr(name: string): boolean {
		return this.x.probeRiDependsOnAttr(0, input(this.x, name)) === 1;
	}

	adopt(n: RefNode, id: number): void {
		this.id.set(n, id);
		this.live.push(n);
		this.released.delete(id);
	}

	expectRefused(f: () => void): void {
		let status = 0;
		try {
			f();
		} catch (e) {
			if (!(e instanceof StoreError)) throw e;
			status = e.status;
		}
		expect(status, 'refused').toBe(3);
	}

	// One random mutation. Returns whether it escalates to the whole document under the summary; touched collects the
	// nodes the store's contract says it marks Style (when they end up connected).
	step(touched: RefNode[] = []): boolean {
		const { r, tree } = this;
		const deps = this.x.probeRiDeps();
		const pickLive = () => (this.live.length ? r.pick(this.live) : null);
		const op = r.int(11);
		if (op <= 1) {
			const n: RefNode =
				op === 0 ? element(r) : r.chance(0.7) ? text(r.pick(['', ' ', 'x'])) : comment();
			let id: number;
			if (n.kind === 'element') {
				id = tree.createElement(n.name, NS_URI[n.ns], n.attrs.map(sourceAttr));
				if (n.state) tree.setState(id, n.state);
			} else {
				id = n.kind === 'text' ? tree.createText(n.data) : tree.createComment('');
			}
			this.adopt(n, id);
			return false;
		}
		if (op <= 4) {
			const child = pickLive();
			if (!child) return false;
			const parent = r.pick(this.containers());
			let ref: RefNode | null =
				parent.children.length && r.chance(0.7) ? r.pick(parent.children) : null;
			if (subtree(child).includes(parent)) {
				this.expectRefused(() => tree.insert(this.id.get(parent)!, this.id.get(child)!, null));
				return false;
			}
			tree.insert(this.id.get(parent)!, this.id.get(child)!, ref && this.id.get(ref)!);
			if (ref === child)
				ref = child.parent!.children[child.parent!.children.indexOf(child) + 1] ?? null;
			touched.push(...this.leaving(child));
			detach(child);
			parent.children.splice(ref ? parent.children.indexOf(ref) : parent.children.length, 0, child);
			child.parent = parent;
			touched.push(...this.leaving(child), ...subtree(child));
			return (deps & DEP_TREE) !== 0;
		}
		if (op === 5) {
			const n = pickLive();
			if (!n) return false;
			tree.remove(this.id.get(n)!);
			touched.push(...this.leaving(n));
			detach(n);
			return (deps & DEP_TREE) !== 0;
		}
		if (op === 6) {
			const n = pickLive();
			if (!n || r.chance(0.5)) return false;
			tree.release(this.id.get(n)!);
			touched.push(...this.leaving(n));
			detach(n);
			for (const d of subtree(n)) {
				this.live.splice(this.live.indexOf(d), 1);
				this.released.add(this.id.get(d)!);
				this.id.delete(d);
			}
			return (deps & DEP_TREE) !== 0;
		}
		// Attribute and state changes mostly go to connected elements with element children, where a match can depend
		// on them past the element itself.
		const all = this.elements();
		const inner = all.filter(
			(e) => connected(e, this.root) && e.children.some((c) => c.kind === 'element'),
		);
		const els = inner.length && r.chance(0.7) ? inner : all;
		if (op === 7 || op === 8) {
			if (!els.length) return false;
			const e = r.pick(els);
			if (op === 8 && e.attrs.length && r.chance(0.7)) {
				const a = r.pick(e.attrs);
				e.attrs.splice(e.attrs.indexOf(a), 1);
				expect(tree.removeAttribute(this.id.get(e)!, sourceAttr(a))).toBe(true);
				touched.push(e);
				return this.dependsOnAttr(a.name);
			}
			const name = r.pick([...ATTR_NAMES, 'class', 'id', 'CLASS']);
			const value =
				name === 'class'
					? `${r.pick(CLASSES)} ${r.pick(CLASSES)}`
					: name === 'id'
						? r.pick(IDS)
						: r.pick(VALUES);
			const a: RefAttr = { ns: r.chance(0.1) ? 'xlink' : 'none', name, value };
			const old = e.attrs.find((b) => b.ns === a.ns && b.name === a.name);
			if (op === 8) {
				if (old) e.attrs.splice(e.attrs.indexOf(old), 1);
				expect(tree.removeAttribute(this.id.get(e)!, sourceAttr(a))).toBe(old !== undefined);
				if (old) touched.push(e);
			} else {
				touched.push(e);
				if (old) old.value = value;
				else e.attrs.push(a);
				tree.setAttribute(this.id.get(e)!, sourceAttr(a));
			}
			return this.dependsOnAttr(name);
		}
		if (op === 9) {
			if (!els.length) return false;
			const e = r.pick(els);
			const bits = r.int(32);
			const changed = bits ^ e.state;
			if (changed) touched.push(e);
			e.state = bits;
			tree.setState(this.id.get(e)!, bits);
			return ((deps >> DEP_STATE_SHIFT) & changed) !== 0;
		}
		// op 10: text data, or moving children.
		const texts = this.live.filter((n) => n.kind === 'text');
		if (r.chance(0.5) && texts.length) {
			const t = r.pick(texts);
			t.data = r.pick(['', ' ', 'x', 'yy']);
			touched.push(t);
			if (t.parent?.kind === 'element') touched.push(t.parent);
			tree.setData(this.id.get(t)!, t.data);
			return (deps & DEP_HAS) !== 0;
		}
		const from = r.pick(this.containers());
		const to = r.pick(this.containers());
		if (from === to) return false;
		if (subtree(from).includes(to)) {
			this.expectRefused(() => tree.moveChildren(this.id.get(from)!, this.id.get(to)!));
			return false;
		}
		tree.moveChildren(this.id.get(from)!, this.id.get(to)!);
		if (from.children.length) touched.push(from, to);
		for (const c of Array.from(from.children)) {
			detach(c);
			to.children.push(c);
			c.parent = to;
			touched.push(...subtree(c));
		}
		return (deps & DEP_TREE) !== 0;
	}

	// What a node's removal or arrival marks: its parent and the siblings either side.
	leaving(n: RefNode): RefNode[] {
		const p = n.parent;
		if (!p) return [];
		const i = p.children.indexOf(n);
		return [p, p.children[i - 1], p.children[i + 1]].filter((c): c is RefNode => c !== undefined);
	}

	// The store's shape against the plain tree.
	checkShape(where: string): void {
		const { x } = this;
		checkLinks(x);
		for (const n of [this.root, ...this.live]) {
			const id = this.id.get(n)!;
			expect(x.nodeIsLive(id), where).toBe(1);
			expect(x.nodeParent(id), `${where}: parent of ${id}`).toBe(
				n.parent ? this.id.get(n.parent)! : -1,
			);
			if (isContainer(n)) {
				const kids: number[] = [];
				for (let c = x.nodeFirst(id); c >= 0; c = x.nodeNext(c)) kids.push(c);
				expect(kids, `${where}: children of ${id}`).toEqual(n.children.map((c) => this.id.get(c)!));
			}
		}
		for (const id of this.released) expect(x.nodeIsLive(id), `${where}: released ${id}`).toBe(0);
		expect(x.nodeLive()).toBe(this.live.length + 1);
	}

	checkMatching(where: string): void {
		const { x, r } = this;
		const s = r.pick(this.sels);
		const got = out(x, x.probeQueryAll(s.index, 0)).map((i) => this.id.get(this.byId(i))!);
		const want = refQueryAll(s.list, this.root, this.ctx(this.root)).map((e) => this.id.get(e)!);
		expect(got, `${where}: querySelectorAll`).toEqual(want);
		for (const e of this.elements()) {
			expect(
				x.probeMatches(s.index, this.id.get(e)!, -1) === 1,
				`${where}: matches ${this.id.get(e)}`,
			).toBe(refMatches(s.list, e, this.ctx(null)));
		}
	}

	byId(id: number): RefNode {
		for (const [n, i] of this.id) if (i === id) return n;
		throw new StoreError(3, `find node ${id}`);
	}

	// before: match results ahead of the step; escalated and touched: what step() reported.
	checkDirty(
		where: string,
		step: { before: Map<RefElement, string>; escalated: boolean; touched: RefNode[] },
	): void {
		const { x } = this;
		const { before, escalated, touched } = step;
		for (const n of touched) {
			if (!this.id.has(n) || !connected(n, this.root)) continue;
			expect(
				x.nodeDirty(this.id.get(n)!) & Dirty.Style,
				`${where}: touched ${this.id.get(n)} is not Style-dirty`,
			).toBe(Dirty.Style);
		}
		for (const n of [this.root, ...this.live]) {
			const id = this.id.get(n)!;
			const bits = x.nodeDirty(id);
			if (!connected(n, this.root)) {
				expect(bits, `${where}: disconnected ${id} carries bits`).toBe(0);
				continue;
			}
			if (bits & (Dirty.Style | Dirty.ChildStyle))
				for (let p = n.parent; p; p = p.parent)
					expect(
						x.nodeDirty(this.id.get(p)!) & Dirty.ChildStyle,
						`${where}: ChildStyle above ${id}`,
					).not.toBe(0);
		}
		if (escalated) return;
		for (const [e, now] of this.table()) {
			if (before.get(e) === now) continue;
			expect(
				x.nodeDirty(this.id.get(e)!) & Dirty.Style,
				`${where}: changed ${this.id.get(e)} is not Style-dirty`,
			).toBe(Dirty.Style);
		}
	}
}

describe('store and matcher under random mutations', () => {
	it('keep the links, matching and dirty bits right', () => {
		let escalations = 0;
		let steps = 0;
		for (let run = 0; run < 100; run++) {
			const r = rng(5000 + run);
			const m = new Run(r);
			for (let s = 0; s < 120; s++) {
				const where = `run ${run}, step ${s}`;
				const before = m.table();
				const touched: RefNode[] = [];
				const escalated = m.step(touched);
				if (escalated) escalations++;
				steps++;
				m.checkShape(where);
				m.checkMatching(where);
				m.checkDirty(where, { before, escalated, touched });
				m.clearDirty();
			}
		}
		// The summary should let most steps stay local.
		expect(escalations).toBeLessThan(steps);
	});
});
