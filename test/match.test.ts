import { describe, expect, it } from 'vitest';
import type { RefElement, RefNode } from './reference-match.ts';
import {
	comment,
	compile,
	doc,
	el,
	frag,
	load,
	MatchTestError,
	matchProbe,
	out,
	text,
} from './match.ts';

/** A probe with tree loaded; q lists the `id`s querySelectorAll finds under a node, m tests one element. */
function setup(tree: RefNode, quirks = false) {
	const x = matchProbe();
	const { id, node } = load(x, tree, quirks);
	const name = (i: number) => {
		const n = node[i] as RefElement;
		return n.attrs.find((a) => a.name === 'id')?.value ?? n.name;
	};
	const byName = (s: string) => {
		for (const [n, i] of id)
			if (n.kind === 'element' && n.attrs.some((a) => a.name === 'id' && a.value === s)) return i;
		throw new MatchTestError(`no element #${s}`);
	};
	const list = (sel: string) => {
		const l = compile(x, sel);
		if (l < 0) throw new MatchTestError(`invalid selector ${sel}`);
		return l;
	};
	return {
		x,
		q: (sel: string, root = 0) => out(x, x.probeQueryAll(list(sel), root)).map(name),
		m: (sel: string, at: string, scope = -1) => x.probeMatches(list(sel), byName(at), scope) === 1,
		closest: (sel: string, at: string) => {
			const r = x.probeClosest(list(sel), byName(at), -1);
			return r < 0 ? null : name(r);
		},
		at: byName,
	};
}

const page = () =>
	doc(
		comment(),
		el(
			'html',
			{ id: 'html' },
			el(
				'body',
				{ id: 'body', class: 'Main  page' },
				el(
					'div',
					{ id: 'a', class: 'x y', lang: 'en-US', 'data-v': 'hello world' },
					el('p', { id: 'a1' }),
					text('t'),
					el('p', { id: 'a2', class: 'y' }),
				),
				comment(),
				el('div', { id: 'b', title: 'Foo' }, el('span', { id: 'b1' }, el('em', { id: 'b1a' }))),
				el(
					'section',
					{ id: 'c' },
					el('p', { id: 'c1' }),
					el('span', { id: 'c2' }),
					el('p', { id: 'c3' }),
					el('p', { id: 'c4' }),
				),
				el('div', { id: 'e' }, text('')),
				el('div', { id: 'f' }, text(' ')),
			),
		),
	);

describe('simple selectors', () => {
	const { q } = setup(page());

	it('type and universal', () => {
		expect(q('p')).toEqual(['a1', 'a2', 'c1', 'c3', 'c4']);
		expect(q('P')).toEqual(['a1', 'a2', 'c1', 'c3', 'c4']);
		expect(q('*|section, |section')).toEqual(['c']);
		expect(q('*')).toHaveLength(15);
		expect(q('|*')).toEqual([]);
	});

	it('class and id, case-sensitive outside quirks mode', () => {
		expect(q('.y')).toEqual(['a', 'a2']);
		expect(q('.x.y')).toEqual(['a']);
		expect(q('.Main.page')).toEqual(['body']);
		expect(q('.main')).toEqual([]);
		expect(q('#b1')).toEqual(['b1']);
		expect(q('#B1')).toEqual([]);
	});

	it('attributes', () => {
		expect(q('[title]')).toEqual(['b']);
		expect(q('[TITLE=Foo]')).toEqual(['b']);
		expect(q('[title=foo]')).toEqual([]);
		expect(q('[title=foo i]')).toEqual(['b']);
		expect(q('[data-v~=world]')).toEqual(['a']);
		expect(q('[data-v~="hello world"]')).toEqual([]);
		expect(q('[lang|=en]')).toEqual(['a']);
		expect(q('[lang|=EN]')).toEqual(['a']);
		expect(q('[lang|=en s]')).toEqual(['a']);
		expect(q('[lang|=EN s]')).toEqual([]);
		expect(q('[data-v^=hel]')).toEqual(['a']);
		expect(q('[data-v$=rld]')).toEqual(['a']);
		expect(q('[data-v*="o w"]')).toEqual(['a']);
		expect(q('[data-v^=""]')).toEqual([]);
		expect(q('[class|=x]')).toEqual([]);
		expect(q('[*|title]')).toEqual(['b']);
	});
});

describe('combinators', () => {
	const { q } = setup(page());
	it('descendant, child, next and later siblings', () => {
		expect(q('body p')).toEqual(['a1', 'a2', 'c1', 'c3', 'c4']);
		expect(q('div > p')).toEqual(['a1', 'a2']);
		expect(q('html > p')).toEqual([]);
		expect(q('p + p')).toEqual(['a2', 'c4']);
		expect(q('p ~ p')).toEqual(['a2', 'c3', 'c4']);
		expect(q('#a ~ div')).toEqual(['b', 'e', 'f']);
		expect(q('div + div')).toEqual(['b', 'f']);
		expect(q('body > div span em')).toEqual(['b1a']);
		expect(q('html div > span > em')).toEqual(['b1a']);
	});
});

