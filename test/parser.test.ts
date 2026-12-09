import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tokenize } from '../src/index.ts';
import { parse } from './parser.ts';
import { probe } from './probe.ts';
import { reference } from './reference.ts';
import { referenceParse } from './reference-parser.ts';
import type { RefNode } from './reference-parser.ts';

const corpus = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');

/**
 * The parse of css written back as text, one rule per item: `prelude {children}` for a qualified rule,
 * `@name[prelude] {children}` or `@name[prelude];` for an at-rule, `name:[value]` for a declaration (`!` after it when
 * important) and `nested{...}` for nested declarations.
 */
function show(css: string): string {
	const tokens = tokenize(css);
	const text = (first: number, end: number) =>
		first === end ? '' : css.slice(tokens[first]!.start, tokens[end - 1]!.end);
	const one = (n: RefNode): string => {
		switch (n.type) {
			case 'qualified':
				return `${text(...n.prelude)} {${all(n.children)}}`;
			case 'at': {
				const head = `${text(n.name, n.name + 1)}[${text(...n.prelude)}]`;
				return n.block < 0 ? `${head};` : `${head} {${all(n.children)}}`;
			}
			case 'decl':
				return `${text(n.name, n.name + 1)}:[${text(...n.value)}]${n.important ? '!' : ''}`;
			case 'nested-decls':
				return `nested{${all(n.children)}}`;
		}
	};
	const all = (nodes: RefNode[]) => nodes.map(one).join(' ');
	return all(parse(css).sheet.children);
}

