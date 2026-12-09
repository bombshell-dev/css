// Slice A's parse (engine/parser.zena) read back as plain rules with their tokens, so the CSSOM can build its rule
// tree and serialize preludes. Token and node layouts are engine/layout.zena's TOK_* and NODE_*.
import type { Engine } from './engine.ts';
import { NODE_SIZE, R_RULE, R_TOK, TOK_SIZE } from './engine.ts';
import { serializeNumber } from './serialize.ts';

// engine/tokenizer.zena's K_*.
export const K = {
	EOF: 0,
	Whitespace: 1,
	Ident: 2,
	Function: 3,
	AtKeyword: 4,
	Hash: 5,
	String: 6,
	BadString: 7,
	Url: 8,
	BadUrl: 9,
	Delim: 10,
	Number: 11,
	Percentage: 12,
	Dimension: 13,
	CDO: 14,
	CDC: 15,
	Colon: 16,
	Semicolon: 17,
	Comma: 18,
	LBracket: 19,
	RBracket: 20,
	LParen: 21,
	RParen: 22,
	LBrace: 23,
	RBrace: 24,
} as const;

export interface Token {
	kind: number;
	flags: number;
	/** The source text. */
	raw: string;
	/** The value with escapes decoded: an ident's name, a function's name, a string's contents, a unit. */
	value: string;
	/** A numeric token's number text. */
	num: string;
}

export interface RawDecl {
	type: 'decl';
	/** The name with escapes decoded. */
	name: string;
	/** The value's source text, trimmed, without `!important`. */
	value: string;
	important: boolean;
}

export interface RawRule {
	type: 'qualified' | 'at';
	/** An at-rule's name, escapes decoded and lowercased. */
	name: string;
	prelude: Token[];
	/** The prelude's source text, trimmed. */
	preludeText: string;
	/** The block's contents, or null for a statement at-rule. */
	block: RawItem[] | null;
}

export interface RawNested {
	type: 'nested';
	decls: RawDecl[];
}

export type RawItem = RawRule | RawDecl | RawNested;

const decoder = new TextDecoder();
const NK_QUALIFIED = 1;
const NK_AT = 2;
const NK_DECL = 3;
const NK_NESTED_DECLS = 4;
const NF_IMPORTANT = 1;

function readTokens(engine: Engine, bytes: Uint8Array): Token[] {
	const x = engine.x;
	const base = x.region(R_TOK);
	const count = x.regionLen(R_TOK) / TOK_SIZE;
	const view = new DataView(x.memory.buffer);
	const inBase = engine.inputAddr();
	const out: Token[] = [];
	for (let i = 0; i < count; i++) {
		const r = base + i * TOK_SIZE;
		const head = view.getInt32(r, true);
		const start = view.getInt32(r + 4, true);
		const end = view.getInt32(r + 8, true);
		const val = view.getInt32(r + 12, true);
		const valLen = view.getInt32(r + 16, true);
		const numLen = view.getInt32(r + 20, true);
		const kind = head & 0xff;
		out.push({
			kind,
			flags: head >> 8,
			raw: decoder.decode(bytes.subarray(start, end)),
			value: valLen > 0 ? engine.text(inBase + val, valLen) : '',
			num:
				kind === K.Number || kind === K.Percentage || kind === K.Dimension
					? decoder.decode(bytes.subarray(start, start + numLen))
					: '',
		});
	}
	return out;
}

/** Tokenizes text with the engine's tokenizer. The last token is EOF. */
export function tokenize(engine: Engine, text: string): Token[] {
	const len = engine.input(text);
	const bytes = new Uint8Array(engine.x.memory.buffer, engine.inputAddr(), len).slice();
	engine.check('tokenize', engine.x.tokenize(len));
	return readTokens(engine, bytes);
}

/** Parses text as a stylesheet (CSS Syntax 3's "parse a stylesheet", with CSS Nesting's blocks). */
export function parseSheet(engine: Engine, text: string): RawItem[] {
	const len = engine.input(text);
	const bytes = new Uint8Array(engine.x.memory.buffer, engine.inputAddr(), len).slice();
	engine.check('probeParse', engine.x.probeParse(len));
	return readItems(engine, bytes);
}

/**
 * Parses text as a declaration list (CSS Syntax 3's "parse a block's contents", as a style attribute is): the items
 * are the declarations, and nested declarations after a rule.
 */
export function parseDeclList(engine: Engine, text: string): RawItem[] {
	const len = engine.input(text);
	const bytes = new Uint8Array(engine.x.memory.buffer, engine.inputAddr(), len).slice();
	engine.check('probeParseDecls', engine.x.probeParseDecls(len));
	return readItems(engine, bytes);
}

