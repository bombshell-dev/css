/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- the CSSOM's signatures and the TypeErrors they throw are WebIDL's, and builders take (rule, parent, context). */
// CSSOM's rule tree (https://drafts.csswg.org/cssom/#css-rules, CSS Nesting's CSSNestedDeclarations, CSS
// Conditional's CSSSupportsRule and CSSContainerRule, CSS Cascade 5's layer rules). Slice F's flat rule list drops
// the tree, so the CSSOM keeps its own beside it: built from slice A's parse, every piece validated and serialized by
// the engine (compile.ts). A sheet's cascade input is its source text until a script changes it, then the
// serialization of its rules.
import { conditionsText } from './container.ts';
import { CSS } from './css.ts';
import { parseCustomMedia } from './custom-media.ts';
import { parseScope } from './scope.ts';
import type { ScopePrelude } from './scope.ts';
import type { ContainerCondition } from './container.ts';
import {
	compileContainer,
	compileDecl,
	compileSelector,
	compileSupports,
	layerName,
	parseDecls,
	parser,
	parseRaw,
	setDecl,
} from './compile.ts';
import type { Decl, Namespace } from './compile.ts';
import {
	addDecl,
	CSSStyleDeclaration,
	CSSStyleProperties,
	declsOfBlock,
	serializeDecls,
	setDeclOwner,
} from './declaration.ts';
import { MediaList } from './media.ts';
import './rules-at.ts';
import './function.ts';
import { serializeUrl } from './serialize.ts';
import { K, normalizeTokens, splitCommas, tokenize } from './syntax.ts';
import type { RawItem, RawRule, Token } from './syntax.ts';
import {
	adopt,
	arity,
	CSSGroupingRule,
	CSSRule,
	CSSRuleList,
	NONE,
	atRules,
	ruleParsing,
	tagClasses,
} from './rule-base.ts';
import type { Parent } from './rule-base.ts';

export { CSSGroupingRule, CSSRule, CSSRuleList } from './rule-base.ts';

export class CSSStyleRule extends CSSGroupingRule {
	#selector: string;
	readonly #style: CSSStyleProperties;

	/** @internal */
	constructor(selector: string, decls: Decl[]) {
		super();
		this.#selector = selector;
		this.#style = new CSSStyleProperties(decls, { rule: this, changed: () => this._changed() });
	}

	get type(): number {
		return 1;
	}

	get selectorText(): string {
		return this.#selector;
	}

	set selectorText(text: string) {
		const p = this.parentRule;
		const inScope = p instanceof CSSGroupingRule && p._scopedChildren();
		const sheet = this.parentStyleSheet;
		const s = compileSelector(String(text), this._parent.nested(), {
			scoped: inScope,
			namespaces: sheet?._namespaces() ?? [],
		});
		if (s === null) return;
		this.#selector = s;
		this._changed();
	}

	get style(): CSSStyleProperties {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
	}

	override _nestedChildren(): boolean {
		return true;
	}

	override _scopedChildren(): boolean {
		return false;
	}

	override _inStyle(): boolean {
		return true;
	}

