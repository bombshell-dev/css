// Incremental restyling against a full one: random sequences of tree, attribute, state, sheet and environment
// changes, each followed by update(). Every computed value must equal a new document's built from the same state, and
// update() must report every element whose style changed, with its ancestors.
import { describe, expect, it } from 'vitest';
import { Dirty, loadTree, StyleDocument } from '../src/index.ts';
import type { Environment, StyleSheet } from '../src/index.ts';
import { attribute, small } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const SEQUENCES = 60;
const STEPS = 25;

const SELECTORS = [
	'*',
	'p',
	'div',
	'.a',
	'.b',
	'#x',
	'[title]',
	'[title=b]',
	'.a p',
	'.a > *',
	'.b + *',
	'div ~ p',
	'.a .b',
	':hover',
	':hover p',
	':focus ~ *',
	':first-child',
	':last-child',
	':nth-child(2)',
	':nth-last-of-type(1)',
	':only-child',
	':empty',
	':has(.b)',
	':has(> p)',
	':has(+ .a)',
	':not(.a)',
	':not(:has(p))',
	':is(.a, [title]) > p',
	':where(.b) p',
	'::before',
	'*::before',
	'.a::before',
	':hover > p::after',
];
const DECLARATIONS = [
	'width: 1px',
	'width: 2em',
	'width: inherit',
	'width: 10vw',
	'width: var(--v)',
	'height: 1lh',
	'height: revert-layer',
	'--v: 3px',
	'--v: 4px',
	'--v: var(--w, 5px)',
	'--w: 6px',
	'font-size: 10px',
	'font-size: 150%',
	'line-height: 2',
	'color: red',
	'color: inherit',
	'margin: 1px 2px',
	'margin-inline-start: 3px',
	'all: unset',
	'border: 1px solid',
	"content: 'x'",
	"content: 'y'; width: inherit",
	'content: attr(title)',
	'height: attr(title px, 7px)',
];
const PROPERTIES = ['width', 'height', 'margin-left', 'margin-top', 'border-top-width', '--v'];
const INHERITED = ['color', 'font-size', 'line-height'];

/** A small linear congruential generator, so that a failing sequence can be run again. */
function random(seed: number) {
	let state = seed;
	const below = (n: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor((state / 2 ** 32) * n);
	};
	return {
		below,
		chance: (p: number) => below(1000) < p * 1000,
		pick: <T>(list: readonly T[]): T => list[below(list.length)]!,
	};
}
type Random = ReturnType<typeof random>;

function rule(r: Random): string {
	const important = r.chance(0.2) ? ' !important' : '';
	const text = `${r.pick(SELECTORS)} { ${r.pick(DECLARATIONS)}${important}; ${r.pick(DECLARATIONS)} }`;
	if (r.chance(0.1)) return `@media (min-width: ${r.pick([300, 600])}px) { ${text} }`;
	if (r.chance(0.15)) return `@layer ${r.pick(['l', 'm'])} { ${text} }`;
	return text;
}
const sheet = (r: Random) => Array.from({ length: 1 + r.below(5) }, () => rule(r)).join('\n');

class Model {
	readonly document: StyleDocument;
	environment: Partial<Environment> = { width: 400, height: 300 };
	sheets: { handle: StyleSheet; css: string }[] = [];
	readonly elements: number[] = [];
	readonly r: Random;

	constructor(r: Random) {
		this.r = r;
		this.document = new StyleDocument({ environment: this.environment });
		this.addSheet();
		for (let i = 0; i < 10; i++) this.insert();
	}

	addSheet(): void {
		const css = sheet(this.r);
		this.sheets.push({ handle: this.document.addStyleSheet(css), css });
	}

	insert(): void {
		const { tree } = this.document;
		const attrs = this.r.chance(0.5) ? [this.attribute()] : [];
		const el = tree.createElement(this.r.pick(['div', 'p', 'span']), HTML, attrs);
		const parent = this.elements.length === 0 ? 0 : this.r.pick(this.elements);
		const siblings = Array.from(tree.source.children(parent));
		tree.insert(
			parent,
			el,
			siblings.length > 0 && this.r.chance(0.5) ? this.r.pick(siblings) : null,
		);
		this.elements.push(el);
	}

	attribute() {
		const { r } = this;
		return r.pick([
			() => attribute('class', r.pick(['a', 'b', 'a b', ''])),
			() => attribute('title', r.pick(['a', 'b'])),
			() => attribute('id', r.pick(['x', 'y'])),
			() => attribute('style', r.pick(DECLARATIONS)),
		])();
	}

