// Hand cases for custom functions (@function, CSS Functions and Mixins) and ident() (CSS Values 5) in the cascade
// (engine/flatten-function.zena, engine/cascade-function.zena, engine/cascade-var.zena). Most of the WPT suite for
// custom functions runs its cases from <template> fixtures, which the WPT runner can't load; these pin each rule.
import { describe, expect, it } from 'vitest';
import { CascadeEngine } from './cascade.ts';
import { doc, el } from './match.ts';
import type { RefElement } from './reference-match.ts';
import { createHTMLDocument, type Element, Window } from './wpt-run/dom.ts';

/** `<body><div id=d><p/></div></body>`, cascaded with an author sheet. */
function setup(css: string) {
	const e = new CascadeEngine();
	e.env({});
	e.sheet('author', css);
	const p = el('p', {});
	const d = el('div', { id: 'd' }, p);
	const body = el('body', {}, d);
	const { id } = e.load(doc(body));
	e.full();
	const rec = (n: RefElement) => e.record(id.get(n)!);
	const custom = (n: RefElement, name: string) => e.customs(rec(n)).get(name);
	const text = (n: RefElement, prop: string) => e.text(rec(n), prop);
	return { p, d, custom, text };
}

/** --actual on the p, for a sheet of functions and p's declarations. */
function actual(functions: string, decls: string): string | undefined {
	const { p, custom } = setup(`${functions} p { ${decls} }`);
	return custom(p, '--actual');
}

describe('@function', () => {
	it('returns its result', () => {
		expect(actual('@function --f() { result: 10px; }', '--actual: --f();')).toBe('10px');
		expect(actual('@function --f() { result: 1; result: 2; }', '--actual: --f();')).toBe('2');
		expect(actual('@function --f() { --x: 3; }', '--actual: --f();')).toBeUndefined();
	});

	it('substitutes arguments, defaults and locals', () => {
		const f = '@function --f(--a, --b: B) { --l: var(--a) var(--b); result: var(--l); }';
		expect(actual(f, '--actual: --f(A);')).toBe('A B');
		expect(actual(f, '--actual: --f(A, C);')).toBe('A C');
		expect(actual(f, '--actual: --f();')).toBeUndefined();
		expect(actual(f, '--actual: --f(1, 2, 3);')).toBeUndefined();
		expect(
			actual(
				'@function --f(--l) { result: calc(max(var(--l)) + 1px); }',
				'--actual: --f({ 1px, 7px });',
			),
		).toBe('calc(max(1px, 7px) + 1px)');
	});

	it('types parameters and the result', () => {
		const f =
			'@function --f(--x <number>: 1, --y <number>, --z <number>: 3) { result: var(--x) var(--y) var(--z); }';
		expect(actual(f, '--actual: --f(red, 2, 360deg);')).toBe('1 2 3');
		expect(
			actual('@function --f() returns <length> { result: calc(1px + 1px); }', '--actual: --f();'),
		).toBe('2px');
		expect(
			actual('@function --f() returns <length> { result: red; }', '--actual: --f();'),
		).toBeUndefined();
		expect(
			actual(
				'@function --f(--x <length>) { result: var(--x, PASS); }',
				'--x: FAIL; --actual: --f(red);',
			),
		).toBe('PASS');
	});

	it('reads the calling context, except its own property', () => {
		expect(actual('@function --f() { result: var(--x); }', '--x: A; --actual: --f();')).toBe('A');
		expect(actual('@function --f() { result: var(--actual, PASS); }', '--actual: --f();')).toBe(
			'PASS',
		);
		expect(
			actual(
				'@function --f(--x: FAIL) { --x: inherit; result: var(--x); }',
				'--x: PASS; --actual: --f(F);',
			),
		).toBe('PASS');
		expect(
			actual(
				'@function --f(--x: FAIL1) { --x: FAIL2; --x: initial; result: var(--x); }',
				'--actual: --f(PASS);',
			),
		).toBe('PASS');
		expect(
			actual('@function --f() { --x: unset; result: var(--x, PASS); }', '--actual: --f();'),
		).toBe('PASS');
	});

	it('nests, and a parameter shadows the caller', () => {
		const f =
			'@function --f(--x: inherit) { result: var(--x); } @function --g() { --x: PASS1; result: --f() --f(PASS2); }';
		expect(actual(f, '--x: FAIL; --actual: --g();')).toBe('PASS1 PASS2');
	});

	it('finds cycles', () => {
		expect(actual('@function --f() { result: --f(); }', '--actual: --f();')).toBeUndefined();
		expect(
			actual('@function --f() { --x: --f(); result: 1; }', '--actual: --f();'),
		).toBeUndefined();
		expect(
			actual(
				'@function --f() { @media (unknown-feature) { result: --f(); } result: 1; }',
				'--actual: --f();',
			),
		).toBe('1');
		expect(
			actual('@function --f() { --a: var(--b); --b: var(--a); result: 1; }', '--actual: --f();'),
		).toBe('1');
		expect(
			actual('@function --f() { result: var(--y); }', '--y: --f(); --actual: var(--y, PASS);'),
		).toBe('PASS');
	});

	it('leaves CSS-wide keywords on the result', () => {
		expect(
			actual(
				'@function --f() { result: inherit; } div { --tmp: PASS; }',
				'--tmp: --f(); --actual: var(--tmp, FAIL);',
			),
		).toBe('PASS');
		expect(
			actual(
				'@function --f() { result: initial; } @function --g(--x: PASS) { --x: FAIL; --x: --f(); result: var(--x); }',
				'--actual: --g();',
			),
		).toBe('PASS');
	});

	it('takes the later definition in the stronger layer', () => {
		expect(
			actual(
				'@layer a, b; @layer b { @function --f() { result: B; } } @layer a { @function --f() { result: A; } }',
				'--actual: --f();',
			),
		).toBe('B');
		expect(
			actual('@function --f() { result: 1; } @function --f() { result: 2; }', '--actual: --f();'),
		).toBe('2');
	});

	it('applies to standard properties', () => {
		const { p, text } = setup(
			'@function --f(--x) { result: calc(var(--x) * 2); } p { width: --f(5px) }',
		);
		expect(text(p, 'width')).toBe('10px');
	});

	it('drops an invalid prelude', () => {
		expect(
			actual('@function --f(--x <length>: 10deg) { result: 1; }', '--actual: --f();'),
		).toBeUndefined();
		expect(
			actual('@function --f(--x, --x) { result: 1; }', '--actual: --f(1, 2);'),
		).toBeUndefined();
	});
});

