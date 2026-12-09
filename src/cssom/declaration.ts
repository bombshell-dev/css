/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- setProperty's signature and its TypeError are WebIDL's. */
// CSSStyleDeclaration (https://drafts.csswg.org/cssom/#the-cssstyledeclaration-interface): a rule's declarations,
// an element's style attribute, or a computed style (read-only). Declarations are kept as serialized text.
import {
	compileDecl,
	knownProperty,
	parseDecls,
	propertyName,
	propertyNames,
	setDecl,
} from './compile.ts';
import type { Decl } from './compile.ts';
import type { CSSRule } from './rules.ts';
import { indexed } from './indexed.ts';

/** Where a declaration block's declarations come from and what a change notifies. */
export interface DeclarationOwner {
	/** The rule the block belongs to, for `parentRule`. */
	rule?: CSSRule | null;
	/** Called after every change, with the block's serialization. */
	changed?(cssText: string): void;
	/** For a computed style: the current declarations, read on every access. Makes the block read-only. */
	computed?(): Decl[];
}

interface State {
	decls: Decl[];
	owner: DeclarationOwner;
}

const states = new WeakMap<object, State>();

function state(d: object): State {
	const s = states.get(d);
	if (!s) throw new TypeError('Illegal invocation');
	return s;
}

function readonlyError(): DOMException {
	return new DOMException('The declaration block is read-only', 'NoModificationAllowedError');
}

/** CSSOM's serialize a CSS declaration block. */
export function serializeDecls(decls: readonly Decl[]): string {
	return decls.map((d) => `${d.name}: ${d.value}${d.important ? ' !important' : ''};`).join(' ');
}

function declsOf(s: State): Decl[] {
	return s.owner.computed ? s.owner.computed() : s.decls;
}

function changed(s: State): void {
	s.owner.changed?.(serializeDecls(s.decls));
}

export class CSSStyleDeclaration {
	constructor(decls: Decl[] = [], owner: DeclarationOwner = {}) {
		installPropertyAccessors();
		const proxy: CSSStyleDeclaration = indexed(this, {
			length: () => declsOf(state(proxy)).length,
			item: (i) => declsOf(state(proxy))[i]?.name,
		});
		states.set(proxy, { decls, owner });
		return proxy;
	}

	get cssText(): string {
		const s = state(this);
		return s.owner.computed ? '' : serializeDecls(s.decls);
	}

	set cssText(text: string) {
		const s = state(this);
		if (s.owner.computed) throw readonlyError();
		s.decls = parseDecls(String(text));
		changed(s);
	}

	get length(): number {
		return declsOf(state(this)).length;
	}

	get parentRule(): CSSRule | null {
		return state(this).owner.rule ?? null;
	}

	get cssFloat(): string {
		return this.getPropertyValue('float');
	}

	set cssFloat(value: string) {
		this.setProperty('float', value);
	}

	item(index: number): string {
		return declsOf(state(this))[index >>> 0]?.name ?? '';
	}

	getPropertyValue(property: string): string {
		const name = propertyName(String(property));
		return declsOf(state(this)).find((d) => d.name === name)?.value ?? '';
	}

	getPropertyPriority(property: string): string {
		const name = propertyName(String(property));
		return declsOf(state(this)).find((d) => d.name === name)?.important ? 'important' : '';
	}

	setProperty(property: string, value: string | null, priority: string | null = ''): void {
		const s = state(this);
		if (s.owner.computed) throw readonlyError();
		const name = String(property);
		if (!name.startsWith('--') && !knownProperty(name)) return;
		const text = value === null ? '' : String(value);
		if (text.trim() === '') {
			this.removeProperty(name);
			return;
		}
		const p = String(priority ?? '');
		if (p !== '' && p.toLowerCase() !== 'important') return;
		const d = compileDecl(name, text, p !== '');
		if (!d) return;
		const i = s.decls.findIndex((o) => o.name === d.name);
		if (i >= 0) s.decls[i] = d;
		else s.decls.push(d);
		changed(s);
	}

	removeProperty(property: string): string {
		const s = state(this);
		if (s.owner.computed) throw readonlyError();
		const name = propertyName(String(property));
		const i = s.decls.findIndex((d) => d.name === name);
		if (i < 0) return '';
		const [old] = s.decls.splice(i, 1);
		changed(s);
		return old!.value;
	}
}

/** Replaces a block's declarations without notifying its owner (the style attribute changed underneath it). */
export function loadDecls(d: CSSStyleDeclaration, text: string | null): void {
	state(d).decls = text === null ? [] : parseDecls(text);
}

/** A block's declarations, as the CSSOM keeps them. */
export function declsOfBlock(d: CSSStyleDeclaration): readonly Decl[] {
	return declsOf(state(d));
}

/** Appends declarations to a block being built, as parsing does. */
export function addDecl(d: CSSStyleDeclaration, decl: Decl): void {
	setDecl(state(d).decls, decl);
}

/** Sets the block's owner rule once the rule exists. */
export function setDeclOwner(d: CSSStyleDeclaration, owner: DeclarationOwner): void {
	state(d).owner = owner;
}

const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

let installed = false;

/** Adds an accessor per known property (`color`, `backgroundColor`, `background-color`, `webkitFoo`), once. */
function installPropertyAccessors(): void {
	if (installed) return;
	installed = true;
	for (const name of propertyNames()) {
		const names = new Set([name, camel(name)]);
		if (name.startsWith('-webkit-')) names.add(camel(name.slice(1)));
		for (const key of names) {
			if (key in CSSStyleDeclaration.prototype) continue;
			Object.defineProperty(CSSStyleDeclaration.prototype, key, {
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