	_cssText(): string {
		let s = `${this.#selector} {`;
		const decls = serializeDecls(declsOfBlock(this.#style));
		const rules = this._rules.map((r) => r.cssText);
		if (decls === '' && rules.length === 0) return `${s} }`;
		if (rules.length === 0) return `${s} ${decls} }`;
		if (decls !== '') rules.unshift(decls);
		for (const r of rules) if (r !== '') s += `\n  ${r}`;
		return `${s}\n}`;
	}
}

export class CSSNestedDeclarations extends CSSRule {
	readonly #style: CSSStyleProperties;

	/** @internal */
	constructor(decls: Decl[]) {
		super();
		this.#style = new CSSStyleProperties(decls, { rule: this, changed: () => this._changed() });
	}

	get type(): number {
		return 0;
	}

	get style(): CSSStyleProperties {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
	}

	override _groupable(nested: boolean): boolean {
		return nested;
	}

	override _topLevel(): boolean {
		return false;
	}

	_cssText(): string {
		return serializeDecls(declsOfBlock(this.#style));
	}
}

export abstract class CSSConditionRule extends CSSGroupingRule {
	abstract get conditionText(): string;
}

export class CSSMediaRule extends CSSConditionRule {
	readonly #media: MediaList;

	/** @internal */
	constructor(media: string) {
		super();
		this.#media = new MediaList(media, () => this._changed());
	}

	get type(): number {
		return 4;
	}

	get media(): MediaList {
		return this.#media;
	}

	set media(text: string) {
		this.#media.mediaText = text;
	}

	get conditionText(): string {
		return this.#media.mediaText;
	}

	get matches(): boolean {
		return true;
	}

	_cssText(): string {
		return `@media ${this.#media.mediaText}${this._block()}`;
	}
}

export class CSSSupportsRule extends CSSConditionRule {
	readonly #condition: string;
	readonly #matches: boolean;

	/** @internal */
	constructor(condition: string, matches: boolean) {
		super();
		this.#condition = condition;
		this.#matches = matches;
	}

	get type(): number {
		return 12;
	}

	get conditionText(): string {
		return this.#condition;
	}

	get matches(): boolean {
		return this.#matches;
	}

	_cssText(): string {
		return `@supports ${this.#condition}${this._block()}`;
	}
}

export class CSSContainerRule extends CSSConditionRule {
	readonly #conditions: ContainerCondition[];

	/** @internal */
	constructor(conditions: ContainerCondition[]) {
		super();
		this.#conditions = conditions;
	}

	get type(): number {
		return 0;
	}

	/** The name of the only condition, '' with several. */
	get containerName(): string {
		return this.#conditions.length === 1 ? this.#conditions[0]!.name : '';
	}

	/** The query of the only condition, '' with several. */
	get containerQuery(): string {
		return this.#conditions.length === 1 ? this.#conditions[0]!.query : '';
	}

	get conditions(): readonly ContainerCondition[] {
		return this.#conditions.map((c) => ({ ...c }));
	}

	get conditionText(): string {
		return conditionsText(this.#conditions);
	}

	_cssText(): string {
		return `@container ${this.conditionText}${this._block()}`;
	}
}

export class CSSScopeRule extends CSSGroupingRule {
	readonly #start: string | null;
	readonly #end: string | null;

	/** @internal */
	constructor(start: string | null, end: string | null) {
		super();
		this.#start = start;
		this.#end = end;
	}

	get type(): number {
		return 0;
	}

	get start(): string | null {
		return this.#start;
	}

	override _nestedChildren(): boolean {
		return true;
	}

	override _scopedChildren(): boolean {
		return true;
	}

	get end(): string | null {
		return this.#end;
	}

	_cssText(): string {
		const start = this.#start === null ? '' : ` (${this.#start})`;
		const end = this.#end === null ? '' : ` to (${this.#end})`;
		return `@scope${start}${end}${this._block()}`;
	}
}

export class CSSCustomMediaRule extends CSSRule {
	readonly #name: string;
	readonly #query: boolean | MediaList;

	/** @internal */
	constructor(name: string, query: boolean | string) {
		super();
		this.#name = name;
		this.#query = typeof query === 'boolean' ? query : new MediaList(query, () => this._changed());
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	get query(): boolean | MediaList {
		return this.#query;
	}

	_cssText(): string {
		const q = typeof this.#query === 'boolean' ? String(this.#query) : this.#query.mediaText;
		return `@custom-media ${this.#name}${q === '' ? '' : ` ${q}`};`;
	}
}

export class CSSLayerBlockRule extends CSSGroupingRule {
	readonly #name: string;

	/** @internal */
	constructor(name: string) {
		super();
		this.#name = name;
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	_cssText(): string {
		return `@layer${this.#name === '' ? '' : ` ${this.#name}`}${this._block()}`;
	}
}

export class CSSLayerStatementRule extends CSSRule {
	readonly #names: readonly string[];

	/** @internal */
	constructor(names: string[]) {
		super();
		this.#names = Object.freeze(names);
	}

	get type(): number {
		return 0;
	}

	get nameList(): readonly string[] {
		return this.#names;
	}

	_cssText(): string {
		return `@layer ${this.#names.join(', ')};`;
	}
}

export class CSSImportRule extends CSSRule {
	readonly #href: string;
	readonly #media: MediaList;
	readonly #layer: string | null;
	readonly #supports: string | null;
	readonly #scope: string | null;

	/** @internal */
	constructor(
		href: string,
		media: string,
		layer: string | null,
		supports: string | null,
		scope: string | null,
	) {
		super();
		this.#href = href;
		this.#media = new MediaList(media, () => this._changed());
		this.#layer = layer;
		this.#supports = supports;
		this.#scope = scope;
	}

	get type(): number {
		return 3;
	}

	get href(): string {
		return this.#href;
	}

	get media(): MediaList {
		return this.#media;
	}

	get layerName(): string | null {
		return this.#layer;
	}

	get supportsText(): string | null {
		return this.#supports;
	}

	#sheet: CSSStyleSheet | undefined;

	/**
	 * The imported sheet: what the host's loader gives for the URL, or an empty sheet when it gives nothing. None when
	 * the supports() condition is false, since the sheet then must not be fetched (CSS Cascade 5 §2.1).
	 */
	get styleSheet(): CSSStyleSheet | null {
		if (this.#supports !== null && !CSS.supports(this.#supports)) return null;
		if (!this.#sheet) {
			const base = this.parentStyleSheet?.href ?? sheetHost.base();
			let href: string;
			try {
				href = new URL(this.#href, base).href;
			} catch {
				href = this.#href;
			}
			constructing = true;
			try {
				this.#sheet = new CSSStyleSheet();
			} finally {
				constructing = false;
			}
			this.#sheet._import(this, href, this.#media, sheetHost.load(href) ?? '');
		}
		return this.#sheet;
	}

	override _groupable(): boolean {
		return false;
	}

	_cssText(): string {
		let s = `@import ${serializeUrl(this.#href)}`;
		if (this.#layer !== null) s += this.#layer === '' ? ' layer' : ` layer(${this.#layer})`;
		if (this.#scope !== null) s += ` ${this.#scope}`;
		if (this.#supports !== null) s += ` supports(${this.#supports})`;
		if (this.#media.mediaText !== '') s += ` ${this.#media.mediaText}`;
		return `${s};`;
	}
}

export class CSSNamespaceRule extends CSSRule {
	readonly #uri: string;
	readonly #prefix: string;

	/** @internal */
	constructor(prefix: string, uri: string) {
		super();
		this.#prefix = prefix;
		this.#uri = uri;
	}

	get type(): number {
		return 10;
	}

	get namespaceURI(): string {
		return this.#uri;
	}

	get prefix(): string {
		return this.#prefix;
	}

	override _groupable(): boolean {
		return false;
	}

	_cssText(): string {
		return `@namespace ${this.#prefix === '' ? '' : `${this.#prefix} `}${serializeUrl(this.#uri)};`;
	}
}

// ---- Building rules from the parse ----

const nonWs = (tokens: Token[]) =>
	tokens.filter((t) => t.kind !== K.Whitespace && t.kind !== K.EOF);

/** Declarations from raw items, compiled; invalid ones dropped. */
function decls(items: RawItem[]): Decl[] {
	const out: Decl[] = [];
	for (const i of items) {
		if (i.type !== 'decl') continue;
		const d = compileDecl(i.name, i.value, i.important);
		if (d) for (const x of d) setDecl(out, x);
	}
	return out;
}

/**
 * A block's child rules. nested: inside a style rule (directly or through group rules).
 *
 * Declarations are one run until a rule that is valid in the context follows them (CSS Syntax 3's "consume a block's
 * contents" wraps the run in a nested declarations rule only then), so declarations on either side of a dropped rule
 * share one CSSNestedDeclarations.
 */
function childRules(block: RawItem[], nested: boolean, group: boolean): CSSRule[] {
	const out: CSSRule[] = [];
	let tail: CSSNestedDeclarations | null = null;
	if (nested && group) {
		const own = decls(block);
		if (own.length > 0) out.push((tail = new CSSNestedDeclarations(own)));
	}
	for (const item of block) {
		if (item.type === 'decl') continue;
		if (item.type === 'nested') {
			if (!nested) continue;
			const d = decls(item.decls);
			if (d.length === 0) continue;
			if (tail) for (const x of d) addDecl(tail.style, x);
			else out.push((tail = new CSSNestedDeclarations(d)));
			continue;
		}
		// @import and @namespace are only allowed at the top level of a sheet.
		if (item.type === 'at' && (item.name === 'import' || item.name === 'namespace')) continue;
		const r = buildRule(item, nested);
		if (r) {
			out.push(r);
			tail = null;
		}
	}
	return out;
}

function buildStyle(raw: RawRule, nested: boolean): CSSStyleRule | null {
	if (!raw.block) return null;
	const selector = compileSelector(raw.preludeText, nested, { scoped, namespaces });
	if (selector === null) return null;
	const own = decls(raw.block);
	// Rules nested in a style rule aren't scoped style rules, even inside @scope.
	const outer = scoped;
	const outerStyle = inStyle;
	scoped = false;
	inStyle = true;
	const rule = new CSSStyleRule(selector, own);
	// The declarations after a dropped rule continue the run before it: they are the rule's own until a valid rule
	// follows, and then one nested declarations rule holds them.
	let tail: CSSNestedDeclarations | null = null;
	for (const item of raw.block) {
		if (item.type === 'decl') continue;
		if (item.type === 'nested') {
			const d = decls(item.decls);
			if (d.length === 0) continue;
			if (rule._rules.length === 0) for (const x of d) addDecl(rule.style, x);
			else if (tail) for (const x of d) addDecl(tail.style, x);
			else rule._rules.push((tail = new CSSNestedDeclarations(d)));
			continue;
		}
		const r = buildRule(item, true);
		if (r) {
			rule._rules.push(r);
			tail = null;
		}
	}
	scoped = outer;
	inStyle = outerStyle;
	setDeclOwner(rule.style, { rule, changed: () => rule._changed() });
	return rule;
}

function withChildren<R extends CSSGroupingRule>(rule: R, raw: RawRule, nested: boolean): R {
	rule._rules = childRules(raw.block!, nested, true);
	return rule;
}

/** The @namespace rules style rules being built are in the scope of. */
let namespaces: readonly Namespace[] = [];

/** Whether the rules being built are an @scope rule's: their style rules' selectors serialize relative to :scope. */
let scoped = false;

/** Whether the rules being built are a style rule's, or inside one, through group rules or not. */
let inStyle = false;

/** One raw rule as a CSSOM rule, or null when it is invalid or of a kind the CSSOM doesn't keep. */
function buildRule(raw: RawRule, nested: boolean): CSSRule | null {
	if (raw.type === 'qualified') return buildStyle(raw, nested);
	const builder = atRules.get(raw.name.toLowerCase());
	// A rule inside @scope is nested for its declarations and selectors, but only a style rule's descendants hold
	// at-rules that style rules can't (@keyframes, @page, @position-try).
	if (builder) return builder(raw, inStyle);
	switch (raw.name.toLowerCase()) {
		case 'media':
			if (!raw.block) return null;
			return withChildren(new CSSMediaRule(raw.preludeText), raw, nested);
		case 'supports': {
			if (!raw.block) return null;
			const s = compileSupports(raw.preludeText);
			if (!s) return null;
			return withChildren(new CSSSupportsRule(s.text, s.matches), raw, nested);
		}
		case 'container': {
			if (!raw.block) return null;
			const c = compileContainer(raw.preludeText);
			if (!c) return null;
			return withChildren(new CSSContainerRule(c), raw, nested);
		}
		case 'layer': {
			if (raw.block) {
				const name = nonWs(raw.prelude).length === 0 ? '' : layerName(raw.prelude);
				if (name === null) return null;
				return withChildren(new CSSLayerBlockRule(name), raw, nested);
			}
			const names = splitCommas(raw.prelude).map(layerName);
			if (names.length === 0 || names.some((n) => n === null)) return null;
			return new CSSLayerStatementRule(names as string[]);
		}
		case 'scope': {
			const s = raw.block ? parseScope(raw.prelude) : null;
			if (!s) return null;
			const rule = new CSSScopeRule(s.start, s.end);
			// Its style rules are scoped ones, relative as nested rules are; its own declarations apply to :scope.
			const outer = scoped;
			scoped = true;
			rule._rules = childRules(raw.block!, true, true);
			scoped = outer;
			return rule;
		}
		case 'custom-media': {
			const c = nested || raw.block ? null : parseCustomMedia(raw.prelude);
			return c && new CSSCustomMediaRule(c.name, c.query);
		}
		case 'import':
			return nested || raw.block ? null : buildImport(raw.prelude);
		case 'namespace':
			return nested || raw.block ? null : buildNamespace(raw.prelude);
	}
	return null;
}

/** The index of the token that closes the block opened just before tokens[from], or -1. */
function closer(tokens: Token[], from: number): number {
	let depth = 1;
	for (let i = from; i < tokens.length; i++) {
		const k = tokens[i]!.kind;
		if (k === K.Function || k === K.LParen || k === K.LBracket || k === K.LBrace) depth++;
		else if ((k === K.RParen || k === K.RBracket || k === K.RBrace) && --depth === 0) return i;
	}
	return -1;
}

/** An @import's scope as written back: `scope`, or `scope(<scope-start>? [to <scope-end>]?)` serialized. */
function scopeText(s: ScopePrelude): string {
	const parts = [s.start === null ? '' : `(${s.start})`, s.end === null ? '' : `to (${s.end})`];
	const inner = parts.filter((x) => x !== '').join(' ');
	return inner === '' ? 'scope' : `scope(${inner})`;
}

function buildImport(prelude: Token[]): CSSImportRule | null {
	const t = prelude.filter((x) => x.kind !== K.EOF);
	let i = 0;
	const skip = () => {
		while (t[i]?.kind === K.Whitespace) i++;
	};
	skip();
	const first = t[i];
	if (!first) return null;
	let href: string;
	if (first.kind === K.String || first.kind === K.Url) href = first.value;
	else if (
		first.kind === K.Function &&
		first.value.toLowerCase() === 'url' &&
		t[i + 1]?.kind === K.String
	) {
		href = t[i + 1]!.value;
		i += 2;
		while (t[i] && t[i]!.kind !== K.RParen) i++;
	} else return null;
	i++;
	skip();
	let layer: string | null = null;
	let scope: string | null = null;
	let supports: string | null = null;
	// `layer`, `scope` and `supports()` are `||` (CSS Cascade 6 §2.4): each at most once, in any order.
	for (;;) {
		const x = t[i];
		const name = x && (x.kind === K.Ident || x.kind === K.Function) ? x.value.toLowerCase() : '';
		if (layer === null && name === 'layer') {
			if (x!.kind === K.Ident) {
				layer = '';
				i++;
			} else {
				const start = i + 1;
				let end = start;
				while (t[end] && t[end]!.kind !== K.RParen) end++;
				const n = layerName(t.slice(start, end));
				// An invalid layer() isn't a layer: it and what follows are the media query list (which it makes invalid).
				if (n === null) break;
				layer = n;
				i = end + 1;
			}
		} else if (scope === null && name === 'scope') {
			if (x!.kind === K.Ident) {
				scope = 'scope';
				i++;
			} else {
				const start = i + 1;
				const end = closer(t, start);
				const prelude = end < 0 ? null : parseScope(t.slice(start, end));
				if (!prelude) return null;
				scope = scopeText(prelude);
				i = end + 1;
			}
		} else if (supports === null && name === 'supports' && x!.kind === K.Function) {
			const start = i + 1;
			const end = closer(t, start);
			if (end < 0) break;
			// As declared: CSSOM serializes no supports() text of its own, and WPT keeps `display:block` as written.
			supports = t
				.slice(start, end)
				.map((y) => y.raw)
				.join('')
				.trim();
			i = end + 1;
		} else break;
		skip();
	}
	const media = t
		.slice(i)
		.map((x) => x.raw)
		.join('');
	return new CSSImportRule(href, media.trim(), layer, supports, scope);
}

function buildNamespace(prelude: Token[]): CSSNamespaceRule | null {
	const t = nonWs(prelude);
	let prefix = '';
	let i = 0;
	if (t[0]?.kind === K.Ident) {
		prefix = t[0].value;
		i = 1;
	}
	const u = t[i];
	if (!u) return null;
	if ((u.kind === K.String || u.kind === K.Url) && t.length === i + 1)
		return new CSSNamespaceRule(prefix, u.value);
	// url("…"): the function with one string argument.
	if (
		u.kind === K.Function &&
		u.value.toLowerCase() === 'url' &&
		t[i + 1]?.kind === K.String &&
		t[i + 2]?.kind === K.RParen &&
		t.length === i + 3
	)
		return new CSSNamespaceRule(prefix, t[i + 1]!.value);
	return null;
}

/** Whether nothing but whitespace follows the text's first rule (which ends at its block or, a statement, at `;`). */
function oneRule(text: string): boolean {
	const tokens = tokenize(parser(), text);
	let depth = 0;
	for (const [i, t] of tokens.entries()) {
		if (
			t.kind === K.LBrace ||
			t.kind === K.LParen ||
			t.kind === K.LBracket ||
			t.kind === K.Function
		)
			depth++;
		else if (t.kind === K.RBrace || t.kind === K.RParen || t.kind === K.RBracket) depth--;
		const end = depth === 0 && (t.kind === K.RBrace || t.kind === K.Semicolon);
		if (end) return tokens.slice(i + 1).every((x) => x.kind === K.Whitespace || x.kind === K.EOF);
	}
	return true;
}

/** CSSOM's parse a CSS rule: exactly one rule, or (nested) a non-empty declaration list. */
function parseOneRule(
	text: string,
	nested: boolean,
	sheet: CSSStyleSheet | null,
	inScope = false,
	inStyleRule = false,
): CSSRule {
	const saved = namespaces;
	const outer = scoped;
	const outerStyle = inStyle;
	namespaces = sheet?._namespaces() ?? [];
	scoped = inScope;
	inStyle = inStyleRule;
	try {
		return parseOne(text, nested);
	} finally {
		namespaces = saved;
		scoped = outer;
		inStyle = outerStyle;
	}
}

function parseOne(text: string, nested: boolean): CSSRule {
	const items = parseRaw(text);
	const rules = items.filter((i): i is RawRule => i.type === 'qualified' || i.type === 'at');
	if (rules.length === 1 && items.length === 1 && oneRule(text)) {
		const r = buildRule(rules[0]!, nested);
		if (r) return r;
		// A rule that parses on its own but not in a style rule isn't a syntax error: it can't go there (CSSOM's
		// insert a CSS rule).
		if (inStyle && rules[0]!.type === 'at') {
			inStyle = false;
			const alone = buildRule(rules[0]!, false);
			inStyle = true;
			if (alone) throw new DOMException('Not allowed in this rule', 'HierarchyRequestError');
		}
	}
	if (nested && rules.length === 0) {
		const d = parseDecls(text);
		if (d.length > 0) return new CSSNestedDeclarations(d);
	}
	throw new DOMException(`Failed to parse the rule '${text}'`, 'SyntaxError');
}

// ---- Style sheets ----

/** What a sheet tells its owner. */
export interface SheetOwner {
	node: unknown;
	changed(): void;
}

let constructing = false;

export class CSSStyleSheet {
	/** @internal */
	_rules: CSSRule[] = [];
	#list: CSSRuleList | undefined;
	#source: string | null = '';
	#owner: SheetOwner | null = null;
	#media: MediaList;
	#disabled = false;
	readonly #constructed: boolean;
	#title: string | null = null;
	#href: string | null = null;
	#ownerRule: CSSImportRule | null = null;

	constructor(options: { media?: string | MediaList; disabled?: boolean; baseURL?: string } = {}) {
		if (options.baseURL !== undefined) {
			try {
				new URL(String(options.baseURL), sheetHost.base());
			} catch {
				throw new DOMException(
					`${String(options.baseURL)} is not a valid base URL`,
					'NotAllowedError',
				);
			}
		}
		this.#constructed = !constructing;
		const media = options.media;
		this.#media = new MediaList(
			media === undefined ? '' : typeof media === 'string' ? media : media.mediaText,
			() => this._changed(),
		);
		this.#disabled = options.disabled === true;
	}

	get type(): string {
		return 'text/css';
	}

	get href(): string | null {
		return this.#href;
	}

	get ownerNode(): unknown {
		return this.#owner?.node ?? null;
	}

	get ownerRule(): CSSRule | null {
		return this.#ownerRule;
	}

	get parentStyleSheet(): CSSStyleSheet | null {
		return this.#ownerRule?.parentStyleSheet ?? null;
	}

	get title(): string | null {
		return this.#title;
	}

	get media(): MediaList {
		return this.#media;
	}

	set media(text: string) {
		this.#media.mediaText = text;
	}

	get disabled(): boolean {
		return this.#disabled;
	}

	set disabled(v: boolean) {
		this.#disabled = Boolean(v);
		this.#owner?.changed();
	}

	get cssRules(): CSSRuleList {
		this.#list ??= new CSSRuleList(this._rules);
		return this.#list;
	}

	get rules(): CSSRuleList {
		return this.cssRules;
	}

	insertRule(...args: [rule: string, index?: number]): number {
		arity(args, 1, 'insertRule');
		const [rule, index = 0] = args;
		const i = index >>> 0;
		if (i > this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const r = parseOneRule(String(rule), false, this);
		if (r instanceof CSSImportRule && this.#constructed)
			throw new DOMException('@import is not allowed in a constructed sheet', 'SyntaxError');
		const before = this._rules.slice(0, i);
		const after = this._rules.slice(i);
		const early = (x: CSSRule) =>
			x instanceof CSSImportRule ||
			x instanceof CSSNamespaceRule ||
			x instanceof CSSLayerStatementRule;
		if (
			r instanceof CSSImportRule &&
			before.some((x) => !(x instanceof CSSImportRule || x instanceof CSSLayerStatementRule))
		)
			throw new DOMException('@import must come first', 'HierarchyRequestError');
		if (r instanceof CSSNamespaceRule && before.some((x) => !early(x)))
			throw new DOMException('@namespace must come before other rules', 'HierarchyRequestError');
		// @layer statements may come before @import (CSS Cascade 5 §2).
		if (
			!(r instanceof CSSImportRule || r instanceof CSSLayerStatementRule) &&
			after.some((x) => x instanceof CSSImportRule)
		)
			throw new DOMException('Rules cannot come before @import', 'HierarchyRequestError');
		if (!early(r) && after.some((x) => x instanceof CSSNamespaceRule))
			throw new DOMException('Rules cannot come before @namespace', 'HierarchyRequestError');
		if (!r._topLevel()) throw new DOMException('Not allowed in a sheet', 'HierarchyRequestError');
		this._rules.splice(i, 0, r);
		adopt(r, this.#childParent());
		this._changed();
		return i;
	}

	deleteRule(...args: [index: number]): void {
		arity(args, 1, 'deleteRule');
		const i = args[0] >>> 0;
		if (i >= this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		if (
			this._rules[i] instanceof CSSNamespaceRule &&
			this._rules.some((x) => !(x instanceof CSSImportRule || x instanceof CSSNamespaceRule))
		)
			throw new DOMException('@namespace rules can only be deleted alone', 'InvalidStateError');
		const [r] = this._rules.splice(i, 1);
		r!._parent = NONE;
		this._changed();
	}

	addRule(selector = 'undefined', style = 'undefined', index?: number): number {
		this.insertRule(`${selector} { ${style} }`, index ?? this._rules.length);
		return -1;
	}

	removeRule(index = 0): void {
		this.deleteRule(index);
	}

	replaceSync(text: string): void {
		if (!this.#constructed)
			throw new DOMException('Only constructed sheets can be replaced', 'NotAllowedError');
		this.#load(String(text), true);
		this.#owner?.changed();
	}

	replace(text: string): Promise<CSSStyleSheet> {
		try {
			this.replaceSync(text);
			return Promise.resolve(this);
		} catch (error) {
			return Promise.reject(error);
		}
	}

	#childParent(): Parent {
		return { sheet: () => this, rule: () => null, nested: () => false };
	}

	#load(text: string, constructed: boolean): void {
		const items = parseRaw(text);
		const rules: CSSRule[] = [];
		const declared: Namespace[] = [];
		const saved = namespaces;
		namespaces = declared;
		// @import and @namespace count only before every other rule (but @layer statements).
		let early = true;
		try {
			for (const item of items) {
				if (item.type !== 'qualified' && item.type !== 'at') continue;
				const r = buildRule(item, false);
				if (!r) continue;
				if (r instanceof CSSImportRule || r instanceof CSSNamespaceRule) {
					if (!early || (constructed && r instanceof CSSImportRule)) continue;
					if (r instanceof CSSNamespaceRule)
						declared.push({ prefix: r.prefix, uri: r.namespaceURI });
				} else if (!(r instanceof CSSLayerStatementRule)) early = false;
				rules.push(r);
			}
		} finally {
			namespaces = saved;
		}
		// The rules replaced leave the sheet.
		for (const r of this._rules) r._parent = NONE;
		this._rules.splice(0, this._rules.length, ...rules);
		for (const r of rules) adopt(r, this.#childParent());
		this.#source = text;
	}

	/** @internal The sheet's @namespace rules, in order. */
	_namespaces(): Namespace[] {
		return this._rules.flatMap((r) =>
			r instanceof CSSNamespaceRule ? [{ prefix: r.prefix, uri: r.namespaceURI }] : [],
		);
	}

	/** @internal */
	_changed(): void {
		this.#source = null;
		this.#owner?.changed();
	}

	/** @internal */
	/** @internal An @import's sheet: its rule, URL, media (the rule's) and text. */
	_import(rule: CSSImportRule, href: string, media: MediaList, text: string): void {
		this.#ownerRule = rule;
		this.#href = href;
		this.#media = media;
		this.#load(text, false);
	}

	/** @internal */
	_setHref(href: string | null): void {
		this.#href = href;
	}

	_init(text: string, owner: SheetOwner | null, title: string | null, media: string): void {
		this.#owner = owner;
		this.#title = title;
		this.#media = new MediaList(media, () => this._changed());
		this.#load(text, false);
	}

	/** @internal The text the cascade reads: the source until a script changes the rules. */
	_text(): string {
		return this.#source ?? this._rules.map((r) => r.cssText).join('\n');
	}

	/** @internal */
	_setOwner(owner: SheetOwner | null): void {
		this.#owner = owner;
	}
}

/** What the host gives the CSSOM: the base URL of a document's sheets, and the text of a sheet at a URL. */
export interface SheetHost {
	base(): string;
	load(href: string): string | null;
}

const sheetHost: SheetHost = { base: () => 'about:blank', load: () => null };

/** Sets how @import rules find their sheets. */
export function setSheetHost(host: SheetHost): void {
	sheetHost.base = host.base;
	sheetHost.load = host.load;
}

/** A sheet for a `<style>` element (or any owner node), parsed from its text. */
export function createSheet(
	text: string,
	owner: SheetOwner,
	title: string | null = null,
	media = '',
): CSSStyleSheet {
	constructing = true;
	try {
		const sheet = new CSSStyleSheet();
		sheet._init(text, owner, title, media);
		return sheet;
	} finally {
		constructing = false;
	}
}

/** The text a sheet gives the cascade. */
export function sheetText(sheet: CSSStyleSheet): string {
	return cascadeText(sheet, sheet.href === null ? [] : [sheet.href]);
}

/** How deep imports nest before the cascade stops loading them. */
const MAX_IMPORT_DEPTH = 32;

/**
 * A sheet's text with each @import replaced by its sheet inlined where it stands (docs/contracts.md#imported-sheets),
 * chain holding the URLs of the sheets importing it.
 */
function cascadeText(sheet: CSSStyleSheet, chain: readonly string[]): string {
	if (!sheet._rules.some((r) => r instanceof CSSImportRule)) return sheet._text();
	return sheet._rules
		.map((r) => (r instanceof CSSImportRule ? importText(r, chain) : r.cssText))
		.join('\n');
}

/**
 * An @import inlined: its prelude, then its sheet as a block. A sheet that would import one of the sheets importing
 * it is a cycle and contributes no rules, as one that fails to load; its layer is still declared.
 */
function importText(rule: CSSImportRule, chain: readonly string[]): string {
	const head = rule.cssText.slice(0, -1);
	const sheet = rule.styleSheet;
	const href = sheet?.href ?? null;
	if (!sheet || (href !== null && chain.includes(href)) || chain.length >= MAX_IMPORT_DEPTH)
		return `${head} {}`;
	return `${head} {\n${cascadeText(sheet, href === null ? chain : [...chain, href])}\n}`;
}

/** Sets who a constructed sheet tells about changes (a document adopting it). */
export function setSheetOwner(sheet: CSSStyleSheet, owner: SheetOwner | null): void {
	sheet._setOwner(owner);
}

ruleParsing.parse = parseOneRule;
ruleParsing.children = (block, nested) => childRules(block, nested, true);

tagClasses([
	CSSStyleDeclaration,
	CSSStyleProperties,
	CSSRuleList,
	CSSStyleRule,
	CSSNestedDeclarations,
	CSSMediaRule,
	CSSSupportsRule,
	CSSContainerRule,
	CSSLayerBlockRule,
	CSSLayerStatementRule,
	CSSImportRule,
	CSSNamespaceRule,
	CSSStyleSheet,
]);
