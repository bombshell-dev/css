import type { Token } from '../src/token.ts';
import { container, mediaText, supports } from './conditions.ts';
import type { FlatCondition, FlatDecl, FlatRule } from './flatten.ts';
import { probe } from './probe.ts';
import { reference } from './reference.ts';
import { referenceParse } from './reference-parser.ts';
import type { RefNode } from './reference-parser.ts';
import { refCompile } from './reference-selectors.ts';
import { compile, css as valueText } from './values.ts';

/**
 * Reference nesting expansion: walks the reference parser's tree and emits flat style rules, following CSS Nesting
 * (nested declarations rules sharing their parent's selectors, `&` as :is(parent), group rules in style rules), CSS Cascade 5 (<layer-name>) and CSS
 * Conditional. Validity of values and conditions is delegated to the engine-backed helpers (other slices' job). It
 * exists only as a test oracle; clarity over speed.
 */

const x = probe();

const CSS_WIDE = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);
const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/** 3.3 Preprocessing the input stream, as code points (the units token offsets count in). */
function preprocess(source: string): string[] {
	const out: string[] = [];
	for (let i = 0; i < source.length; i++) {
		const u = source.charCodeAt(i);
		const next = source.charCodeAt(i + 1);
		if (u === 0x0d) {
			if (next === 0x0a) i++;
			out.push('\n');
		} else if (u === 0x0c) {
			out.push('\n');
		} else if (u === 0) {
			out.push('�');
		} else if (u >= 0xd800 && u <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
			out.push(source.slice(i, i + 2));
			i++;
		} else if (u >= 0xd800 && u <= 0xdfff) {
			out.push('�');
		} else {
			out.push(source[i]!);
		}
	}
	return out;
}

class SplitError extends Error {
	constructor(selector: string) {
		super(`cannot split selector ${JSON.stringify(selector)} into its complex selectors`);
	}
}

interface Layer {
	/** The path joined with '.', anonymous segments as `<anon:k>`. */
	path: string;
	children: Map<string, Layer>;
}

interface Context {
	conditions: FlatCondition[];
	layer: Layer | null;
	/** The nearest ancestor style rule: the specificity of `&`. Null outside any style rule. */
	amp: number | null;
	/** The enclosing style rule's per-selector specificities, which its nested declarations rules share. */
	ampSpecs: number[];
	/** The nearest ancestor style rule's selector text, null outside any style rule or directly in @scope. */
	ampText: string | null;
	/** Enclosing @scope rules, outermost first, as FlatRule.scope prints each. */
	scope: string[];
}

/** The parenthesized block starting at tokens[i] (an open paren): its text and the index after it, or null. */
function parenBlock(
	{ tokens, source }: { tokens: Token[]; source: string },
	i: number,
): { text: string; next: number } | null {
	if (tokens[i]?.type !== '(') return null;
	let depth = 0;
	for (let j = i; j < tokens.length; j++) {
		const t = tokens[j]!.type;
		if (t === '(' || t === 'function' || t === '[' || t === '{') depth++;
		else if (t === ')' || t === ']' || t === '}') {
			depth--;
			if (depth === 0) {
				const inner = tokens.slice(i + 1, j);
				if (inner.some((x, k) => x.type === 'colon' && inner[k + 1]?.type === 'colon')) return null;
				const text =
					inner.length === 0 ? '' : source.slice(inner[0]!.start, inner[inner.length - 1]!.end);
				return { text, next: j + 1 };
			}
		}
	}
	return null;
}

/**
 * An @scope prelude (CSS Cascade 6 §2.5) as FlatRule.scope prints it, or null when invalid: <scope-start> a
 * selector list (`&` the enclosing style rule's), <scope-end> a selector list relative to :scope.
 */
function scopePrelude(prelude: string, ampText: string | null): string | null {
	const tokens = reference(prelude);
	let i = 0;
	const skip = () => {
		while (tokens[i]?.type === 'whitespace') i++;
	};
	skip();
	const parts: string[] = [];
	if (tokens[i]?.type === '(') {
		const b = parenBlock({ tokens, source: prelude }, i);
		const start = b && b.text.trim() !== '' ? refCompile(b.text) : null;
		if (!b || !start) return null;
		parts.push(`(${start.text})`);
		i = b.next;
		skip();
	} else if (ampText !== null) {
		parts.push(`(${ampText})`);
	}
	if (i < tokens.length) {
		const t = tokens[i]!;
		if (t.type !== 'ident' || t.value.toLowerCase() !== 'to') return null;
		i++;
		skip();
		const b = parenBlock({ tokens, source: prelude }, i);
		const end = b && b.text.trim() !== '' ? refCompile(b.text, { nested: true }) : null;
		if (!b || !end) return null;
		parts.push(`to (${end.text})`);
		i = b.next;
		skip();
		if (i < tokens.length) return null;
	}
	return parts.join(' ');
}

