/** A token's location in the source: UTF-16 indices, so `css.slice(start, end)` is the token's text. */
interface Span {
	start: number;
	end: number;
}

/** A token whose value is a string, with escapes decoded. */
export interface StringValued extends Span {
	type: 'ident' | 'function' | 'at-keyword' | 'string' | 'url';
	value: string;
}

/** `#` and a name. `id` is the spec's type flag: the name would start an identifier, so it can be an ID selector. */
export interface Hash extends Span {
	type: 'hash';
	value: string;
	id: boolean;
}

/** A single code point no other token claims. */
export interface Delim extends Span {
	type: 'delim';
	value: string;
}

/** `integer` is the spec's type flag: the source had no fraction and no exponent. */
export interface NumberToken extends Span {
	type: 'number';
	value: number;
	integer: boolean;
}

export interface Percentage extends Span {
	type: 'percentage';
	value: number;
}

export interface Dimension extends Span {
	type: 'dimension';
	value: number;
	integer: boolean;
	unit: string;
}

export interface Simple extends Span {
	type:
		| 'whitespace'
		| 'bad-string'
		| 'bad-url'
		| 'CDO'
		| 'CDC'
		| 'colon'
		| 'semicolon'
		| 'comma'
		| '['
		| ']'
		| '('
		| ')'
		| '{'
		| '}';
}

/** A token of CSS Syntax Level 3 (https://www.w3.org/TR/css-syntax-3/#tokenization). Comments are not tokens. */
export type Token = StringValued | Hash | Delim | NumberToken | Percentage | Dimension | Simple;
