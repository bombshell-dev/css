/* oxlint-disable max-classes-per-file -- the custom function interfaces are one family. */
// CSS Functions and Mixins' CSSOM (https://drafts.csswg.org/css-mixins-1/#cssom): CSSFunctionRule, and the
// CSSFunctionDeclarations rules holding its body's runs of declarations, whose style is a CSSFunctionDescriptors
// block (local variables and the result descriptor). The engine checks the prelude (engine/flatten-function.zena's
// functionPrelude, through probeFunctionPrelude), so the CSSOM keeps exactly the rules the cascade defines.
import { compileContainer, compileSupports, parser } from './compile.ts';
import type { Decl } from './compile.ts';
import { declsOfBlock, serializeDecls } from './declaration.ts';
import { CSSDescriptors, compileDescriptors } from './descriptor-block.ts';
import type { DescriptorSet } from './descriptor-block.ts';
import { declarationValue } from './descriptors.ts';
import { R_MOUT } from './engine.ts';
import { atRules, CSSGroupingRule, CSSRule, tagClasses } from './rule-base.ts';
import { CSSContainerRule, CSSMediaRule, CSSSupportsRule } from './rules.ts';
import { serializeIdent } from './serialize.ts';
import type { RawDecl, RawItem } from './syntax.ts';

/** A function parameter, as getParameters() gives it. */
export interface FunctionParameter {
	name: string;
	type: string;
	defaultValue?: string;
}

interface Parameter {
	name: string;
	/** The syntax string, null for the universal syntax. */
	type: string | null;
	defaultValue: string | null;
}

/** What a function body block accepts: custom properties and the result descriptor, never !important. */
const FUNCTION_SET: DescriptorSet = {
	descriptors: { result: (value) => declarationValue(value) },
	property: (name) => name.startsWith('--'),
	important: false,
};

export class CSSFunctionDescriptors extends CSSDescriptors {
	get result(): string {
		return this.getPropertyValue('result');
	}

	set result(v: string | null) {
		this.setProperty('result', v === null ? '' : String(v));
	}
}

export class CSSFunctionDeclarations extends CSSRule {
	readonly #style: CSSFunctionDescriptors;

	/** @internal */
	constructor(decls: Decl[]) {
		super();
		this.#style = new CSSFunctionDescriptors(FUNCTION_SET, decls, this, () => this._changed());
	}

	get type(): number {
		return 0;
	}

	get style(): CSSFunctionDescriptors {
		return this.#style;
	}

	set style(text: string) {
		this.#style.cssText = text;
	}

	override _groupable(nested: boolean): boolean {
		void nested;
		return false;
	}

	override _topLevel(): boolean {
		return false;
	}

	_cssText(): string {
		// Local variables' names serialize as identifiers (CSSOM's serialize a CSS declaration).
		return serializeDecls(
			declsOfBlock(this.#style).map((d) =>
				d.name.startsWith('--') ? { ...d, name: serializeIdent(d.name) } : d,
			),
		);
	}
}

/** A syntax string as a <css-type>: bare when it is one <syntax-component>, else in type(). */
function cssType(syntax: string): string {
	return /^[^|]*$/.test(syntax) && syntax.trim() !== '*' ? syntax : `type(${syntax})`;
}

export class CSSFunctionRule extends CSSGroupingRule {
	readonly #name: string;
	readonly #parameters: readonly Parameter[];
	readonly #returnType: string | null;

	/** @internal */
	constructor(name: string, parameters: readonly Parameter[], returnType: string | null) {
		super();
		this.#name = name;
		this.#parameters = parameters;
		this.#returnType = returnType;
	}

	get type(): number {
		return 0;
	}

	get name(): string {
		return this.#name;
	}

	get returnType(): string {
		return this.#returnType ?? '*';
	}

	getParameters(): FunctionParameter[] {
		return this.#parameters.map((p) => {
			const out: FunctionParameter = { name: p.name, type: p.type ?? '*' };
			if (p.defaultValue !== null) out.defaultValue = p.defaultValue;
			return out;
		});
	}

	override _groupable(nested: boolean): boolean {
		return !nested;
	}

	_cssText(): string {
		const params = this.#parameters
			.map((p) => {
				let s = serializeIdent(p.name);
				if (p.type !== null) s += ` ${cssType(p.type)}`;
				if (p.defaultValue !== null) s += `: ${p.defaultValue}`;
				return s;
			})
			.join(', ');
		let s = `@function ${serializeIdent(this.#name)}(${params})`;
		if (this.#returnType !== null) s += ` returns ${cssType(this.#returnType)}`;
		s += ' {';
		for (const r of this._rules) {
			const text = r.cssText;
			if (text !== '') s += ` ${text}`;
		}
		return `${s} }`;
	}
}

/** The prelude of an @function rule, checked by the engine, or null when it is invalid. */
function functionPrelude(
	text: string,
): { name: string; parameters: Parameter[]; returnType: string | null } | null {
	const e = parser();
	const len = e.input(text);
	if (e.check('functionPrelude', e.x.probeFunctionPrelude(len)) !== 1) return null;
	const w = e.words(R_MOUT);
	const atomOr = (a: number) => (a < 0 ? null : e.atom(a));
	const count = w[2]!;
	const parameters: Parameter[] = [];
	for (let i = 0; i < count; i++) {
		const def = atomOr(w[5 + i * 3]!);
		parameters.push({
			name: e.atom(w[3 + i * 3]!),
			type: atomOr(w[4 + i * 3]!),
			defaultValue: def === null ? null : (declarationValue(def) ?? def),
		});
	}
	return { name: e.atom(w[0]!), parameters, returnType: atomOr(w[1]!) };
}

/** A function body's (or a conditional rule's in it) declarations and conditional rules. */
function bodyRules(block: readonly RawItem[]): CSSRule[] {
	const out: CSSRule[] = [];
	let run: RawDecl[] = [];
	const flush = () => {
		const decls = compileDescriptors(FUNCTION_SET, run);
		if (decls.length > 0) out.push(new CSSFunctionDeclarations(decls));
		run = [];
	};
	for (const item of block) {
		if (item.type === 'decl') {
			run.push(item);
			continue;
		}
		if (item.type === 'nested') {
			flush();
			run = [...item.decls];
			continue;
		}
		if (item.type !== 'at' || !item.block) continue;
		const r = conditional(item.name, item.preludeText);
		if (!r) continue;
		flush();
		r._rules = bodyRules(item.block);
		out.push(r);
	}
	flush();
	return out;
}

/** A conditional group rule in a function body, without its children; null for any other rule. */
function conditional(name: string, prelude: string): CSSGroupingRule | null {
	switch (name) {
		case 'media':
			return new CSSMediaRule(prelude);
		case 'supports': {
			const s = compileSupports(prelude);
			return s ? new CSSSupportsRule(s.text, s.matches) : null;
		}
		case 'container': {
			const c = compileContainer(prelude);
			return c ? new CSSContainerRule(c) : null;
		}
	}
	return null;
}

atRules.set('function', (raw, nested) => {
	if (nested || !raw.block) return null;
	const p = functionPrelude(raw.preludeText);
	if (!p) return null;
	const rule = new CSSFunctionRule(p.name, p.parameters, p.returnType);
	rule._rules = bodyRules(raw.block);
	return rule;
});

tagClasses([CSSFunctionRule, CSSFunctionDeclarations, CSSFunctionDescriptors]);
