// @scope (CSS Cascade 6 §2.5) for the CSSOM: a rule's prelude parsed as engine/flatten.zena's scopeRecord does.
// rules.ts's CSSScopeRule holds the result.
import { compileSelector } from './compile.ts';
import { K } from './syntax.ts';
import type { Token } from './syntax.ts';

/** An @scope prelude: its <scope-start> and <scope-end>, serialized, or null where absent. */
export interface ScopePrelude {
	start: string | null;
	end: string | null;
}

/** The selector text of the parenthesized block at t[i], and the index after it; null when there is none. */
function block(t: Token[], i: number): { text: string; next: number } | null {
	if (t[i]?.kind !== K.LParen) return null;
	let depth = 0;
	let j = i;
	for (; j < t.length; j++) {
		const k = t[j]!.kind;
		if (k === K.LParen || k === K.Function || k === K.LBracket || k === K.LBrace) depth++;
		else if (k === K.RParen || k === K.RBracket || k === K.RBrace) {
			depth--;
			if (depth === 0) break;
		}
	}
	if (j >= t.length) return null;
	const inner = t.slice(i + 1, j);
	// A pseudo-element can't be a scoping root or limit.
	if (inner.some((x, n) => x.kind === K.Colon && inner[n + 1]?.kind === K.Colon)) return null;
	return { text: inner.map((x) => x.raw).join(''), next: j + 1 };
}

/** An @scope prelude parsed, or null when it is invalid. */
export function parseScope(prelude: Token[]): ScopePrelude | null {
	const t = prelude.filter((x) => x.kind !== K.EOF);
	let i = 0;
	const skip = () => {
		while (t[i]?.kind === K.Whitespace) i++;
	};
	skip();
	let start: string | null = null;
	let end: string | null = null;
	if (t[i]?.kind === K.LParen) {
		const b = block(t, i);
		start = b && compileSelector(b.text, false);
		if (!b || start === null) return null;
		i = b.next;
		skip();
	}
	if (i < t.length) {
		if (t[i]!.kind !== K.Ident || t[i]!.value.toLowerCase() !== 'to') return null;
		i++;
		skip();
		const b = block(t, i);
		end = b && compileSelector(b.text, true, { scoped: true });
		if (!b || end === null) return null;
		i = b.next;
		skip();
		if (i < t.length) return null;
	}
	return { start, end };
}
