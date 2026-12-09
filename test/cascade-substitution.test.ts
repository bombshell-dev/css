// Hand cases for registered custom properties (@property), attr(), if(), inherit() and env() in the cascade
// (engine/cascade-var.zena, engine/cascade-property.zena). The WPT suites cover the same ground from the specs' own
// tests; these pin each rule.
import { describe, expect, it } from 'vitest';
import { CascadeEngine } from './cascade.ts';
import { doc, el } from './match.ts';
import type { RefElement } from './reference-match.ts';

/** `<body><div id=d><p ...attrs/></div></body>`, cascaded with an author sheet. */
function setup(css: string, attrs: Record<string, string> = {}) {
	const e = new CascadeEngine();
	e.env({});
	e.sheet('author', css);
	const p = el('p', attrs);
	const d = el('div', { id: 'd' }, p);
	const body = el('body', {}, d);
	const { id } = e.load(doc(body));
	e.full();
	const rec = (n: RefElement) => e.record(id.get(n)!);
	const custom = (n: RefElement, name: string) => e.customs(rec(n)).get(name);
	const text = (n: RefElement, prop: string) => e.text(rec(n), prop);
	return { e, p, d, id, rec, custom, text };
}

describe('if()', () => {
	it('takes the first true branch, else nothing', () => {
		const { p, custom } = setup(
			'p { --x: 3; --a: if(style(--x: 3): yes; else: no); --b: if(style(--x: 4): yes; else: no); --c: if(style(--x: 4): yes) }',
		);
		expect(custom(p, '--a')).toBe('yes');
		expect(custom(p, '--b')).toBe('no');
		expect(custom(p, '--c')).toBe('');
	});

	it('makes a style() query on the property being computed a cycle', () => {
		const { p, custom } = setup(
			'p { --prop: if(style(--prop): var(--prop); else: value); --x: var(--q); --q: if(style(--x): a; else: b) }',
		);
		expect(custom(p, '--prop')).toBeUndefined();
		expect(custom(p, '--q')).toBeUndefined();
	});
});

describe('@property', () => {
	it('computes a registered value to its syntax, and an invalid one to the initial value', () => {
		const { p, d, custom } = setup(
			'@property --len { syntax: "<length>"; inherits: false; initial-value: 1px } ' +
				'div { font-size: 10px; --len: 2em } p { font-size: 20px; --len: red; --u: var(--len) }',
		);
		expect(custom(d, '--len')).toBe('20px');
		expect(custom(p, '--len')).toBe('1px');
		expect(custom(p, '--u')).toBe('1px');
	});

	it('inherits only when registered to, and the later registration wins', () => {
		const { p, custom } = setup(
			'@property --a { syntax: "<integer>"; inherits: true; initial-value: 0 } ' +
				'@property --b { syntax: "<integer>"; inherits: true; initial-value: 0 } ' +
				'@property --b { syntax: "<integer>"; inherits: false; initial-value: 5 } ' +
				'div { --a: 3; --b: 4 }',
		);
		expect(custom(p, '--a')).toBe('3');
		expect(custom(p, '--b')).toBe('5');
	});

	it('registers from script: invalid definitions and repeats are refused', () => {
		const e = new CascadeEngine();
		e.env({});
		expect(e.register('--x', '<length>', false, '0px')).toBe(0);
		expect(e.register('--x', '<length>', false, '0px')).toBe(2);
		expect(e.register('--y', '<length>', false, null)).toBe(1);
		expect(e.register('--y', '<length>', false, '1em')).toBe(1);
		expect(e.register('--y', '*', false, null)).toBe(0);
	});
});

