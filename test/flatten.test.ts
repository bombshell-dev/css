import { describe, expect, it } from 'vitest';
import { wptCases } from './flatten-wpt.ts';
import { decodeFlat, flatten, flattenProbe, render, runFlatten } from './flatten.ts';
import { input } from './probe.ts';
import { referenceFlatten } from './reference-flatten.ts';

const lines = (css: string, specificity = false) =>
	flatten(css).map((r) => render(r, { specificity }));

describe('style rules', () => {
	it('keeps a rule with its declarations in source order', () => {
		expect(lines('a { color: red; margin: 0 !important; color: blue }')).toEqual([
			'a { color: red; margin: 0px !important; color: blue }',
		]);
	});

	it('keeps a rule without declarations', () => {
		expect(lines('a {} b { foo: bar }')).toEqual(['a { }', 'b { }']);
	});

	it('drops a rule whose selector is invalid, with everything inside it', () => {
		expect(lines('a!b { color: red; c { color: red } } d { color: green }')).toEqual([
			'd { color: green }',
		]);
		expect(lines('a { !x { color: red; e { color: red } } f { color: green } }')).toEqual([
			'a { }',
			'f { color: green }',
		]);
	});

	it('drops unknown properties and invalid values', () => {
		expect(lines('a { colr: red; color: 10px; width: 1px; --x: ; top: var(--x) }')).toEqual([
			'a { width: 1px; --x: ; top: var(--x) }',
		]);
	});

	it('lowercases property names but keeps custom property names exact', () => {
		expect(lines('a { COLOR: red; --Foo: 1; --foo: 2 }')).toEqual([
			'a { color: red; --Foo: 1; --foo: 2 }',
		]);
	});

	it('resolves a top-level & like :scope, with no specificity', () => {
		expect(lines('& { color: red }', true)).toEqual(['& /* 0,0,0 */ { color: red }']);
	});
});

describe('nesting', () => {
	it('resolves nested selectors against the parent, parent first', () => {
		expect(lines('.a { color: red; .b { color: blue; & > #c { color: green } } }', true)).toEqual([
			'.a /* 0,1,0 */ { color: red }',
			'.b /* 0,2,0 */ { color: blue }',
			'& > #c /* 1,2,0 */ { color: green }',
		]);
	});

	it('gives & the parent list’s largest specificity', () => {
		expect(lines('.a, #b { .c, d { color: red } }', true)).toEqual([
			'.a, #b /* 0,1,0 1,0,0 */ { }',
			'.c, d /* 1,1,0 1,0,1 */ { color: red }',
		]);
	});

	it('puts declarations after a nested rule in a nested declarations rule', () => {
		expect(
			lines('.a, #b { color: red; .c { color: blue } margin: 0; .d { top: 0 } left: 0 }', true),
		).toEqual([
			'.a, #b /* 0,1,0 1,0,0 */ { color: red }',
			'.c /* 1,1,0 */ { color: blue }',
			'& /* 0,1,0 1,0,0 */ { margin: 0px }',
			'.d /* 1,1,0 */ { top: 0px }',
			'& /* 0,1,0 1,0,0 */ { left: 0px }',
		]);
	});

	it('drops a nested declarations rule with no valid declaration', () => {
		expect(lines('a { b {} colr: red; }')).toEqual(['a { }', 'b { }']);
	});

	it('gives a style rule the declarations after dropped rules when it has none of its own', () => {
		expect(lines('a { @bad {} !x {} colr: 1; @font-face {} top: 0; b {} left: 0 }')).toEqual([
			'a { top: 0px }',
			'b { }',
			'& { left: 0px }',
		]);
		expect(lines('a { color: red; @bad {} top: 0 }')).toEqual([
			'a { color: red }',
			'& { top: 0px }',
		]);
		expect(lines('a { @supports (color: red) {} top: 0 }')).toEqual(['a { }', '& { top: 0px }']);
		expect(lines('a { @media print { @bad {} top: 0 } }')).toEqual([
			'a { }',
			'@media print & { top: 0px }',
		]);
	});

	it('keeps the parent’s pseudo-elements in a nested declarations rule', () => {
		expect(lines('.p::before, .q { .r { color: red } top: 0 }', true)).toEqual([
			'.p::before, .q /* 0,1,1 0,1,0 */ { }',
			'.r /* 0,2,0 */ { color: red }',
			'& /* 0,1,1 0,1,0 */ { top: 0px }',
		]);
	});

	it('handles deep nesting without recursion', () => {
		const depth = 3000;
		const rules = flatten(`${'a{'.repeat(depth)}color:red${'}'.repeat(depth)}`);
		expect(rules).toHaveLength(depth);
		expect(rules[depth - 1]!.decls).toEqual([{ name: 'color', value: 'red', important: false }]);
		// Each specificity field saturates at 1023.
		expect(rules[depth - 1]!.specificity).toEqual([1023]);
	});
});