/** The items of the parse in R_RULE, over the input's bytes. */
function readItems(engine: Engine, bytes: Uint8Array): RawItem[] {
	const tokens = readTokens(engine, bytes);
	const view = new DataView(engine.x.memory.buffer);
	const base = engine.x.region(R_RULE);
	const field = (n: number, f: number) => view.getInt32(base + n * NODE_SIZE + f, true);
	const tokStart = (i: number) => view.getInt32(engine.x.region(R_TOK) + i * TOK_SIZE + 4, true);
	const tokEnd = (i: number) => view.getInt32(engine.x.region(R_TOK) + i * TOK_SIZE + 8, true);
	const source = (first: number, end: number) =>
		first >= end ? '' : decoder.decode(bytes.subarray(tokStart(first), tokEnd(end - 1))).trim();
	// Read every node before walking: the walk calls nothing that touches the engine, but reads stay simple.
	const children = (n: number): RawItem[] => {
		const out: RawItem[] = [];
		for (let c = field(n, 8); c >= 0; c = field(c, 12)) {
			const item = node(c);
			if (item) out.push(item);
		}
		return out;
	};
	const node = (n: number): RawItem | null => {
		const head = field(n, 0);
		const kind = head & 0xff;
		const name = field(n, 16);
		const first = field(n, 20);
		const end = field(n, 24);
		const block = field(n, 28);
		switch (kind) {
			case NK_DECL:
				return {
					type: 'decl',
					name: tokens[name]!.value,
					value: source(first, end),
					important: ((head >> 8) & NF_IMPORTANT) !== 0,
				};
			case NK_NESTED_DECLS:
				return { type: 'nested', decls: children(n).filter((d) => d.type === 'decl') };
			case NK_QUALIFIED:
			case NK_AT:
				return {
					type: kind === NK_AT ? 'at' : 'qualified',
					name: kind === NK_AT ? tokens[name]!.value.toLowerCase() : '',
					prelude: tokens.slice(first, end),
					preludeText: source(first, end),
					block: block < 0 ? null : children(n),
				};
		}
		return null;
	};
	return children(0);
}

/** Splits tokens at top-level commas. */
export function splitCommas(tokens: Token[]): Token[][] {
	const out: Token[][] = [[]];
	let depth = 0;
	for (const t of tokens) {
		if (t.kind === K.EOF) break;
		if (
			t.kind === K.Function ||
			t.kind === K.LParen ||
			t.kind === K.LBracket ||
			t.kind === K.LBrace
		)
			depth++;
		// A stray closer closes nothing (CSS Syntax §5.4.7).
		else if ((t.kind === K.RParen || t.kind === K.RBracket || t.kind === K.RBrace) && depth > 0)
			depth--;
		if (t.kind === K.Comma && depth === 0) out.push([]);
		else out[out.length - 1]!.push(t);
	}
	return out;
}

/**
 * Tokens as normalized text: whitespace runs as one space and trimmed, no space just inside parentheses or before a
 * colon or comma, one space after them, identifiers and units lowercased, and numbers written as CSSOM writes them.
 */
export function normalizeTokens(tokens: Token[], lowercase = true): string {
	let out = '';
	let space = false;
	// The closers of the blocks still open, innermost last: the end of input closes them (CSS Syntax §5.4.8).
	const open: string[] = [];
	// Inside selector(), whitespace is kept as written (collapsed): `:` there starts a pseudo-class.
	let selectorDepth = 0;
	let depth = 0;
	for (const t of tokens) {
		if (t.kind === K.EOF) break;
		if (t.kind === K.Function || t.kind === K.LParen) open.push(')');
		else if (t.kind === K.LBracket) open.push(']');
		else if (t.kind === K.LBrace) open.push('}');
		else if (
			(t.kind === K.RParen || t.kind === K.RBracket || t.kind === K.RBrace) &&
			open[open.length - 1] === t.raw
		)
			open.pop();
		if (t.kind === K.Whitespace) {
			space = true;
			continue;
		}
		const closes = t.kind === K.RParen || t.kind === K.RBracket;
		const sticky = closes || t.kind === K.Colon || t.kind === K.Comma;
		const last = out[out.length - 1];
		const inSelector = selectorDepth > 0;
		if (
			out !== '' &&
			last !== '(' &&
			last !== '[' &&
			(inSelector ? space && !closes : !sticky && (space || last === ':' || last === ','))
		)
			out += ' ';
		space = false;
		out += tokenText(t, lowercase);
		if (t.kind === K.Function || t.kind === K.LParen || t.kind === K.LBracket) {
			depth++;
			if (selectorDepth === 0 && t.kind === K.Function && t.value.toLowerCase() === 'selector')
				selectorDepth = depth;
		} else if (closes && depth > 0) {
			if (depth === selectorDepth) selectorDepth = 0;
			depth--;
		}
	}
	return out + open.reverse().join('');
}

function tokenText(t: Token, lowercase: boolean): string {
	const low = (s: string) => (lowercase ? s.toLowerCase() : s);
	switch (t.kind) {
		case K.Ident:
			// Custom identifiers (`--foo`) are case-sensitive.
			return t.raw.startsWith('--') ? t.raw : low(t.raw);
		case K.Function:
			return `${low(t.raw.slice(0, -1))}(`;
		case K.Number:
			return serializeNumber(Number(t.num));
		case K.Percentage:
			return `${serializeNumber(Number(t.num))}%`;
		case K.Dimension:
			return `${serializeNumber(Number(t.num))}${low(t.raw.slice(t.num.length))}`;
	}
	return t.raw;
}
