// Selectors 4 matching and HTML's case-sensitivity rules, through querySelectorAll, matches and closest.
import { describe, expect, it } from 'vitest';
import { loadTree, NodeType, SelectorError, State, StyleDocument } from '../src/index.ts';
import { attribute, page, type Spec } from './page.ts';

const TREE: Spec = [
	'html',
	{ id: 'html' },
	[
		'body',
		{ id: 'body', class: 'Main  page' },
		[
			'div',
			{ id: 'a', class: 'x y', lang: 'en-US', 'data-v': 'hello world' },
			['p', { id: 'a1' }],
			't',
			['p', { id: 'a2', class: 'y' }],
		],
		['div', { id: 'b', title: 'Foo' }, ['span', { id: 'b1' }, ['em', { id: 'b1a' }]]],
		[
			'section',
			{ id: 'c' },
			['p', { id: 'c1' }],
			['span', { id: 'c2' }],
			['p', { id: 'c3' }],
			['p', { id: 'c4' }],
		],
		['div', { id: 'e' }, ''],
		['div', { id: 'f' }, ' '],
	],
];
const ALL = 'html body a a1 a2 b b1 b1a c c1 c2 c3 c4 e f';

const FORM: Spec = [
	'form',
	{ id: 'form' },
	['input', { id: 'box', type: 'Checkbox', checked: '' }],
	['input', { id: 'box2', type: 'checkbox' }],
	['input', { id: 'radio', type: 'radio', name: 'g', checked: '' }],
	['input', { id: 'radio2', type: 'radio', name: 'h' }],
	['input', { id: 'text', type: 'text', placeholder: 'name', required: '' }],
	['input', { id: 'mail', type: 'email', value: 'nope' }],
	['input', { id: 'big', type: 'number', min: '1', max: '5', value: '9' }],
	['input', { id: 'fits', type: 'number', min: '1', max: '5', value: '3' }],
	['input', { id: 'ro', readonly: '', checked: '' }],
	['input', { id: 'off', disabled: '', required: '' }],
	['textarea', { id: 'area' }],
	[
		'fieldset',
		{ id: 'set', disabled: '' },
		['legend', { id: 'legend' }, ['input', { id: 'inlegend' }]],
		['input', { id: 'inset' }],
	],
	['select', { id: 'select' }, ['option', { id: 'o1', selected: '' }], ['option', { id: 'o2' }]],
	['progress', { id: 'busy' }],
	['progress', { id: 'half', value: '0.5' }],
	['button', { id: 'submit', type: 'submit' }],
	['a', { id: 'link', href: '' }],
	['a', { id: 'nolink' }],
	['area', { id: 'arealink', href: 'x' }],
	['link', { id: 'meta', href: 'x' }],
];

const cases = (tree: Spec, list: [selector: string, want: string][]) => {
	const { query } = page(tree);
	it.each(list)('%s finds "%s"', (selector, want) => {
		expect(query(selector).join(' ')).toBe(want);
	});
};

describe('simple selectors', () => {
	cases(TREE, [
		['p', 'a1 a2 c1 c3 c4'],
		['P', 'a1 a2 c1 c3 c4'],
		['*', ALL],
		['*|section', 'c'],
		['|section', ''],
		['.y', 'a a2'],
		['.x.y', 'a'],
		['.Main.page', 'body'],
		['.main', ''],
		['#b1', 'b1'],
		['#B1', ''],
		['span#b1', 'b1'],
		['p#b1', ''],
		['\\70', 'a1 a2 c1 c3 c4'],
		['#\\62 1', 'b1'],
		['em, #a1, em', 'a1 b1a'],
	]);
});

describe('attribute selectors', () => {
	cases(TREE, [
		['[title]', 'b'],
		['[TITLE=Foo]', 'b'],
		['[title=foo]', ''],
		['[title=foo i]', 'b'],
		['[title=foo s]', ''],
		['[*|title]', 'b'],
		['[data-v~=world]', 'a'],
		['[data-v~=worl]', ''],
		['[data-v~="hello world"]', ''],
		['[data-v~=""]', ''],
		// HTML compares lang values case-insensitively unless told otherwise.
		['[lang|=en]', 'a'],
		['[lang|=EN]', 'a'],
		['[lang|=EN s]', ''],
		['[lang|=e]', ''],
		['[data-v^=hel]', 'a'],
		['[data-v^=ello]', ''],
		['[data-v$=rld]', 'a'],
		['[data-v$=wor]', ''],
		['[data-v*="o w"]', 'a'],
		['[data-v^=""]', ''],
		['[data-v$=""]', ''],
		['[data-v*=""]', ''],
		['[class|=x]', ''],
	]);
});

