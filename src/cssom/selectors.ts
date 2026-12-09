// Slice B's selector records (engine/selectors.zena) serialized as CSSOM serializes a selector list
// (https://drafts.csswg.org/cssom/#serializing-selectors).
import type { Engine } from './engine.ts';
import { R_SEL } from './engine.ts';
import { serializeIdent, serializeString } from './serialize.ts';

const COMB = ['', ' ', '>', '+', '~'] as const;
const SK_TYPE = 1;
const SK_UNIVERSAL = 2;
const SK_CLASS = 3;
const SK_ID = 4;
const SK_ATTR = 5;
const SK_PSEUDO = 6;
const SK_PSEUDO_ELEMENT = 7;
const SK_IS = 8;
const SK_WHERE = 9;
const SK_NOT = 10;
const SK_HAS = 11;
const SK_NTH = 12;
const SK_NEST = 13;
const SK_RAW = 14;
const NS_ANY = 1;
const NS_NONE = 2;
const AF_I = 4;
const AF_S = 8;
const SF_FUNC = 16;
const SF_IMPLIED = 32;
const NS_NAMED = 64;
const SF_PREFIX = 128;
const AO = ['', '=', '~=', '|=', '^=', '$=', '*='] as const;
const NTH = ['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type'] as const;
// Pseudo ids whose argument is a selector list, and the one whose arguments are integers.
const PS_HOST = 63;
const PS_HOST_CONTEXT = 64;
const PS_HEADING = 65;
const PS_CUE = 87;
const PS_SLOTTED = 89;
const PS_VIEW_TRANSITION_GROUP = 91;
const PS_VIEW_TRANSITION_NEW = 94;
const PS_SCROLL_BUTTON = 97;
const PS_HAS_SLOTTED = 98;
const PS_PART = 88;
const LIST_ARG = new Set([PS_HOST, PS_HOST_CONTEXT, PS_CUE, PS_SLOTTED, PS_HAS_SLOTTED]);

function anb(a: number, b: number): string {
	if (a === 0) return String(b);
	const head = a === 1 ? 'n' : a === -1 ? '-n' : `${a}n`;
	if (b > 0) return `${head}+${b}`;
	if (b < 0) return `${head}${b}`;
	return head;
}

/** The namespaces a selector was compiled with: the default one, and the namespace of each prefix. */
export interface SelectorNamespaces {
	default: string | null;
	prefixes: ReadonlyMap<string, string>;
}

const NO_NAMESPACES: SelectorNamespaces = { default: null, prefixes: new Map() };

/** Serializes the selector list record at word index list. */
// oxlint-disable-next-line bombshell-dev/max-params -- the namespaces are optional context for the one record.
export function serializeSelectorList(
	engine: Engine,
	list: number,
	namespaces: SelectorNamespaces = NO_NAMESPACES,
): string {
	return serializeList(engine, { list, scoped: false, namespaces });
}

/** A scoped style rule's selector list (CSS Cascade 6), serialized relative to its scoping root. */
// oxlint-disable-next-line bombshell-dev/max-params -- the namespaces are optional context for the one record.
export function serializeScopedSelectorList(
	engine: Engine,
	list: number,
	namespaces: SelectorNamespaces = NO_NAMESPACES,
): string {
	return serializeList(engine, { list, scoped: true, namespaces });
}

