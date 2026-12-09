/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- the CSSOM's signatures and the TypeErrors they throw are WebIDL's, and builders take (rule, parent, context). */
// CSSOM's rule tree (https://drafts.csswg.org/cssom/#css-rules, CSS Nesting's CSSNestedDeclarations, CSS
// Conditional's CSSSupportsRule and CSSContainerRule, CSS Cascade 5's layer rules). Slice F's flat rule list drops
// the tree, so the CSSOM keeps its own beside it: built from slice A's parse, every piece validated and serialized by
// the engine (compile.ts). A sheet's cascade input is its source text until a script changes it, then the
// serialization of its rules.
import { conditionsText } from './container.ts';
import { parseCustomMedia } from './custom-media.ts';
import { parseScope } from './scope.ts';
import type { ContainerCondition } from './container.ts';
import {
	compileContainer,
	compileDecl,
	compileSelector,
	compileSupports,
	layerName,
	parseDecls,
	parseRaw,
	setDecl,
} from './compile.ts';
import type { Decl } from './compile.ts';
import {
	addDecl,
	CSSStyleDeclaration,
	declsOfBlock,
	serializeDecls,
	setDeclOwner,
} from './declaration.ts';
import { indexed } from './indexed.ts';
import { MediaList } from './media.ts';
import { serializeUrl } from './serialize.ts';
import { K, normalizeTokens, splitCommas } from './syntax.ts';
import type { RawItem, RawRule, Token } from './syntax.ts';

// ---- Rule lists ----

interface Parent {
	/** The sheet the rules belong to. */
	sheet(): CSSStyleSheet | null;
	/** The rule the list belongs to, null for a sheet's. */
	rule(): CSSRule | null;
	/** Whether rules in this list parse as nested in a style rule. */
	nested(): boolean;
}

const lists = new WeakMap<object, CSSRule[]>();

/** Whether the rules being built are an @scope rule's: their style rules' selectors serialize relative to :scope. */
let scoped = false;

/** WebIDL's check that a call passed its required arguments. */
function arity(args: unknown[], n: number, name: string): void {
	if (args.length < n)
		throw new TypeError(
			`${name}: ${n} argument${n > 1 ? 's' : ''} required, but only ${args.length} present`,
		);
}

export class CSSRuleList {
	readonly [index: number]: CSSRule;

	constructor(rules: CSSRule[]) {
		const proxy: CSSRuleList = indexed(this, {
			length: () => rulesOf(proxy).length,
			item: (i) => rulesOf(proxy)[i],
		});
		lists.set(proxy, rules);
		return proxy;
	}

	get length(): number {
		return rulesOf(this).length;
	}

	item(index: number): CSSRule | null {
		return rulesOf(this)[index >>> 0] ?? null;
	}

	[Symbol.iterator](): Iterator<CSSRule> {
		return rulesOf(this)[Symbol.iterator]();
	}
}

function rulesOf(list: object): CSSRule[] {
	const r = lists.get(list);
	if (!r) throw new TypeError('Illegal invocation');
	return r;
}

// ---- Rules ----

const NONE: Parent = { sheet: () => null, rule: () => null, nested: () => false };

export abstract class CSSRule {
	/** @internal */
	_parent: Parent = NONE;

	abstract get type(): number;
	get cssText(): string {
		return this._cssText();
	}

	// Setting a rule's cssText does nothing (CSSOM).
	set cssText(_: string) {}

	/** @internal The rule's serialization. */
	abstract _cssText(): string;

	get parentRule(): CSSRule | null {
		return this._parent.rule();
	}

	get parentStyleSheet(): CSSStyleSheet | null {
		return this._parent.sheet();
	}

	/** @internal Tells the sheet its rules changed. */
	_changed(): void {
		this.parentStyleSheet?._changed();
	}
}

for (const [k, v] of Object.entries({
	STYLE_RULE: 1,
	CHARSET_RULE: 2,
	IMPORT_RULE: 3,
	MEDIA_RULE: 4,
	FONT_FACE_RULE: 5,
	PAGE_RULE: 6,
	KEYFRAMES_RULE: 7,
	KEYFRAME_RULE: 8,
	MARGIN_RULE: 9,
	NAMESPACE_RULE: 10,
	COUNTER_STYLE_RULE: 11,
	SUPPORTS_RULE: 12,
	FONT_FEATURE_VALUES_RULE: 14,
})) {
	Object.defineProperty(CSSRule, k, { value: v, enumerable: true });
	Object.defineProperty(CSSRule.prototype, k, { value: v, enumerable: true });
}

/** A rule with child rules: grouping rules and style rules. */
export abstract class CSSGroupingRule extends CSSRule {
	/** @internal */
	_rules: CSSRule[] = [];
	#list: CSSRuleList | undefined;

	get cssRules(): CSSRuleList {
		this.#list ??= new CSSRuleList(this._rules);
		return this.#list;
	}

	/** @internal Whether this rule's children parse as nested in a style rule. */
	_nestedChildren(): boolean {
		return this._parent.nested();
	}

