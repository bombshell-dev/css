/* oxlint-disable bombshell-dev/max-params -- the oracle keeps plain (selector, element, context) signatures. */
import { describe, expect, it } from 'vitest';
import { refClosest, refMatches, refQueryAll } from './reference-match.ts';
import type { RefAttr, RefContext, RefElement, RefNode, RefParent } from './reference-match.ts';
import type { Combinator, Complex, Compound, List, Ns, Simple } from './selectors.ts';

// ---- Selector builders ----

const simples = {
	type: (exact: string, ns: Ns = 'default'): Simple => ({
		kind: 'type',
		name: exact.replace(/[A-Z]/g, (c) => c.toLowerCase()),
		exact,
		ns,
	}),
	universal: (ns: Ns = 'default'): Simple => ({ kind: 'universal', ns }),
	cls: (name: string): Simple => ({ kind: 'class', name }),
	id: (name: string): Simple => ({ kind: 'id', name }),
	attr: (
		name: string,
		op = '',
		value: string | null = null,
		modifier: '' | 'i' | 's' = '',
		ns: Ns = 'default',
	): Simple => ({
		kind: 'attr',
		name: name.toLowerCase(),
		exact: name,
		ns,
		op,
		value,
		modifier,
	}),
	pseudo: (id: number): Simple => ({ kind: 'pseudo', name: `p${id}`, id, arg: null }),
	pseudoElement: (): Simple => ({ kind: 'pseudo-element', name: 'before', id: 0, arg: null }),
	nth: (
		name: 'nth-child' | 'nth-last-child' | 'nth-of-type' | 'nth-last-of-type',
		a: number,
		b: number,
		of: List | null = null,
	): Simple => ({
		kind: 'nth',
		name,
		a,
		b,
		of,
	}),
	fn: (kind: 'is' | 'where' | 'not' | 'has', list: List): Simple => ({ kind, list }),
	nest: (): Simple => ({ kind: 'nest', implied: false, parent: 0 }),
};
const { type, cls, id, attr, pseudo, nth, fn } = simples;

const compound = (combinator: Combinator, ...s: Simple[]): Compound => ({
	combinator,
	pseudoElement: false,
	simples: s,
});
const complex = (...compounds: Compound[]): Complex => ({ index: 0, compounds });
const list = (...selectors: Complex[]): List => ({ index: 0, mode: 0, selectors });
/** A list of one complex selector made of single-simple compounds, as [combinator, simple] pairs. */
const one = (...parts: [Combinator, ...Simple[]][]): List =>
	list(complex(...parts.map(([c, ...s]) => compound(c, ...s))));
const just = (...s: Simple[]): List => one(['', ...s]);

const ROOT = 54;
const EMPTY = 55;
const FIRST_CHILD = 56;
const ONLY_OF_TYPE = 61;
const SCOPE = 19;
const HOVER = 8;
const ANY_LINK = 13;
const VISITED = 15;
const CHECKED = 43;

// ---- Tree builders ----

function h(
	name: string,
	attrs: Record<string, string> = {},
	...children: (RefNode | string)[]
): RefElement {
	const el: RefElement = {
		kind: 'element',
		ns: 'html',
		name,
		attrs: Object.entries(attrs).map(([n, value]): RefAttr => ({ ns: 'none', name: n, value })),
		state: 0,
		parent: null,
		children: [],
	};
	adopt(el, children);
	return el;
}

function adopt(parent: RefParent | RefElement, children: (RefNode | string)[]) {
	for (const c of children) {
		const node: RefNode = typeof c === 'string' ? { kind: 'text', data: c, parent } : c;
		node.parent = parent;
		parent.children.push(node);
	}
}

function doc(...children: RefNode[]): RefParent {
	const d: RefParent = { kind: 'document', parent: null, children: [] };
	adopt(d, children);
	return d;
}

const comment = (): RefNode => ({ kind: 'other', parent: null });
const ctx = (extra: Partial<RefContext> = {}): RefContext => ({
	quirks: false,
	scope: null,
	...extra,
});
const names = (els: RefElement[]) =>
	els.map((e) => e.attrs.find((a) => a.name === 'id')?.value ?? e.name);