describe('conditional group rules', () => {
	it('attaches @media and @container as a conjunction, outermost first', () => {
		expect(
			lines(
				'@media screen { @container card (width > 10px) { a { color: red } } b { color: blue } }',
			),
		).toEqual([
			'@media screen @container card (width > 10px) a { color: red }',
			'@media screen b { color: blue }',
		]);
	});

	it('applies a nested group rule’s declarations to the parent selector', () => {
		expect(
			lines('.a, #b { @media print { color: red; .c { color: blue } top: 0 } }', true),
		).toEqual([
			'.a, #b /* 0,1,0 1,0,0 */ { }',
			'@media print & /* 0,1,0 1,0,0 */ { color: red }',
			'@media print .c /* 1,1,0 */ { color: blue }',
			'@media print & /* 0,1,0 1,0,0 */ { top: 0px }',
		]);
	});

	it('keeps conditions above the parent style rule', () => {
		expect(lines('@media print { .a { @container (width > 1px) { color: red } } }')).toEqual([
			'@media print .a { }',
			'@media print @container (width > 1px) & { color: red }',
		]);
	});

	it('drops declarations directly in a top-level group rule', () => {
		expect(lines('@media print { color: red; a { color: blue } top: 0 }')).toEqual([
			'@media print a { color: blue }',
		]);
	});

	it('evaluates @supports at compile time', () => {
		expect(
			lines(
				'@supports (display: grid) { a { color: red } } @supports (foo: bar) { b {} } @supports junk { c {} }',
			),
		).toEqual(['a { color: red }']);
		expect(
			lines(
				'a { @supports (color: red) { color: red } @supports not (color: red) { color: blue } }',
			),
		).toEqual(['a { }', '& { color: red }']);
	});

	it('drops an invalid @container and keeps an invalid media query as not all', () => {
		expect(lines('@container and { a {} } @media and { b {} }')).toEqual(['@media not all b { }']);
	});

	it('matches at-rule names ASCII case-insensitively', () => {
		expect(lines('@MEDIA print { a {} } @Supports (color: red) { b {} }')).toEqual([
			'@media print a { }',
			'b { }',
		]);
	});

	it('ignores statement forms', () => {
		expect(lines('@media print; a {} @supports (color: red); b {}')).toEqual(['a { }', 'b { }']);
	});
});

