/* oxlint-disable max-classes-per-file, bombshell-dev/max-params -- the descriptor blocks are one family, and setProperty's signature is WebIDL's. */
// CSSOM's descriptor blocks (CSSFontFaceDescriptors, CSSPageDescriptors, CSSPositionTryDescriptors): a declaration
// block whose names are an at-rule's descriptors, and for @page and @position-try the properties its context allows.
// Each is a CSSStyleDeclaration, so `instanceof` and the property accessors behave as WebIDL's inheritance does; the
// block keeps its own declarations and the base class reads them as a read-only list.
import { compileDecl, parser, propertyName, setDecl } from './compile.ts';
import type { Decl } from './compile.ts';
import { CSSStyleDeclaration } from './declaration.ts';
import type { Grammar } from './descriptors.ts';
import type { CSSRule } from './rule-base.ts';
import { declValue, longhandsOf, serializeBlock, shorthandValue } from './shorthands.ts';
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

interface Box {
	decls: Decl[];
}

const boxes = new WeakMap<object, { box: Box; set: DescriptorSet; changed: () => void }>();

function stateOf(d: object): { box: Box; set: DescriptorSet; changed: () => void } {
	const s = boxes.get(d);
	// oxlint-disable-next-line bombshell-dev/no-generic-error -- WebIDL's TypeError.
	if (!s) throw new TypeError('Illegal invocation');
	return s;
}

/** A descriptor block over a set's names. */
export class CSSDescriptors extends CSSStyleDeclaration {
	/** @internal */
	constructor(set: DescriptorSet, decls: Decl[], rule: CSSRule | null, changed: () => void) {
		const box: Box = { decls };
		super([], { rule, computed: () => box.decls });
		boxes.set(this, { box, set, changed });
	}

	override get cssText(): string {
		return serializeBlock(stateOf(this).box.decls);
	}

	override set cssText(text: string) {
		const s = stateOf(this);
		s.box.decls = compileDescriptors(s.set, rawDeclarations(String(text)));
		s.changed();
	}

	override getPropertyValue(property: string): string {
		const s = stateOf(this);
		const name = canonical(s.set, String(property));
		if (!s.set.descriptors[name] && !name.startsWith('--') && longhandsOf(name)) {
			const decls = s.box.decls;
			return shorthandValue(name, (l) => decls.find((d) => d.name === l));
		}
		const d = s.box.decls.find((x) => x.name === name);
		return d ? declValue(d) : '';
	}

	override getPropertyPriority(property: string): string {
		const s = stateOf(this);
		const name = canonical(s.set, String(property));
		const lhs = s.set.descriptors[name] || name.startsWith('--') ? null : longhandsOf(name);
		const decls = s.box.decls;
		if (lhs) return lhs.every((l) => decls.find((d) => d.name === l)?.important) ? 'important' : '';
		return decls.find((d) => d.name === name)?.important ? 'important' : '';
	}

	override setProperty(property: string, value: string | null, priority: string | null = ''): void {
		const s = stateOf(this);
		const text = value === null ? '' : String(value);
		if (text.trim() === '') {
			this.removeProperty(property);
			return;
		}
		const p = String(priority ?? '');
		if (p !== '' && p.toLowerCase() !== 'important') return;
		const list = compileOne(s.set, String(property), text, p !== '');
		if (!list) return;
		let updated = false;
		for (const d of list) {
			const i = s.box.decls.findIndex((o) => o.name === d.name);
			if (i < 0) {
				s.box.decls.push(d);
				updated = true;
			} else {
				const o = s.box.decls[i]!;
				if (o.value === d.value && o.important === d.important && o.pending === d.pending) continue;
				s.box.decls[i] = d;
				updated = true;
			}
		}
		if (updated) s.changed();
	}

	override removeProperty(property: string): string {
		const s = stateOf(this);
		const name = canonical(s.set, String(property));
		const value = this.getPropertyValue(name);
		const lhs = s.set.descriptors[name] || name.startsWith('--') ? null : longhandsOf(name);
		const names = new Set(lhs ?? [name]);
		const before = s.box.decls.length;
		s.box.decls = s.box.decls.filter((d) => !names.has(d.name));
		if (s.box.decls.length !== before) s.changed();
		return value;
	}
}

function canonical(set: DescriptorSet, property: string): string {
	if (property.startsWith('--')) return property;
	const lower = property.toLowerCase();
	return set.aliases?.[lower] ?? (set.descriptors[lower] ? lower : propertyName(lower));
}

/** The block's declarations, as the rule serializes them. */
export function descriptorDecls(d: CSSDescriptors): readonly Decl[] {
	return stateOf(d).box.decls;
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