// <html><body><div id=a class="x Y"><p id=p1></p><span id=s1></span><p id=p2 class=x></p></div><ul id=u><li id=l1><li id=l2><li id=l3></ul></body></html>
function sample() {
	const html = h(
		'html',
		{},
		h(
			'body',
			{},
			h(
				'div',
				{ id: 'a', class: 'x Y' },
				h('p', { id: 'p1' }),
				h('span', { id: 's1' }),
				h('p', { id: 'p2', class: 'x' }),
			),
			h('ul', { id: 'u' }, h('li', { id: 'l1' }), h('li', { id: 'l2' }), h('li', { id: 'l3' })),
		),
	);
	const d = doc(html);
	return { d, html };
}

const all = (l: List, c = ctx()) => names(refQueryAll(l, sample().d, c));

describe('simple selectors', () => {
	it('matches types, including the universal selector', () => {
		expect(all(just(type('li')))).toEqual(['l1', 'l2', 'l3']);
		expect(all(just(type('LI')))).toEqual(['l1', 'l2', 'l3']);
		expect(all(just(simples.universal())).length).toBe(10);
		expect(all(just(type('li', 'none')))).toEqual([]);
		expect(all(just(simples.universal('none')))).toEqual([]);
	});

	it('compares foreign element names exactly', () => {
		const svg = h('svg');
		svg.ns = 'svg';
		const foreign = h('foreignObject');
		foreign.ns = 'svg';
		adopt(svg, [foreign]);
		expect(refMatches(just(type('foreignObject')), foreign, ctx())).toBe(true);
		expect(refMatches(just(type('foreignobject')), foreign, ctx())).toBe(false);
		expect(refMatches(just(type('foreignObject')), svg, ctx())).toBe(false);
	});

	it('matches classes case-sensitively, except in quirks mode', () => {
		expect(all(just(cls('x')))).toEqual(['a', 'p2']);
		expect(all(just(cls('y')))).toEqual([]);
		expect(all(just(cls('y')), ctx({ quirks: true }))).toEqual(['a']);
		expect(all(just(cls('Y')))).toEqual(['a']);
	});

	it('splits class on ASCII whitespace only', () => {
		const el = h('div', { class: '\tfoo\nbar baz\f' });
		expect(refMatches(just(cls('bar')), el, ctx())).toBe(false);
		expect(refMatches(just(cls('foo')), el, ctx())).toBe(true);
		expect(refMatches(just(cls('bar baz')), el, ctx())).toBe(true);
	});

	it('matches ids, and uses the first of duplicate attributes', () => {
		expect(all(just(id('p2')))).toEqual(['p2']);
		expect(all(just(id('P2')))).toEqual([]);
		expect(all(just(id('P2')), ctx({ quirks: true }))).toEqual(['p2']);
		const el = h('div');
		el.attrs.push(
			{ ns: 'none', name: 'id', value: 'one' },
			{ ns: 'none', name: 'id', value: 'two' },
		);
		expect(refMatches(just(id('one')), el, ctx())).toBe(true);
		expect(refMatches(just(id('two')), el, ctx())).toBe(false);
	});
});

