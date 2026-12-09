/* oxlint-disable max-classes-per-file, bombshell-dev/no-generic-error -- the at-rule interfaces are one family, and the TypeErrors are WebIDL's. */
// CSSOM's at-rules other than the conditional group rules: CSS Fonts' CSSFontFaceRule, CSSFontFeatureValuesRule and
// CSSFontPaletteValuesRule, CSS Counter Styles' CSSCounterStyleRule, CSS Properties and Values' CSSPropertyRule, CSS
// Paged Media's CSSPageRule and CSSMarginRule, CSS Animations' CSSKeyframesRule and CSSKeyframeRule, CSS Transitions
// 2's CSSStartingStyleRule, CSS View Transitions 2's CSSViewTransitionRule and CSS Anchor Positioning's
// CSSPositionTryRule. Each registers its builder (rule-base.ts's atRules); descriptors parse in descriptors.ts.
import { parser, parseRaw } from './compile.ts';
import type { Decl } from './compile.ts';
import { CSSStyleProperties, declsOfBlock } from './declaration.ts';
import {
	CSSDescriptors,
	compileDescriptors,
	defineAccessors,
	filterOf,
} from './descriptor-block.ts';
import type { DescriptorSet } from './descriptor-block.ts';
import {
	components,
	COUNTER_STYLE,
	counterStyleName,
	customPropertyName,
	declarationValue,
	FONT_FACE,
	FONT_PALETTE_VALUES,
	PAGE,
	tokensOf,
} from './descriptors.ts';
import type { Grammar } from './descriptors.ts';
import { indexed } from './indexed.ts';
import {
	arity,
	atRules,
	CSSGroupingRule,
	CSSRule,
	CSSRuleList,
	NONE,
	ruleParsing,
	tagClasses,
} from './rule-base.ts';
import { serializeIdent, serializeNumber, serializeString } from './serialize.ts';
import { serializeBlock } from './shorthands.ts';
import { K, normalizeTokens, splitCommas } from './syntax.ts';
import type { RawDecl, RawItem, RawRule, Token } from './syntax.ts';

/** A rule's head and block: `head { inner }`, or `head { }` when the block is empty. */
const block = (head: string, inner: string) =>
	inner === '' ? `${head} { }` : `${head} { ${inner} }`;

const nonWs = (tokens: Token[]) =>
	tokens.filter((t) => t.kind !== K.Whitespace && t.kind !== K.EOF);

/** The raw declarations of a block, those after nested rules included; nested rules themselves are ignored. */
function blockDecls(items: RawItem[]): RawDecl[] {
	return items.flatMap((i) => (i.type === 'decl' ? [i] : i.type === 'nested' ? i.decls : []));
}

/** A <dashed-ident> prelude, serialized, or null. */
function dashedName(prelude: Token[]): string | null {
	const t = nonWs(prelude);
	if (t.length !== 1 || t[0]!.kind !== K.Ident) return null;
	const v = t[0]!.value;
	return v.startsWith('--') ? serializeIdent(v) : null;
}

/** A rule that isn't a group rule: allowed at the top level and in group rules, not in style rules. */
abstract class TopLevelRule extends CSSRule {
	override _groupable(nested: boolean, inStyle: boolean): boolean {
		void nested;
		return !inStyle;
	}
}

// ---- @font-face ----

// CSS Fonts 4 renamed the font-stretch descriptor font-width and kept the old name as an alias of it.
const FONT_FACE_SET: DescriptorSet = {
	descriptors: FONT_FACE,
	aliases: { 'font-stretch': 'font-width' },
};

export class CSSFontFaceDescriptors extends CSSDescriptors {}
defineAccessors(CSSFontFaceDescriptors.prototype, Object.keys(FONT_FACE));

export class CSSFontFaceRule extends TopLevelRule {
	readonly #style: CSSFontFaceDescriptors;

	/** @internal */
	constructor(decls: Decl[]) {
		super();
		this.#style = new CSSFontFaceDescriptors(FONT_FACE_SET, decls, this, () => this._changed());
	}

	get type(): number {
		return 5;
	}

	get style(): CSSFontFaceDescriptors {
		return this.#style;
	}