	/** @internal Whether this rule's style rule children are scoped ones (CSSScopeRule's, through group rules). */
	_scopedChildren(): boolean {
		const p = this.parentRule;
		return p instanceof CSSGroupingRule ? p._scopedChildren() : false;
	}

	insertRule(...args: [rule: string, index?: number]): number {
		arity(args, 1, 'insertRule');
		const [rule, index = 0] = args;
		const i = index >>> 0;
		if (i > this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const nested = this._nestedChildren();
		const outer = scoped;
		scoped = this._scopedChildren();
		let r: CSSRule;
		try {
			r = parseOneRule(String(rule), nested);
		} finally {
			scoped = outer;
		}
		if (r instanceof CSSImportRule || r instanceof CSSNamespaceRule)
			throw new DOMException('Not allowed in a grouping rule', 'HierarchyRequestError');
		if (r instanceof CSSNestedDeclarations && !nested)
			throw new DOMException('Declarations need a style rule', 'HierarchyRequestError');
		this._rules.splice(i, 0, r);
		adopt(r, this._childParent());
		this._changed();
		return i;
	}

	deleteRule(...args: [index: number]): void {
		arity(args, 1, 'deleteRule');
		const i = args[0] >>> 0;
		if (i >= this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const [r] = this._rules.splice(i, 1);
		r!._parent = NONE;
		this._changed();
	}

	/** @internal */
	_childParent(): Parent {
		return {
			sheet: () => this.parentStyleSheet,
			rule: () => this,
			nested: () => this._nestedChildren(),
		};
	}

	/** @internal The child rules' text, each on its own line indented by two spaces. */
	_block(): string {
		let s = ' {';
		for (const r of this._rules) {
			const text = r.cssText;
			if (text !== '') s += `\n  ${text}`;
		}
		return `${s}\n}`;
	}
}

export class CSSStyleRule extends CSSGroupingRule {
	#selector: string;
	readonly #style: CSSStyleDeclaration;

	/** @internal */
	constructor(selector: string, decls: Decl[]) {
		super();
		this.#selector = selector;
		this.#style = new CSSStyleDeclaration(decls, { rule: this, changed: () => this._changed() });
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
		const s = compileSelector(String(text), this._parent.nested(), inScope);
		if (s === null) return;
		this.#selector = s;
		this._changed();
	}

	get style(): CSSStyleDeclaration {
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
	readonly #style: CSSStyleDeclaration;

	/** @internal */
	constructor(decls: Decl[]) {
		super();
		this.#style = new CSSStyleDeclaration(decls, { rule: this, changed: () => this._changed() });
	}

	get type(): number {
		return 0;
	}

	get style(): CSSStyleDeclaration {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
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

	/** @internal */
	constructor(href: string, media: string, layer: string | null, supports: string | null) {
		super();
		this.#href = href;
		this.#media = new MediaList(media, () => this._changed());
		this.#layer = layer;
		this.#supports = supports;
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

	get styleSheet(): CSSStyleSheet | null {
		return null;
	}

	_cssText(): string {
		let s = `@import ${serializeUrl(this.#href)}`;
		if (this.#layer !== null) s += this.#layer === '' ? ' layer' : ` layer(${this.#layer})`;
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

	_cssText(): string {
		return `@namespace ${this.#prefix === '' ? '' : `${this.#prefix} `}${serializeUrl(this.#uri)};`;
	}
}

function adopt(r: CSSRule, parent: Parent): void {
	r._parent = parent;
	if (r instanceof CSSGroupingRule) for (const c of r._rules) adopt(c, r._childParent());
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

/** A block's child rules. nested: inside a style rule (directly or through group rules). */
function childRules(block: RawItem[], nested: boolean, group: boolean): CSSRule[] {
	const out: CSSRule[] = [];
	if (nested && group) {
		const own = decls(block);
		if (own.length > 0) out.push(new CSSNestedDeclarations(own));
	}
	for (const item of block) {
		if (item.type === 'decl') continue;
		if (item.type === 'nested') {
			if (!nested) continue;
			const d = decls(item.decls);
			if (d.length > 0) out.push(new CSSNestedDeclarations(d));
			continue;
		}
		const r = buildRule(item, nested);
		if (r) out.push(r);
	}
	return out;
}

function buildStyle(raw: RawRule, nested: boolean): CSSStyleRule | null {
	if (!raw.block) return null;
	const selector = compileSelector(raw.preludeText, nested, scoped);
	if (selector === null) return null;
	const own = decls(raw.block);
	// Rules nested in a style rule aren't scoped style rules, even inside @scope.
	const outer = scoped;
	scoped = false;
	const rule = new CSSStyleRule(selector, own);
	// When the rule has no valid declarations of its own and every rule before a nested declarations rule was
	// dropped, that rule's declarations are the rule's own (slice F's adopt).
	let adopted = false;
	for (const item of raw.block) {
		if (item.type === 'decl') continue;
		if (item.type === 'nested') {
			const d = decls(item.decls);
			if (!adopted && own.length === 0 && rule._rules.length === 0 && d.length > 0) {
				for (const x of d) addDecl(rule.style, x);
				adopted = true;
				continue;
			}
			adopted = true;
			if (d.length > 0) rule._rules.push(new CSSNestedDeclarations(d));
			continue;
		}
		const r = buildRule(item, true);
		if (r) {
			rule._rules.push(r);
			adopted = true;
		}
	}
	scoped = outer;
	setDeclOwner(rule.style, { rule, changed: () => rule._changed() });
	return rule;
}

function withChildren<R extends CSSGroupingRule>(rule: R, raw: RawRule, nested: boolean): R {
	rule._rules = childRules(raw.block!, nested, true);
	return rule;
}

/** One raw rule as a CSSOM rule, or null when it is invalid or of a kind the CSSOM doesn't keep. */
function buildRule(raw: RawRule, nested: boolean): CSSRule | null {
	if (raw.type === 'qualified') return buildStyle(raw, nested);
	switch (raw.name) {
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
	if (t[i]?.kind === K.Ident && t[i]!.value.toLowerCase() === 'layer') {
		layer = '';
		i++;
	} else if (t[i]?.kind === K.Function && t[i]!.value.toLowerCase() === 'layer') {
		const start = ++i;
		while (t[i] && t[i]!.kind !== K.RParen) i++;
		const name = layerName(t.slice(start, i));
		if (name === null) return null;
		layer = name;
		i++;
	}
	skip();
	let supports: string | null = null;
	if (t[i]?.kind === K.Function && t[i]!.value.toLowerCase() === 'supports') {
		let depth = 1;
		const start = ++i;
		while (t[i] && depth > 0) {
			if (t[i]!.kind === K.Function || t[i]!.kind === K.LParen) depth++;
			else if (t[i]!.kind === K.RParen) depth--;
			if (depth > 0) i++;
		}
		supports = normalizeTokens(t.slice(start, i), false);
		i++;
	}
	const media = t
		.slice(i)
		.map((x) => x.raw)
		.join('');
	return new CSSImportRule(href, media.trim(), layer, supports);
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
	if (!u || t.length !== i + 1) return null;
	if (u.kind === K.String || u.kind === K.Url) return new CSSNamespaceRule(prefix, u.value);
	return null;
}

/** CSSOM's parse a CSS rule: exactly one rule, or (nested) a non-empty declaration list. */
function parseOneRule(text: string, nested: boolean): CSSRule {
	const items = parseRaw(text);
	const rules = items.filter((i): i is RawRule => i.type === 'qualified' || i.type === 'at');
	if (rules.length === 1 && items.length === 1) {
		const r = buildRule(rules[0]!, nested);
		if (r) return r;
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

	constructor(options: { media?: string | MediaList; disabled?: boolean } = {}) {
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
		return null;
	}

	get ownerNode(): unknown {
		return this.#owner?.node ?? null;
	}

	get ownerRule(): CSSRule | null {
		return null;
	}

	get parentStyleSheet(): CSSStyleSheet | null {
		return null;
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
		const r = parseOneRule(String(rule), false);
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
		if (!(r instanceof CSSImportRule) && after.some((x) => x instanceof CSSImportRule))
			throw new DOMException('Rules cannot come before @import', 'HierarchyRequestError');
		if (!early(r) && after.some((x) => x instanceof CSSNamespaceRule))
			throw new DOMException('Rules cannot come before @namespace', 'HierarchyRequestError');
		if (r instanceof CSSNestedDeclarations)
			throw new DOMException('Declarations need a style rule', 'HierarchyRequestError');
		this._rules.splice(i, 0, r);
		adopt(r, this.#childParent());
		this._changed();
		return i;
	}

	deleteRule(...args: [index: number]): void {
		arity(args, 1, 'deleteRule');
		const i = args[0] >>> 0;
		if (i >= this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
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
		// @import and @namespace count only before every other rule (but @layer statements).
		let early = true;
		for (const item of items) {
			if (item.type !== 'qualified' && item.type !== 'at') continue;
			const r = buildRule(item, false);
			if (!r) continue;
			if (r instanceof CSSImportRule || r instanceof CSSNamespaceRule) {
				if (!early || (constructed && r instanceof CSSImportRule)) continue;
			} else if (!(r instanceof CSSLayerStatementRule)) early = false;
			rules.push(r);
		}
		this._rules.splice(0, this._rules.length, ...rules);
		for (const r of rules) adopt(r, this.#childParent());
		this.#source = text;
	}

	/** @internal */
	_changed(): void {
		this.#source = null;
		this.#owner?.changed();
	}

	/** @internal */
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
	return sheet._text();
}

/** Sets who a constructed sheet tells about changes (a document adopting it). */
export function setSheetOwner(sheet: CSSStyleSheet, owner: SheetOwner | null): void {
	sheet._setOwner(owner);
}
