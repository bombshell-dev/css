/* oxlint-disable bombshell-dev/max-params -- the oracle keeps plain (selector, element, context) signatures. */
// A reference selector matcher, written from Selectors Level 4 and HTML's "case-sensitivity of selectors" rules.
// It is an oracle for the wasm matcher: clarity over speed, and nothing in it comes from engine/.
import type { Combinator, Complex, Compound, List, Simple } from './selectors.ts';

export type RefNode = RefParent | RefElement | RefText | RefOther;
export interface RefParent {
	kind: 'document' | 'fragment';
	parent: null;
	children: RefNode[];
}
export interface RefElement {
	kind: 'element';
	/** 'null' is no namespace; 'other' any namespace besides html's three. */
	ns: 'html' | 'svg' | 'mathml' | 'other' | 'null';
	name: string;
	attrs: RefAttr[];
	state: number;
	parent: RefParent | RefElement | null;
	children: RefNode[];
}
/** name is the local name. */
export interface RefAttr {
	ns: 'none' | 'xlink' | 'xml' | 'xmlns';
	name: string;
	value: string;
}
export interface RefText {
	kind: 'text';
	data: string;
	parent: RefParent | RefElement | null;
}
/** A comment, doctype or processing instruction. */
export interface RefOther {
	kind: 'other';
	parent: RefParent | RefElement | null;
}
export interface RefContext {
	quirks: boolean;
	scope: RefNode | null;
	nest?: List | null;
}

// ---- Strings ----

const asciiLower = (s: string) =>
	s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
const ASCII_WS = /[ \t\n\f\r]+/;
const hasWs = (s: string) => ASCII_WS.test(s);
const tokens = (s: string) => s.split(ASCII_WS).filter((t) => t !== '');

// HTML's list of attributes whose values are case-insensitive in selectors.
const CASE_INSENSITIVE_ATTRS = new Set(
	`accept accept-charset align alink axis bgcolor charset checked clear codetype color compact declare defer dir
	direction disabled enctype face frame hreflang http-equiv lang language link media method multiple nohref
	noresize noshade nowrap readonly rel rev rules scope scrolling selected shape target text type valign valuetype
	vlink`.split(/\s+/),
);

// ---- Tree ----

const isElement = (n: RefNode): n is RefElement => n.kind === 'element';
const childrenOf = (n: RefNode): RefNode[] =>
	n.kind === 'element' || n.kind === 'document' || n.kind === 'fragment' ? n.children : [];
const elementsOf = (n: RefNode): RefElement[] => childrenOf(n).filter(isElement);
const parentElement = (el: RefElement): RefElement | null =>
	el.parent?.kind === 'element' ? el.parent : null;

/** The element and its element siblings in order; a parentless element is alone. */
function siblingsOf(el: RefElement): RefElement[] {
	return el.parent ? elementsOf(el.parent) : [el];
}

function descendantsOf(n: RefNode): RefElement[] {
	return elementsOf(n).flatMap((e) => [e, ...descendantsOf(e)]);
}

/** The first attribute with no namespace called name. HTML elements compare names ASCII case-insensitively. */
function findAttr(el: RefElement, name: string): RefAttr | undefined {
	return el.attrs.find(
		(a) => a.ns === 'none' && (el.ns === 'html' ? asciiLower(a.name) === name : a.name === name),
	);
}

// ---- Matching ----

/** Any complex selector in list matches el. */
function matchList(list: List, el: RefElement, ctx: RefContext): boolean {
	return list.selectors.some((c) => matchComplex(c, el, ctx));
}

function matchComplex(complex: Complex, el: RefElement, ctx: RefContext): boolean {
	if (hasPseudoElement(complex)) return false;
	return matchUpTo(complex.compounds, complex.compounds.length - 1, el, ctx);
}

const hasPseudoElement = (complex: Complex) =>
	complex.compounds.some(
		(c) => c.pseudoElement || c.simples.some((s) => s.kind === 'pseudo-element'),
	);

/** el matches compounds[i], and compounds[0..i-1] match to its left as compounds[i]'s combinator says. */
function matchUpTo(compounds: Compound[], i: number, el: RefElement, ctx: RefContext): boolean {
	const compound = compounds[i]!;
	if (!compound.simples.every((s) => matchSimple(s, el, ctx))) return false;
	if (i === 0) return true;
	return leftCandidates(compound.combinator, el).some((e) => matchUpTo(compounds, i - 1, e, ctx));
}