describe('pseudo-classes', () => {
	const { q, m, closest, at, x } = setup(page());

	it('tree-structural', () => {
		expect(q(':root')).toEqual(['html']);
		expect(q('p:first-child')).toEqual(['a1', 'c1']);
		expect(q('p:last-child')).toEqual(['a2', 'c4']);
		expect(q(':only-child')).toEqual(['html', 'body', 'b1', 'b1a']);
		expect(q('p:first-of-type')).toEqual(['a1', 'c1']);
		expect(q('section > :last-of-type')).toEqual(['c2', 'c4']);
		expect(q('section > :only-of-type')).toEqual(['c2']);
		expect(q('div:empty, p:empty')).toEqual(
			['a1', 'a2', 'e', 'c1', 'c3', 'c4'].sort((s, t) => order(s) - order(t)),
		);
		expect(q('#f:empty')).toEqual([]);
	});

	const ORDER = [
		'html',
		'body',
		'a',
		'a1',
		'a2',
		'b',
		'b1',
		'b1a',
		'c',
		'c1',
		'c2',
		'c3',
		'c4',
		'e',
		'f',
	];
	const order = (s: string) => ORDER.indexOf(s);

	it(':nth-*', () => {
		expect(q('section > :nth-child(2n+1)')).toEqual(['c1', 'c3']);
		expect(q('section > :nth-child(odd of p)')).toEqual(['c1', 'c4']);
		expect(q('section > :nth-last-child(-n+2)')).toEqual(['c3', 'c4']);
		expect(q('section > :nth-of-type(2)')).toEqual(['c3']);
		expect(q('section > :nth-last-of-type(1)')).toEqual(['c2', 'c4']);
		expect(q(':nth-child(0n+0)')).toEqual([]);
		expect(q('section > :nth-child(-2n+3)')).toEqual(['c1', 'c3']);
		expect(q('section > :nth-child(n+3)')).toEqual(['c3', 'c4']);
		expect(q('body > :nth-child(-n-1)')).toEqual([]);
	});

	it(':is, :where, :not, :has', () => {
		expect(q(':is(#a, #b) > *')).toEqual(['a1', 'a2', 'b1']);
		expect(q(':where(section) p:not(:first-child)')).toEqual(['c3', 'c4']);
		expect(q('div:not(.x, [title])')).toEqual(['e', 'f']);
		expect(q('div:has(> p)')).toEqual(['a']);
		expect(q('div:has(em)')).toEqual(['b']);
		expect(q('body:has(> div + section)')).toEqual(['body']);
		expect(q('p:has(+ span)')).toEqual(['c1']);
		expect(q('span:has(~ p)')).toEqual(['c2']);
		expect(q(':has(> span > em)')).toEqual(['b']);
		expect(q('div:has(:scope > p)')).toEqual([]);
		expect(q(':is(:has(em), :has(span))')).toEqual(['html', 'body', 'b', 'b1', 'c']);
	});

	it(':scope and top-level &', () => {
		const section = at('c');
		expect(out(x, x.probeQueryAll(compile(x, ':scope > p'), section)).length).toBe(3);
		expect(out(x, x.probeQueryAll(compile(x, '& > span'), section)).length).toBe(1);
		expect(m(':scope', 'c', section)).toBe(true);
		expect(m(':scope', 'html')).toBe(true);
		expect(m(':scope', 'c')).toBe(false);
	});

	it('pseudo-elements and unsupported pseudo-classes match nothing', () => {
		expect(q('p::before')).toEqual([]);
		expect(q('::part(x)')).toEqual([]);
		expect(q(':disabled')).toEqual([]);
		expect(q(':not(:target)')).toHaveLength(15);
	});

	it('matches and closest', () => {
		expect(m('p', 'a1')).toBe(true);
		expect(m('div p', 'a1')).toBe(true);
		expect(m('section p', 'a1')).toBe(false);
		expect(closest('div', 'b1a')).toBe('b');
		expect(closest('em', 'b1a')).toBe('b1a');
		expect(closest('section', 'b1a')).toBe(null);
	});
});