describe('combinators', () => {
	cases(TREE, [
		['body p', 'a1 a2 c1 c3 c4'],
		['div > p', 'a1 a2'],
		['html > p', ''],
		['p + p', 'a2 c4'],
		['p ~ p', 'a2 c3 c4'],
		['#a ~ div', 'b e f'],
		['div + div', 'b f'],
		['span + p', 'c3'],
		['body > div span em', 'b1a'],
		// The nearest div is not the one that matches.
		['html div > span > em', 'b1a'],
		['p + span ~ p', 'c3 c4'],
	]);
});

describe('tree-structural pseudo-classes', () => {
	cases(TREE, [
		[':root', 'html'],
		['p:first-child', 'a1 c1'],
		['p:last-child', 'a2 c4'],
		[':only-child', 'html body b1 b1a'],
		['p:first-of-type', 'a1 c1'],
		['section > :last-of-type', 'c2 c4'],
		['section > :only-of-type', 'c2'],
		['p:empty', 'a1 a2 c1 c3 c4'],
		// White space counts as content, as in WPT and browsers; Selectors 4 would let #f match.
		['div:empty', 'e'],
		['section > :nth-child(2n+1)', 'c1 c3'],
		['section > :nth-child(even)', 'c2 c4'],
		['section > :nth-child(3)', 'c3'],
		['section > :nth-child(-2n+3)', 'c1 c3'],
		['section > :nth-child(n+3)', 'c3 c4'],
		['section > :nth-child(odd of p)', 'c1 c4'],
		['section > :nth-last-child(-n+2)', 'c3 c4'],
		['section > :nth-last-child(1 of span)', 'c2'],
		['section > :nth-of-type(2)', 'c3'],
		['section > p:nth-last-of-type(2)', 'c3'],
		['section > :nth-last-of-type(1)', 'c2 c4'],
		[':nth-child(0n+0)', ''],
		['body > :nth-child(-n-1)', ''],
	]);
});

describe('logical combinations', () => {
	cases(TREE, [
		[':is(#a, #b) > *', 'a1 a2 b1'],
		[':where(section) p:not(:first-child)', 'c3 c4'],
		['div:not(.x, [title])', 'e f'],
		['div:not(body > .x)', 'b e f'],
		['div:has(> p)', 'a'],
		['div:has(em)', 'b'],
		['div:has(> em)', ''],
		['body:has(> div + section)', 'body'],
		['p:has(+ span)', 'c1'],
		['span:has(~ p)', 'c2'],
		['div:has(+ div em)', 'a'],
		[':has(> span > em)', 'b'],
		[':is(:has(em), :has(span))', 'html body b b1 c'],
		// :is() forgives what it can't parse.
		[':is(:nonsense, em)', 'b1a'],
		['p::before', ''],
		[':not(:target)', ALL],
	]);

	it(':has() is correct on a deep tree', () => {
		let deep: Spec = ['em', { id: 'leaf' }];
		for (let i = 0; i < 200; i++) deep = ['span', {}, deep];
		const { query } = page(['body', {}, ['div', { id: 'top' }, deep], ['div', { id: 'none' }]]);
		expect(query('div:has(em)')).toEqual(['top']);
		expect(query('div:has(> em)')).toEqual([]);
		expect(query('span:has(> em)')).toHaveLength(1);
	});

	it.each([
		'',
		'p >',
		'> p',
		'p, ',
		'p:not(:nonsense)',
		'p:nth-child(n + )',
		'p:nth-child(1 of )',
		':nonsense',
		'::nonsense',
		'[a=]',
		'[a=b x]',
		'#1',
		'.1',
		'p..x',
		'undeclared|p',
	])('rejects "%s"', (selector) => {
		expect(() => page(TREE).query(selector)).toThrow(SelectorError);
	});
});