describe('layers', () => {
	it('records named and anonymous layers, reusing a named one', () => {
		expect(
			lines(
				'@layer a.b { x {} } @layer { y {} } @layer a { z {} @layer b { w {} } @layer { v {} } }',
			),
		).toEqual([
			'@layer a.b x { }',
			'@layer <anon:1> y { }',
			'@layer a z { }',
			'@layer a.b w { }',
			'@layer a.<anon:2> v { }',
		]);
	});

	it('compares layer names case-sensitively', () => {
		expect(lines('@layer A { x {} } @layer a { y {} }')).toEqual([
			'@layer A x { }',
			'@layer a y { }',
		]);
	});

	it('drops an @layer block with an invalid name', () => {
		expect(
			lines(
				'@layer a, b { x {} } @layer initial { x {} } @layer a .b { x {} } @layer a. { x {} } @layer 1 { x {} } y {}',
			),
		).toEqual(['y { }']);
	});

	it('leaves @layer statements to the cascade', () => {
		expect(lines('@layer a, b; x {}')).toEqual(['x { }']);
	});

	it('records layers nested in style rules', () => {
		expect(lines('a { @layer l { color: red } }')).toEqual(['a { }', '@layer l & { color: red }']);
	});
});

describe('other at-rules', () => {
	it('skips them with their contents, wherever they are', () => {
		expect(
			lines(
				'@font-face { font-family: x } @keyframes k { from { color: red } } @page { margin: 0 } @property --x { syntax: "*" } @import "a.css"; @scope (.a) { b {} } @starting-style { c {} } @foo { d {} } e { @font-face { color: red } @bar { f {} } color: blue }',
			),
		).toEqual(['@scope (.a) b { }', 'e { color: blue }']);
	});
});

describe('@scope', () => {
	it('keeps scoped style rules relative to :scope, with the scope on each rule', () => {
		expect(
			lines(
				'@scope (.a) to (.b) { c {} > d {} :scope e {} & f {} color: red } @scope { g {} } x { @scope { y {} } }',
				true,
			),
		).toEqual([
			'@scope (.a) to (.b) c /* 0,0,1 */ { }',
			'@scope (.a) to (.b) > d /* 0,0,1 */ { }',
			'@scope (.a) to (.b) :scope e /* 0,1,1 */ { }',
			'@scope (.a) to (.b) & f /* 0,0,1 */ { }',
			'@scope (.a) to (.b) & /* 0,0,0 */ { color: red }',
			'@scope g /* 0,0,1 */ { }',
			'x /* 0,0,1 */ { }',
			'@scope (x) y /* 0,0,1 */ { }',
		]);
	});

	it('chains nested scopes and drops invalid preludes', () => {
		expect(lines('@scope (.a) { @scope (.b) to (.c) { d {} } }')).toEqual([
			'@scope (.a) / (.b) to (.c) d { }',
		]);
		for (const bad of ['()', '(.a) to ()', 'div', '(.a) from (.b)', '(div::before)', '(.a', 'to'])
			expect(lines(`@scope ${bad} { d {} }`), bad).toEqual([]);
	});
});

describe('records', () => {
	it('stay readable after the scratch regions are cleared and reused', () => {
		const x = flattenProbe();
		const css =
			'@layer l { @media (width > 1px) { .a, #b { color: red; --V: x y; .c { margin: 0 !important } @container c (height < 2px) { top: 1px } } } } @supports (display: grid) { d { color: rgb(1 2 3) } }';
		runFlatten(x, css);
		const before = decodeFlat(x);
		expect(before).toHaveLength(4);
		x.probeClearScratch();
		x.probeParse(
			input(x, `${'z { color: blue; w { top: 0 } } '.repeat(200)}@media print { q { left: 1px } }`),
		);
		expect(decodeFlat(x)).toEqual(before);
	});
});

describe('wpt css-nesting', () => {
	it.each(wptCases.map((c) => [`${c.file}: ${c.name}`, c] as const))('%s', (_, c) => {
		expect(lines(c.css, c.specificity)).toEqual(c.rules);
	});
});

// ---- Differential: the engine against test/reference-flatten.ts ----

function rng(seed: number) {
	let s = seed >>> 0;
	return (n: number) => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return (((t ^ (t >>> 14)) >>> 0) % n) | 0;
	};
}

