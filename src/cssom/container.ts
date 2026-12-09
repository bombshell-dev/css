// CSS Conditional 5's @container preludes as the CSSOM serializes them (CSSContainerRule's conditionText,
// containerName, containerQuery and conditions; Element.matchContainer's query). The engine decides validity; this
// rewrites the text: known features and keywords in their canonical case with single spaces, style() features with
// their custom property names and values as written, and <general-enclosed> exactly as written.
import type { Engine } from './engine.ts';
import { serializeIdent } from './serialize.ts';
import { K, normalizeTokens, splitCommas, tokenize } from './syntax.ts';
import type { Token } from './syntax.ts';

/** One <container-condition>: its name ('' for none) and its query ('' for none), serialized. */
export interface ContainerCondition {
	name: string;
	query: string;
}

/** The conditions of an @container prelude, serialized; null when the engine rejects the prelude. */
export function containerConditions(e: Engine, text: string): ContainerCondition[] | null {
	if (e.check('compileContainer', e.x.probeContainer(e.input(text))) < 0) return null;
	return splitCommas(tokenize(e, text)).map((piece) => {
		const t = trim(piece);
		let name = '';
		const first = t[0];
		if (first?.kind === K.Ident && !KEYWORDS.has(first.value.toLowerCase())) {
			name = serializeIdent(first.value);
			t.shift();
		}
		return { name, query: serializeQuery(trim(t), 'size') };
	});
}

/** A condition list as text: each condition's name and query, comma-separated. */
export function conditionsText(conditions: ContainerCondition[]): string {
	return conditions.map((c) => [c.name, c.query].filter((s) => s !== '').join(' ')).join(', ');
}

const KEYWORDS = new Set(['not', 'and', 'or', 'none']);
const SIZE_FEATURES = new Set([
	'width',
	'height',
	'inline-size',
	'block-size',
	'aspect-ratio',
	'orientation',
]);
const SCROLL_FEATURES = new Set(['stuck', 'snapped', 'scrollable', 'scrolled']);
const MATH = new Set([
	'calc',
	'min',
	'max',
	'clamp',
	'round',
	'mod',
	'rem',
	'sin',
	'cos',
	'tan',
	'asin',
	'acos',
	'atan',
	'atan2',
	'pow',
	'sqrt',
	'hypot',
	'log',
	'exp',
	'abs',
	'sign',
	'progress',
	'random',
	'sibling-index',
	'sibling-count',
]);

type Mode = 'size' | 'scroll' | 'style';

function trim(tokens: Token[]): Token[] {
	let a = 0;
	let b = tokens.length;
	while (a < b && (tokens[a]!.kind === K.Whitespace || tokens[a]!.kind === K.EOF)) a++;
	while (b > a && (tokens[b - 1]!.kind === K.Whitespace || tokens[b - 1]!.kind === K.EOF)) b--;
	return tokens.slice(a, b);
}

function raw(tokens: Token[]): string {
	return tokens.map((t) => t.raw).join('');
}

function opens(t: Token): boolean {
	return (
		t.kind === K.Function || t.kind === K.LParen || t.kind === K.LBracket || t.kind === K.LBrace
	);
}

/** The index of the token closing the block opened at i, or the end. */
function closeOf(tokens: Token[], i: number): number {
	let depth = 0;
	for (let j = i; j < tokens.length; j++) {
		const t = tokens[j]!;
		if (opens(t)) depth++;
		else if (t.kind === K.RParen || t.kind === K.RBracket || t.kind === K.RBrace) {
			depth--;
			if (depth === 0) return j;
		}
	}
	return tokens.length;
}

/** A condition: blocks, functions and keywords, one space apart. */
function serializeQuery(tokens: Token[], mode: Mode): string {
	const parts: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]!;
		if (t.kind === K.Whitespace) continue;
		if (t.kind === K.LParen || t.kind === K.Function) {
			const c = closeOf(tokens, i);
			const inner = tokens.slice(i + 1, c);
			parts.push(
				t.kind === K.LParen
					? serializeParens(inner, mode)
					: serializeFunction({ fn: t, inner }, mode),
			);
			i = c;
		} else if (t.kind === K.Ident && KEYWORDS.has(t.value.toLowerCase())) {
			parts.push(t.value.toLowerCase());
		} else parts.push(t.raw);
	}
	return parts.join(' ');
}

/** `( ... )`: a nested condition, a feature, or <general-enclosed> as written. */
function serializeParens(inner: Token[], mode: Mode): string {
	const t = trim(inner);
	const first = t[0];
	if (
		first &&
		(first.kind === K.LParen ||
			(first.kind === K.Function && !MATH.has(first.value.toLowerCase())) ||
			(first.kind === K.Ident && first.value.toLowerCase() === 'not' && t.length > 1))
	)
		return `(${serializeQuery(t, mode)})`;
	const f = serializeFeature(t, mode);
	return f === null ? `(${raw(inner)})` : `(${f})`;
}

