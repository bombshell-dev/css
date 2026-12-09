// Invalidation fuzz: random sequences of mutations (tree inserts, removals and releases, attribute and style
// attribute changes, writing mode changes, state, text, sheet adds, replacements and removals, environment and
// resolved-set changes), each
// followed by cascadeUpdate. After every step the incremental records must equal a fresh engine's full computation,
// Style and ChildStyle must be clear, and Build must be set on exactly the elements whose record changed and their
// ancestors. Some steps first ask for one element on demand (cascadeCompute), which must already be current. At the
// end of each sequence a full recompute in the same engine must leave every record's bytes as they were.
import { describe, expect, it } from 'vitest';
import { Dirty } from '../src/tree-source.ts';
import { CascadeEngine, diff } from './cascade.ts';
import {
	decl,
	env as randomEnv,
	RESOLVABLE,
	setStyle,
	sheetText,
	styleText,
} from './cascade-fuzz.ts';
import type { Env } from './conditions.ts';
import { ATTR_NAMES, CLASSES, IDS, VALUES, element, rng, tree } from './match-fuzz.ts';
import type { Rng } from './match-fuzz.ts';
import { NS_URI, sourceAttr, text } from './match.ts';
import type { Origin } from './reference-cascade.ts';
import type { RefAttr, RefElement, RefNode, RefParent } from './reference-match.ts';

const SEQUENCES = 60;
const STEPS = 25;

interface Sheet {
	id: number;
	origin: Origin;
	css: string;
}

function children(n: RefNode): RefNode[] {
	return n.kind === 'text' || n.kind === 'other' ? [] : n.children;
}

function subtree(n: RefNode): RefNode[] {
	const out = [n];
	for (const c of children(n)) out.push(...subtree(c));
	return out;
}

function detach(n: RefNode): void {
	if (!n.parent) return;
	n.parent.children.splice(n.parent.children.indexOf(n), 1);
	n.parent = null;
}

class Model {
	readonly e = new CascadeEngine();
	readonly id = new Map<RefNode, number>();
	readonly sheets: Sheet[] = [];
	readonly resolved = new Set<string>();
	detached: RefNode[] = [];
	env: Env;
	/** Record bytes per element when it was last connected after an update. */
	last = new Map<RefElement, string>();

	readonly r: Rng;
	readonly root: RefParent;
	readonly quirks: boolean;

	constructor({ r, root, quirks }: { r: Rng; root: RefParent; quirks: boolean }) {
		this.r = r;
		this.root = root;
		this.quirks = quirks;
		this.env = randomEnv(r);
		this.e.env(this.env);
		for (let i = r.int(3); i >= 0; i--) this.addSheet();
		for (const p of RESOLVABLE) if (r.chance(0.3)) this.resolve(p, true);
		const { id } = this.e.load(root, quirks);
		for (const [n, i] of id) this.id.set(n, i);
	}

	addSheet(): void {
		const origin = this.r.pick<Origin>(['user-agent', 'user', 'author', 'author']);
		const css = sheetText(this.r);
		this.sheets.push({ id: this.e.sheet(origin, css), origin, css });
	}

	resolve(p: string, on: boolean): void {
		if (on) this.resolved.add(p);
		else this.resolved.delete(p);
		this.e.resolve(p, on);
	}

	connected(): RefNode[] {
		return subtree(this.root);
	}

	elements(): RefElement[] {
		return this.connected().filter((n): n is RefElement => n.kind === 'element');
	}

	containers(): RefParent[] {
		return this.connected().filter((n): n is RefParent => n.kind !== 'text' && n.kind !== 'other');
	}

	bytes(el: RefElement): string {
		const rec = this.e.record(this.id.get(el)!);
		return rec < 0 ? '' : Buffer.from(this.e.bytes(rec)).toString('hex');
	}

	snapshot(): Map<RefElement, string> {
		const m = new Map<RefElement, string>();
		for (const el of this.elements()) m.set(el, this.bytes(el));
		return m;
	}

	clearBits(): void {
		for (const n of this.connected()) this.e.tree.clearDirty(this.id.get(n)!, 7);
	}

