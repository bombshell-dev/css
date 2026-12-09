import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tokenize } from '../src/index.ts';
import type { Token } from '../src/index.ts';
import { wasmBytes } from '../src/wasm.ts';

const corpus = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');

// Tokens with their spans dropped, for comparing against hand-written expectations.
function shapes(css: string) {
	return tokenize(css).map(({ start: _s, end: _e, ...rest }) => rest);
}

/** Token spans and comments cover css in order with no gaps or overlaps. */
function expectTiles(css: string, tokens: Token[]) {
	let pos = 0;
	for (const t of tokens) {
		// Only comments sit between tokens.
		while (pos < t.start) {
			expect(css.startsWith('/*', pos)).toBe(true);
			const close = css.indexOf('*/', pos + 2);
			pos = close < 0 ? css.length : close + 2;
		}
		expect(t.start).toBe(pos);
		expect(t.end).toBeGreaterThan(t.start);
		pos = t.end;
	}
	while (pos < css.length) {
		expect(css.startsWith('/*', pos)).toBe(true);
		const close = css.indexOf('*/', pos + 2);
		pos = close < 0 ? css.length : close + 2;
	}
}

describe('engine', () => {
	it('has no imports', () => {
		expect(WebAssembly.Module.imports(new WebAssembly.Module(wasmBytes()))).toEqual([]);
	});

	it('tiles the synthetic corpus', () => {
		const tokens = tokenize(corpus);
		expectTiles(corpus, tokens);
		expect(tokens.filter((t) => t.type === '{').length).toBe(corpus.split('{').length - 1);
	});

	it('tokenizes empty input and comments to nothing', () => {
		expect(tokenize('')).toEqual([]);
		expect(tokenize('/* a */')).toEqual([]);
		expect(tokenize('/* unterminated')).toEqual([]);
	});
});

