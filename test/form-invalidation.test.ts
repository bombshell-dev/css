// Incremental restyling of form controls against a full one: random changes to a form's tree, text, values, attributes
// and state, under selectors that read other elements and controls' values. After each, every element must have the
// style a new document gives it.
import { describe, expect, it } from 'vitest';
import { loadTree, State, StyleDocument } from '../src/index.ts';
import type { Attribute } from '../src/index.ts';
import { attribute, page } from './page.ts';
import type { Page, Spec } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const SEQUENCES = 240;
const STEPS = 25;

const NAMES = [
	'form',
	'fieldset',
	'legend',
	'input',
	'input',
	'textarea',
	'select',
	'optgroup',
	'option',
	'option',
	'button',
	'div',
	'b',
];
const PSEUDOS = [
	'enabled',
	'disabled',
	'read-only',
	'read-write',
	'default',
	'indeterminate',
	'required',
	'optional',
	'checked',
	'placeholder-shown',
	'blank',
	'valid',
	'invalid',
	'in-range',
	'out-of-range',
	'user-valid',
	'user-invalid',
];
/** Where an element matters to another one's pseudo-classes. */
const PARENTS: Record<string, string[]> = {
	legend: ['fieldset'],
	option: ['select', 'optgroup'],
	optgroup: ['select'],
	input: ['form', 'fieldset', 'legend'],
	button: ['form', 'fieldset', 'legend'],
	textarea: ['form', 'fieldset', 'legend'],
};
/** An attribute that makes an element matter to others, most of the time. */
const USUAL: Record<string, string> = {
	input: 'required',
	textarea: 'required',
	select: 'required',
	fieldset: 'disabled',
};
const PROPERTIES = ['width', 'height', 'margin-left'];

function random(seed: number) {
	let state = seed;
	const below = (n: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor((state / 2 ** 32) * n);
	};
	return { below, pick: <T>(list: readonly T[]): T => list[below(list.length)]! };
}

type Change = (p: Page) => void;
const remove =
	(id: string): Change =>
	(p) =>
		p.document.tree.remove(p.id(id));
const append =
	(id: string, name: string): Change =>
	(p) => {
		const { tree } = p.document;
		tree.insert(
			p.id(id),
			tree.createElement(name, HTML, []),
			tree.source.children(p.id(id))[0] ?? null,
		);
	};
const setText =
	(id: string, data: string): Change =>
	(p) => {
		const { tree } = p.document;
		tree.setData(tree.source.children(p.id(id))[0]!, data);
	};
const setValue =
	(id: string, value: string): Change =>
	(p) =>
		p.document.tree.setValue(p.id(id), value);
const set =
	(id: string, { name, value }: Attribute): Change =>
	(p) =>
		p.setAttribute(id, name, value);
const unset =
	(id: string, name: string): Change =>
	(p) =>
		p.document.tree.removeAttribute(p.id(id), attribute(name, ''));