describe('parser', () => {
	it('parses rules and declarations', () => {
		expect(show('a{b:c}')).toBe('a {b:[c]}');
		expect(show(' a  b { b : c ; d:e }  ')).toBe('a  b {b:[c] d:[e]}');
		expect(show('a{b:c}d{e:f}')).toBe('a {b:[c]} d {e:[f]}');
		expect(show('a{;;b:c;;}')).toBe('a {b:[c]}');
		expect(show('a{b:}')).toBe('a {b:[]}');
	});

	it('writes the sheet node over every token', () => {
		const css = 'a { b: c }';
		const { sheet, eof } = parse(css);
		expect(eof).toBe(tokenize(css).length);
		expect(sheet.children).toEqual([
			{
				type: 'qualified',
				prelude: [0, 1],
				block: 2,
				children: [{ type: 'decl', name: 4, value: [7, 8], important: false }],
			},
		]);
		expect(parse('')).toEqual({ sheet: { type: 'sheet', children: [] }, eof: 0 });
	});

	it('removes !important', () => {
		expect(show('a{b:c !important}')).toBe('a {b:[c]!}');
		expect(show('a{b:c!IMPORTANT}')).toBe('a {b:[c]!}');
		expect(show('a{b:c ! important }')).toBe('a {b:[c]!}');
		expect(show('a{b:!important}')).toBe('a {b:[]!}');
		expect(show('a{b:c !important !important}')).toBe('a {b:[c !important]!}');
		expect(show('a{b:c !important d}')).toBe('a {b:[c !important d]}');
		expect(show('a{b:(!important)}')).toBe('a {b:[(!important)]}');
		expect(show('a{b:f(!important}')).toBe('a {b:[f(!important}]}');
		expect(show('a{b:c !importan}')).toBe('a {b:[c !importan]}');
		expect(show('a{b:c !"important"}')).toBe('a {b:[c !"important"]}');
	});

	it('nests rules and wraps the declarations after them', () => {
		expect(show('a{b{c:d}}')).toBe('a {b {c:[d]}}');
		expect(show('a{b:hover{c:d}}')).toBe('a {b:hover {c:[d]}}');
		expect(show('a{c:d; b{} e:f; g:h}')).toBe('a {c:[d] b {} nested{e:[f] g:[h]}}');
		expect(show('a{b{} c:d; e{} f:g}')).toBe('a {b {} nested{c:[d]} e {} nested{f:[g]}}');
		expect(show('a{b{} ;; c d; e:f}')).toBe('a {b {} nested{e:[f]}}');
		expect(show('a{& .b{} .c &{}}')).toBe('a {& .b {} .c & {}}');
		// invalid-nested-rules.html: the parser keeps an invalid selector; integration drops it.
		expect(show('.a { .b <::::invalid::::> {} & .c {} }')).toBe(
			'.a {.b <::::invalid::::> {} & .c {}}',
		);
	});

	it('parses at-rules', () => {
		expect(show('@import "x"; @charset "y";')).toBe('@import["x"]; @charset["y"];');
		expect(show('@media screen{a{b:c}}')).toBe('@media[screen] {a {b:[c]}}');
		expect(show('@font-face{src:url(x)}')).toBe('@font-face[] {src:[url(x)]}');
		expect(show('@page :first { margin: 0; @top-left { content: "x" } }')).toBe(
			'@page[:first] {margin:[0] @top-left[] {content:["x"]}}',
		);
		// Every at-rule's block is a block's contents, known or not.
		expect(show('@foo bar{baz qux; x:y}')).toBe('@foo[bar] {x:[y]}');
		expect(show('@x ;')).toBe('@x[];');
		expect(show('@x (;) [}] y;z{}')).toBe('@x[(;) [}] y]; z {}');
		expect(show('@x } a {}')).toBe('@x[} a] {}');
	});

	it('parses at-rules nested in a block', () => {
		expect(show('a{@media x{c:d} e:f}')).toBe('a {@media[x] {c:[d]} nested{e:[f]}}');
		// at-rule-in-declaration-list.html
		expect(show('div{@at{} color:green}')).toBe('div {@at[] {} nested{color:[green]}}');
		expect(show('div{@at at; color:green}')).toBe('div {@at[at]; nested{color:[green]}}');
		// A `}` ends a nested at-rule without a block, and isn't consumed.
		expect(show('a{@x y}b{}')).toBe('a {@x[y];} b {}');
		expect(show('a{b:c; @x}')).toBe('a {b:[c] @x[];}');
	});

	it('recovers from bad declarations', () => {
		expect(show('a{b; c:d}')).toBe('a {c:[d]}');
		expect(show('a{1:2; c:d}')).toBe('a {c:[d]}');
		// Reparsed as a rule, `b c:d` runs into the block's `}`.
		expect(show('a{b c:d}')).toBe('a {}');
		expect(show('a{b:c(;)d; e:f}')).toBe('a {b:[c(;)d] e:[f]}');
		expect(show('a{b:[}]; c:d}')).toBe('a {b:[[}]] c:[d]}');
		expect(show('a{b:(}')).toBe('a {b:[(}]}');
		expect(show('a{b:c}}d{}')).toBe('a {b:[c]} }d {}');
	});

	it('allows a {}-block only as a whole value', () => {
		// var-with-blocks.html
		expect(show('a{color:{var(--x)}; b:c}')).toBe('a {color:[{var(--x)}] b:[c]}');
		expect(show('a{color: { var(--x) } !important}')).toBe('a {color:[{ var(--x) }]!}');
		// trailing-braces.html: these reparse as rules, which selector compilation rejects later.
		expect(show('a{color:green; color:red{}; color:red {};}')).toBe(
			'a {color:[green] color:red {} color:red {}}',
		);
		expect(show('a{b:{c} d}')).toBe('a {b: {}}');
		expect(show('a{b:{c} !important d}')).toBe('a {b: {}}');
	});

	it('handles custom properties', () => {
		// custom-property-rule-ambiguity.html
		expect(show('.a { } --x:hover { } .b { }')).toBe('.a {} .b {}');
		expect(show('.a { } --x:hover { ] } .b { }')).toBe('.a {} .b {}');
		expect(show('div { .a { } --x:hover { } .b { } }')).toBe(
			'div {.a {} nested{--x:[hover { } .b { }]}}',
		);
		expect(show('a{--x: {a;b} ; --y:c{} d}')).toBe('a {--x:[{a;b}] --y:[c{} d]}');
		expect(show('a{--x:;}')).toBe('a {--x:[]}');
		expect(show('a{-\\-x:hover{c:d}}')).toBe('a {-\\-x:[hover{c:d}]}');
	});

	it('discards CDO and CDC at the top level only', () => {
		expect(show('<!-- a{} -->')).toBe('a {}');
		expect(show('a{<!-- b{} }')).toBe('a {<!-- b {}}');
	});

	it('keeps rules cut off by EOF', () => {
		expect(show('a{b:c')).toBe('a {b:[c]}');
		expect(show('a{b{')).toBe('a {b {}}');
		expect(show('@media x{a{b:c !important')).toBe('@media[x] {a {b:[c]!}}');
		expect(show('@x y')).toBe('@x[y];');
		expect(show('a')).toBe('');
		expect(show('a{} b')).toBe('a {}');
	});

	it('parses deep nesting without recursion', () => {
		const n = 100_000;
		const x = probe();
		expect(parse('a{'.repeat(n), x).sheet.children.length).toBe(1);
		expect(show(`a{b:${'('.repeat(n)}}`)).toBe(`a {b:[${'('.repeat(n)}}]}`);
		const mixed = '([{'.repeat(n / 10) + '}])'.repeat(n / 10);
		expect(show(`a{b:${mixed}; c:d}`)).toBe(`a {b:[${mixed}] c:[d]}`);
	});
});