const SELECTORS = [
	'a',
	'.a',
	'#b',
	'div p',
	'&',
	'& .c',
	'> .d',
	'+ e',
	'~ f',
	'.a, #b',
	':is(.x, #y)',
	':where(.w)',
	'::before',
	'.p::after',
	':hover',
	'&:hover',
	'& &',
	'.e .f > g',
	':has(> .x)',
	':not(.n)',
	'A',
	'*',
	'[x=y]',
	'&.k, .l &',
	':is(&, .m)',
	'',
	'.a,',
	':not(',
	'!!',
	'a::before .b',
	'{',
	'1x',
];
const DECLS = [
	'color: red',
	'color: blue !important',
	'margin: 0',
	'width: 10px',
	'color: foo',
	'foo-bar: 1',
	'--x: a b',
	'--Y: {x}',
	'display: grid',
	'COLOR: RED',
	'top: var(--x)',
	'margin: 0 !IMPORTANT',
	'width:',
	'--e:',
	'color: red !important !important',
	'opacity: .5',
	'top: calc(1px + 2px)',
	'color: rgb(1 2 3 / 50%)',
];
const GROUPS = [
	'@media screen',
	'@media (width > 100px)',
	'@media not print, (color)',
	'@media foo bar',
	'@media',
	'@supports (display: grid)',
	'@supports (foo: bar)',
	'@supports junk',
	'@supports selector(&)',
	'@container card (width > 10px)',
	'@container (height < 5px)',
	'@container and',
	'@layer',
	'@layer a',
	'@layer a.b',
	'@layer b',
	'@layer a, b',
	'@layer initial',
	'@layer a .b',
	'@font-face',
	'@keyframes k',
	'@scope (.a)',
	'@starting-style',
	'@unknown x',
	'@MEDIA all',
	'@Layer A',
];
const STATEMENTS = ['@layer a;', '@import "x";', '@media screen;', '@charset "x";'];
const JUNK = [';', '}', '{', 'a:', '!important', ':hover {', '"', '(', '/*', ']'];

function block(
	rand: (n: number) => number,
	{ depth, top }: { depth: number; top: boolean },
): string {
	let out = '';
	const n = rand(5);
	for (let i = 0; i < n; i++) {
		const r = rand(100);
		if (r < 30 && !top) out += `${DECLS[rand(DECLS.length)]}; `;
		else if (r < 55 && depth < 4)
			out += `${SELECTORS[rand(SELECTORS.length)]} { ${block(rand, { depth: depth + 1, top: false })}} `;
		else if (r < 80 && depth < 4)
			out += `${GROUPS[rand(GROUPS.length)]} { ${block(rand, { depth: depth + 1, top })}} `;
		else if (r < 92) out += `${STATEMENTS[rand(STATEMENTS.length)]} `;
		else if (r < 95) out += JUNK[rand(JUNK.length)];
		else if (!top) out += `${DECLS[rand(DECLS.length)]} `;
	}
	return out;
}

// FLATTEN_FUZZ=n runs n times as many generated cases.
const SCALE = Number(process.env.FLATTEN_FUZZ ?? 1);

describe('differential', () => {
	it('matches the reference on generated stylesheets', () => {
		const rand = rng(0x51ce);
		const x = flattenProbe();
		let rules = 0;
		let nested = 0;
		for (let i = 0; i < 3000 * SCALE; i++) {
			let css = block(rand, { depth: 0, top: true });
			if (rand(10) === 0 && css.length > 0) {
				const at = rand(css.length);
				css = css.slice(0, at) + css.slice(at + 1 + rand(3));
			}
			const got = flatten(css, x);
			expect(got, JSON.stringify(css)).toEqual(referenceFlatten(css));
			rules += got.length;
			nested += got.filter((r) => r.nested).length;
		}
		// The comparison means little unless the cases produce rules, nested ones included.
		expect(rules).toBeGreaterThan(3000 * SCALE);
		expect(nested).toBeGreaterThan(300 * SCALE);
	});
});
