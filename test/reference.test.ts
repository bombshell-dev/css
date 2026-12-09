import { describe, expect, it } from 'vitest';
import { reference } from './reference.ts';

/** Drop offsets: the cases below assert type and payload only. */
const lex = (css: string) => reference(css).map(({ start: _s, end: _e, ...rest }) => rest);

describe('reference tokenizer', () => {
	it('decodes hex escapes in idents, eating one trailing whitespace', () => {
		expect(lex('\\41 b')).toEqual([{ type: 'ident', value: 'Ab' }]);
	});

	it('maps \\0 and out-of-range escapes to U+FFFD', () => {
		expect(lex('a\\0 b')).toEqual([{ type: 'ident', value: 'a�b' }]);
		expect(lex('a\\110000 b')).toEqual([{ type: 'ident', value: 'a�b' }]);
	});

	it('treats a backslash at EOF as a valid escape yielding U+FFFD', () => {
		expect(lex('a\\')).toEqual([{ type: 'ident', value: 'a\uFFFD' }]);
		expect(lex('\\')).toEqual([{ type: 'ident', value: '\uFFFD' }]);
	});

	it('treats a backslash before a newline as a delim', () => {
		expect(lex('\\\n')).toEqual([{ type: 'delim', value: '\\' }, { type: 'whitespace' }]);
	});

	it('tokenizes url( forms', () => {
		expect(lex('url(a)')).toEqual([{ type: 'url', value: 'a' }]);
		expect(lex('url( a )')).toEqual([{ type: 'url', value: 'a' }]);
		expect(lex('url("a")')).toEqual([
			{ type: 'function', value: 'url' },
			{ type: 'string', value: 'a' },
			{ type: ')' },
		]);
		expect(lex('url( "a")')).toEqual([
			{ type: 'function', value: 'url' },
			{ type: 'whitespace' },
			{ type: 'string', value: 'a' },
			{ type: ')' },
		]);
		expect(lex('url(a b)')).toEqual([{ type: 'bad-url' }]);
	});

	it('handles escaped and raw newlines in strings', () => {
		expect(lex('"a\\\nb"')).toEqual([{ type: 'string', value: 'ab' }]);
		expect(lex('"a\nb"')).toEqual([
			{ type: 'bad-string' },
			{ type: 'whitespace' },
			{ type: 'ident', value: 'b' },
			{ type: 'string', value: '' },
		]);
	});

	it('tokenizes numbers', () => {
		expect(lex('+.5')).toEqual([{ type: 'number', value: 0.5, integer: false }]);
		expect(lex('1e3')).toEqual([{ type: 'number', value: 1000, integer: false }]);
		expect(lex('1e')).toEqual([{ type: 'dimension', value: 1, integer: true, unit: 'e' }]);
		expect(lex('-0')).toEqual([{ type: 'number', value: -0, integer: true }]);
		expect(lex('.5em')).toEqual([{ type: 'dimension', value: 0.5, integer: false, unit: 'em' }]);
		expect(lex('10%')).toEqual([{ type: 'percentage', value: 10 }]);
	});

	it('tokenizes CDC, CDO, and custom property names', () => {
		expect(lex('-->')).toEqual([{ type: 'CDC' }]);
		expect(lex('<!--')).toEqual([{ type: 'CDO' }]);
		expect(lex('--custom')).toEqual([{ type: 'ident', value: '--custom' }]);
		expect(lex('-\\31')).toEqual([{ type: 'ident', value: '-1' }]);
	});

	it('sets the hash id flag only when the name would start an ident', () => {
		expect(lex('#1a')).toEqual([{ type: 'hash', value: '1a', id: false }]);
		expect(lex('#a1')).toEqual([{ type: 'hash', value: 'a1', id: true }]);
	});

	it('tokenizes at-keywords', () => {
		expect(lex('@media')).toEqual([{ type: 'at-keyword', value: 'media' }]);
		expect(lex('@1')).toEqual([
			{ type: 'delim', value: '@' },
			{ type: 'number', value: 1, integer: true },
		]);
	});

	it('preprocesses CR, FF, CRLF, NUL, and lone surrogates', () => {
		expect(lex('a\r\nb')).toEqual([
			{ type: 'ident', value: 'a' },
			{ type: 'whitespace' },
			{ type: 'ident', value: 'b' },
		]);
		expect(lex('a\0')).toEqual([{ type: 'ident', value: 'a�' }]);
		expect(lex('\ud800')).toEqual([{ type: 'ident', value: '�' }]);
	});

	it('drops comments and ends cleanly on an unterminated one', () => {
		expect(lex('a/**/b')).toEqual([
			{ type: 'ident', value: 'a' },
			{ type: 'ident', value: 'b' },
		]);
		expect(lex('a/* b')).toEqual([{ type: 'ident', value: 'a' }]);
	});
});