describe('attribute selectors', () => {
	const a = (attrs: Record<string, string>) => h('div', attrs);
	const test = (s: Simple, el: RefElement) => refMatches(just(s), el, ctx());

	it('tests presence', () => {
		expect(test(attr('data-x'), a({ 'data-x': '' }))).toBe(true);
		expect(test(attr('data-x'), a({}))).toBe(false);
		// The selector's name is lowercased and compared exactly (HTML §4.16.1).
		expect(test(attr('DATA-X'), a({ 'data-x': '1' }))).toBe(true);
		expect(test(attr('DATA-X'), a({ 'Data-X': '1' }))).toBe(false);
	});

	it('only sees namespaced attributes through the any namespace', () => {
		const el = a({});
		el.attrs.push({ ns: 'xlink', name: 'href', value: 'u' });
		expect(test(attr('href'), el)).toBe(false);
		expect(test(attr('href', '', null, '', 'none'), el)).toBe(false);
		expect(test(attr('href', '', null, '', 'any'), el)).toBe(true);
	});

	it('implements each operator', () => {
		const el = a({ 'data-v': 'ab-cd ef' });
		expect(test(attr('data-v', '=', 'ab-cd ef'), el)).toBe(true);
		expect(test(attr('data-v', '~=', 'ef'), el)).toBe(true);
		expect(test(attr('data-v', '~=', 'ab'), el)).toBe(false);
		expect(test(attr('data-v', '~=', ''), a({ 'data-v': '' }))).toBe(false);
		expect(test(attr('data-v', '~=', 'a b'), a({ 'data-v': 'a b' }))).toBe(false);
		expect(test(attr('data-v', '|=', 'ab'), el)).toBe(true);
		expect(test(attr('data-v', '|=', 'ab-cd ef'), el)).toBe(true);
		expect(test(attr('data-v', '|=', 'a'), el)).toBe(false);
		expect(test(attr('data-v', '^=', 'ab'), el)).toBe(true);
		expect(test(attr('data-v', '$=', 'ef'), el)).toBe(true);
		expect(test(attr('data-v', '*=', 'd e'), el)).toBe(true);
		for (const op of ['^=', '$=', '*=']) expect(test(attr('data-v', op, ''), el)).toBe(false);
	});

	it('decides value case from the modifier and HTML attribute list', () => {
		const el = a({ type: 'TEXT', 'data-v': 'ABC' });
		expect(test(attr('type', '=', 'text'), el)).toBe(true);
		expect(test(attr('type', '=', 'text', 's'), el)).toBe(false);
		expect(test(attr('data-v', '=', 'abc'), el)).toBe(false);
		expect(test(attr('data-v', '=', 'abc', 'i'), el)).toBe(true);
		const svg = h('a', { type: 'TEXT' });
		svg.ns = 'svg';
		expect(test(attr('type', '=', 'text'), svg)).toBe(false);
	});
});

describe('combinators', () => {
	it('descendant and child', () => {
		expect(all(one(['', type('body')], [' ', type('li')]))).toEqual(['l1', 'l2', 'l3']);
		expect(all(one(['', type('body')], ['>', type('li')]))).toEqual([]);
		expect(all(one(['', type('ul')], ['>', type('li')]))).toEqual(['l1', 'l2', 'l3']);
	});

	it('adjacent and general sibling skip text and comments', () => {
		const p = h('p');
		const q = h('p');
		h('div', {}, p, 'text', comment(), q);
		expect(refMatches(one(['', type('p')], ['+', type('p')]), q, ctx())).toBe(true);
		expect(refMatches(one(['', type('p')], ['+', type('p')]), p, ctx())).toBe(false);
		expect(refMatches(one(['', type('p')], ['~', type('p')]), q, ctx())).toBe(true);
	});

	it('child from a top-level element finds nothing', () => {
		const html = h('html');
		doc(html);
		expect(refMatches(one(['', simples.universal()], ['>', type('html')]), html, ctx())).toBe(
			false,
		);
	});
});

describe('logical pseudo-classes', () => {
	it(':is, :where and :not', () => {
		expect(
			all(
				just(fn('is', list(complex(compound('', type('span'))), complex(compound('', id('l2')))))),
			),
		).toEqual(['s1', 'l2']);
		expect(all(just(type('li'), fn('where', just(id('l1')))))).toEqual(['l1']);
		expect(all(just(type('li'), fn('not', just(id('l1')))))).toEqual(['l2', 'l3']);
		expect(all(just(fn('is', list())))).toEqual([]);
		expect(all(just(type('li'), fn('not', list())))).toEqual(['l1', 'l2', 'l3']);
	});

	it(':has with each relative combinator', () => {
		expect(all(just(type('div'), fn('has', one([' ', cls('x')]))))).toEqual(['a']);
		expect(all(just(type('ul'), fn('has', one(['>', id('l3')]))))).toEqual(['u']);
		expect(all(just(type('body'), fn('has', one(['>', id('l3')]))))).toEqual([]);
		expect(all(just(type('p'), fn('has', one(['+', type('span')]))))).toEqual(['p1']);
		expect(all(just(type('p'), fn('has', one(['~', cls('x')]))))).toEqual(['p1']);
		expect(all(just(type('li'), fn('has', one(['~', id('l3')]))))).toEqual(['l1', 'l2']);
		expect(all(just(fn('has', one([' ', id('l2')]))))).toEqual(['html', 'body', 'u']);
	});

	it(':has chains relative compounds', () => {
		const rel = one(['>', type('ul')], [' ', type('li')]);
		expect(all(just(type('body'), fn('has', rel)))).toEqual(['body']);
		expect(all(just(type('html'), fn('has', rel)))).toEqual([]);
	});
});