/** The elements that may sit to the left of el across the combinator. */
function leftCandidates(combinator: Combinator, el: RefElement): RefElement[] {
	const siblings = siblingsOf(el);
	const before = siblings.slice(0, siblings.indexOf(el));
	switch (combinator) {
		case '>': {
			const p = parentElement(el);
			return p ? [p] : [];
		}
		case '+':
			return before.slice(-1);
		case '~':
			return before;
		default: {
			const out: RefElement[] = [];
			for (let p = parentElement(el); p; p = parentElement(p)) out.push(p);
			return out;
		}
	}
}

/** The elements that may sit to the right of el across the combinator (the anchor of :has, for the first link). */
function rightCandidates(combinator: Combinator, el: RefElement): RefElement[] {
	const siblings = siblingsOf(el);
	const after = siblings.slice(siblings.indexOf(el) + 1);
	switch (combinator) {
		case '>':
			return elementsOf(el);
		case '+':
			return after.slice(0, 1);
		case '~':
			return after;
		default:
			return descendantsOf(el);
	}
}

/** A relative selector matches with anchor: its first compound relates to the anchor, the rest chain rightwards. */
function matchRelative(complex: Complex, anchor: RefElement, ctx: RefContext): boolean {
	if (hasPseudoElement(complex)) return false;
	const { compounds } = complex;
	const walk = (i: number, from: RefElement, combinator: Combinator): boolean =>
		rightCandidates(combinator, from).some(
			(e) =>
				compounds[i]!.simples.every((s) => matchSimple(s, e, ctx)) &&
				(i === compounds.length - 1 || walk(i + 1, e, compounds[i + 1]!.combinator)),
		);
	return walk(0, anchor, compounds[0]!.combinator || ' ');
}

function matchSimple(s: Simple, el: RefElement, ctx: RefContext): boolean {
	switch (s.kind) {
		case 'type':
			// `|x` matches only elements without a namespace.
			if (s.ns === 'none' && el.ns !== 'null') return false;
			return el.ns === 'html' ? s.name === asciiLower(el.name) : s.exact === el.name;
		case 'universal':
			return s.ns !== 'none' || el.ns === 'null';
		case 'class': {
			const value = findAttr(el, 'class')?.value;
			if (value === undefined) return false;
			// Selectors 5's class prefix: the class goes on past the prefix, and not with `-`; quirks mode lowercases
			// the class and compares it with the prefix as written.
			if (s.prefix)
				return tokens(value).some((t) => {
					const c = ctx.quirks ? asciiLower(t) : t;
					return c.length > s.name.length && c.startsWith(s.name) && c[s.name.length] !== '-';
				});
			return tokens(value).some((t) =>
				ctx.quirks ? asciiLower(t) === asciiLower(s.name) : t === s.name,
			);
		}
		case 'id': {
			const value = findAttr(el, 'id')?.value;
			if (value === undefined) return false;
			return ctx.quirks ? asciiLower(value) === asciiLower(s.name) : value === s.name;
		}
		case 'attr':
			return matchAttr(s, el);
		case 'pseudo':
			return matchPseudo(s.id, el, ctx);
		case 'pseudo-element':
		case 'raw':
			return false;
		case 'is':
		case 'where':
			return matchList(s.list, el, ctx);
		case 'not':
			return !matchList(s.list, el, ctx);
		case 'has':
			return s.list.selectors.some((c) => matchRelative(c, el, ctx));
		case 'nth':
			return matchNth(s, el, ctx);
		case 'nest':
			// A nest list's own `&` refers to a parent we cannot see; it matches like :scope.
			return ctx.nest ? matchList(ctx.nest, el, { ...ctx, nest: null }) : matchScope(el, ctx);
	}
}

function matchAttr(s: Extract<Simple, { kind: 'attr' }>, el: RefElement): boolean {
	const html = el.ns === 'html';
	return el.attrs.some((a) => {
		if (s.ns !== 'any' && a.ns !== 'none') return false;
		// HTML §4.16.1: an HTML element's selector name is lowercased and compared exactly with the attribute's.
		if (a.name !== (html ? s.name : s.exact)) return false;
		if (s.value === null) return true;
		const insensitive =
			s.modifier === 'i' ||
			(s.modifier === '' && html && CASE_INSENSITIVE_ATTRS.has(asciiLower(a.name)));
		return matchValue(s.op, s.value, a.value, insensitive);
	});
}

function matchValue(op: string, want: string, have: string, insensitive: boolean): boolean {
	if (insensitive) {
		want = asciiLower(want);
		have = asciiLower(have);
	}
	switch (op) {
		case '=':
			return have === want;
		case '~=':
			return want !== '' && !hasWs(want) && tokens(have).includes(want);
		case '|=':
			return have === want || have.startsWith(`${want}-`);
		case '^=':
			return want !== '' && have.startsWith(want);
		case '$=':
			return want !== '' && have.endsWith(want);
		case '*=':
			return want !== '' && have.includes(want);
		default:
			return false;
	}
}