// A change to one element, and whether #t matches the selector before and after it.
const CASES: [
	name: string,
	selector: string,
	tree: Spec,
	change: Change,
	before: boolean,
	after: boolean,
][] = [
	[
		'the only invalid control goes',
		':valid',
		['form', { id: 't' }, ['div', {}, ['input', { id: 'a', required: '' }]]],
		remove('a'),
		false,
		true,
	],
	[
		'a subtree with an invalid control goes',
		':valid',
		['form', { id: 't' }, ['div', { id: 'a' }, ['input', { required: '' }]]],
		remove('a'),
		false,
		true,
	],
	[
		'the first submit button goes',
		':default',
		['form', {}, ['div', {}, ['button', { id: 'a' }]], ['div', {}, ['button', { id: 't' }]]],
		remove('a'),
		false,
		true,
	],
	[
		'a submit button comes before',
		':default',
		['form', {}, ['div', { id: 'a' }], ['div', {}, ['button', { id: 't' }]]],
		append('a', 'button'),
		true,
		false,
	],
	[
		'the first legend goes',
		':disabled',
		[
			'fieldset',
			{ disabled: '' },
			['legend', { id: 'a' }],
			['legend', {}, ['div', {}, ['input', { id: 't' }]]],
		],
		remove('a'),
		true,
		false,
	],
	[
		'a legend comes before',
		':disabled',
		['fieldset', { id: 'a', disabled: '' }, ['legend', {}, ['div', {}, ['input', { id: 't' }]]]],
		append('a', 'legend'),
		false,
		true,
	],
	[
		'the selected option goes',
		':checked',
		[
			'select',
			{},
			['optgroup', {}, ['option', { id: 'a' }]],
			['optgroup', {}, ['option', { id: 't' }]],
		],
		remove('a'),
		false,
		true,
	],
	[
		"a textarea's text changes",
		'form:valid',
		['form', { id: 't' }, ['div', {}, ['textarea', { id: 'a', required: '' }, 'x']]],
		setText('a', ''),
		true,
		false,
	],
	[
		'a value is set',
		'form:valid',
		['form', { id: 't' }, ['div', {}, ['input', { id: 'a', required: '' }]]],
		setValue('a', 'x'),
		false,
		true,
	],
	[
		'the selected option is disabled',
		':checked',
		['select', { disabled: '' }, ['option', { id: 'a' }], ['option', { id: 't' }]],
		set('a', attribute('disabled', '')),
		false,
		true,
	],
	[
		'an option before it is enabled',
		':checked',
		['select', { disabled: '' }, ['option', { id: 'a', disabled: '' }], ['option', { id: 't' }]],
		unset('a', 'disabled'),
		true,
		false,
	],
	[
		"the selected option's group is disabled",
		':checked',
		['select', {}, ['optgroup', { id: 'a' }, ['option', {}]], ['option', { id: 't' }]],
		set('a', attribute('disabled', '')),
		false,
		true,
	],
	[
		'its select takes multiple',
		':checked',
		['select', { id: 'a' }, ['option', { id: 't' }]],
		set('a', attribute('multiple', '')),
		true,
		false,
	],
	[
		'its select grows to a list',
		':checked',
		['select', { id: 'a' }, ['option', { id: 't' }]],
		set('a', attribute('size', '4')),
		true,
		false,
	],
	[
		"a form's select grows to a list",
		':valid',
		['form', { id: 't' }, ['select', { id: 'a', required: '' }, ['option', {}]]],
		set('a', attribute('size', '4')),
		true,
		false,
	],
];