	setAttr(el: RefElement, a: RefAttr): void {
		const old = el.attrs.find((b) => b.ns === a.ns && b.name === a.name);
		if (old) old.value = a.value;
		else el.attrs.push(a);
		this.e.tree.setAttribute(this.id.get(el)!, sourceAttr(a));
	}

	step(): string {
		const { r, e } = this;
		const els = this.elements();
		const op = r.int(15);
		if (op === 0 || op === 1) {
			// Insert a new element, or reattach a detached one.
			let n: RefNode;
			if (this.detached.length && r.chance(0.4)) {
				n = this.detached.splice(r.int(this.detached.length), 1)[0]!;
			} else {
				n = r.chance(0.8) ? element(r) : text(r.pick(['', 'x']));
				if (n.kind === 'element' && r.chance(0.3)) setStyle(n, styleText(r));
				const id =
					n.kind === 'element'
						? e.tree.createElement(n.name, NS_URI[n.ns], n.attrs.map(sourceAttr))
						: e.tree.createText((n as { data: string }).data);
				if (n.kind === 'element' && n.state) e.tree.setState(id, n.state);
				this.id.set(n, id);
			}
			const parent = r.pick(this.containers());
			const ref = parent.children.length && r.chance(0.5) ? r.pick(parent.children) : null;
			e.tree.insert(this.id.get(parent)!, this.id.get(n)!, ref && this.id.get(ref)!);
			parent.children.splice(ref ? parent.children.indexOf(ref) : parent.children.length, 0, n);
			n.parent = parent;
			return 'insert';
		}
		if (op === 2) {
			const n = els.length ? r.pick(els) : null;
			if (!n) return 'noop';
			e.tree.remove(this.id.get(n)!);
			detach(n);
			this.detached.push(n);
			return 'remove';
		}
		if (op === 3) {
			const n = els.length ? r.pick(els) : null;
			if (!n) return 'noop';
			e.tree.release(this.id.get(n)!);
			detach(n);
			for (const d of subtree(n)) this.id.delete(d);
			return 'release';
		}
		if (op === 4 || op === 5) {
			if (!els.length) return 'noop';
			const el = r.pick(els);
			const name = r.pick(['class', 'class', 'id', 'title', 'style', 'style', ...ATTR_NAMES]);
			const value =
				name === 'class'
					? `${r.pick(CLASSES)} ${r.pick(['a', 'b'])}`
					: name === 'id'
						? r.pick(IDS)
						: name === 'style'
							? r.chance(0.5)
								? styleText(r)
								: decl(r)
							: r.pick(VALUES);
			this.setAttr(el, { ns: 'none', name, value });
			return `set ${name}`;
		}
		if (op === 6) {
			const withAttrs = els.filter((el) => el.attrs.length);
			if (!withAttrs.length) return 'noop';
			const el = r.pick(withAttrs);
			const a = r.pick(el.attrs);
			el.attrs.splice(el.attrs.indexOf(a), 1);
			e.tree.removeAttribute(this.id.get(el)!, sourceAttr(a));
			return `remove ${a.name}`;
		}
		if (op === 7) {
			if (!els.length) return 'noop';
			const el = r.pick(els);
			el.state = r.int(32);
			e.tree.setState(this.id.get(el)!, el.state);
			return 'state';
		}
		if (op === 8) {
			const texts = this.connected().filter((n) => n.kind === 'text');
			if (!texts.length) return 'noop';
			const t = r.pick(texts) as { data: string };
			t.data = r.pick(['', 'x', ' ']);
			e.tree.setData(this.id.get(t as RefNode)!, t.data);
			return 'text';
		}
		if (op === 9) {
			this.addSheet();
			return 'add sheet';
		}
		if (op === 10) {
			if (!this.sheets.length) return 'noop';
			const s = r.pick(this.sheets);
			s.css = sheetText(r);
			e.replace(s.id, s.css);
			return 'replace sheet';
		}
		if (op === 11) {
			if (!this.sheets.length) return 'noop';
			const s = this.sheets.splice(r.int(this.sheets.length), 1)[0]!;
			e.remove(s.id);
			return 'remove sheet';
		}
		if (op === 12) {
			this.env = randomEnv(r);
			e.env(this.env);
			return 'env';
		}
		if (op === 13) {
			// A writing mode change, mostly on an element with children, whose flow-relative longhands it remaps.
			if (!els.length) return 'noop';
			const parents = els.filter((el) => el.children.some((c) => c.kind === 'element'));
			const el = r.pick(parents.length && r.chance(0.8) ? parents : els);
			const parts = [
				r.chance(0.7) &&
					`writing-mode: ${r.pick(['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-lr', 'tb', 'inherit'])}`,
				r.chance(0.6) && `direction: ${r.pick(['ltr', 'rtl', 'inherit', 'var(--a, rtl)'])}`,
				r.chance(0.3) && `text-orientation: ${r.pick(['upright', 'mixed', 'sideways'])}`,
				r.chance(0.5) && `margin-inline-start: ${r.pick(['1px', '2px', 'inherit'])}`,
				r.chance(0.3) && `border-block-end: ${r.pick(['1px solid', 'thick dotted red', 'none'])}`,
			].filter(Boolean);
			this.setAttr(el, { ns: 'none', name: 'style', value: parts.join('; ') });
			return 'writing mode';
		}
		const p = r.pick(RESOLVABLE);
		this.resolve(p, !this.resolved.has(p));
		return `resolve ${p}`;
	}

