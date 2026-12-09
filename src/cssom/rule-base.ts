/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- arity's signature and the TypeErrors are WebIDL's. */
// CSSOM's rule base classes (https://drafts.csswg.org/cssom/#css-rules): CSSRuleList, CSSRule and CSSGroupingRule,
// which every rule module builds on. Parsing a rule lives in rules.ts, which registers it here (ruleParsing), so the
// rule modules don't import each other in a cycle.
import { indexed } from './indexed.ts';
import type { RawItem, RawRule } from './syntax.ts';
import type { CSSStyleSheet } from './rules.ts';

/** Where a rule sits: its sheet, its parent rule, and how its children parse. */
export interface Parent {
	/** The sheet the rules belong to. */
	sheet(): CSSStyleSheet | null;
	/** The rule the list belongs to, null for a sheet's. */
	rule(): CSSRule | null;
	/** Whether rules in this list parse as nested in a style rule. */
	nested(): boolean;
}

export const NONE: Parent = { sheet: () => null, rule: () => null, nested: () => false };

/** An at-rule's builder: the rule, or null when it is invalid or not allowed where it is (nested: inside a style rule, through group rules or not). */
export type AtRuleBuilder = (raw: RawRule, nested: boolean) => CSSRule | null;

/** Builders by at-rule name (lowercase), registered by the rule modules. */
export const atRules = new Map<string, AtRuleBuilder>();

/** Rule parsing, registered by rules.ts. */
export const ruleParsing = {
	/** CSSOM's parse a CSS rule, inside a rule of the given kind in a sheet; throws a SyntaxError. */
	parse(
		text: string,
		nested: boolean,
		sheet: CSSStyleSheet | null,
		scoped: boolean,
		inStyle: boolean,
	): CSSRule {
		void text;
		void nested;
		void sheet;
		void scoped;
		void inStyle;
		throw new Error('rule parsing is not registered');
	},
	/** A block's child rules. */
	children(block: RawItem[], nested: boolean): CSSRule[] {
		void block;
		void nested;
		return [];
	},
};

/** WebIDL's check that a call passed its required arguments. */
export function arity(args: unknown[], n: number, name: string): void {
	if (args.length < n)
		throw new TypeError(
			`${name}: ${n} argument${n > 1 ? 's' : ''} required, but only ${args.length} present`,
		);
}

const lists = new WeakMap<object, CSSRule[]>();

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

	/** @internal Whether the rule may be inserted into a grouping rule (nested: its children parse as nested in a style rule; inStyle: a style rule is among its ancestors). */
	_groupable(nested: boolean, inStyle: boolean): boolean {
		void nested;
		void inStyle;
		return true;
	}

	/** @internal Whether this rule is a style rule or inside one. */
	_inStyle(): boolean {
		return this.parentRule?._inStyle() ?? false;
	}

	/** @internal Whether the rule may be inserted at the top level of a sheet. */
	_topLevel(): boolean {
		return true;
	}

	/** @internal The child rules a nested rule may hold, for adopting them. */
	_children(): readonly CSSRule[] {
		return [];
	}

	/** @internal The parent the rule's children have. */
	_childParent(): Parent {
		return {
			sheet: () => this.parentStyleSheet,
			rule: () => this,
			nested: () => this._parent.nested(),
		};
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

/** Sets a rule's parent, and its children's. */
export function adopt(r: CSSRule, parent: Parent): void {
	r._parent = parent;
	for (const c of r._children()) adopt(c, r._childParent());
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

	override _children(): readonly CSSRule[] {
		return this._rules;
	}

	insertRule(...args: [rule: string, index?: number]): number {
		arity(args, 1, 'insertRule');
		const [rule, index = 0] = args;
		const i = index >>> 0;
		if (i > this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const nested = this._nestedChildren();
		const inStyle = this._inStyle();
		const r = this._parseChild(String(rule), nested, inStyle);
		if (!r._groupable(nested, inStyle))
			throw new DOMException('Not allowed in this rule', 'HierarchyRequestError');
		this._rules.splice(i, 0, r);
		adopt(r, this._childParent());
		this._changed();
		return i;
	}

	/** @internal Parses a rule to insert as a child. */
	_parseChild(text: string, nested: boolean, inStyle: boolean): CSSRule {
		return ruleParsing.parse(text, nested, this.parentStyleSheet, this._scopedChildren(), inStyle);
	}

	deleteRule(...args: [index: number]): void {
		arity(args, 1, 'deleteRule');
		const i = args[0] >>> 0;
		if (i >= this._rules.length) throw new DOMException('Index out of range', 'IndexSizeError');
		const [r] = this._rules.splice(i, 1);
		r!._parent = NONE;
		this._changed();
	}

	override _childParent(): Parent {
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

/** Gives each class `Object.prototype.toString`'s `[object Name]`, as WebIDL's interfaces have. */
export function tagClasses(classes: readonly (abstract new (...a: never[]) => object)[]): void {
	for (const c of classes)
		Object.defineProperty(c.prototype, Symbol.toStringTag, { value: c.name, configurable: true });
}