function serializeFunction({ fn, inner }: { fn: Token; inner: Token[] }, mode: Mode): string {
	const name = fn.value.toLowerCase();
	const sub: Mode | null =
		mode === 'size' && name === 'style'
			? 'style'
			: mode === 'size' && name === 'scroll-state'
				? 'scroll'
				: null;
	if (sub) {
		const t = trim(inner);
		const first = t[0];
		const condition =
			first?.kind === K.LParen ||
			(first?.kind === K.Ident && first.value.toLowerCase() === 'not' && t.length > 1);
		const body = condition ? serializeQuery(t, sub) : serializeFeature(t, sub);
		if (body !== null) return `${name}(${body})`;
	}
	return `${fn.raw}${raw(inner)})`;
}

/** A comparison operator starting at tokens[i]: its text and token count, or null. */
function opAt(tokens: Token[], i: number): [string, number] | null {
	const t = tokens[i];
	if (t?.kind !== K.Delim || !['<', '>', '='].includes(t.raw)) return null;
	const n = tokens[i + 1];
	if (t.raw !== '=' && n?.kind === K.Delim && n.raw === '=') return [`${t.raw}=`, 2];
	return [t.raw, 1];
}

/** The top-level items of tokens: function blocks whole, whitespace dropped, operators merged. */
function items(tokens: Token[]): { text: string; kind: 'op' | 'colon' | 'value'; token: Token }[] {
	const out: { text: string; kind: 'op' | 'colon' | 'value'; token: Token }[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]!;
		if (t.kind === K.Whitespace) continue;
		const op = opAt(tokens, i);
		if (op) {
			out.push({ text: op[0], kind: 'op', token: t });
			i += op[1] - 1;
		} else if (t.kind === K.Colon) out.push({ text: ':', kind: 'colon', token: t });
		else if (opens(t)) {
			const c = closeOf(tokens, i);
			out.push({ text: normalizeTokens(tokens.slice(i, c + 1), false), kind: 'value', token: t });
			i = c;
		} else out.push({ text: normalizeTokens([t]), kind: 'value', token: t });
	}
	return out;
}

/** A feature (size, scroll-state or style), or null when it is <general-enclosed>. */
function serializeFeature(tokens: Token[], mode: Mode): string | null {
	if (tokens.length === 0) return null;
	if (mode === 'style') return serializeStyleFeature(tokens);
	const known = mode === 'size' ? SIZE_FEATURES : SCROLL_FEATURES;
	const isName = (t: Token) => {
		if (t.kind !== K.Ident) return false;
		const n = t.value.toLowerCase();
		return known.has(mode === 'size' ? n.replace(/^(min|max)-/, '') : n);
	};
	const list = items(tokens);
	const first = list[0]!;
	if (list.length === 1) return isName(first.token) ? first.text : null;
	if (list[1]!.kind === 'colon') {
		if (!isName(first.token) || list.length < 3) return null;
		return `${first.text}: ${list
			.slice(2)
			.map((x) => x.text)
			.join(' ')}`;
	}
	// Ranges: `name op value`, `value op name`, `value op name op value`.
	const parts = list.map((x) => x.text);
	if (list.some((x) => x.kind === 'colon')) return null;
	const named = list.findIndex((x) => x.kind === 'value' && isName(x.token));
	if (named < 0 || mode !== 'size') return null;
	return parts.join(' ');
}

/** A style feature: `--name`, `--name: value` (the value as written, trimmed), or a range. */
function serializeStyleFeature(tokens: Token[]): string | null {
	const ops: number[] = [];
	let depth = 0;
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]!;
		if (opens(t)) depth++;
		else if (t.kind === K.RParen || t.kind === K.RBracket || t.kind === K.RBrace) depth--;
		else if (depth === 0 && opAt(tokens, i)) {
			ops.push(i);
			i += opAt(tokens, i)![1] - 1;
		}
	}
	if (ops.length > 0) {
		const out: string[] = [];
		let a = 0;
		for (const o of ops) {
			const operand = trim(tokens.slice(a, o));
			if (operand.length === 0) return null;
			const [text, n] = opAt(tokens, o)!;
			out.push(normalizeTokens(operand, false), text);
			a = o + n;
		}
		const last = trim(tokens.slice(a));
		if (last.length === 0) return null;
		out.push(normalizeTokens(last, false));
		return out.join(' ');
	}
	const first = tokens[0]!;
	if (first.kind !== K.Ident || !first.value.startsWith('--') || first.value.length < 3)
		return null;
	const rest = trim(tokens.slice(1));
	if (rest.length === 0) return first.raw;
	if (rest[0]!.kind !== K.Colon) return null;
	return `${first.raw}: ${raw(trim(rest.slice(1)))}`;
}