	/** A fresh engine's full computation of the current state. */
	fresh(): Map<RefElement, ReturnType<CascadeEngine['normal']>> {
		const f = new CascadeEngine();
		f.env(this.env);
		for (const s of this.sheets) f.sheet(s.origin, s.css);
		for (const p of this.resolved) f.resolve(p);
		const { id } = f.load(this.root, this.quirks);
		f.full();
		const out = new Map<RefElement, ReturnType<CascadeEngine['normal']>>();
		for (const el of this.elements()) out.set(el, f.normal(f.record(id.get(el)!)));
		return out;
	}
}

function checkStep(m: Model, where: string): void {
	const { e } = m;
	const want = m.fresh();
	const now = m.snapshot();
	const changed = new Set<RefNode>();
	for (const [el, b] of now) if (m.last.get(el) !== b) changed.add(el);
	const build = new Set<RefNode>();
	for (const el of changed) {
		for (let n: RefNode | null = el; n; n = n.parent) build.add(n);
	}
	for (const n of m.connected()) {
		const bits = e.tree.dirty(m.id.get(n)!);
		expect(
			bits & (Dirty.Style | Dirty.ChildStyle),
			`${where}: ${n.kind} ${m.id.get(n)} still dirty`,
		).toBe(0);
		expect((bits & Dirty.Build) !== 0, `${where}: Build on ${n.kind} ${m.id.get(n)}`).toBe(
			build.has(n),
		);
	}
	for (const el of m.elements()) {
		const d = diff(e.normal(e.record(m.id.get(el)!)), want.get(el)!);
		if (d) expect.fail(`${where}: element ${m.id.get(el)}: ${d}`);
	}
	for (const [el, b] of now) m.last.set(el, b);
	m.clearBits();
}

describe('cascade invalidation', () => {
	it(`keeps records equal to a full recompute over ${SEQUENCES} random mutation sequences`, () => {
		for (let seed = 1; seed <= SEQUENCES; seed++) {
			const r = rng(seed * 7919);
			const { root, quirks } = tree(r);
			const m = new Model({ r, root, quirks });
			m.e.full();
			checkStep(m, `seed ${seed} load`);
			const log: string[] = [];
			for (let s = 0; s < STEPS; s++) {
				log.push(m.step());
				const where = `seed ${seed} step ${s} (${log.join(', ')})`;
				const els = m.elements();
				if (els.length && r.chance(0.3)) {
					// On demand: one element (and its ancestors) is current before the update.
					const el = r.pick(els);
					m.e.compute(m.id.get(el)!);
					const want = m.fresh().get(el)!;
					const d = diff(m.e.normal(m.e.record(m.id.get(el)!)), want);
					if (d) expect.fail(`${where}: on demand: ${d}`);
				}
				m.e.update();
				checkStep(m, where);
			}
			// A full recompute in the same engine changes no record.
			const before = m.snapshot();
			m.e.full();
			expect(m.snapshot(), `seed ${seed} full`).toEqual(before);
			m.clearBits();
		}
	});
});