describe('@function in shadow trees', () => {
	/** A document with an outer sheet and a shadow host whose tree has a sheet and a #t. */
	function tree(outer: string, inner: string) {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		doc.body!.innerHTML = `<style>${outer}</style><div id="host"></div><p id="light"></p>`;
		const root = doc.querySelector('#host')!.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${inner}</style><div id="t"></div>`;
		const value = (el: Element) => win.getComputedStyle(el).getPropertyValue('--actual');
		return {
			inner: () => value(root.querySelector('#t')!),
			light: () => value(doc.querySelector('#light')!),
		};
	}

	it('sees functions from its own tree, then the host trees outwards', () => {
		const t = tree(
			'@function --a() { result: outer; } @function --b() { result: B; }',
			'@function --a() { result: inner; } #t { --actual: --a() --b(); }',
		);
		expect(t.inner()).toBe('inner B');
	});

	it('does not see functions of a shadow tree from outside it', () => {
		const t = tree('#light { --actual: --a(); }', '@function --a() { result: inner; }');
		expect(t.light()).toBe('');
	});

	it('resolves references in a body in the tree of the function', () => {
		const t = tree(
			'@function --a() { result: outer; } @function --g() { result: --a(); }',
			'@function --a() { result: inner; } #t { --actual: --g(); }',
		);
		expect(t.inner()).toBe('outer');
	});
});

describe('ident()', () => {
	it('builds an identifier', () => {
		const { p, custom } = setup(
			'p { --a: ident(my "ident" 3); --b: ident(3 "x"); --c: ident("--" calc(1 + 2)); --d: ident(5px); --n: x; --e: ident("my" var(--n)) }',
		);
		expect(custom(p, '--a')).toBe('myident3');
		expect(custom(p, '--b')).toBe('\\33 x');
		expect(custom(p, '--c')).toBe('--3');
		expect(custom(p, '--d')).toBeUndefined();
		expect(custom(p, '--e')).toBe('myx');
	});

	it('names a custom property for var()', () => {
		const { p, custom } = setup('p { --myname: PASS; --r: var(ident("--my" name)) }');
		expect(custom(p, '--r')).toBe('PASS');
	});
});
