import type { Token } from '../src/token.ts';

/**
 * Reference tokenizer: a literal transliteration of CSS Syntax Level 3
 * (2021 CR) sections 3.3 and 4. It exists only as a test oracle.
 * start/end are code point indices into the preprocessed input.
 */

const EOF = -1;

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isHexDigit = (c: number) =>
	isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isNonAscii = (c: number) => c >= 0x80;
const isIdentStart = (c: number) => isLetter(c) || isNonAscii(c) || c === 0x5f;
const isIdent = (c: number) => isIdentStart(c) || isDigit(c) || c === 0x2d;
const isNonPrintable = (c: number) =>
	(c >= 0 && c <= 0x08) || c === 0x0b || (c >= 0x0e && c <= 0x1f) || c === 0x7f;
const isNewline = (c: number) => c === 0x0a;
const isWhitespace = (c: number) => isNewline(c) || c === 0x09 || c === 0x20;
const isSurrogate = (c: number) => c >= 0xd800 && c <= 0xdfff;
const MAX_CODE_POINT = 0x10ffff;
const REPLACEMENT = 0xfffd;

/** 3.3 Preprocessing the input stream. */
function preprocess(css: string): number[] {
	const out: number[] = [];
	for (let i = 0; i < css.length; i++) {
		const u = css.charCodeAt(i);
		const next = css.charCodeAt(i + 1);
		if (u === 0x0d) {
			if (next === 0x0a) i++;
			out.push(0x0a);
		} else if (u === 0x0c) {
			out.push(0x0a);
		} else if (u === 0) {
			out.push(REPLACEMENT);
		} else if (u >= 0xd800 && u <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
			out.push((u - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000);
			i++;
		} else if (isSurrogate(u)) {
			out.push(REPLACEMENT);
		} else {
			out.push(u);
		}
	}
	return out;
}

const str = (cps: number[]) => String.fromCodePoint(...cps);

export function reference(css: string): Token[] {
	const input = preprocess(css);
	const tokens: Token[] = [];
	let pos = 0; // index of the next input code point

	const peek = (n = 0) => (pos + n < input.length ? input[pos + n]! : EOF);
	const consume = () => (pos < input.length ? input[pos++]! : EOF);

	/** 4.3.8 */
	const validEscape = (a: number, b: number) => a === 0x5c && !isNewline(b);

	/** 4.3.9 */
	const startsIdentSequence = ([a, b, c]: [number, number, number]) => {
		if (a === 0x2d) return isIdentStart(b) || b === 0x2d || validEscape(b, c);
		if (isIdentStart(a)) return true;
		if (a === 0x5c) return validEscape(a, b);
		return false;
	};

	/** 4.3.10 */
	const startsNumber = ([a, b, c]: [number, number, number]) => {
		if (a === 0x2b || a === 0x2d) {
			if (isDigit(b)) return true;
			return b === 0x2e && isDigit(c);
		}
		if (a === 0x2e) return isDigit(b);
		return isDigit(a);
	};

	/** 4.3.2 */
	const consumeComments = () => {
		while (peek() === 0x2f && peek(1) === 0x2a) {
			pos += 2;
			while (true) {
				if (peek() === EOF) return;
				if (peek() === 0x2a && peek(1) === 0x2f) {
					pos += 2;
					break;
				}
				pos++;
			}
		}
	};

	/** 4.3.7. The `\` has been consumed. */
	const consumeEscapedCodePoint = (): number => {
		const c = consume();
		if (isHexDigit(c)) {
			const digits = [c];
			while (digits.length < 6 && isHexDigit(peek())) digits.push(consume());
			if (isWhitespace(peek())) consume();
			const value = parseInt(str(digits), 16);
			if (value === 0 || isSurrogate(value) || value > MAX_CODE_POINT) return REPLACEMENT;
			return value;
		}
		if (c === EOF) return REPLACEMENT;
		return c;
	};

	/** 4.3.11 */
	const consumeIdentSequence = (): string => {
		const result: number[] = [];
		while (true) {
			const c = peek();
			if (isIdent(c)) {
				result.push(consume());
			} else if (validEscape(c, peek(1))) {
				consume();
				result.push(consumeEscapedCodePoint());
			} else {
				return str(result);
			}
		}
	};

	/** 4.3.12 */
	const consumeNumber = (): { value: number; integer: boolean } => {
		let type: 'integer' | 'number' = 'integer';
		let repr = '';
		if (peek() === 0x2b || peek() === 0x2d) repr += String.fromCodePoint(consume());
		while (isDigit(peek())) repr += String.fromCodePoint(consume());
		if (peek() === 0x2e && isDigit(peek(1))) {
			repr += String.fromCodePoint(consume(), consume());
			type = 'number';
			while (isDigit(peek())) repr += String.fromCodePoint(consume());
		}
		if (peek() === 0x45 || peek() === 0x65) {
			if (isDigit(peek(1))) {
				repr += String.fromCodePoint(consume(), consume());
				type = 'number';
				while (isDigit(peek())) repr += String.fromCodePoint(consume());
			} else if ((peek(1) === 0x2b || peek(1) === 0x2d) && isDigit(peek(2))) {
				repr += String.fromCodePoint(consume(), consume(), consume());
				type = 'number';
				while (isDigit(peek())) repr += String.fromCodePoint(consume());
			}
		}
		return { value: Number(repr), integer: type === 'integer' };
	};

	/** 4.3.3. The first code point has not been consumed. */
	const consumeNumericToken = (start: number): Token => {
		const { value, integer } = consumeNumber();
		if (startsIdentSequence([peek(), peek(1), peek(2)])) {
			const unit = consumeIdentSequence();
			return { type: 'dimension', value, integer, unit, start, end: pos };
		}
		if (peek() === 0x25) {
			consume();
			return { type: 'percentage', value, start, end: pos };
		}
		return { type: 'number', value, integer, start, end: pos };
	};

	/** 4.3.5. The opening quote has been consumed and is `ending`. */
	const consumeStringToken = (start: number, ending: number): Token => {
		const value: number[] = [];
		while (true) {
			const c = consume();
			if (c === ending || c === EOF) return { type: 'string', value: str(value), start, end: pos };
			if (isNewline(c)) {
				pos--; // reconsume
				return { type: 'bad-string', start, end: pos };
			}
			if (c === 0x5c) {
				if (peek() === EOF) continue;
				if (isNewline(peek())) {
					consume();
				} else {
					value.push(consumeEscapedCodePoint());
				}
			} else {
				value.push(c);
			}
		}
	};

	/** 4.3.14 */
	const consumeRemnantsOfBadUrl = () => {
		while (true) {
			const c = consume();
			if (c === 0x29 || c === EOF) return;
			if (validEscape(c, peek())) consumeEscapedCodePoint();
		}
	};

	/** 4.3.6. `url(` and any leading whitespace-but-one have been consumed. */
	const consumeUrlToken = (start: number): Token => {
		const value: number[] = [];
		while (isWhitespace(peek())) consume();
		while (true) {
			const c = consume();
			if (c === 0x29 || c === EOF) return { type: 'url', value: str(value), start, end: pos };
			if (isWhitespace(c)) {
				while (isWhitespace(peek())) consume();
				if (peek() === 0x29 || peek() === EOF) {
					consume();
					return { type: 'url', value: str(value), start, end: pos };
				}
				consumeRemnantsOfBadUrl();
				return { type: 'bad-url', start, end: pos };
			}
			if (c === 0x22 || c === 0x27 || c === 0x28 || isNonPrintable(c)) {
				consumeRemnantsOfBadUrl();
				return { type: 'bad-url', start, end: pos };
			}
			if (c === 0x5c) {
				if (validEscape(c, peek())) {
					value.push(consumeEscapedCodePoint());
				} else {
					consumeRemnantsOfBadUrl();
					return { type: 'bad-url', start, end: pos };
				}
			} else {
				value.push(c);
			}
		}
	};

	/** 4.3.4. The first code point has not been consumed. */
	const consumeIdentLikeToken = (start: number): Token => {
		const value = consumeIdentSequence();
		if (value.toLowerCase() === 'url' && peek() === 0x28) {
			consume();
			while (isWhitespace(peek()) && isWhitespace(peek(1))) consume();
			const quote = (c: number) => c === 0x22 || c === 0x27;
			if (quote(peek()) || (isWhitespace(peek()) && quote(peek(1)))) {
				return { type: 'function', value, start, end: pos };
			}
			return consumeUrlToken(start);
		}
		if (peek() === 0x28) {
			consume();
			return { type: 'function', value, start, end: pos };
		}
		return { type: 'ident', value, start, end: pos };
	};

	const simple = (type: Extract<Token, { start: number }>['type'], start: number) =>
		({ type, start, end: pos }) as Token;

	/** 4.3.1. Returns undefined at EOF. */
	const consumeToken = (): Token | undefined => {
		consumeComments();
		const start = pos;
		const c = consume();
		const delim = (): Token => ({ type: 'delim', value: String.fromCodePoint(c), start, end: pos });

		if (c === EOF) return undefined;
		if (isWhitespace(c)) {
			while (isWhitespace(peek())) consume();
			return simple('whitespace', start);
		}
		if (c === 0x22 || c === 0x27) return consumeStringToken(start, c);
		if (c === 0x23) {
			if (isIdent(peek()) || validEscape(peek(), peek(1))) {
				const id = startsIdentSequence([peek(), peek(1), peek(2)]);
				const value = consumeIdentSequence();
				return { type: 'hash', value, id, start, end: pos };
			}
			return delim();
		}
		switch (c) {
			case 0x28:
				return simple('(', start);
			case 0x29:
				return simple(')', start);
			case 0x2c:
				return simple('comma', start);
			case 0x3a:
				return simple('colon', start);
			case 0x3b:
				return simple('semicolon', start);
			case 0x5b:
				return simple('[', start);
			case 0x5d:
				return simple(']', start);
			case 0x7b:
				return simple('{', start);
			case 0x7d:
				return simple('}', start);
		}
		if (c === 0x2b || c === 0x2e) {
			if (startsNumber([c, peek(), peek(1)])) {
				pos--;
				return consumeNumericToken(start);
			}
			return delim();
		}
		if (c === 0x2d) {
			if (startsNumber([c, peek(), peek(1)])) {
				pos--;
				return consumeNumericToken(start);
			}
			if (peek() === 0x2d && peek(1) === 0x3e) {
				pos += 2;
				return simple('CDC', start);
			}
			if (startsIdentSequence([c, peek(), peek(1)])) {
				pos--;
				return consumeIdentLikeToken(start);
			}
			return delim();
		}
		if (c === 0x3c) {
			if (peek() === 0x21 && peek(1) === 0x2d && peek(2) === 0x2d) {
				pos += 3;
				return simple('CDO', start);
			}
			return delim();
		}
		if (c === 0x40) {
			if (startsIdentSequence([peek(), peek(1), peek(2)])) {
				const value = consumeIdentSequence();
				return { type: 'at-keyword', value, start, end: pos };
			}
			return delim();
		}
		if (c === 0x5c) {
			if (validEscape(c, peek())) {
				pos--;
				return consumeIdentLikeToken(start);
			}
			return delim();
		}
		if (isDigit(c)) {
			pos--;
			return consumeNumericToken(start);
		}
		if (isIdentStart(c)) {
			pos--;
			return consumeIdentLikeToken(start);
		}
		return delim();
	};

	while (true) {
		const token = consumeToken();
		if (!token) return tokens;
		tokens.push(token);
	}
}