describe('structural pseudo-classes', () => {
	it('nth-child', () => {
		expect(all(just(nth('nth-child', 2, 1)))).toEqual([
			'html',
			'body',
			'a',
			'p1',
			'p2',
			'l1',
			'l3',
		]);
		expect(all(just(nth('nth-child', 0, 2)))).toEqual(['s1', 'u', 'l2']);
		expect(all(just(nth('nth-child', -1, 2)))).toEqual([
			'html',
			'body',
			'a',
			'p1',
			's1',
			'u',
			'l1',
			'l2',
		]);
		expect(all(just(nth('nth-last-child', 0, 1)))).toEqual(['html', 'body', 'p2', 'u', 'l3']);
	});

	it('nth-of-type', () => {
		expect(all(just(nth('nth-of-type', 0, 2)))).toEqual(['p2', 'l2']);
		expect(all(just(nth('nth-last-of-type', 0, 1)))).toEqual([
			'html',
			'body',
			'a',
			's1',
			'p2',
			'u',
			'l3',
		]);
	});

	it('nth-child of S counts only matching siblings', () => {
		expect(all(just(nth('nth-child', 0, 2, just(type('p')))))).toEqual(['p2']);
		expect(all(just(nth('nth-child', 0, 1, just(type('p')))))).toEqual(['p1']);
		expect(all(just(type('span'), nth('nth-child', 0, 1, just(type('p')))))).toEqual([]);
	});

	it('first/last/only', () => {
		expect(all(just(type('li'), pseudo(FIRST_CHILD)))).toEqual(['l1']);
		expect(all(just(type('span'), pseudo(ONLY_OF_TYPE)))).toEqual(['s1']);
		expect(all(just(type('p'), pseudo(ONLY_OF_TYPE)))).toEqual([]);
	});

	it('treats a parentless element as the only child', () => {
		const el = h('div');
		expect(refMatches(just(pseudo(FIRST_CHILD)), el, ctx())).toBe(true);
		expect(refMatches(just(pseudo(ONLY_OF_TYPE)), el, ctx())).toBe(true);
		expect(refMatches(just(nth('nth-child', 0, 1)), el, ctx())).toBe(true);
		expect(refMatches(just(nth('nth-last-child', 0, 2)), el, ctx())).toBe(false);
	});

	it(':root only matches a child of a document', () => {
		const { d, html } = sample();
		expect(refQueryAll(just(pseudo(ROOT)), d, ctx())).toEqual([html]);
		const frag: RefParent = { kind: 'fragment', parent: null, children: [] };
		const lone = h('div');
		adopt(frag, [lone]);
		expect(refMatches(just(pseudo(ROOT)), lone, ctx())).toBe(false);
	});

	it(':empty ignores comments but not text', () => {
		const test = (...children: (RefNode | string)[]) =>
			refMatches(just(pseudo(EMPTY)), h('div', {}, ...children), ctx());
		expect(test()).toBe(true);
		expect(test(comment())).toBe(true);
		expect(test('')).toBe(true);
		expect(test(' ')).toBe(false);
		expect(test(h('b'))).toBe(false);
	});
});