describe('form pseudo-classes', () => {
	cases(FORM, [
		[':checked', 'box radio o1'],
		['input:not(:checked)[type=checkbox]', 'box2'],
		[':disabled', 'off set inset'],
		['input:enabled', 'box box2 radio radio2 text mail big fits ro inlegend'],
		[':required', 'text off'],
		['textarea:optional, select:optional', 'area select'],
		[':placeholder-shown', 'text'],
		[':out-of-range', 'big'],
		[':in-range', 'fits'],
		[':read-write', 'text mail big fits area inlegend'],
		['textarea:read-only, #ro:read-only', 'ro'],
		[':indeterminate', 'radio2 busy'],
		['input:invalid', 'text mail big'],
		['input[type=number]:valid', 'fits'],
		[':default', 'box radio o1 submit'],
		[':any-link', 'link arealink'],
		[':link', 'link arealink'],
		[':visited', ''],
		// HTML compares type values case-insensitively.
		['[type=checkbox]', 'box box2'],
		['[type=checkbox s]', 'box2'],
	]);

	it('exempts only the first legend of a disabled fieldset', () => {
		const { query } = page([
			'fieldset',
			{ disabled: '' },
			['legend', {}, ['input', { id: 'first' }]],
			['legend', {}, ['input', { id: 'second' }]],
		]);
		expect(query('input:disabled')).toEqual(['second']);
	});

	it('selects one option of a single select: the last selected, else the first', () => {
		const { query } = page([
			'form',
			{},
			['select', {}, ['option', { id: 'a', selected: '' }], ['option', { id: 'b', selected: '' }]],
			['select', {}, ['option', { id: 'c' }], ['option', { id: 'd' }]],
		]);
		expect(query('option:checked')).toEqual(['b', 'c']);
	});

	it('selects the first option of a disabled select that is not disabled itself', () => {
		const { query } = page([
			'select',
			{ disabled: '' },
			['option', { id: 'a', disabled: '' }],
			['optgroup', { disabled: '' }, ['option', { id: 'b' }]],
			['option', { id: 'c' }],
		]);
		expect(query('option:checked')).toEqual(['c']);
		expect(query('option:disabled')).toEqual(['a', 'b', 'c']);
	});

	it('groups radio buttons by form', () => {
		const { query } = page([
			'body',
			{},
			['form', {}, ['input', { id: 'a', type: 'radio', name: 'g', checked: '' }]],
			['form', {}, ['input', { id: 'b', type: 'radio', name: 'g' }]],
		]);
		expect(query(':indeterminate')).toEqual(['b']);
	});

	it("reads the host's value and checkedness once set", () => {
		const { document, id } = page(FORM);
		const { tree } = document;
		tree.setValue(id('text'), 'Ada');
		expect(document.matches(id('text'), ':placeholder-shown')).toBe(false);
		expect(document.matches(id('text'), ':valid')).toBe(true);
		tree.setValue(id('text'), null);
		expect(document.matches(id('text'), ':placeholder-shown')).toBe(true);
		tree.setState(id('box'), State.CheckedSet);
		expect(document.matches(id('box'), ':checked')).toBe(false);
		expect(document.matches(id('box'), ':default')).toBe(true);
		tree.setState(id('box'), State.CheckedSet | State.Checked | State.Indeterminate);
		expect(document.matches(id('box'), ':checked:indeterminate')).toBe(true);
	});
});

describe('state pseudo-classes', () => {
	const BITS: [State: number, selector: string][] = [
		[State.Hover, ':hover'],
		[State.Active, ':active'],
		[State.Focus, ':focus'],
		[State.FocusVisible, ':focus-visible'],
		[State.FocusWithin, ':focus-within'],
		[State.Target, ':target'],
		[State.Modal, ':modal'],
		[State.PopoverOpen, ':popover-open'],
		[State.Fullscreen, ':fullscreen'],
	];

	it('each match the bit the host sets, and no other', () => {
		const { document, id } = page(TREE);
		for (const [bit, selector] of BITS) {
			document.tree.setState(id('b1'), bit);
			const matching = BITS.filter(([, s]) => document.matches(id('b1'), s)).map(([, s]) => s);
			expect(matching).toEqual([selector]);
		}
	});

	it('defines a custom element by its state bit', () => {
		const { document, id } = page(['div', { id: 'd' }, ['my-el', { id: 'c' }]]);
		expect(document.matches(id('d'), ':defined')).toBe(true);
		expect(document.matches(id('c'), ':defined')).toBe(false);
		document.tree.setState(id('c'), State.Defined);
		expect(document.matches(id('c'), ':defined')).toBe(true);
	});
});