	_cssText(): string {
		return block('@font-face', serializeBlock(declsOfBlock(this.#style)));
	}
}

atRules.set('font-face', (raw, nested) => {
	if (nested || !raw.block || nonWs(raw.prelude).length > 0) return null;
	return new CSSFontFaceRule(compileDescriptors(FONT_FACE_SET, blockDecls(raw.block)));
});

// ---- @font-feature-values ----

/** The feature value blocks: the attribute, the at-rule, and how many values a feature may have. */
const FEATURE_BLOCKS = [
	['annotation', 'annotation', 1, 1],
	['ornaments', 'ornaments', 1, 1],
	['stylistic', 'stylistic', 1, 1],
	['swash', 'swash', 1, 1],
	['characterVariant', 'character-variant', 1, 2],
	['styleset', 'styleset', 1, Infinity],
] as const;

const maps = new WeakMap<object, { values: Map<string, number[]>; changed: () => void }>();

function mapOf(m: object): { values: Map<string, number[]>; changed: () => void } {
	const s = maps.get(m);
	if (!s) throw new TypeError('Illegal invocation');
	return s;
}

/** WebIDL's unsigned long conversion. */
function unsignedLong(v: unknown): number {
	const n = Number(v);
	if (!Number.isFinite(n)) return 0;
	return Math.trunc(n) >>> 0;
}

/** maplike<CSSOMString, sequence<unsigned long>>, whose set also takes one number. */
export class CSSFontFeatureValuesMap {
	/** @internal */
	constructor(values: Map<string, number[]>, changed: () => void) {
		maps.set(this, { values, changed });
	}

	get size(): number {
		return mapOf(this).values.size;
	}

	get(key: string): number[] | undefined {
		const v = mapOf(this).values.get(String(key));
		return v ? [...v] : undefined;
	}

	has(key: string): boolean {
		return mapOf(this).values.has(String(key));
	}

	set(...args: [key: string, value: number | Iterable<number>]): this {
		arity(args, 2, 'set');
		const [key, value] = args;
		const s = mapOf(this);
		const list =
			typeof value === 'object' && value !== null && Symbol.iterator in value
				? [...value].map(unsignedLong)
				: [unsignedLong(value)];
		s.values.set(String(key), list);
		s.changed();
		return this;
	}

	delete(key: string): boolean {
		const s = mapOf(this);
		const had = s.values.delete(String(key));
		if (had) s.changed();
		return had;
	}

	clear(): void {
		const s = mapOf(this);
		if (s.values.size === 0) return;
		s.values.clear();
		s.changed();
	}

	forEach(callback: (value: number[], key: string, map: this) => void, thisArg?: unknown): void {
		for (const [k, v] of mapOf(this).values) callback.call(thisArg, [...v], k, this);
	}

	keys(): IterableIterator<string> {
		return mapOf(this).values.keys();
	}

	*values(): IterableIterator<number[]> {
		for (const v of mapOf(this).values.values()) yield [...v];
	}

	*entries(): IterableIterator<[string, number[]]> {
		for (const [k, v] of mapOf(this).values) yield [k, [...v]];
	}

	[Symbol.iterator](): IterableIterator<[string, number[]]> {
		return this.entries();
	}
}

/** A family name list for @font-feature-values: no generic families, and no names that are a dashed ident. */
function featureFamilies(tokens: Token[]): string | null {
	if (tokens.some((t) => t.kind === K.Ident && t.value.startsWith('--'))) return null;
	return FONT_PALETTE_VALUES['font-family']!(tokens.map((t) => t.raw).join(''));
}

/** A feature value declaration's values: non-negative integers, as many as the block allows. */
function featureValues(text: string, [min, max]: readonly [number, number]): number[] | null {
	const cs = components(tokensOf(text));
	if (cs.length < min || cs.length > max) return null;
	const out: number[] = [];
	for (const c of cs) {
		const t = c[0]!;
		if (c.length !== 1 || t.kind !== K.Number || (t.flags & 1) !== 0 || Number(t.num) < 0)
			return null;
		out.push(Number(t.num));
	}
	return out;
}

export class CSSFontFeatureValuesRule extends TopLevelRule {
	#family: string;
	readonly #values: Map<string, number[]>[];
	readonly #maps: CSSFontFeatureValuesMap[];

	/** @internal */
	constructor(family: string, values: Map<string, number[]>[]) {
		super();
		this.#family = family;
		this.#values = values;
		this.#maps = values.map((v) => new CSSFontFeatureValuesMap(v, () => this._changed()));
	}

	get type(): number {
		return 14;
	}

	get fontFamily(): string {
		return this.#family;
	}

	set fontFamily(text: string) {
		const f = featureFamilies(tokensOf(String(text)));
		if (f === null) return;
		this.#family = f;
		this._changed();
	}

	get annotation(): CSSFontFeatureValuesMap {
		return this.#maps[0]!;
	}

	get ornaments(): CSSFontFeatureValuesMap {
		return this.#maps[1]!;
	}

	get stylistic(): CSSFontFeatureValuesMap {
		return this.#maps[2]!;
	}

	get swash(): CSSFontFeatureValuesMap {
		return this.#maps[3]!;
	}

	get characterVariant(): CSSFontFeatureValuesMap {
		return this.#maps[4]!;
	}

	get styleset(): CSSFontFeatureValuesMap {
		return this.#maps[5]!;
	}

	_cssText(): string {
		const parts: string[] = [];
		for (const [i, [, name]] of FEATURE_BLOCKS.entries()) {
			const v = this.#values[i]!;
			if (v.size === 0) continue;
			const decls = [...v].map(([k, n]) => `${serializeIdent(k)}: ${n.join(' ')};`);
			parts.push(`@${name} { ${decls.join(' ')} }`);
		}
		return block(`@font-feature-values ${this.#family}`, parts.join(' '));
	}
}

atRules.set('font-feature-values', (raw, nested) => {
	if (nested || !raw.block) return null;
	const family = featureFamilies(raw.prelude.filter((t) => t.kind !== K.EOF));
	if (family === null) return null;
	const values = FEATURE_BLOCKS.map(() => new Map<string, number[]>());
	for (const item of raw.block) {
		if (item.type !== 'at' || !item.block) continue;
		const i = FEATURE_BLOCKS.findIndex(([, name]) => name === item.name);
		if (i < 0 || nonWs(item.prelude).length > 0) continue;
		const [, , min, max] = FEATURE_BLOCKS[i]!;
		for (const d of blockDecls(item.block)) {
			if (d.important) continue;
			const v = featureValues(d.value, [min, max]);
			if (v) values[i]!.set(d.name, v);
		}
	}
	return new CSSFontFeatureValuesRule(family, values);
});

// ---- @font-palette-values ----

const PALETTE_SET: DescriptorSet = { descriptors: FONT_PALETTE_VALUES };

export class CSSFontPaletteValuesRule extends TopLevelRule {
	readonly #name: string;
	readonly #decls: Decl[];

	/** @internal */
	constructor(name: string, decls: Decl[]) {
		super();
		this.#name = name;
		this.#decls = decls;
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	#get(name: string): string {
		return this.#decls.find((d) => d.name === name)?.value ?? '';
	}

	get fontFamily(): string {
		return this.#get('font-family');
	}

	get basePalette(): string {
		return this.#get('base-palette');
	}

	get overrideColors(): string {
		return this.#get('override-colors');
	}

	_cssText(): string {
		return block(`@font-palette-values ${serializeIdent(this.#name)}`, serializeBlock(this.#decls));
	}
}

atRules.set('font-palette-values', (raw, nested) => {
	if (nested || !raw.block) return null;
	// The rule's name is the identifier itself; its text escapes it.
	const name = dashedName(raw.prelude) === null ? null : nonWs(raw.prelude)[0]!.value;
	if (name === null) return null;
	return new CSSFontPaletteValuesRule(name, compileDescriptors(PALETTE_SET, blockDecls(raw.block)));
});

// ---- @counter-style ----

/** The counter style names a rule may not define (CSS Counter Styles 3 §3). */
const NOT_OVERRIDABLE = new Set([
	'decimal',
	'disc',
	'square',
	'circle',
	'disclosure-open',
	'disclosure-closed',
]);

function counterStyleRuleName(text: string): string | null {
	const cs = components(tokensOf(text));
	if (cs.length !== 1) return null;
	const name = counterStyleName(cs[0]);
	return name === null || NOT_OVERRIDABLE.has(name.toLowerCase()) ? null : name;
}

const COUNTER_ORDER = Object.keys(COUNTER_STYLE);

export class CSSCounterStyleRule extends TopLevelRule {
	// The descriptor attributes, defined on the prototype below.
	declare system: string;
	declare symbols: string;
	declare additiveSymbols: string;
	declare negative: string;
	declare prefix: string;
	declare suffix: string;
	declare range: string;
	declare pad: string;
	declare speakAs: string;
	declare fallback: string;
	#name: string;
	readonly #values: Map<string, string>;

	/** @internal */
	constructor(name: string, values: Map<string, string>) {
		super();
		this.#name = name;
		this.#values = values;
	}

	get type(): number {
		return 11;
	}

	get name(): string {
		return this.#name;
	}

	set name(text: string) {
		const name = counterStyleRuleName(String(text));
		if (name === null) return;
		this.#name = name;
		this._changed();
	}

	/** @internal A descriptor's value. */
	_get(name: string): string {
		return this.#values.get(name) ?? '';
	}

	/** @internal Sets a descriptor when the value is valid. */
	_set(name: string, text: string): void {
		const v = COUNTER_STYLE[name]!(String(text));
		if (v === null) return;
		this.#values.set(name, v);
		this._changed();
	}

	_cssText(): string {
		const decls = COUNTER_ORDER.filter((n) => this.#values.has(n)).map(
			(n) => `${n}: ${this.#values.get(n)};`,
		);
		return block(`@counter-style ${this.#name}`, decls.join(' '));
	}
}

for (const name of COUNTER_ORDER) {
	const key = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
	Object.defineProperty(CSSCounterStyleRule.prototype, key, {
		get(this: CSSCounterStyleRule) {
			return this._get(name);
		},
		set(this: CSSCounterStyleRule, v: string) {
			this._set(name, v);
		},
		enumerable: true,
		configurable: true,
	});
}

atRules.set('counter-style', (raw, nested) => {
	if (nested || !raw.block) return null;
	const name = counterStyleRuleName(raw.preludeText);
	if (name === null) return null;
	const values = new Map<string, string>();
	for (const d of blockDecls(raw.block)) {
		const grammar = COUNTER_STYLE[d.name.toLowerCase()];
		if (!grammar || d.important) continue;
		const v = grammar(d.value);
		if (v !== null) values.set(d.name.toLowerCase(), v);
	}
	return new CSSCounterStyleRule(name, values);
});

// ---- @property ----

const encoder = new TextEncoder();

/**
 * The editor's draft's descriptors (27 November 2026, §3): each is optional and an invalid one is ignored; an initial
 * value counts only when it parses against the syntax and is computationally independent.
 */
function propertyDescriptors(decls: RawDecl[]): {
	syntax: string | null;
	inherits: boolean | null;
	initial: string | null;
} {
	let syntax: string | null = null;
	let inherits: boolean | null = null;
	let initial: string | null = null;
	for (const d of decls) {
		if (d.important) continue;
		const name = d.name.toLowerCase();
		const cs = components(tokensOf(d.value));
		if (name === 'syntax') {
			if (cs.length === 1 && cs[0]!.length === 1 && cs[0]![0]!.kind === K.String)
				syntax = cs[0]![0]!.value;
		} else if (name === 'inherits') {
			if (cs.length === 1 && cs[0]!.length === 1 && cs[0]![0]!.kind === K.Ident) {
				const v = cs[0]![0]!.value.toLowerCase();
				if (v === 'true' || v === 'false') inherits = v === 'true';
			}
		} else if (name === 'initial-value') {
			initial = declarationValue(d.value);
		}
	}
	const e = parser();
	const synLen = syntax === null ? -1 : encoder.encode(syntax).length;
	const iniLen = initial === null ? -1 : encoder.encode(initial).length;
	e.input((syntax ?? '') + (initial ?? ''));
	const r = e.check('propertyCheck', e.x.probePropertyCheck(synLen, iniLen));
	if (r === 0) {
		// An invalid syntax is ignored, and the initial value is checked against the universal syntax.
		syntax = null;
		if (initial !== null) {
			e.input(initial);
			if (e.check('propertyCheck', e.x.probePropertyCheck(-1, iniLen)) !== 3) initial = null;
		}
	} else if (r !== 3) initial = null;
	return { syntax, inherits, initial };
}

export class CSSPropertyRule extends TopLevelRule {
	readonly #name: string;
	readonly #syntax: string | null;
	readonly #inherits: boolean | null;
	readonly #initial: string | null;

	/** @internal */
	constructor(
		name: string,
		syntax: string | null,
		inherits: boolean | null,
		initial: string | null,
	) {
		super();
		this.#name = name;
		this.#syntax = syntax;
		this.#inherits = inherits;
		this.#initial = initial;
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	get syntax(): string {
		return this.#syntax ?? '*';
	}

	get inherits(): boolean {
		return this.#inherits ?? true;
	}

	get initialValue(): string | null {
		return this.#initial;
	}

	_cssText(): string {
		let s = `syntax: ${serializeString(this.syntax)}; inherits: ${this.inherits};`;
		if (this.#initial !== null) s += ` initial-value: ${this.#initial};`;
		return block(`@property ${serializeIdent(this.#name)}`, s);
	}
}

atRules.set('property', (raw, nested) => {
	if (nested || !raw.block) return null;
	const name = customPropertyName(raw.prelude.filter((t) => t.kind !== K.EOF));
	if (name === null) return null;
	const d = propertyDescriptors(blockDecls(raw.block));
	return new CSSPropertyRule(name, d.syntax, d.inherits, d.initial);
});

// ---- @page and the margin rules ----

const PAGE_PSEUDOS = new Set(['left', 'right', 'first', 'blank']);

/** A <page-selector-list>, serialized ('' for none), or null when it is invalid. */
function pageSelectors(tokens: Token[]): string | null {
	const t = tokens.filter((x) => x.kind !== K.EOF);
	if (nonWs(t).length === 0) return '';
	const out: string[] = [];
	for (const part of splitCommas(t)) {
		let a = 0;
		let b = part.length;
		while (a < b && part[a]!.kind === K.Whitespace) a++;
		while (b > a && part[b - 1]!.kind === K.Whitespace) b--;
		const p = part.slice(a, b);
		if (p.length === 0) return null;
		let s = '';
		let i = 0;
		if (p[0]!.kind === K.Ident) {
			if (p[0]!.value.startsWith('--')) return null;
			s = serializeIdent(p[0]!.value);
			i = 1;
		}
		while (i < p.length) {
			const colon = p[i]!;
			const ident = p[i + 1];
			if (colon.kind !== K.Colon || ident?.kind !== K.Ident) return null;
			const v = ident.value.toLowerCase();
			if (!PAGE_PSEUDOS.has(v)) return null;
			s += `:${v}`;
			i += 2;
		}
		out.push(s);
	}
	return out.join(', ');
}

/**
 * The properties the page context drops: transforms, which don't apply to pages. Other properties are kept even when
 * they don't apply (CSS Paged Media 3 §7), as the margin boxes may inherit them.
 */
const NOT_PAGE_PROPERTY = /^(?:transform|translate$|rotate$|scale$|perspective)/;
const PAGE_SET: DescriptorSet = {
	descriptors: PAGE,
	property: (name) => !NOT_PAGE_PROPERTY.test(name),
	important: true,
};
const MARGIN_SET: DescriptorSet = { descriptors: {}, property: () => true, important: true };

export class CSSPageDescriptors extends CSSDescriptors {}
defineAccessors(CSSPageDescriptors.prototype, [
	...Object.keys(PAGE),
	'margin',
	'margin-top',
	'margin-right',
	'margin-bottom',
	'margin-left',
]);

const MARGIN_RULES = new Set([
	'top-left-corner',
	'top-left',
	'top-center',
	'top-right',
	'top-right-corner',
	'bottom-left-corner',
	'bottom-left',
	'bottom-center',
	'bottom-right',
	'bottom-right-corner',
	'left-top',
	'left-middle',
	'left-bottom',
	'right-top',
	'right-middle',
	'right-bottom',
]);

export class CSSMarginRule extends CSSRule {
	readonly #name: string;
	readonly #style: CSSStyleProperties;

	/** @internal */
	constructor(name: string, decls: Decl[]) {
		super();
		this.#name = name;
		// CSSOM ED types this as CSSMarginDescriptors, which no spec defines; the margin context takes properties, so it is
		// a CSSStyleProperties, as the WPT idlharness objects expect.
		this.#style = new CSSStyleProperties(decls, {
			rule: this,
			changed: () => this._changed(),
			filter: filterOf(MARGIN_SET),
		});
	}

	get type(): number {
		return 9;
	}

	get name(): string {
		return this.#name;
	}

	get style(): CSSStyleProperties {
		return this.#style;
	}

	override _groupable(): boolean {
		return false;
	}

	override _topLevel(): boolean {
		return false;
	}

	_cssText(): string {
		return block(`@${this.#name}`, serializeBlock(declsOfBlock(this.#style)));
	}
}

function buildMargin(raw: RawRule): CSSMarginRule | null {
	if (
		raw.type !== 'at' ||
		!raw.block ||
		!MARGIN_RULES.has(raw.name) ||
		nonWs(raw.prelude).length > 0
	)
		return null;
	return new CSSMarginRule(raw.name, compileDescriptors(MARGIN_SET, blockDecls(raw.block)));
}

export class CSSPageRule extends CSSGroupingRule {
	#selector: string;
	readonly #style: CSSPageDescriptors;

	/** @internal */
	constructor(selector: string, decls: Decl[], margins: CSSMarginRule[]) {
		super();
		this.#selector = selector;
		this.#style = new CSSPageDescriptors(PAGE_SET, decls, this, () => this._changed());
		this._rules = margins;
	}

	get type(): number {
		return 6;
	}

	get selectorText(): string {
		return this.#selector;
	}

	set selectorText(text: string) {
		const s = pageSelectors(tokensOf(String(text)));
		if (s === null) return;
		this.#selector = s;
		this._changed();
	}

	get style(): CSSPageDescriptors {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
	}

	override _groupable(nested: boolean, inStyle: boolean): boolean {
		void nested;
		return !inStyle;
	}

	override _parseChild(text: string): CSSRule {
		const items = parseRaw(text);
		const r = items.length === 1 && items[0]!.type === 'at' ? buildMargin(items[0]!) : null;
		if (!r) throw new DOMException(`Failed to parse the rule '${text}'`, 'SyntaxError');
		return r;
	}

	override insertRule(...args: [rule: string, index?: number]): number {
		arity(args, 1, 'insertRule');
		const [rule, index = 0] = args;
		const i = index >>> 0;
		if (i > this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const r = this._parseChild(String(rule));
		this._rules.splice(i, 0, r);
		r._parent = this._childParent();
		this._changed();
		return i;
	}

	_cssText(): string {
		const parts = [serializeBlock(declsOfBlock(this.#style)), ...this._rules.map((r) => r.cssText)];
		return block(
			this.#selector === '' ? '@page' : `@page ${this.#selector}`,
			parts.filter((p) => p !== '').join(' '),
		);
	}
}

atRules.set('page', (raw, nested) => {
	if (nested || !raw.block) return null;
	const selector = pageSelectors(raw.prelude);
	if (selector === null) return null;
	const margins: CSSMarginRule[] = [];
	for (const item of raw.block) {
		if (item.type !== 'at') continue;
		const m = buildMargin(item);
		if (m) margins.push(m);
	}
	return new CSSPageRule(selector, compileDescriptors(PAGE_SET, blockDecls(raw.block)), margins);
});

// ---- @keyframes ----

const RANGE_NAMES = new Set([
	'cover',
	'contain',
	'entry',
	'exit',
	'entry-crossing',
	'exit-crossing',
]);
const MATH_FUNCTIONS = new Set(['calc', 'min', 'max', 'clamp', 'round', 'mod', 'rem']);

/**
 * One <keyframe-selector>'s components, serialized, or null: `from`, `to`, a <percentage [0,100]> or a math function
 * standing for one (checked at computed-value time, so only its shape is here), alone or after a
 * <timeline-range-name> (Scroll-driven Animations 1).
 */
function keySelector(cs: Token[][]): string | null {
	const offset = (c: Token[]): string | null => {
		const t = c[0]!;
		if (c.length === 1 && t.kind === K.Percentage && Number(t.num) >= 0 && Number(t.num) <= 100)
			return `${serializeNumber(Number(t.num))}%`;
		if (t.kind === K.Function && MATH_FUNCTIONS.has(t.value.toLowerCase()))
			return normalizeTokens(c);
		return null;
	};
	const ident = (c: Token[]) =>
		c.length === 1 && c[0]!.kind === K.Ident ? c[0]!.value.toLowerCase() : '';
	if (cs.length === 1) {
		const word = ident(cs[0]!);
		if (word === 'from') return '0%';
		if (word === 'to') return '100%';
		return offset(cs[0]!);
	}
	if (cs.length === 2 && RANGE_NAMES.has(ident(cs[0]!))) {
		const o = offset(cs[1]!);
		return o === null ? null : `${ident(cs[0]!)} ${o}`;
	}
	return null;
}

/** A <keyframe-selector>#, serialized, or null. */
function keyText(text: string): string | null {
	const out: string[] = [];
	for (const part of splitCommas(tokensOf(text))) {
		const k = keySelector(components(part));
		if (k === null) return null;
		out.push(k);
	}
	return out.length === 0 ? null : out.join(', ');
}

/**
 * A keyframe's declarations (CSS Animations 1 §3): `!important` ones are ignored, and so are the animation properties
 * but animation-timing-function and animation-composition, which apply per keyframe.
 */
const KEYFRAME_SET: DescriptorSet = {
	descriptors: {},
	property: (name) =>
		!name.startsWith('animation') ||
		name === 'animation-timing-function' ||
		name === 'animation-composition',
};

export class CSSKeyframeRule extends CSSRule {
	#key: string;
	readonly #style: CSSStyleProperties;

	/** @internal */
	constructor(key: string, decls: Decl[]) {
		super();
		this.#key = key;
		this.#style = new CSSStyleProperties(decls, {
			rule: this,
			changed: () => this._changed(),
			filter: filterOf(KEYFRAME_SET),
		});
	}

	get type(): number {
		return 8;
	}

	get keyText(): string {
		return this.#key;
	}

	set keyText(text: string) {
		const k = keyText(String(text));
		if (k === null)
			throw new DOMException(`'${String(text)}' is not a keyframe selector`, 'SyntaxError');
		this.#key = k;
		this._changed();
	}

	get style(): CSSStyleProperties {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
	}

	override _groupable(): boolean {
		return false;
	}

	override _topLevel(): boolean {
		return false;
	}

	_cssText(): string {
		return block(this.#key, serializeBlock(declsOfBlock(this.#style)));
	}
}

function buildKeyframe(raw: RawItem): CSSKeyframeRule | null {
	if (raw.type !== 'qualified' || !raw.block) return null;
	const k = keyText(raw.preludeText);
	if (k === null) return null;
	return new CSSKeyframeRule(k, compileDescriptors(KEYFRAME_SET, blockDecls(raw.block)));
}

/** A keyframes rule's name as written: an identifier other than a CSS-wide keyword, `none` or `default`, or a non-empty string. */
function keyframesName(prelude: Token[]): string | null {
	const t = nonWs(prelude);
	if (t.length !== 1) return null;
	if (t[0]!.kind === K.String) return t[0]!.value === '' ? null : t[0]!.value;
	if (t[0]!.kind !== K.Ident) return null;
	const v = t[0]!.value.toLowerCase();
	return RESERVED_NAMES.has(v) ? null : t[0]!.value;
}

/** The index of the last keyframe matching a selector, or -1 (a private method can't run through the proxy). */
function lastKeyframe(rules: readonly CSSKeyframeRule[], select: string): number {
	const k = keyText(String(select));
	if (k === null) return -1;
	for (let i = rules.length - 1; i >= 0; i--) if (rules[i]!.keyText === k) return i;
	return -1;
}

/** Whether nothing but whitespace follows the text's first block. */
function endsAtBlock(text: string): boolean {
	const tokens = tokensOf(text);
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
		if (depth === 0 && t.kind === K.RBrace)
			return tokens.slice(i + 1).every((x) => x.kind === K.Whitespace);
	}
	return true;
}

const RESERVED_NAMES = new Set([
	'initial',
	'inherit',
	'unset',
	'revert',
	'revert-layer',
	'revert-rule',
	'default',
	'none',
]);

export class CSSKeyframesRule extends TopLevelRule {
	readonly [index: number]: CSSKeyframeRule;
	/** @internal */
	_name: string;
	/** @internal */
	_rules: CSSKeyframeRule[];
	/** @internal */
	_list: CSSRuleList | undefined;

	/** @internal */
	constructor(name: string, rules: CSSKeyframeRule[]) {
		super();
		this._name = name;
		this._rules = rules;
		const proxy: CSSKeyframesRule = indexed(this, {
			length: () => proxy._rules.length,
			item: (i) => proxy._rules[i],
		});
		return proxy;
	}

	get type(): number {
		return 7;
	}

	get name(): string {
		return this._name;
	}

	set name(text: string) {
		this._name = String(text);
		this._changed();
	}

	get cssRules(): CSSRuleList {
		this._list ??= new CSSRuleList(this._rules);
		return this._list;
	}

	get length(): number {
		return this._rules.length;
	}

	override _children(): readonly CSSRule[] {
		return this._rules;
	}

	appendRule(...args: [rule: string]): void {
		arity(args, 1, 'appendRule');
		const text = String(args[0]);
		const items = parseRaw(text);
		const r = items.length === 1 && endsAtBlock(text) ? buildKeyframe(items[0]!) : null;
		if (!r) return;
		this._rules.push(r);
		r._parent = this._childParent();
		this._changed();
	}

	deleteRule(...args: [select: string]): void {
		arity(args, 1, 'deleteRule');
		const i = lastKeyframe(this._rules, args[0]);
		if (i < 0) return;
		const [r] = this._rules.splice(i, 1);
		r!._parent = NONE;
		this._changed();
	}

	findRule(...args: [select: string]): CSSKeyframeRule | null {
		arity(args, 1, 'findRule');
		return this._rules[lastKeyframe(this._rules, args[0])] ?? null;
	}

	_cssText(): string {
		const lower = this._name.toLowerCase();
		const name =
			RESERVED_NAMES.has(lower) || this._name === ''
				? serializeString(this._name)
				: serializeIdent(this._name);
		let s = `@keyframes ${name} {`;
		for (const r of this._rules) s += `\n  ${r.cssText}`;
		return `${s}\n}`;
	}
}

atRules.set('keyframes', (raw, nested) => {
	if (nested || !raw.block) return null;
	const name = keyframesName(raw.prelude);
	if (name === null) return null;
	const rules = raw.block.map(buildKeyframe).filter((r): r is CSSKeyframeRule => r !== null);
	return new CSSKeyframesRule(name, rules);
});

// ---- @starting-style ----

export class CSSStartingStyleRule extends CSSGroupingRule {
	get type(): number {
		return 0;
	}

	_cssText(): string {
		return `@starting-style${this._block()}`;
	}
}

atRules.set('starting-style', (raw, nested) => {
	if (!raw.block || nonWs(raw.prelude).length > 0) return null;
	const rule = new CSSStartingStyleRule();
	rule._rules = ruleParsing.children(raw.block, nested);
	return rule;
});

// ---- @view-transition ----

const VIEW_TRANSITION: Readonly<Record<string, Grammar>> = {
	navigation: (text) => {
		const cs = components(tokensOf(text));
		if (cs.length !== 1 || cs[0]!.length !== 1 || cs[0]![0]!.kind !== K.Ident) return null;
		const v = cs[0]![0]!.value.toLowerCase();
		return v === 'auto' || v === 'none' ? v : null;
	},
	types: (text) => {
		const cs = components(tokensOf(text));
		if (cs.length === 0 || !cs.every((c) => c.length === 1 && c[0]!.kind === K.Ident)) return null;
		const names = cs.map((c) => c[0]!.value);
		if (names.length === 1 && names[0]!.toLowerCase() === 'none') return 'none';
		const reserved = [
			'none',
			'initial',
			'inherit',
			'unset',
			'revert',
			'revert-layer',
			'revert-rule',
			'default',
		];
		if (names.some((n) => reserved.includes(n.toLowerCase()) || n.toLowerCase().startsWith('-ua-')))
			return null;
		return names.map(serializeIdent).join(' ');
	},
};

export class CSSViewTransitionRule extends TopLevelRule {
	readonly #decls: Decl[];

	/** @internal */
	constructor(decls: Decl[]) {
		super();
		this.#decls = decls;
	}

	get type(): number {
		return 0;
	}

	get navigation(): string {
		return this.#decls.find((d) => d.name === 'navigation')?.value ?? '';
	}

	get types(): readonly string[] {
		const v = this.#decls.find((d) => d.name === 'types')?.value;
		return Object.freeze(v === undefined || v === 'none' ? [] : v.split(' '));
	}

	_cssText(): string {
		const decls = ['navigation', 'types'].flatMap((n) => {
			const d = this.#decls.find((x) => x.name === n);
			return d ? [`${n}: ${d.value};`] : [];
		});
		return block('@view-transition', decls.join(' '));
	}
}

atRules.set('view-transition', (raw, nested) => {
	if (nested || !raw.block || nonWs(raw.prelude).length > 0) return null;
	return new CSSViewTransitionRule(
		compileDescriptors({ descriptors: VIEW_TRANSITION }, blockDecls(raw.block)),
	);
});

// ---- @position-try ----

/** The properties a @position-try rule may set (CSS Anchor Positioning 1 §5.1). */
const POSITION_TRY_PROPERTIES = [
	'margin',
	'margin-top',
	'margin-right',
	'margin-bottom',
	'margin-left',
	'margin-block',
	'margin-block-start',
	'margin-block-end',
	'margin-inline',
	'margin-inline-start',
	'margin-inline-end',
	'inset',
	'top',
	'left',
	'right',
	'bottom',
	'inset-block',
	'inset-block-start',
	'inset-block-end',
	'inset-inline',
	'inset-inline-start',
	'inset-inline-end',
	'width',
	'height',
	'min-width',
	'max-width',
	'min-height',
	'max-height',
	'block-size',
	'min-block-size',
	'max-block-size',
	'inline-size',
	'min-inline-size',
	'max-inline-size',
	'place-self',
	'align-self',
	'justify-self',
	'position-anchor',
	'position-area',
];
const POSITION_TRY_ALLOWED = new Set(POSITION_TRY_PROPERTIES);
const POSITION_TRY_SET: DescriptorSet = {
	descriptors: {},
	property: (name) => POSITION_TRY_ALLOWED.has(name),
};

export class CSSPositionTryDescriptors extends CSSDescriptors {}
defineAccessors(CSSPositionTryDescriptors.prototype, POSITION_TRY_PROPERTIES);

export class CSSPositionTryRule extends TopLevelRule {
	readonly #name: string;
	readonly #style: CSSPositionTryDescriptors;

	/** @internal */
	constructor(name: string, decls: Decl[]) {
		super();
		this.#name = name;
		this.#style = new CSSPositionTryDescriptors(POSITION_TRY_SET, decls, this, () =>
			this._changed(),
		);
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	get style(): CSSPositionTryDescriptors {
		return this.#style;
	}

	_cssText(): string {
		return block(`@position-try ${this.#name}`, serializeBlock(declsOfBlock(this.#style)));
	}
}

atRules.set('position-try', (raw, nested) => {
	if (nested || !raw.block) return null;
	const name = dashedName(raw.prelude);
	if (name === null) return null;
	return new CSSPositionTryRule(name, compileDescriptors(POSITION_TRY_SET, blockDecls(raw.block)));
});

tagClasses([
	CSSFontFaceRule,
	CSSFontFaceDescriptors,
	CSSFontFeatureValuesRule,
	CSSFontFeatureValuesMap,
	CSSFontPaletteValuesRule,
	CSSCounterStyleRule,
	CSSPropertyRule,
	CSSPageRule,
	CSSPageDescriptors,
	CSSMarginRule,
	CSSKeyframesRule,
	CSSKeyframeRule,
	CSSStartingStyleRule,
	CSSViewTransitionRule,
	CSSPositionTryRule,
	CSSPositionTryDescriptors,
]);
