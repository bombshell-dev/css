import type { Token } from '../src/token.ts';

/**
 * Reference parser: a literal transliteration of CSS Syntax Level 3
 * (editor's draft) section 5.5, "Parser Algorithms". It exists only as a test
 * oracle. Every output position is an index into the token array; index
 * `tokens.length` stands for the EOF token. Nothing is validated against a
 * grammar, so every construct is "valid in the current context".
 */

export type RefNode =
	| { type: 'qualified'; prelude: [number, number]; block: number; children: RefNode[] }
	| { type: 'at'; name: number; prelude: [number, number]; block: number; children: RefNode[] }
	| { type: 'decl'; name: number; value: [number, number]; important: boolean }
	| { type: 'nested-decls'; children: RefNode[] };
export interface RefSheet {
	type: 'sheet';
	children: RefNode[];
}

type Decl = Extract<RefNode, { type: 'decl' }>;
/** A rule, or a list of declarations. */
type BlockItem = RefNode | Decl[];
/** A component value: the token range `[first, end)` it spans. */
interface Value {
	first: number;
	end: number;
}

const MIRROR: Record<string, string> = { '{': '}', '[': ']', '(': ')' };

export function referenceParse(tokens: Token[]): RefSheet {
	let pos = 0;

	const EOF = 'EOF';
	const next = (): string => (pos < tokens.length ? tokens[pos]!.type : EOF);
	const isWs = (i: number) => tokens[i]!.type === 'whitespace';
	/** Consumes or discards the next token. The EOF token is never used up: the stream keeps returning it. */
	const advance = () => {
		if (pos < tokens.length) pos++;
	};

	/** Trim whitespace from both ends of a raw token range. */
	const trim = (first: number, end: number): [number, number] => {
		while (first < end && isWs(first)) first++;
		while (end > first && isWs(end - 1)) end--;
		return [first, end];
	};

	/** 5.5.1 Consume a stylesheet's contents. */
	function consumeStylesheetContents(): RefNode[] {
		const rules: RefNode[] = [];
		while (true) {
			const type = next();
			if (type === 'whitespace') {
				advance();
			} else if (type === EOF) {
				return rules;
			} else if (type === 'CDO' || type === 'CDC') {
				advance();
			} else if (type === 'at-keyword') {
				const rule = consumeAtRule(false);
				if (rule) rules.push(rule);
			} else {
				const rule = consumeQualifiedRule(undefined, false);
				if (rule) rules.push(rule);
			}
		}
	}

	/** 5.5.2 Consume an at-rule. */
	function consumeAtRule(nested: boolean): RefNode | undefined {
		const name = pos;
		advance();
		const preludeFirst = pos;
		while (true) {
			const type = next();
			if (type === 'semicolon' || type === EOF) {
				const end = pos;
				advance();
				return { type: 'at', name, prelude: trim(preludeFirst, end), block: -1, children: [] };
			} else if (type === '}') {
				if (nested) {
					return {
						type: 'at',
						name,
						prelude: trim(preludeFirst, pos),
						block: -1,
						children: [],
					};
				}
				advance();
			} else if (type === '{') {
				const block = pos;
				const children = materialize(consumeBlock());
				return { type: 'at', name, prelude: trim(preludeFirst, block), block, children };
			} else {
				consumeComponentValue();
			}
		}
	}

	/** 5.5.3 Consume a qualified rule. */
	function consumeQualifiedRule(stop: string | undefined, nested: boolean): RefNode | undefined {
		const preludeFirst = pos;
		const prelude: Value[] = [];
		while (true) {
			const type = next();
			if (type === EOF || type === stop) {
				return undefined;
			} else if (type === '}') {
				if (nested) return undefined;
				prelude.push(consumeToken());
			} else if (type === '{') {
				const significant = prelude.filter((v) => !isWs(v.first));
				const [a, b] = significant;
				const a0 = a && tokens[a.first];
				if (
					a0 &&
					a0.type === 'ident' &&
					a0.value.startsWith('--') &&
					b &&
					tokens[b.first]!.type === 'colon'
				) {
					if (nested) {
						consumeRemnantsOfBadDeclaration(true);
						return undefined;
					}
					consumeBlock();
					return undefined;
				}
				const block = pos;
				const children = materialize(consumeBlock());
				return { type: 'qualified', prelude: trim(preludeFirst, block), block, children };
			} else {
				prelude.push(consumeComponentValue());
			}
		}
	}

	/** 5.5.4 Consume a block. */
	function consumeBlock(): BlockItem[] {
		advance();
		const rules = consumeBlockContents();
		advance();
		return rules;
	}

	/** 5.5.5 Consume a block's contents. */
	function consumeBlockContents(): BlockItem[] {
		const rules: BlockItem[] = [];
		let decls: Decl[] = [];
		while (true) {
			const type = next();
			if (type === 'whitespace' || type === 'semicolon') {
				advance();
			} else if (type === EOF || type === '}') {
				// The extracted spec text omits this flush; without it trailing declarations would be lost.
				if (decls.length > 0) rules.push(decls);
				return rules;
			} else if (type === 'at-keyword') {
				if (decls.length > 0) {
					rules.push(decls);
					decls = [];
				}
				const rule = consumeAtRule(true);
				if (rule) rules.push(rule);
			} else {
				const mark = pos;
				const decl = consumeDeclaration(true);
				if (decl) {
					decls.push(decl);
				} else {
					pos = mark;
					const rule = consumeQualifiedRule('semicolon', true);
					if (rule) {
						if (decls.length > 0) {
							rules.push(decls);
							decls = [];
						}
						rules.push(rule);
					}
				}
			}
		}
	}

	/**
	 * Turn a block's contents into children: the first list of declarations
	 * stays as direct children, later lists become nested-decls rules
	 * (5.5.3, applied to at-rules as well).
	 */
	function materialize(items: BlockItem[]): RefNode[] {
		const children: RefNode[] = [];
		items.forEach((item, i) => {
			if (!Array.isArray(item)) children.push(item);
			else if (i === 0) children.push(...item);
			else children.push({ type: 'nested-decls', children: item });
		});
		return children;
	}

	/** 5.5.6 Consume a declaration. */
	function consumeDeclaration(nested: boolean): Decl | undefined {
		let name: number;
		if (next() === 'ident') {
			name = pos;
			advance();
		} else {
			consumeRemnantsOfBadDeclaration(nested);
			return undefined;
		}
		discardWhitespace();
		if (next() === 'colon') {
			advance();
		} else {
			consumeRemnantsOfBadDeclaration(nested);
			return undefined;
		}
		discardWhitespace();
		const first = pos;
		const value = consumeListOfComponentValues('semicolon', nested);
		let end = pos;
		let important = false;
		const significant = value.filter((v) => !isWs(v.first));
		if (significant.length >= 2) {
			const bang = significant[significant.length - 2]!;
			const imp = significant[significant.length - 1]!;
			const bangToken = tokens[bang.first]!;
			const impToken = tokens[imp.first]!;
			if (
				bangToken.type === 'delim' &&
				bangToken.value === '!' &&
				impToken.type === 'ident' &&
				impToken.value.toLowerCase() === 'important'
			) {
				end = bang.first;
				important = true;
				significant.length -= 2;
			}
		}
		const range = trim(first, end);
		const nameToken = tokens[name]!;
		const isCustomProperty = nameToken.type === 'ident' && nameToken.value.startsWith('--');
		if (isCustomProperty) {
			// The original text is the value's source segment; values stay token ranges.
		} else if (significant.some((v) => tokens[v.first]!.type === '{') && significant.length > 1) {
			return undefined;
		}
		return { type: 'decl', name, value: range, important };
	}

	/** 5.5.6 Consume the remnants of a bad declaration. */
	function consumeRemnantsOfBadDeclaration(nested: boolean): void {
		while (true) {
			const type = next();
			if (type === EOF || type === 'semicolon') {
				advance();
				return;
			} else if (type === '}') {
				if (nested) return;
				advance();
			} else {
				consumeComponentValue();
			}
		}
	}

	function discardWhitespace(): void {
		while (next() === 'whitespace') advance();
	}

	/** 5.5.7 Consume a list of component values. */
	function consumeListOfComponentValues(stop: string | undefined, nested: boolean): Value[] {
		const values: Value[] = [];
		while (true) {
			const type = next();
			if (type === EOF || type === stop) {
				return values;
			} else if (type === '}') {
				if (nested) return values;
				values.push(consumeToken());
			} else {
				values.push(consumeComponentValue());
			}
		}
	}

	/** 5.5.8 Consume a component value. */
	function consumeComponentValue(): Value {
		const type = next();
		if (type === '{' || type === '[' || type === '(') return consumeSimpleBlock();
		if (type === 'function') return consumeFunction();
		return consumeToken();
	}

	/** Consume a token (3.3 "consume a token", on an already-tokenized stream). */
	function consumeToken(): Value {
		const first = pos;
		advance();
		return { first, end: pos };
	}

	/** 5.5.9 Consume a simple block. */
	function consumeSimpleBlock(): Value {
		const first = pos;
		const ending = MIRROR[tokens[pos]!.type];
		advance();
		while (true) {
			const type = next();
			if (type === EOF || type === ending) {
				advance();
				return { first, end: pos };
			}
			consumeComponentValue();
		}
	}

	/** 5.5.10 Consume a function. */
	function consumeFunction(): Value {
		const first = pos;
		advance();
		while (true) {
			const type = next();
			if (type === EOF || type === ')') {
				advance();
				return { first, end: pos };
			}
			consumeComponentValue();
		}
	}

	return { type: 'sheet', children: consumeStylesheetContents() };
}