describe('matches and closest', () => {
	const { document, id } = page(TREE);
	it('test one element', () => {
		expect(document.matches(id('a1'), 'div p')).toBe(true);
		expect(document.matches(id('a1'), 'section p')).toBe(false);
		expect(document.closest(id('b1a'), 'div')).toBe(id('b'));
		expect(document.closest(id('b1a'), 'em')).toBe(id('b1a'));
		expect(document.closest(id('b1a'), 'section')).toBe(null);
	});
});

describe('documents', () => {
	it('match classes and ids case-insensitively in quirks mode, not attribute values', () => {
		const tree: Spec = ['body', { id: 'Body', class: 'Main' }];
		const { document, query } = page(tree);
		expect(query('.main, #body')).toEqual([]);
		document.tree.setQuirksMode('quirks');
		expect(query('.main, #body')).toEqual(['Body']);
		expect(query('[class=main]')).toEqual([]);
	});

	it('match foreign elements and attributes by their exact spelling', () => {
		const document = new StyleDocument();
		const { tree } = document;
		const add = (namespace: string, [name, attrs = {}]: Spec) => {
			const el = tree.createElement(
				name,
				namespace,
				Object.entries(attrs).map(([k, v]) => attribute(k, v)),
			);
			tree.insert(0, el, null);
			return el;
		};
		const svg = add('http://www.w3.org/2000/svg', [
			'foreignObject',
			{ viewBox: '0 0 1 1', type: 'CheckBox' },
		]);
		const other = add('http://example.org/ns', ['Thing']);
		expect(document.querySelectorAll(0, 'foreignObject')).toEqual([svg]);
		expect(document.querySelectorAll(0, 'foreignobject')).toEqual([]);
		expect(document.querySelectorAll(0, '[viewBox]')).toEqual([svg]);
		expect(document.querySelectorAll(0, '[viewbox]')).toEqual([]);
		expect(document.querySelectorAll(0, '[type=checkbox]')).toEqual([]);
		expect(document.querySelectorAll(0, 'Thing')).toEqual([other]);
		expect(document.querySelectorAll(0, 'thing')).toEqual([]);
	});

	it('need *| to match a namespaced attribute', () => {
		const document = new StyleDocument();
		const el = document.tree.createElement('a', 'http://www.w3.org/2000/svg', [
			{
				namespace: 'http://www.w3.org/1999/xlink',
				prefix: 'xlink',
				localName: 'href',
				value: '#x',
			},
		]);
		document.tree.insert(0, el, null);
		expect(document.querySelectorAll(0, '[href]')).toEqual([]);
		expect(document.querySelectorAll(0, '[*|href="#x"]')).toEqual([el]);
	});

	it('have no :root in a fragment, whose children still count as siblings', () => {
		type Node = { name: string; children: Node[] };
		const p: Node = { name: 'p', children: [] };
		const root: Node = { name: '', children: [{ name: 'div', children: [p] }] };
		const document = new StyleDocument();
		loadTree(document.tree, {
			root,
			source: {
				type: (n) => (n === root ? NodeType.Fragment : NodeType.Element),
				children: (n) => n.children,
				name: (n) => n.name,
				namespace: () => 'http://www.w3.org/1999/xhtml',
				attributes: () => [],
				data: () => '',
			},
		});
		expect(document.querySelectorAll(0, ':root')).toEqual([]);
		expect(document.querySelectorAll(0, '* > div')).toEqual([]);
		expect(document.querySelectorAll(0, 'div:first-child:last-child')).toHaveLength(1);
	});
});