describe('tokens', () => {
	it('splits a rule', () => {
		expect(shapes('a{color:red}')).toEqual([
			{ type: 'ident', value: 'a' },
			{ type: '{' },
			{ type: 'ident', value: 'color' },
			{ type: 'colon' },
			{ type: 'ident', value: 'red' },
			{ type: '}' },
		]);
	});

	it('decodes escapes and NUL in idents', () => {
		expect(shapes('\\41 b')).toEqual([{ type: 'ident', value: 'Ab' }]);
		expect(shapes('\\0')).toEqual([{ type: 'ident', value: '\uFFFD' }]);
		expect(shapes('\\110000')).toEqual([{ type: 'ident', value: '\uFFFD' }]);
		expect(shapes('\\d800')).toEqual([{ type: 'ident', value: '\uFFFD' }]);
		expect(shapes('a\0b')).toEqual([{ type: 'ident', value: 'a\uFFFDb' }]);
		expect(shapes('a\\')).toEqual([{ type: 'ident', value: 'a\uFFFD' }]);
		expect(shapes('\\1F600x')).toEqual([{ type: 'ident', value: '😀x' }]);
		expect(shapes('\\é')).toEqual([{ type: 'ident', value: 'é' }]);
		expect(shapes('\\41\r\nb')).toEqual([{ type: 'ident', value: 'Ab' }]);
		expect(shapes('-\\31')).toEqual([{ type: 'ident', value: '-1' }]);
		expect(shapes('--custom')).toEqual([{ type: 'ident', value: '--custom' }]);
	});

	it('reads a backslash before a newline as a delim', () => {
		expect(shapes('\\\n')).toEqual([{ type: 'delim', value: '\\' }, { type: 'whitespace' }]);
	});

	it('tokenizes hashes and at-keywords', () => {
		expect(shapes('#a1 #1a #-a #\\31')).toEqual([
			{ type: 'hash', value: 'a1', id: true },
			{ type: 'whitespace' },
			{ type: 'hash', value: '1a', id: false },
			{ type: 'whitespace' },
			{ type: 'hash', value: '-a', id: true },
			{ type: 'whitespace' },
			{ type: 'hash', value: '1', id: true },
		]);
		// An escape at EOF sets an engine flag next to the id bit; the id bit still reads alone.
		expect(shapes('#a\\')).toEqual([{ type: 'hash', value: 'a�', id: true }]);
		expect(shapes('#1\\')).toEqual([{ type: 'hash', value: '1�', id: false }]);
		expect(shapes('1.5e\\')).toEqual([
			{ type: 'dimension', value: 1.5, unit: 'e�', integer: false },
		]);
		expect(shapes('# @media @1 @-x')).toEqual([
			{ type: 'delim', value: '#' },
			{ type: 'whitespace' },
			{ type: 'at-keyword', value: 'media' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '@' },
			{ type: 'number', value: 1, integer: true },
			{ type: 'whitespace' },
			{ type: 'at-keyword', value: '-x' },
		]);
	});

	it('tokenizes numbers', () => {
		expect(shapes('+.5 1e3 1e -0 .5em 10% 1.0 -2e-1x')).toEqual([
			{ type: 'number', value: 0.5, integer: false },
			{ type: 'whitespace' },
			{ type: 'number', value: 1000, integer: false },
			{ type: 'whitespace' },
			{ type: 'dimension', value: 1, integer: true, unit: 'e' },
			{ type: 'whitespace' },
			{ type: 'number', value: -0, integer: true },
			{ type: 'whitespace' },
			{ type: 'dimension', value: 0.5, integer: false, unit: 'em' },
			{ type: 'whitespace' },
			{ type: 'percentage', value: 10 },
			{ type: 'whitespace' },
			{ type: 'number', value: 1, integer: false },
			{ type: 'whitespace' },
			{ type: 'dimension', value: -0.2, integer: false, unit: 'x' },
		]);
		expect(shapes('1.')).toEqual([
			{ type: 'number', value: 1, integer: true },
			{ type: 'delim', value: '.' },
		]);
		expect(shapes('1\\65 m')).toEqual([{ type: 'dimension', value: 1, integer: true, unit: 'em' }]);
	});

	it('tokenizes strings', () => {
		expect(shapes(`"a" 'b"' "\\"" "x\\\ny" "\\`)).toEqual([
			{ type: 'string', value: 'a' },
			{ type: 'whitespace' },
			{ type: 'string', value: 'b"' },
			{ type: 'whitespace' },
			{ type: 'string', value: '"' },
			{ type: 'whitespace' },
			{ type: 'string', value: 'xy' },
			{ type: 'whitespace' },
			{ type: 'string', value: '' },
		]);
		expect(shapes('"a\nb"')).toEqual([
			{ type: 'bad-string' },
			{ type: 'whitespace' },
			{ type: 'ident', value: 'b' },
			{ type: 'string', value: '' },
		]);
		expect(shapes('"x\\\r\ny"')).toEqual([{ type: 'string', value: 'xy' }]);
		expect(shapes('"unterminated')).toEqual([{ type: 'string', value: 'unterminated' }]);
	});

	it('tokenizes urls', () => {
		expect(shapes('url(a.png) url( a ) URL(b) u\\72l(c)')).toEqual([
			{ type: 'url', value: 'a.png' },
			{ type: 'whitespace' },
			{ type: 'url', value: 'a' },
			{ type: 'whitespace' },
			{ type: 'url', value: 'b' },
			{ type: 'whitespace' },
			{ type: 'url', value: 'c' },
		]);
		expect(shapes('url("a") url(  \'b\')')).toEqual([
			{ type: 'function', value: 'url' },
			{ type: 'string', value: 'a' },
			{ type: ')' },
			{ type: 'whitespace' },
			{ type: 'function', value: 'url' },
			{ type: 'whitespace' },
			{ type: 'string', value: 'b' },
			{ type: ')' },
		]);
		expect(shapes('url(a b) url(a"b) url(\\)) url(a\\\n) x')).toEqual([
			{ type: 'bad-url' },
			{ type: 'whitespace' },
			{ type: 'bad-url' },
			{ type: 'whitespace' },
			{ type: 'url', value: ')' },
			{ type: 'whitespace' },
			{ type: 'bad-url' },
			{ type: 'whitespace' },
			{ type: 'ident', value: 'x' },
		]);
		expect(shapes('url(a')).toEqual([{ type: 'url', value: 'a' }]);
		expect(shapes('url(a\\)b)')).toEqual([{ type: 'url', value: 'a)b' }]);
	});

	it('tokenizes CDO, CDC and delims', () => {
		expect(shapes('<!-- --> < - + . !')).toEqual([
			{ type: 'CDO' },
			{ type: 'whitespace' },
			{ type: 'CDC' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '<' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '-' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '+' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '.' },
			{ type: 'whitespace' },
			{ type: 'delim', value: '!' },
		]);
	});

	it('gives UTF-16 spans for non-ASCII input', () => {
		const css = '.é { content: "→😀" } a{}';
		const tokens = tokenize(css);
		expectTiles(css, tokens);
		const str = tokens.find((t) => t.type === 'string')!;
		expect(css.slice(str.start, str.end)).toBe('"→😀"');
		expect(str).toMatchObject({ value: '→😀' });
		expect(tokens[1]).toMatchObject({ type: 'ident', value: 'é' });
	});

	it('tiles generated input', () => {
		const alphabet = [
			'a',
			'-',
			'0',
			'.',
			'+',
			'e',
			'%',
			'\\',
			'"',
			"'",
			'(',
			')',
			'url(',
			'/*',
			'*/',
			' ',
			'\n',
			'\r',
			'\f',
			'\0',
			'#',
			'@',
			'<!--',
			'-->',
			'é',
			'😀',
			'{',
			'}',
			';',
			':',
		];
		let seed = 1;
		const rand = (n: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % n;
		};
		for (let i = 0; i < 2000; i++) {
			let css = '';
			const n = rand(24);
			for (let k = 0; k < n; k++) css += alphabet[rand(alphabet.length)];
			expectTiles(css, tokenize(css));
		}
	});
});