	step(): string {
		const { r, document } = this;
		const { tree } = document;
		const el = r.pick(this.elements);
		switch (r.below(10)) {
			case 0:
			case 1:
				this.insert();
				return 'insert';
			case 2: {
				const children = tree.source.children(el).length;
				if (el === this.elements[0] || children > 0) return 'nothing';
				tree.remove(el);
				this.elements.splice(this.elements.indexOf(el), 1);
				return 'remove';
			}
			case 3:
			case 4:
			case 5: {
				const a = this.attribute();
				tree.setAttribute(el, a);
				return `set ${a.name}="${a.value}" on ${el}`;
			}
			case 6: {
				const a = tree.source.attributes(el)[0];
				if (a) tree.removeAttribute(el, a);
				return `remove ${a?.localName} from ${el}`;
			}
			case 7: {
				const bits = r.below(32);
				tree.setState(el, bits);
				return `state ${bits} on ${el}`;
			}
			case 8: {
				const i = r.below(this.sheets.length + 1);
				const old = this.sheets[i];
				if (!old) this.addSheet();
				else if (r.chance(0.3) && this.sheets.length > 1) {
					document.removeStyleSheet(old.handle);
					this.sheets.splice(i, 1);
				} else {
					old.css = sheet(r);
					document.replaceStyleSheet(old.handle, old.css);
				}
				return 'sheets';
			}
			default:
				this.environment = { width: r.pick([200, 400, 800]), height: 300 };
				document.setEnvironment(this.environment);
				return `width ${this.environment.width}`;
		}
	}

	read(document: StyleDocument, names: string[]): string[] {
		return document.querySelectorAll(0, '*').map((el) => {
			const styles = [
				document.computedStyle(el),
				document.computedStyle(el, '::before'),
				document.computedStyle(el, '::after'),
			];
			return styles
				.flatMap((style) =>
					['content', ...names].map((name) => `${name}: ${style?.getPropertyValue(name)}`),
				)
				.join('; ');
		});
	}

	fresh(): StyleDocument {
		const document = new StyleDocument({ environment: this.environment });
		for (const { css } of this.sheets) document.addStyleSheet(css);
		const { tree } = this.document;
		loadTree(document.tree, {
			root: 0,
			source: tree.source,
		});
		return document;
	}
}

describe('incremental restyling', () => {
	it(`equals a new document over ${SEQUENCES} random sequences`, () => {
		const names = [...PROPERTIES, ...INHERITED];
		let changes = 0;
		for (let seed = 1; seed <= SEQUENCES; seed++) {
			const m = new Model(random(seed * 7919));
			const { document } = m;
			const { tree } = document;
			const log: string[] = [];
			let before = new Map<number, string>();
			for (let step = 0; step <= STEPS; step++) {
				if (step > 0) log.push(m.step());
				const where = () =>
					`seed ${seed}: ${log.join(', ')}\n${m.sheets.map((s) => s.css).join('\n---\n')}`;
				const reported = new Set(document.update());
				const all = document.querySelectorAll(0, '*');
				const parents = new Map<number, number>();
				for (const parent of [0, ...all])
					for (const child of Array.from(tree.source.children(parent))) parents.set(child, parent);
				const own = m.read(document, PROPERTIES);
				const now = new Map(all.map((el, i) => [el, own[i]!]));
				for (const [el, text] of now) {
					expect(tree.dirty(el) & (Dirty.Style | Dirty.ChildStyle), where()).toBe(0);
					if (before.get(el) === text) continue;
					changes++;
					for (let n = el; n > 0; n = parents.get(n)!)
						expect(reported.has(n), `${n} not reported; ${where()}`).toBe(true);
				}
				expect(m.read(document, names), where()).toEqual(m.read(m.fresh(), names));
				for (const el of reported) tree.clearDirty(el, Dirty.Build);
				before = now;
			}
		}
		// The sequences must restyle often enough to mean something.
		expect(changes).toBeGreaterThan(SEQUENCES * STEPS);
	});
});

describe('update()', () => {
	it('reports a changed element and its ancestors, and nothing for a change that gives the same style', () => {
		const { document, id, setAttribute } = small('.a { width: 1px }');
		const clear = () =>
			document.update().forEach((el) => document.tree.clearDirty(el, Dirty.Build));
		clear();
		setAttribute('p', 'class', 'a');
		expect(document.update()).toEqual([id('body'), id('d'), id('p')]);
		clear();
		setAttribute('p', 'class', 'a b');
		expect(document.update()).toEqual([]);
	});

	it('reaches siblings through a selector, and children through inheritance and var()', () => {
		const { document, text, setAttribute } = small(`
			#d { width: 1px; --v: 1px }
			p { width: inherit; height: var(--v); font-size: 50% }
			.a + span { width: 2px }
		`);
		document.update();
		setAttribute('d', 'style', 'width: 9px; --v: 2px; font-size: 40px');
		setAttribute('p', 'class', 'a');
		document.update();
		expect(text('p', 'width')).toBe('9px');
		expect(text('p', 'height')).toBe('2px');
		expect(text('p', 'font-size')).toBe('20px');
		expect(text('s', 'width')).toBe('2px');
	});
});
