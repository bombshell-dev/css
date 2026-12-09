/* oxlint-disable max-classes-per-file, bombshell-dev/max-params -- the descriptor blocks are one family, and setProperty's signature is WebIDL's. */
// CSSOM's descriptor blocks (CSSFontFaceDescriptors, CSSPageDescriptors, CSSPositionTryDescriptors): a declaration
// block whose names are an at-rule's descriptors, and for @page and @position-try the properties its context allows.
// Each is a CSSStyleDeclaration filtered by its set (declaration.ts's DeclarationFilter), with accessors for its own
// names only, as their IDL lists them.
import { compileDecl, parser, propertyName, setDecl } from './compile.ts';
import type { Decl } from './compile.ts';
import { CSSStyleDeclaration } from './declaration.ts';
import type { DeclarationFilter } from './declaration.ts';
import type { Grammar } from './descriptors.ts';
import type { CSSRule } from './rule-base.ts';
import { parseDeclList } from './syntax.ts';
import type { RawDecl } from './syntax.ts';

/** What a descriptor block accepts. */
export interface DescriptorSet {
	/** Descriptor grammars by lowercase name. */
	descriptors: Readonly<Record<string, Grammar>>;
	/** Legacy names and the descriptor they alias. */
	aliases?: Readonly<Record<string, string>>;
	/** Whether a property (not a descriptor) may be declared in the block, and with `!important`. */
	property?(name: string): boolean;
	important?: boolean;
}

/** A declaration list's declarations, the ones after nested rules included, as written. */
export function rawDeclarations(text: string): RawDecl[] {
	const e = parser();
	e.x.cascadeSheetsClear();
	return parseDeclList(e, text).flatMap((i) =>
		i.type === 'decl' ? [i] : i.type === 'nested' ? i.decls : [],
	);
}

/** The declarations of raw items that a set accepts, compiled, the last of each name winning. */
export function compileDescriptors(set: DescriptorSet, items: readonly RawDecl[]): Decl[] {
	const out: Decl[] = [];
	for (const i of items)
		for (const d of compileOne(set, i.name, i.value, i.important) ?? []) setDecl(out, d);
	return out;
}

/** A descriptor's or allowed property's declarations, or null when the set rejects it. */
function compileOne(
	set: DescriptorSet,
	rawName: string,
	value: string,
	important: boolean,
): Decl[] | null {
	const lower = rawName.startsWith('--') ? rawName : rawName.toLowerCase();
	const name = set.aliases?.[lower] ?? lower;
	const grammar = set.descriptors[name];
	if (grammar) {
		if (important) return null;
		const v = grammar(value);
		return v === null ? null : [{ name, value: v, important: false }];
	}
	if (!set.property?.(propertyName(name))) return null;
	if (important && !set.important) return null;
	return compileDecl(name, value, important);
}

/** The filter a declaration block applies for a set. */
export function filterOf(set: DescriptorSet): DeclarationFilter {
	return {
		canonical: (name) => canonical(set, name),
		descriptor: (name) => set.descriptors[name] !== undefined,
		compile: (name, value, important) => compileOne(set, name, value, important),
		parse: (text) => compileDescriptors(set, rawDeclarations(text)),
	};
}

/** A descriptor block over a set's names. */
export class CSSDescriptors extends CSSStyleDeclaration {
	/** @internal */
	constructor(set: DescriptorSet, decls: Decl[], rule: CSSRule | null, changed: () => void) {
		super(decls, { rule, changed, filter: filterOf(set) });
	}
}

function canonical(set: DescriptorSet, property: string): string {
	if (property.startsWith('--')) return property;
	const lower = property.toLowerCase();
	return set.aliases?.[lower] ?? (set.descriptors[lower] ? lower : propertyName(lower));
}

const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** Defines an accessor per name, dashed and camel-cased, on a descriptor block's prototype. */
export function defineAccessors(proto: object, names: readonly string[]): void {
	for (const name of names) {
		for (const key of new Set([name, camel(name)])) {
			Object.defineProperty(proto, key, {
				get(this: CSSStyleDeclaration) {
					return this.getPropertyValue(name);
				},
				set(this: CSSStyleDeclaration, v: string) {
					this.setProperty(name, v);
				},
				enumerable: true,
				configurable: true,
			});
		}
	}
}