function serializeList(
	engine: Engine,
	{ list, scoped, namespaces }: { list: number; scoped: boolean; namespaces: SelectorNamespaces },
): string {
	const w = engine.words(R_SEL);
	const text = (a: number) => engine.atom(a);

	function simple(s: number, alone: boolean): string {
		const head = w[s]!;
		const kind = head & 255;
		const flags = (head >> 8) & 255;
		const aux = (head >> 16) & 0xffff;
		const a = w[s + 1]!;
		const b = w[s + 2]!;
		const c = w[s + 3]!;
		// CSSOM's serialize a simple selector: a type or universal selector's namespace is written unless it is the
		// default namespace, and `*|` only when there is a default namespace (without one, it is the same as none).
		// An attribute's `|` is the same as none.
		const ns = flags & NS_ANY ? '*|' : flags & NS_NONE ? '|' : '';
		const elementNs = (uri: number) => {
			if (flags & NS_NAMED) {
				const u = text(uri);
				if (u === namespaces.default) return '';
				for (const [prefix, v] of namespaces.prefixes)
					if (v === u) return `${serializeIdent(prefix)}|`;
				return '';
			}
			return ns === '*|' && namespaces.default === null ? '' : ns;
		};
		switch (kind) {
			case SK_TYPE:
				return elementNs(c) + serializeIdent(text(b));
			case SK_UNIVERSAL: {
				if (flags & SF_IMPLIED) return '';
				const prefix = elementNs(a);
				return prefix !== '' || alone ? `${prefix}*` : '';
			}
			case SK_CLASS:
				return `.${serializeIdent(text(a))}${flags & SF_PREFIX ? '*' : ''}`;
			case SK_ID:
				return `#${serializeIdent(text(a))}`;
			case SK_ATTR: {
				// A namespaced attribute's record holds its name as written and the namespace URI, which is written
				// back through a prefix declared for it (no namespace needs none; the default namespace doesn't apply).
				let prefix = ns === '|' ? '' : ns;
				let exact = c;
				if (flags & NS_NAMED) {
					exact = w[c + 1]!;
					const u = text(w[c + 2]!);
					prefix = '';
					for (const [p, v] of namespaces.prefixes) {
						if (u === '' || v !== u) continue;
						prefix = `${serializeIdent(p)}|`;
						break;
					}
				}
				let out = `[${prefix}${serializeIdent(text(exact))}`;
				if (aux !== 0) out += `${AO[aux]}${serializeString(text(b))}`;
				if (flags & AF_I) out += ' i';
				else if (flags & AF_S) out += ' s';
				return `${out}]`;
			}
			case SK_PSEUDO:
			case SK_PSEUDO_ELEMENT: {
				let out = (kind === SK_PSEUDO ? ':' : '::') + serializeIdent(text(a));
				if (flags & SF_FUNC) {
					let inner: string;
					const n = LIST_ARG.has(aux) ? 0 : w[b]!;
					const items = Array.from({ length: n }, (_, k) => w[b + 1 + k]!);
					if (LIST_ARG.has(aux)) inner = listText(b);
					else if (aux >= PS_VIEW_TRANSITION_GROUP && aux <= PS_VIEW_TRANSITION_NEW) {
						// The name (-1 `*`, -2 none), then classes.
						const [name, ...classes] = items as [number, ...number[]];
						inner = name === -1 ? '*' : name === -2 ? '' : serializeIdent(text(name));
						for (const c of classes) inner += `.${serializeIdent(text(c))}`;
					} else if (aux === PS_SCROLL_BUTTON) inner = items[0] === -1 ? '*' : text(items[0]!);
					else {
						const parts = items.map((v) =>
							aux === PS_HEADING ? String(v) : serializeIdent(text(v)),
						);
						inner = parts.join(aux === PS_PART ? ' ' : ', ');
					}
					out += `(${inner})`;
				}
				return out;
			}
			case SK_IS:
				return `:is(${listText(a)})`;
			case SK_WHERE:
				return `:where(${listText(a)})`;
			case SK_NOT:
				return `:not(${listText(a)})`;
			case SK_HAS:
				return `:has(${listText(a)})`;
			case SK_NTH:
				return `:${NTH[aux]}(${anb(a, b)}${c >= 0 ? ` of ${listText(c)}` : ''})`;
			case SK_NEST:
				return flags & SF_IMPLIED ? '' : '&';
			case SK_RAW:
				return text(a);
		}
		return '';
	}

	function compound(p: number): string {
		const n = w[p + 2]!;
		let out = '';
		for (let k = 0; k < n; k++) out += simple(p + 4 + k * 4, n === 1);
		return out;
	}

	function complex(c: number): string {
		const parts: { comb: string; body: string; implied: boolean }[] = [];
		for (let p = w[c + 1]!; p >= 0; p = w[p]!) {
			const n = w[p + 2]!;
			const implied =
				n === 1 && (w[p + 4]! & 255) === SK_NEST && ((w[p + 4]! >> 8) & SF_IMPLIED) !== 0;
			parts.unshift({ comb: COMB[w[p + 1]!]!, body: compound(p), implied });
		}
		// A scoped style rule's selector is relative to its scoping root, which is left unwritten (CSS Cascade 6).
		if (scoped && parts[0]?.implied) {
			parts.shift();
			if (parts[0]?.comb === ' ') parts[0].comb = '';
		}
		let out = '';
		for (const [i, p] of parts.entries()) {
			// An implied `&` (CSS Nesting's, before a relative nested selector) serializes as `&`.
			const body = p.implied ? '&' : p.body;
			if (i > 0) out += p.comb === ' ' ? ' ' : ` ${p.comb} `;
			else if (p.comb !== '' && p.comb !== ' ') out = `${p.comb} `;
			out += body;
		}
		return out;
	}

	function listText(l: number): string {
		const out: string[] = [];
		for (let c = w[l]!; c >= 0; c = w[c]!) out.push(complex(c));
		return out.join(', ');
	}

	return listText(list);
}