describe('incremental restyling of forms', () => {
	it.each(CASES)('restyles another element when %s', (_, selector, tree, change, before, after) => {
		const p = page(['main', {}, tree], { css: `${selector} { width: 7px }` });
		p.document.update();
		expect(p.text('t', 'width')).toBe(before ? '7px' : 'auto');
		change(p);
		p.document.update();
		expect(p.text('t', 'width')).toBe(after ? '7px' : 'auto');
	});

	it('restyles what follows an element that text empties, whatever else the sheet reads', () => {
		const css = ':empty + b { width: 7px } :valid { height: 1px }';
		const p = page(['main', {}, ['i', { id: 'a' }, 'x'], ['b', { id: 't' }]], { css });
		p.document.update();
		setText('a', '')(p);
		p.document.update();
		expect(p.text('t', 'width')).toBe('7px');
		setText('a', 'x')(p);
		p.document.update();
		expect(p.text('t', 'width')).toBe('auto');
	});

	it.each<[string, Change]>([
		['text', setText('a', 'y')],
		['an element', append('b', 'span')],
	])('costs the same in any size of document when %s outside controls changes', (_, change) => {
		// Restyling everything is SIZE times the work.
		const SIZE = 16;
		const time = (n: number) => {
			const rows = Array.from({ length: n }, (): Spec => ['p', {}, ['input', { disabled: '' }]]);
			const p = page(['main', {}, ['p', { id: 'a' }, 'x'], ['p', { id: 'b' }], ...rows], {
				css: ':disabled, :checked, :placeholder-shown, :valid { width: 7px }',
			});
			p.document.update();
			let best = Infinity;
			for (let run = 0; run < 5; run++) {
				const start = performance.now();
				for (let i = 0; i < 10; i++) {
					change(p);
					p.document.update();
				}
				best = Math.min(best, performance.now() - start);
			}
			return best;
		};
		// Below a millisecond the clock and the scheduler decide the ratio.
		expect(time(250 * SIZE) / Math.max(time(250), 1)).toBeLessThan(SIZE / 3);
	});

	it(`equals a new document over ${SEQUENCES} random sequences`, () => {
		let changes = 0;
		for (let seed = 1; seed <= SEQUENCES; seed++) {
			const { below, pick } = random(seed * 6007);
			// Few selectors in each sheet: one that reads anything hides what another misses.
			const css = PROPERTIES.slice(0, 1 + below(2))
				.map((property, i) => {
					const pseudo = `:${pick(PSEUDOS)}`;
					return `${pick([pseudo, pseudo, `${pseudo} + *`, `${pseudo} ~ *`, `${pseudo} *`, `:not(${pseudo})`])} { ${property}: ${i + 1}px }`;
				})
				.join('\n');
			const document = new StyleDocument();
			document.addStyleSheet(css);
			const { tree } = document;
			const elements: number[] = [];
			const texts: number[] = [];
			const values = new Map<number, string | null>();
			const inside = (el: number, root: number): boolean =>
				el === root || Array.from(tree.source.children(root)).some((c) => inside(el, c));
			const named = (e: number, names: string[]) => names.includes(tree.source.name(e));
			const place = (node: number) => {
				const parents = elements.filter((e) => !inside(e, node));
				// Mostly where another element reads it.
				const wants = texts.includes(node)
					? ['textarea', 'option']
					: (PARENTS[tree.source.name(node)] ?? []);
				const reads = parents.filter((e) => named(e, wants));
				const parent =
					parents.length === 0 ? 0 : pick(reads.length > 0 && below(3) ? reads : parents);
				const siblings = Array.from(tree.source.children(parent)).filter((c) => c !== node);
				tree.insert(
					parent,
					node,
					parent !== 0 && siblings.length > 0 && below(2) ? pick(siblings) : null,
				);
			};
			const change = () =>
				pick([
					attribute('disabled', ''),
					attribute('required', ''),
					attribute('readonly', ''),
					attribute('checked', ''),
					attribute('selected', ''),
					attribute('placeholder', 'p'),
					attribute('name', pick(['m', 'n'])),
					attribute('value', pick(['', '1', '50'])),
					attribute('type', pick(['text', 'radio', 'checkbox', 'number', 'submit', 'email'])),
					attribute('max', '9'),
					attribute('contenteditable', ''),
					attribute('multiple', ''),
					attribute('size', '4'),
				]);
			const add = () => {
				if (elements.length > 0 && below(3) === 0) {
					const text = tree.createText(pick(['', '1', 'x']));
					texts.push(text);
					place(text);
					return;
				}
				const el = tree.createElement(elements.length === 0 ? 'form' : pick(NAMES), HTML, []);
				const usual = USUAL[tree.source.name(el)];
				if (usual !== undefined && below(3)) tree.setAttribute(el, attribute(usual, ''));
				else if (below(2)) tree.setAttribute(el, change());
				place(el);
				elements.push(el);
			};
			for (let i = 4 + below(8); i > 0; i--) add();
			const read = (d: StyleDocument) =>
				d
					.querySelectorAll(0, '*')
					.map((el) => PROPERTIES.map((p) => d.computedStyle(el).getPropertyValue(p)).join(' '));
			const log: string[] = [];
			let before = '';
			for (let step = 0; step < STEPS; step++) {
				const el = pick(elements);
				const kind = below(10);
				if (kind === 0) add();
				else if (kind === 8) {
					// It stays among the others, so it may come back.
					tree.remove(pick([...elements.slice(1), ...texts]));
				} else if (kind === 9 && texts.length > 0) tree.setData(pick(texts), pick(['', '1', 'x']));
				else if (kind <= 2) place(pick([...elements.slice(1), ...texts]));
				else if (kind === 3 && texts.length > 0)
					tree.setData(pick(texts), pick(['', '1', '50', 'x']));
				else if (kind === 4) {
					values.set(el, pick(['', '1', '50', null]));
					tree.setValue(el, values.get(el)!);
				} else if (kind === 5)
					tree.setState(
						el,
						pick([
							0,
							State.CheckedSet,
							State.CheckedSet | State.Checked,
							State.Indeterminate,
							State.UserInteracted,
						]),
					);
				else if (kind === 6) {
					const a = tree.source.attributes(el)[0];
					if (a) tree.removeAttribute(el, a);
				} else tree.setAttribute(el, change());
				log.push(`${kind} on ${el}`);
				document.update();
				const fresh = new StyleDocument();
				fresh.addStyleSheet(css);
				loadTree(fresh.tree, { root: 0, source: tree.source }).forEach((node, id) => {
					const value = values.get(node!);
					if (value != null) fresh.tree.setValue(id, value);
				});
				const now = read(document);
				expect(now, `seed ${seed}: ${log.join(', ')}\n${css}`).toEqual(read(fresh));
				if (before !== now.join()) changes++;
				before = now.join();
			}
		}
		expect(changes).toBeGreaterThan(SEQUENCES * 3);
	});
});