/**
 * The specificity of `&` for a style rule: the max over its complex selectors without a pseudo-element (they match
 * nothing in :is()), or 0 if none remain.
 */
function ampersandSpecificity(text: string, specificity: number[]): number {
	const tokens = reference(text);
	const pieces: Token[][] = [[]];
	let depth = 0;
	for (const t of tokens) {
		if (t.type === 'function' || t.type === '(' || t.type === '[') depth++;
		else if (t.type === ')' || t.type === ']') depth--;
		if (t.type === 'comma' && depth === 0) pieces.push([]);
		else pieces[pieces.length - 1]!.push(t);
	}
	if (pieces.length !== specificity.length) throw new SplitError(text);
	let max = 0;
	pieces.forEach((piece, i) => {
		const hasPseudoElement = piece.some((t, j) => {
			if (t.type !== 'colon') return false;
			const n = piece[j + 1];
			return (
				n?.type === 'colon' ||
				(n?.type === 'ident' && LEGACY_PSEUDO_ELEMENTS.has(n.value.toLowerCase()))
			);
		});
		if (!hasPseudoElement) max = Math.max(max, specificity[i]!);
	});
	return max;
}

export function referenceFlatten(source: string): FlatRule[] {
	const tokens = reference(source);
	const cps = preprocess(source);
	const sheet = referenceParse(tokens);
	const rules: FlatRule[] = [];
	let anonymous = 0;
	const root: Layer = { path: '', children: new Map() };

	/** The source text of the token range [first, end). */
	const text = ([first, end]: [number, number]): string =>
		first >= end ? '' : cps.slice(tokens[first]!.start, tokens[end - 1]!.end).join('');

	/** The decoded value of the ident or at-keyword token at index i. */
	const nameAt = (i: number): string => {
		const t = tokens[i]!;
		return t.type === 'ident' || t.type === 'at-keyword' ? t.value : '';
	};

	/** A valid declaration, or null when it is dropped. */
	function declaration(node: Extract<RefNode, { type: 'decl' }>): FlatDecl | null {
		const ident = nameAt(node.name);
		const name = ident.startsWith('--') ? ident : ident.toLowerCase();
		const value = compile(x, `${name}: ${text(node.value)}`);
		if (value === null) return null;
		return { name, value: valueText(value), important: node.important };
	}

	function declarations(nodes: RefNode[]): FlatDecl[] {
		const out: FlatDecl[] = [];
		for (const node of nodes) {
			if (node.type !== 'decl') continue;
			const d = declaration(node);
			if (d) out.push(d);
		}
		return out;
	}

	/** Emits the `&` rule for a nested declarations rule or a group rule's leading declarations. */
	function emitAmpersand(nodes: RefNode[], ctx: Context): void {
		emitDecls(declarations(nodes), ctx);
	}

	/** Emits the `&` rule for a list of valid declarations in a style rule context. */
	function emitDecls(decls: FlatDecl[], ctx: Context): void {
		if (ctx.amp === null || decls.length === 0) return;
		rules.push({
			selector: '&',
			specificity: ctx.ampSpecs,
			nested: true,
			conditions: ctx.conditions,
			layer: ctx.layer?.path ?? null,
			decls,
			...scoped(ctx),
		});
	}

	/** Finds or creates the layer for a block's prelude; null when the prelude is not a single valid layer name. */
	function enterLayer(prelude: [number, number], parent: Layer | null): Layer | null {
		const parentLayer = parent ?? root;
		const names = layerNames(prelude);
		if (names === null) return null;
		if (names.length === 0) {
			const segment = `<anon:${++anonymous}>`;
			return { path: join(parent, segment), children: new Map() };
		}
		let layer = parentLayer;
		for (const name of names) {
			let child = layer.children.get(name);
			if (!child) {
				child = { path: join(layer === root ? null : layer, name), children: new Map() };
				layer.children.set(name, child);
			}
			layer = child;
		}
		return layer;
	}

	/** An @layer block prelude's name segments ([] for an anonymous layer), or null when it is not a <layer-name>. */
	function layerNames(prelude: [number, number]): string[] | null {
		const parts = tokens.slice(prelude[0], prelude[1]);
		const names: string[] = [];
		for (let i = 0; i < parts.length; i++) {
			const t = parts[i]!;
			if (i % 2 === 0) {
				if (t.type !== 'ident' || CSS_WIDE.has(t.value.toLowerCase())) return null;
				names.push(t.value);
			} else if (t.type !== 'delim' || t.value !== '.') {
				return null;
			}
		}
		if (parts.length > 0 && parts.length % 2 === 0) return null;
		return names;
	}

	/** Whether rule node is kept (valid in its context): a selector that compiles, or an at-rule this expansion keeps. */
	function kept(node: RefNode, ctx: Context): boolean {
		if (node.type === 'qualified') {
			const opts = ctx.amp === null ? {} : { nested: true, parentSpecificity: ctx.amp };
			return refCompile(text(node.prelude), opts) !== null;
		}
		if (node.type !== 'at' || node.block < 0) return false;
		const prelude = text(node.prelude);
		switch (nameAt(node.name).toLowerCase()) {
			case 'media':
				return true;
			case 'container':
				return container(prelude) !== null;
			case 'supports':
				return supports(prelude) === true;
			case 'layer':
				return layerNames(node.prelude) !== null;
			case 'scope':
				return scopePrelude(prelude, ctx.ampText) !== null;
			default:
				return false;
		}
	}

	function scoped(ctx: Context): { scope?: string } {
		return ctx.scope.length > 0 ? { scope: ctx.scope.join(' / ') } : {};
	}

	function join(parent: Layer | null, segment: string): string {
		return parent ? `${parent.path}.${segment}` : segment;
	}

	function walk(nodes: RefNode[], ctx: Context): void {
		for (const node of nodes) {
			if (node.type === 'qualified') styleRule(node, ctx);
			else if (node.type === 'nested-decls') emitAmpersand(node.children, ctx);
			else if (node.type === 'at') atRule(node, ctx);
			// Top-level `decl` nodes cannot occur; a group rule's own are handled in groupBody.
		}
	}

	function styleRule(node: Extract<RefNode, { type: 'qualified' }>, ctx: Context): void {
		const result =
			ctx.amp !== null
				? refCompile(text(node.prelude), { nested: true, parentSpecificity: ctx.amp })
				: refCompile(text(node.prelude));
		if (!result) return;
		const inner: Context = {
			...ctx,
			amp: ampersandSpecificity(result.text, result.specificity),
			ampSpecs: result.specificity,
			ampText: result.text,
		};
		// CSS Syntax's consume a block's contents: every rule, kept or dropped, ends the pending list of declarations; a
		// list with no valid declaration is never made; and the style rule's declarations are the block's first item when
		// that item is a list. The parser's nested-decls nodes only mark where a rule ended a list.
		const items: (FlatDecl[] | RefNode)[] = [];
		let decls: FlatDecl[] = [];
		const flush = () => {
			if (decls.length > 0) items.push(decls);
			decls = [];
		};
		const add = (d: RefNode) => {
			const decl = d.type === 'decl' ? declaration(d) : null;
			if (decl) decls.push(decl);
		};
		for (const child of node.children) {
			if (child.type === 'decl') add(child);
			else if (child.type === 'nested-decls') child.children.forEach(add);
			else {
				flush();
				if (kept(child, inner)) items.push(child);
			}
		}
		flush();
		const own = Array.isArray(items[0]) ? (items.shift() as FlatDecl[]) : [];
		rules.push({
			selector: result.text,
			specificity: result.specificity,
			nested: false,
			conditions: ctx.conditions,
			layer: ctx.layer?.path ?? null,
			decls: own,
			...scoped(ctx),
		});
		for (const item of items) {
			if (Array.isArray(item)) emitDecls(item, inner);
			else walk([item], inner);
		}
	}

	/** A kept group rule: leading declarations (in a style rule context) then the child rules. */
	function groupBody(node: Extract<RefNode, { type: 'at' }>, ctx: Context): void {
		emitAmpersand(node.children, ctx);
		walk(
			node.children.filter((c) => c.type !== 'decl'),
			ctx,
		);
	}

	function atRule(node: Extract<RefNode, { type: 'at' }>, ctx: Context): void {
		if (node.block < 0) return;
		const prelude = text(node.prelude);
		switch (nameAt(node.name).toLowerCase()) {
			case 'media':
				groupBody(node, {
					...ctx,
					conditions: [...ctx.conditions, { kind: 'media', text: mediaText(prelude) }],
				});
				break;
			case 'container': {
				const list = container(prelude);
				if (list === null) return;
				const condition: FlatCondition = {
					kind: 'container',
					text: list.map((c) => c.text).join(', '),
				};
				groupBody(node, { ...ctx, conditions: [...ctx.conditions, condition] });
				break;
			}
			case 'supports':
				if (supports(prelude) === true) groupBody(node, ctx);
				break;
			case 'layer': {
				const layer = enterLayer(node.prelude, ctx.layer);
				if (layer === null) return;
				// An anonymous layer is never found again, so it needs no entry in its parent's children.
				groupBody(node, { ...ctx, layer });
				break;
			}
			case 'scope': {
				const scope = scopePrelude(prelude, ctx.ampText);
				if (scope === null) return;
				// Its rules are scoped style rules: nested ones whose `&` is :where(:scope), of no specificity.
				groupBody(node, {
					...ctx,
					amp: 0,
					ampSpecs: [0],
					ampText: null,
					scope: [...ctx.scope, scope],
				});
				break;
			}
			default:
				break;
		}
	}

	walk(sheet.children, {
		conditions: [],
		layer: null,
		amp: null,
		ampSpecs: [],
		ampText: null,
		scope: [],
	});
	return rules;
}