const PIECES = [
	'a',
	'b',
	'--x',
	'-\\-y',
	'important',
	'IMPORTANT',
	'!',
	' ',
	'\n',
	'{',
	'}',
	'{',
	'}',
	';',
	';',
	':',
	':',
	'(',
	')',
	'[',
	']',
	'f(',
	'url(x)',
	'url(',
	'"s"',
	'"',
	'@media',
	'@x',
	'@',
	'<!--',
	'-->',
	',',
	'.',
	'#c',
	'&',
	'1px',
	'/**/',
];

/** A seeded xorshift32. */
function rng(seed: number) {
	return (n: number) => {
		seed ^= seed << 13;
		seed ^= seed >>> 17;
		seed ^= seed << 5;
		return (seed >>> 0) % n;
	};
}

/** A stylesheet that is mostly well formed, so generated input reaches deep into the parser. */
function stylesheet(rand: (n: number) => number): string {
	const ident = () => ['a', 'b', 'color', '--v', 'x-y'][rand(5)]!;
	const value = (): string => {
		let v = '';
		const n = rand(4);
		for (let i = 0; i < n; i++) {
			v += [
				' ',
				ident(),
				'1px',
				'f(a, b)',
				'{c}',
				'[d]',
				'(e;f)',
				'!',
				'important',
				'"s"',
				':',
				'}',
			][rand(12)];
		}
		return v;
	};
	const block = (depth: number): string => {
		let s = '';
		const n = rand(5);
		for (let i = 0; i < n; i++) {
			const r = rand(10);
			if (r < 4) s += `${ident()}${rand(2) ? ' ' : ''}:${value()}${rand(3) ? '' : ' !important'};`;
			else if (r < 6 && depth < 4)
				s += `${['&', '.c', 'a:hover', 'b c', ident()][rand(5)]} {${block(depth + 1)}}`;
			else if (r < 7 && depth < 4)
				s += `@${['media', 'supports', 'x'][rand(3)]} ${value()}{${block(depth + 1)}}`;
			else if (r < 8) s += `@x ${value()};`;
			else s += value();
			if (rand(3) === 0) s += ' ';
		}
		return s;
	};
	let css = block(0);
	// Damage it: drop, duplicate or insert a few characters.
	const edits = rand(4);
	for (let i = 0; i < edits && css.length > 0; i++) {
		const at = rand(css.length);
		const r = rand(3);
		if (r === 0) css = css.slice(0, at) + css.slice(at + 1);
		else if (r === 1) css = css.slice(0, at) + css[at] + css.slice(at);
		else css = css.slice(0, at) + '{};:()[]'[rand(8)] + css.slice(at);
	}
	return css;
}

// PARSER_FUZZ=n runs n times as many generated cases.
const SCALE = Number(process.env.PARSER_FUZZ ?? 1);

// One engine for every case: each parse clears the regions it fills.
const shared = probe();

function expectSame(css: string) {
	const { sheet, eof } = parse(css, shared);
	const tokens = reference(css);
	expect(eof, JSON.stringify(css)).toBe(tokens.length);
	expect(sheet, JSON.stringify(css)).toEqual(referenceParse(tokens));
}

describe('parser differential', () => {
	it('matches the reference on the synthetic corpus', () => {
		expectSame(corpus);
	});

	it('matches the reference on random pieces', () => {
		const rand = rng(0x2545f491);
		for (let i = 0; i < 20000 * SCALE; i++) {
			let css = '';
			const n = 1 + rand(24);
			for (let k = 0; k < n; k++) css += PIECES[rand(PIECES.length)];
			expectSame(css);
		}
	});

	it('matches the reference on generated stylesheets', () => {
		const rand = rng(0x9e3779b9);
		for (let i = 0; i < 5000 * SCALE; i++) expectSame(stylesheet(rand));
	});
});
