import { describe, expect, it } from 'vitest';
import { State, Tree } from '../src/tree-source.ts';
import type { RefElement, RefNode } from './reference-match.ts';
import { compile, doc, el, load, MatchTestError, matchProbe, text } from './match.ts';

/** A probe with tree loaded; m tests the element with an id, tree drives the store. */
function setup(root: RefNode, quirks = false) {
	const x = matchProbe();
	const { id } = load(x, root, quirks);
	const at = (s: string) => {
		for (const [n, i] of id)
			if (
				n.kind === 'element' &&
				(n as RefElement).attrs.some((a) => a.name === 'id' && a.value === s)
			)
				return i;
		throw new MatchTestError(`no element #${s}`);
	};
	const m = (sel: string, where: string) => {
		const l = compile(x, sel);
		if (l < 0) throw new MatchTestError(`invalid selector ${sel}`);
		return x.probeMatches(l, at(where), -1) === 1;
	};
	return { x, m, at, tree: new Tree(x) };
}

describe(':lang()', () => {
	const page = () =>
		doc(
			el(
				'html',
				{ lang: 'de-Latn-DE' },
				el('p', { id: 'de' }),
				el('div', { lang: 'en-US' }, el('p', { id: 'en' })),
				el('div', { lang: '' }, el('p', { id: 'none' })),
			),
		);

	it('matches by extended filtering, with wildcards', () => {
		const { m } = setup(page());
		expect(m(':lang(de)', 'de')).toBe(true);
		expect(m(':lang(de-DE)', 'de')).toBe(true);
		expect(m(':lang("*-DE")', 'de')).toBe(true);
		expect(m(':lang("*-Latn")', 'de')).toBe(true);
		expect(m(':lang(fr, en)', 'en')).toBe(true);
		expect(m(':lang(en-GB)', 'en')).toBe(false);
		expect(m(':lang("*")', 'none')).toBe(false);
		expect(m(':lang("")', 'none')).toBe(true);
	});
});

describe(':dir()', () => {
	it('follows dir attributes and auto from text', () => {
		const { m } = setup(
			doc(
				el(
					'html',
					{},
					el('div', { dir: 'rtl' }, el('p', { id: 'inherit' })),
					el('p', { id: 'auto', dir: 'auto' }, text('שלום')),
					el('p', { id: 'ltr' }),
				),
			),
		);
		expect(m(':dir(rtl)', 'inherit')).toBe(true);
		expect(m(':dir(rtl)', 'auto')).toBe(true);
		expect(m(':dir(ltr)', 'ltr')).toBe(true);
		expect(m(':dir(ltr)', 'auto')).toBe(false);
	});
});

describe(':heading', () => {
	it('matches h1 to h6 and their levels, shifted by headingoffset', () => {
		const { m } = setup(
			doc(
				el(
					'html',
					{},
					el('h2', { id: 'h2' }),
					el('section', { headingoffset: '2' }, el('h1', { id: 'h1' })),
					el('p', { id: 'p' }),
				),
			),
		);
		expect(m(':heading', 'h2')).toBe(true);
		expect(m(':heading(2)', 'h2')).toBe(true);
		expect(m(':heading(1, 3)', 'h1')).toBe(true);
		expect(m(':heading(1)', 'h1')).toBe(false);
		expect(m(':heading', 'p')).toBe(false);
	});
});

describe('class prefix selectors', () => {
	it('matches a class that starts with the prefix', () => {
		const { m } = setup(doc(el('html', {}, el('p', { id: 'p', class: 'x btn-primary' }))));
		expect(m('.btn-*', 'p')).toBe(true);
		expect(m('.card-*', 'p')).toBe(false);
	});
});

describe('form pseudo-classes', () => {
	const page = () =>
		doc(
			el(
				'html',
				{},
				el(
					'fieldset',
					{ disabled: '' },
					el('legend', {}, el('input', { id: 'legend' })),
					el('input', { id: 'off' }),
				),
				el('input', { id: 'text', placeholder: 'name', required: '' }),
				el('input', { id: 'box', type: 'checkbox', checked: '' }),
				el('input', { id: 'num', type: 'number', min: '1', max: '5', value: '9' }),
				el('textarea', { id: 'ro', readonly: '' }),
			),
		);

	it('derives states from the tree', () => {
		const { m } = setup(page());
		expect(m(':disabled', 'off')).toBe(true);
		expect(m(':enabled', 'legend')).toBe(true);
		expect(m(':placeholder-shown', 'text')).toBe(true);
		expect(m(':required', 'text')).toBe(true);
		expect(m(':invalid', 'text')).toBe(true);
		expect(m(':checked', 'box')).toBe(true);
		expect(m(':default', 'box')).toBe(true);
		expect(m(':out-of-range', 'num')).toBe(true);
		expect(m(':read-only', 'ro')).toBe(true);
		expect(m(':read-write', 'text')).toBe(true);
	});

	it("reads the host's value and checkedness once set", () => {
		const { m, at, tree } = setup(page());
		tree.setValue(at('text'), 'Ada');
		expect(m(':placeholder-shown', 'text')).toBe(false);
		expect(m(':valid', 'text')).toBe(true);
		tree.setValue(at('text'), null);
		expect(m(':placeholder-shown', 'text')).toBe(true);
		tree.setState(at('box'), State.CheckedSet);
		expect(m(':checked', 'box')).toBe(false);
		expect(m(':default', 'box')).toBe(true);
		tree.setState(at('box'), State.CheckedSet | State.Checked | State.Indeterminate);
		expect(m(':checked:indeterminate', 'box')).toBe(true);
	});
});

describe('state pseudo-classes', () => {
	it('match the bits the host sets', () => {
		const { m, at, tree } = setup(
			doc(el('html', {}, el('div', { id: 'd' }, el('my-el', { id: 'c' })))),
		);
		expect(m(':defined', 'd')).toBe(true);
		expect(m(':defined', 'c')).toBe(false);
		tree.setState(at('c'), State.Defined | State.Target | State.Focus | State.FocusVisible);
		expect(m(':defined:target:focus:focus-visible', 'c')).toBe(true);
		expect(m(':target-within', 'd')).toBe(true);
		tree.setState(at('d'), State.Modal | State.PopoverOpen | State.Fullscreen);
		expect(m(':modal:popover-open:fullscreen', 'd')).toBe(true);
	});
});
