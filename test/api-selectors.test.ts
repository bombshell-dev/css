// The selector API as @bomb.sh/ui would use it in place of css-select (ui's packages/ui/src/css-select.ts): queries
// with ui's scoping (an element is its own scope, a document scopes to its document element), its focus
// pseudo-classes from element state, and invalid selectors surfacing as a SyntaxError DOMException.
import { describe, expect, it } from 'vitest';
import { SelectorError, State, StoreError, StyleDocument, type Attribute } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** What ui's css-select.ts reduces to: the engine's query, with its error mapped as ui maps css-select's. */
function dom<T>(query: () => T): T {
	try {
		return query();
	} catch (error) {
		if (error instanceof SelectorError) throw new DOMException(error.message, 'SyntaxError');
		throw error;
	}
}

type Spec = [name: string, attrs?: Record<string, string>, ...children: (Spec | string)[]];

/** Builds a tree from nested [name, attrs, ...children] specs under the root; returns ids by `id` attribute. */
function build(d: StyleDocument, spec: Spec): Map<string, number> {
	const ids = new Map<string, number>();
	const make = ([name, attrs = {}, ...children]: Spec, at: number) => {
		const list: Attribute[] = Object.entries(attrs).map(([k, value]) => ({
			name: k,
			namespace: null,
			prefix: null,
			localName: k,
			value,
		}));
		const el = d.tree.createElement(name, HTML, list);
		d.tree.insert(at, el, null);
		if (attrs.id) ids.set(attrs.id, el);
		for (const c of children) {
			if (typeof c === 'string') d.tree.insert(el, d.tree.createText(c), null);
			else make(c, el);
		}
	};
	make(spec, 0);
	return ids;
}

function fixture() {
	const d = new StyleDocument();
	const ids = build(d, [
		'html',
		{ id: 'html' },
		[
			'body',
			{ id: 'body' },
			[
				'form',
				{ id: 'form', class: 'card wide' },
				['label', { id: 'label', for: 'name' }, 'Name'],
				['input', { id: 'name', type: 'TEXT', 'data-role': 'field' }],
				['input', { id: 'ok', type: 'checkbox', lang: 'en-US' }],
				['p', { id: 'empty', class: 'x' }],
				['p', { id: 'full', class: 'x' }, 'text'],
			],
			['section', { id: 'section' }, ['p', { id: 'inner' }]],
		],
	]);
	const id = (name: string) => ids.get(name)!;
	return { d, id };
}

