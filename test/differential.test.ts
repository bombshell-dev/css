import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tokenize } from '../src/index.ts';
import type { Token } from '../src/index.ts';
import { reference } from './reference.ts';

// The reference preprocesses its input, so its spans are not comparable.
const strip = (tokens: Token[]) => tokens.map(({ start: _s, end: _e, ...rest }) => rest);

const corpus = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');

const PIECES = [
	'a',
	'Z',
	'_',
	'-',
	'--',
	'0',
	'9',
	'.',
	'+',
	'e',
	'E',
	'%',
	'\\',
	'\\41',
	'\\0',
	'\\fffff',
	'\\110000',
	'"',
	"'",
	'(',
	')',
	'[',
	']',
	'{',
	'}',
	';',
	':',
	',',
	'url(',
	'URL(',
	'u\\72l(',
	'/*',
	'*/',
	'*',
	'/',
	' ',
	'\t',
	'\n',
	'\r',
	'\r\n',
	'\f',
	'\0',
	'\x01',
	'\x0e',
	'\x7f',
	'#',
	'@',
	'!',
	'<',
	'<!--',
	'-->',
	'>',
	'é',
	'😀',
	'\ud800',
	'px',
	'em',
];

describe('differential', () => {
	it('matches the reference on the synthetic corpus', () => {
		expect(strip(tokenize(corpus))).toEqual(strip(reference(corpus)));
	});

	it('matches the reference on generated input', () => {
		let seed = 0x2545f491;
		const rand = (n: number) => {
			seed ^= seed << 13;
			seed ^= seed >>> 17;
			seed ^= seed << 5;
			return (seed >>> 0) % n;
		};
		for (let i = 0; i < 20000; i++) {
			let css = '';
			const n = 1 + rand(16);
			for (let k = 0; k < n; k++) css += PIECES[rand(PIECES.length)];
			expect({ css, tokens: strip(tokenize(css)) }).toEqual({ css, tokens: strip(reference(css)) });
		}
	});
});