describe('case sensitivity', () => {
	it('quirks mode makes class and id case-insensitive, not attribute values', () => {
		const tree = doc(el('html', {}, el('body', { id: 'Body', class: 'Main' })));
		const quirky = setup(tree, true);
		expect(quirky.q('.main, #body')).toEqual(['Body']);
		expect(quirky.q('[class=main]')).toEqual([]);
		expect(setup(tree).q('.main, #body')).toEqual([]);
	});

	it("HTML's case-insensitive attribute values, on HTML elements only", () => {
		const tree = frag(
			el('input', { id: 'i', type: 'CheckBox', name: 'N' }),
			el('svg:a', { id: 's', type: 'CheckBox' }),
		);
		const { q } = setup(tree);
		expect(q('[type=checkbox]')).toEqual(['i']);
		expect(q('[name=n]')).toEqual([]);
		expect(q('[type=checkbox s]')).toEqual([]);
		expect(q('[type=checkbox i]')).toEqual(['i', 's']);
	});

	it('foreign elements and attributes match by their exact spelling', () => {
		const tree = frag(
			el(
				'svg:svg',
				{ id: 'svg', viewBox: '0 0 1 1' },
				el('svg:foreignObject', { id: 'fo' }),
				el('svg:Custom', { id: 'cu' }),
			),
			el('mathml:mi', { id: 'mi' }),
			el('other:Thing', { id: 'th' }),
			el('div', { id: 'up', DATA: 'x' }),
		);
		const { q } = setup(tree);
		expect(q('foreignObject')).toEqual(['fo']);
		expect(q('foreignobject')).toEqual([]);
		expect(q('Custom')).toEqual(['cu']);
		expect(q('custom')).toEqual([]);
		expect(q('[viewBox]')).toEqual(['svg']);
		expect(q('[viewbox]')).toEqual([]);
		expect(q('mi, Thing')).toEqual(['mi', 'th']);
		expect(q('thing')).toEqual([]);
		// HTML §4.16.1 lowercases the selector's name, not the attribute's: DATA (setAttributeNS can keep capitals) isn't data.
		expect(q('[data]')).toEqual([]);
		expect(q('[DATA]')).toEqual([]);
	});

	it('namespaced attributes need *|', () => {
		const tree = frag(
			el('svg:a', [
				{ ns: 'none', name: 'id', value: 'a' },
				{ ns: 'xlink', name: 'href', value: '#x' },
			]),
		);
		const { q } = setup(tree);
		expect(q('[href]')).toEqual([]);
		expect(q('[*|href="#x"]')).toEqual(['a']);
	});
});

describe('state and attribute-derived pseudo-classes', () => {
	it('reads the store state bits', () => {
		const hovered = el('button', { id: 'h' });
		hovered.state = 1 | 4 | 8;
		const wrap = el('div', { id: 'w' }, hovered);
		wrap.state = 16;
		const { q } = setup(frag(wrap, el('a', { id: 'n' })));
		expect(q(':hover')).toEqual(['h']);
		expect(q(':focus:focus-visible')).toEqual(['h']);
		expect(q(':focus-within')).toEqual(['w']);
		expect(q(':active')).toEqual([]);
	});

	it(':link, :any-link, :visited, :checked', () => {
		const { q } = setup(
			frag(
				el('a', { id: 'l', href: '' }),
				el('a', { id: 'nolink' }),
				el('area', { id: 'ar', HREF: 'x' }),
				el('link', { id: 'li', href: 'x' }),
				el('input', { id: 'cb', type: 'Checkbox', checked: '' }),
				el('input', { id: 'tx', type: 'text', checked: '' }),
				el('option', { id: 'op', selected: '' }),
			),
		);
		expect(q(':link')).toEqual(['l', 'ar']);
		expect(q(':any-link')).toEqual(['l', 'ar']);
		expect(q(':visited')).toEqual([]);
		expect(q(':checked')).toEqual(['cb', 'op']);
	});
});

describe('trees without a document', () => {
	it('a parentless element is first, last and only, but not :root', () => {
		const x = matchProbe();
		load(x, el('div', { id: 'r' }, el('p', { id: 'p' })));
		const yes = (s: string, node: number) => x.probeMatches(compile(x, s), node, -1);
		expect(
			yes(':first-child:last-child:only-child:first-of-type:nth-child(1):nth-last-of-type(1)', 1),
		).toBe(1);
		expect(yes(':root', 1)).toBe(0);
		expect(yes(':scope', 1)).toBe(0);
		expect(out(x, x.probeQueryAll(compile(x, 'p'), 1))).toEqual([2]);
		expect(out(x, x.probeQueryAll(compile(x, 'div'), 1))).toEqual([]);
	});

	it('fragment children are not :root and have no parent element', () => {
		const { q } = setup(frag(el('div', { id: 'd' }, el('p', { id: 'p' }))));
		expect(q(':root')).toEqual([]);
		expect(q('* > div')).toEqual([]);
		expect(q('div:first-child')).toEqual(['d']);
	});

	it('non-elements never match', () => {
		const x = matchProbe();
		load(x, frag(text('x'), comment()));
		expect(x.probeMatches(compile(x, '*'), 1, -1)).toBe(0);
		expect(x.probeMatches(compile(x, '*'), 0, -1)).toBe(0);
		expect(x.probeClosest(compile(x, '*'), 1, -1)).toBe(-1);
	});
});

describe(':has', () => {
	it('is correct on deep and wide trees', () => {
		let deep: RefElement = el('em', { id: 'leaf' });
		for (let i = 0; i < 200; i++) deep = el('span', {}, deep);
		const { q } = setup(frag(el('div', { id: 'top' }, deep), el('div', { id: 'none' })));
		expect(q('div:has(em)')).toEqual(['top']);
		expect(q('div:has(> em)')).toEqual([]);
		expect(q('span:has(> em)')).toHaveLength(1);
	});
});