describe('selector API', () => {
	it('queries a document with :scope as its document element', () => {
		const { d, id } = fixture();
		expect(d.querySelectorAll(0, ':scope')).toEqual([id('html')]);
		expect(d.querySelectorAll(0, ':scope > body')).toEqual([id('body')]);
		expect(d.querySelector(0, 'p')).toBe(id('empty'));
		expect(d.querySelectorAll(0, 'p')).toEqual([id('empty'), id('full'), id('inner')]);
		expect(d.querySelector(0, 'video')).toBeNull();
	});

	it('queries an element as its own scope, matching selectors against the whole document', () => {
		const { d, id } = fixture();
		const form = id('form');
		expect(d.querySelectorAll(form, ':scope > p')).toEqual([id('empty'), id('full')]);
		// The root is never a result, but selectors still see its ancestors and itself.
		expect(d.querySelectorAll(form, 'form')).toEqual([]);
		expect(d.querySelectorAll(form, 'body .card p')).toEqual([id('empty'), id('full')]);
		expect(d.querySelector(id('section'), ':scope p')).toBe(id('inner'));
	});

	it('matches and finds the closest element, with :scope as the element', () => {
		const { d, id } = fixture();
		expect(d.matches(id('form'), ':scope')).toBe(true);
		expect(d.matches(id('form'), 'body > :scope.card.wide')).toBe(true);
		expect(d.matches(id('name'), '[type="text" i][data-role]')).toBe(true);
		// HTML's case-insensitive attribute list covers type, not data-*.
		expect(d.matches(id('name'), '[type="text"]')).toBe(true);
		expect(d.matches(id('name'), '[data-role="FIELD"]')).toBe(false);
		expect(d.matches(id('ok'), '[lang|=en]')).toBe(true);
		expect(d.closest(id('label'), '.card')).toBe(id('form'));
		expect(d.closest(id('label'), 'label')).toBe(id('label'));
		expect(d.closest(id('label'), 'section')).toBeNull();
	});

	it('supports the structural and logical pseudo-classes ui relies on', () => {
		const { d, id } = fixture();
		expect(d.querySelectorAll(0, 'p:empty')).toEqual([id('empty'), id('inner')]);
		expect(d.querySelectorAll(0, '.x:not(:empty)')).toEqual([id('full')]);
		expect(d.querySelectorAll(0, ':is(label, section)')).toEqual([id('label'), id('section')]);
		expect(d.querySelectorAll(0, 'form > :first-child')).toEqual([id('label')]);
		expect(d.querySelectorAll(0, ':nth-child(2 of .x)')).toEqual([id('full')]);
		expect(d.querySelectorAll(0, ':has(> p:empty)')).toEqual([id('form'), id('section')]);
	});

	it("matches ui's focus pseudo-classes from the element state the host sets", () => {
		const { d, id } = fixture();
		expect(d.querySelectorAll(0, ':focus')).toEqual([]);
		// ui: focus-visible is focus in a terminal, and focus-within holds on the focused element's ancestors.
		d.tree.setState(id('name'), State.Focus | State.FocusVisible | State.FocusWithin);
		for (const a of [id('form'), id('body'), id('html')]) d.tree.setState(a, State.FocusWithin);
		expect(d.querySelector(0, ':focus')).toBe(id('name'));
		expect(d.matches(id('name'), ':focus-visible')).toBe(true);
		expect(d.querySelectorAll(0, 'form:focus-within, input:focus-within')).toEqual([
			id('form'),
			id('name'),
		]);
		d.tree.setState(id('name'), 0);
		expect(d.querySelector(0, ':focus')).toBeNull();
	});

	it('sees mutations at once, without an update', () => {
		const { d, id } = fixture();
		d.tree.setAttribute(id('inner'), { localName: 'class', value: 'x' });
		expect(d.querySelectorAll(id('section'), '.x')).toEqual([id('inner')]);
		d.tree.remove(id('section'));
		expect(d.querySelectorAll(0, '.x')).toEqual([id('empty'), id('full')]);
	});

	it('skips template contents', () => {
		const d = new StyleDocument();
		const html = d.tree.createElement('html', HTML);
		d.tree.insert(0, html, null);
		const template = d.tree.createElement('template', HTML);
		d.tree.insert(html, template, null);
		const contents = d.tree.templateContents(template);
		d.tree.insert(contents, d.tree.createElement('p', HTML), null);
		expect(d.querySelectorAll(0, 'p')).toEqual([]);
		expect(d.querySelectorAll(contents, 'p')).toHaveLength(1);
	});

	it('throws StoreError for a node id the store never made', () => {
		const { d } = fixture();
		for (const n of [9999, -1]) {
			expect(() => d.matches(n, 'p'), String(n)).toThrow(StoreError);
			expect(() => d.closest(n, 'p'), String(n)).toThrow(StoreError);
			expect(() => d.querySelector(n, 'p'), String(n)).toThrow(StoreError);
			expect(() => d.querySelectorAll(n, 'p'), String(n)).toThrow(StoreError);
		}
	});

	it('throws SelectorError for selectors that do not parse, which ui maps to a SyntaxError', () => {
		const { d, id } = fixture();
		for (const bad of ['', '   ', 'p[', 'p >', '::', ':no-such-class', 'a,,b']) {
			expect(() => d.querySelectorAll(0, bad), bad).toThrow(SelectorError);
			expect(() => dom(() => d.matches(id('form'), bad)), bad).toThrow(
				expect.objectContaining({ name: 'SyntaxError' }),
			);
		}
		const error = (() => {
			try {
				d.closest(id('form'), 'p[');
			} catch (e) {
				return e;
			}
		})();
		expect(error).toBeInstanceOf(SelectorError);
		expect((error as SelectorError).selector).toBe('p[');
	});

	it('folds no case in an XML document (Selectors 4 §6.3)', () => {
		const build1 = (xml: boolean) => {
			const d = new StyleDocument();
			d.tree.setXml(xml);
			const ids = build(d, [
				'html',
				{ id: 'html' },
				['DIV', { id: 'upper', FOO: 'x', type: 'TEXT' }],
			]);
			return { d, upper: ids.get('upper')! };
		};
		const html = build1(false);
		expect(html.d.matches(html.upper, 'div')).toBe(true);
		expect(html.d.matches(html.upper, '[type=text]')).toBe(true);
		const xml = build1(true);
		expect(xml.d.matches(xml.upper, 'div')).toBe(false);
		expect(xml.d.matches(xml.upper, 'DIV')).toBe(true);
		expect(xml.d.matches(xml.upper, '[type=text]')).toBe(false);
		expect(xml.d.matches(xml.upper, '[type=TEXT]')).toBe(true);
		expect(xml.d.matches(xml.upper, '[FOO]')).toBe(true);
	});

	it('counts a host-reported validity failure as :invalid, and :user-invalid once interacted with', () => {
		const { d, id } = fixture();
		const el = id('name');
		expect(d.matches(el, ':valid')).toBe(true);
		expect(d.matches(id('form'), ':valid')).toBe(true);
		d.tree.setState(el, State.ValidityFailed);
		expect(d.matches(el, ':invalid')).toBe(true);
		expect(d.matches(id('form'), ':invalid')).toBe(true);
		expect(d.matches(el, ':user-invalid')).toBe(false);
		d.tree.setState(el, State.ValidityFailed | State.UserInteracted);
		expect(d.matches(el, ':user-invalid')).toBe(true);
		d.tree.setState(el, State.UserInteracted);
		expect(d.matches(el, ':user-valid')).toBe(true);
	});
});