describe('state and form pseudo-classes', () => {
	it('reads the state bits', () => {
		const el = h('div');
		el.state = 1;
		expect(refMatches(just(pseudo(HOVER)), el, ctx())).toBe(true);
		expect(refMatches(just(pseudo(9)), el, ctx())).toBe(false);
		el.state = 1 | 16;
		expect(refMatches(just(pseudo(12)), el, ctx())).toBe(true);
	});

	it(':any-link needs an href on an a or area', () => {
		expect(refMatches(just(pseudo(ANY_LINK)), h('a', { href: '' }), ctx())).toBe(true);
		expect(refMatches(just(pseudo(14)), h('area', { HREF: 'x' }), ctx())).toBe(true);
		expect(refMatches(just(pseudo(ANY_LINK)), h('a'), ctx())).toBe(false);
		expect(refMatches(just(pseudo(ANY_LINK)), h('div', { href: 'x' }), ctx())).toBe(false);
		expect(refMatches(just(pseudo(VISITED)), h('a', { href: 'x' }), ctx())).toBe(false);
	});

	it(':any-link matches an SVG a with href or xlink:href', () => {
		const svgA = (attrs: RefAttr[]): RefElement => ({ ...h('a'), ns: 'svg', attrs });
		expect(
			refMatches(just(pseudo(ANY_LINK)), svgA([{ ns: 'none', name: 'href', value: '' }]), ctx()),
		).toBe(true);
		expect(
			refMatches(just(pseudo(ANY_LINK)), svgA([{ ns: 'xlink', name: 'href', value: 'u' }]), ctx()),
		).toBe(true);
		expect(refMatches(just(pseudo(ANY_LINK)), svgA([]), ctx())).toBe(false);
	});

	it(':checked', () => {
		const checked = (name: string, attrs: Record<string, string>) =>
			refMatches(just(pseudo(CHECKED)), h(name, attrs), ctx());
		expect(checked('input', { type: 'CheckBox', checked: '' })).toBe(true);
		expect(checked('input', { type: 'radio', checked: '' })).toBe(true);
		expect(checked('input', { type: 'text', checked: '' })).toBe(false);
		expect(checked('input', { type: 'checkbox' })).toBe(false);
		expect(checked('option', { selected: '' })).toBe(true);
		expect(checked('option', { checked: '' })).toBe(false);
	});

	it('leaves unsupported pseudo-classes matching nothing', () => {
		expect(all(just(pseudo(999)))).toEqual([]);
	});
});

describe('scope, nesting and pseudo-elements', () => {
	it(':scope is the scope element, or :root without one', () => {
		const { d, html } = sample();
		const div = refQueryAll(just(id('a')), d, ctx())[0]!;
		expect(refQueryAll(just(pseudo(SCOPE)), d, ctx({ scope: div }))).toEqual([div]);
		expect(refQueryAll(just(pseudo(SCOPE)), d, ctx())).toEqual([html]);
	});

	it('& is :scope without a nest list, :is(nest) with one', () => {
		const { d } = sample();
		const div = refQueryAll(just(id('a')), d, ctx())[0]!;
		expect(refQueryAll(just(simples.nest()), d, ctx({ scope: div }))).toEqual([div]);
		expect(refQueryAll(just(simples.nest()), d, ctx({ scope: div, nest: null }))).toEqual([div]);
		const nest = just(type('li'));
		expect(
			names(refQueryAll(one(['', simples.nest()], ['+', type('li')]), d, ctx({ nest }))),
		).toEqual(['l2', 'l3']);
		const pe = list(
			complex({ combinator: '', pseudoElement: true, simples: [type('li')] }),
			complex(compound('', id('p1'))),
		);
		expect(names(refQueryAll(just(simples.nest()), d, ctx({ nest: pe })))).toEqual(['p1']);
	});

	it('a pseudo-element makes the complex selector match nothing', () => {
		const withPe = complex({ combinator: '', pseudoElement: true, simples: [type('li')] });
		expect(all(list(withPe))).toEqual([]);
		expect(all(list(complex(compound('', type('li'), simples.pseudoElement()))))).toEqual([]);
		expect(all(list(withPe, complex(compound('', id('l1')))))).toEqual(['l1']);
		expect(all(just(type('li'), fn('not', list(withPe))))).toEqual(['l1', 'l2', 'l3']);
	});
});

describe('queries', () => {
	it('refQueryAll excludes the root and runs in document order', () => {
		const { d, html } = sample();
		expect(names(refQueryAll(just(simples.universal()), html, ctx())).slice(0, 3)).toEqual([
			'body',
			'a',
			'p1',
		]);
		expect(refQueryAll(just(type('html')), html, ctx())).toEqual([]);
		expect(refQueryAll(just(type('html')), d, ctx())).toEqual([html]);
	});

	it('refClosest returns the element itself first, then ancestors', () => {
		const { d } = sample();
		const p2 = refQueryAll(just(id('p2')), d, ctx())[0]!;
		expect(refClosest(just(cls('x')), p2, ctx())).toBe(p2);
		expect(names([refClosest(just(type('div')), p2, ctx())!])).toEqual(['a']);
		expect(refClosest(just(type('table')), p2, ctx())).toBeNull();
	});
});