describe('attr()', () => {
	it('substitutes typed attributes, with fallbacks when missing or invalid', () => {
		const { p, custom, text } = setup(
			'p { font-size: 10px; --s: attr(data-s); --n: attr(data-n type(<number>)); --l: attr(data-n em); ' +
				'--bad: attr(data-s type(<length>), 7px); --missing: attr(data-none, fb); width: attr(data-w type(<length>)) }',
			{ 'data-s': 'hi', 'data-n': '3', 'data-w': '4px' },
		);
		expect(custom(p, '--s')).toBe('"hi"');
		expect(custom(p, '--n')).toBe('3');
		expect(custom(p, '--l')).toBe('3em');
		expect(custom(p, '--bad')).toBe('7px');
		expect(custom(p, '--missing')).toBe('fb');
		expect(text(p, 'width')).toBe('4px');
	});

	it('makes a url built from an attribute invalid at computed-value time', () => {
		const css = (u: string) => `p { --u: ${u}; background-image: image-set(var(--u)) }`;
		const plain = setup(css('"a.png"'));
		expect(plain.text(plain.p, 'background-image')).toBe('image-set(url("a.png") 1dppx)');
		const tainted = setup(css('attr(data-u type(<string>))'), { 'data-u': '"a.png"' });
		expect(tainted.text(tainted.p, 'background-image')).toBeNull();
	});
});

describe('inherit() and env()', () => {
	it("reads the parent's value of a custom property", () => {
		const { p, custom } = setup(
			'div { --a: 1 } p { --a: 2; --b: inherit(--a); --c: inherit(--none, x) }',
		);
		expect(custom(p, '--b')).toBe('1');
		expect(custom(p, '--c')).toBe('x');
	});

	it('has terminal defaults, takes values from the host and keeps fallbacks', () => {
		const e = new CascadeEngine();
		e.env({});
		e.sheet(
			'author',
			'p { --a: env(safe-area-inset-top); --b: env(unknown, fb); --c: env(my-var, none) }',
		);
		const p = el('p');
		const { id } = e.load(doc(el('body', {}, p)));
		e.full();
		const custom = (name: string) => e.customs(e.record(id.get(p)!)).get(name);
		expect([custom('--a'), custom('--b'), custom('--c')]).toEqual(['0px', 'fb', 'none']);
		e.envSet('my-var', '3px');
		e.update();
		expect(custom('--c')).toBe('3px');
	});
});

describe('substitution serialization', () => {
	const result = (value: string, t1: string) => {
		const { p, custom } = setup(`p { --t1: ${t1}; --result: ${value} }`);
		return custom(p, '--result');
	};

	it('leaves out the comments next to a substitution and keeps the ones inside', () => {
		expect(result('a/* comment */b', 'x')).toBe('a/* comment */b');
		expect(result('a/* comment */var(--t1)', 'b')).toBe('a/**/b');
		expect(result('var(--t1)/* comment */b', 'a')).toBe('a/**/b');
		expect(result('var(--t1)b', 'a/* comment */')).toBe('a/**/b');
		expect(result('a /* c */var(--t1)', 'b')).toBe('a b');
		expect(result('a/* c */ var(--t1)', 'b')).toBe('a b');
	});

	it('puts no comment after a string or a closing bracket', () => {
		expect(result('var(--t1)b', "'a/* unfinished '")).toBe("'a/* unfinished 'b");
		expect(result('var(--t1)b', '"a/* unfinished "')).toBe('"a/* unfinished "b');
		expect(result('var(--t1)b', `'a " '/* comment */`)).toBe(`'a " 'b`);
		expect(result('var(--t1)b', 'f(x)')).toBe('f(x)b');
		expect(result('var(--t1)b', 'a\\"')).toBe('a\\"/**/b');
		expect(result('var(--t1)b', 'a')).toBe('a/**/b');
	});

	it('puts no comment next to an opening or closing block token', () => {
		expect(result('[env(unknown-name,)]', '')).toBe('[]');
		expect(result('{env(unknown-name,)}', '')).toBe('{}');
		expect(result('(env(unknown-name,))', '')).toBe('()');
		expect(result('[env(unknown-name,)a]', '')).toBe('[a]');
		expect(result('[a env(unknown-name,)]', '')).toBe('[a ]');
	});
});