function matchNth(s: Extract<Simple, { kind: 'nth' }>, el: RefElement, ctx: RefContext): boolean {
	const ofType = s.name === 'nth-of-type' || s.name === 'nth-last-of-type';
	const fromEnd = s.name === 'nth-last-child' || s.name === 'nth-last-of-type';
	const filter = ofType ? null : s.of;
	if (filter && !matchList(filter, el, ctx)) return false;
	const counted = siblingsOf(el).filter((e) => {
		if (ofType) return e.ns === el.ns && e.name === el.name;
		return filter ? matchList(filter, e, ctx) : true;
	});
	const at = counted.indexOf(el);
	const position = fromEnd ? counted.length - at : at + 1;
	// position = a*n + b for some integer n >= 0.
	const rest = position - s.b;
	if (s.a === 0) return rest === 0;
	return rest % s.a === 0 && rest / s.a >= 0;
}

// Selectors 4: with no scoping root, or one that isn't an element (a document or fragment), :scope is :root.
function matchScope(el: RefElement, ctx: RefContext): boolean {
	return ctx.scope?.kind === 'element' ? el === ctx.scope : matchRoot(el);
}

const matchRoot = (el: RefElement) => el.parent?.kind === 'document';

function matchPseudo(id: number, el: RefElement, ctx: RefContext): boolean {
	const siblings = siblingsOf(el);
	const sameType = siblings.filter((e) => e.ns === el.ns && e.name === el.name);
	const html = (name: string) => el.ns === 'html' && el.name === name;
	switch (id) {
		case 54:
			return matchRoot(el);
		case 55:
			return el.children.every(
				(c) => c.kind !== 'element' && !(c.kind === 'text' && c.data !== ''),
			);
		case 56:
			return siblings[0] === el;
		case 57:
			return siblings.at(-1) === el;
		case 58:
			return siblings.length === 1;
		case 59:
			return sameType[0] === el;
		case 60:
			return sameType.at(-1) === el;
		case 61:
			return sameType.length === 1;
		case 19:
			return matchScope(el, ctx);
		case 8:
			return (el.state & 1) !== 0;
		case 9:
			return (el.state & 2) !== 0;
		case 10:
			return (el.state & 4) !== 0;
		case 11:
			return (el.state & 8) !== 0;
		case 12:
			return (el.state & 16) !== 0;
		case 13:
		case 14:
			// HTML's a and area with an href; SVG 2's a with an href or xlink:href.
			if (el.ns === 'svg' && el.name === 'a') {
				return el.attrs.some((x) => x.name === 'href' && (x.ns === 'none' || x.ns === 'xlink'));
			}
			return (html('a') || html('area')) && findAttr(el, 'href') !== undefined;
		case 43: {
			if (html('option')) return findAttr(el, 'selected') !== undefined;
			if (!html('input')) return false;
			const type = asciiLower(findAttr(el, 'type')?.value ?? '');
			return (type === 'checkbox' || type === 'radio') && findAttr(el, 'checked') !== undefined;
		}
		case 62:
			// :defined: everything but an HTML custom element the host hasn't defined.
			return !(el.ns === 'html' && isCustomName(el.name)) || (el.state & 8192) !== 0;
		default:
			// :visited (15) never matches; the fuzz's other pseudo-classes match nothing on its trees.
			return false;
	}
}

// HTML's valid custom element name, for the names the fuzz uses: a lowercase ASCII letter first, a `-`, no
// uppercase letter, and not one of the reserved names.
const isCustomName = (name: string) =>
	/^[a-z][^A-Z]*-[^A-Z]*$/.test(name) &&
	![
		'annotation-xml',
		'color-profile',
		'font-face',
		'font-face-src',
		'font-face-uri',
		'font-face-format',
		'font-face-name',
		'missing-glyph',
	].includes(name);

// ---- API ----

/** Any complex selector in list matches el. */
export function refMatches(list: List, el: RefElement, ctx: RefContext): boolean {
	return matchList(list, el, ctx);
}

/** The elements below root (not root itself) that match, in document order. */
export function refQueryAll(list: List, root: RefNode, ctx: RefContext): RefElement[] {
	return descendantsOf(root).filter((el) => matchList(list, el, ctx));
}

/** el or its nearest ancestor element that matches. */
export function refClosest(list: List, el: RefElement, ctx: RefContext): RefElement | null {
	for (let e: RefElement | null = el; e; e = parentElement(e))
		if (matchList(list, e, ctx)) return e;
	return null;
}
