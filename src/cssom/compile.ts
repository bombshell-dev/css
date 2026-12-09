/* oxlint-disable bombshell-dev/max-params -- compileDecl takes a declaration's (name, value, important). */
// The CSSOM's parsing: every piece of a stylesheet (selectors, declarations, conditions) compiled by the engine and
// read back as CSSOM's serialization at once. One engine instance does the parsing for every sheet; it holds no
// sheets of its own, so clearing its compiled regions before each parse loses nothing.
import { containerConditions } from './container.ts';
import type { ContainerCondition } from './container.ts';
import { Engine, R_COND } from './engine.ts';
import { serializeScopedSelectorList, serializeSelectorList } from './selectors.ts';
import type { SelectorNamespaces } from './selectors.ts';
import { serializeIdent, serializeUrl } from './serialize.ts';
import { K, normalizeTokens, parseDeclList, parseSheet, splitCommas, tokenize } from './syntax.ts';
import type { RawItem, Token } from './syntax.ts';
import { expandShorthand, longhandsOf } from './shorthands.ts';
import { canonical } from './text-values.ts';
import { canonical as layoutCanonical } from './canonical.ts';
import { hasInvalidPath } from './shapes.ts';
import { canonicalValue, legacyPerspective } from './transforms.ts';
import { withExactColors } from './color.ts';
import { decodeValue, serializeValue } from './values.ts';
import type { Value } from './values.ts';

let shared: Engine | undefined;

/** The engine every sheet is parsed with. */
export function parser(): Engine {
	shared ??= new Engine();
	return shared;
}

/**
 * A declaration as the CSSOM keeps it: the property name and the serialized value. Blocks hold longhands (and custom
 * properties) only. A longhand set by a shorthand whose value is pending substitution names that shorthand in
 * `pending` and holds its value, which it serializes as the empty string.
 */
export interface Decl {
	name: string;
	value: string;
	important: boolean;
	pending?: string;
	/** The value as text the engine compiles back without losing precision, when `value` rounds a nested color. */
	source?: string;
}

/** A sheet's @namespace rule: the prefix ('' for the default namespace) and the namespace. */
export interface Namespace {
	prefix: string;
	uri: string;
}

/** Parses text as a stylesheet into raw rules, clearing the parser's compiled records first. */
export function parseRaw(text: string): RawItem[] {
	const e = parser();
	e.x.cascadeSheetsClear();
	return parseSheet(e, text);
}

/** A selector list serialized, or null when it is invalid (nested: as a nested style rule's prelude). */
/** How a selector compiles: as a scoped style rule's (relative to :scope), and the namespaces declared for it. */
export interface SelectorContext {
	scoped?: boolean;
	namespaces?: readonly Namespace[];
}

export function compileSelector(
	text: string,
	nested: boolean,
	{ scoped = false, namespaces = [] }: SelectorContext = {},
): string | null {
	const e = parser();
	e.x.probeNamespaceClear();
	const prefixes = new Map<string, string>();
	const ctx: SelectorNamespaces = { default: null, prefixes };
	for (const ns of namespaces) {
		const len = e.input(
			`${ns.prefix === '' ? '' : `${serializeIdent(ns.prefix)} `}${serializeUrl(ns.uri)}`,
		);
		if (e.x.probeNamespace(len) !== 1) continue;
		if (ns.prefix === '') ctx.default = ns.uri;
		else prefixes.set(ns.prefix, ns.uri);
	}
	const len = e.input(text);
	const list = e.check('compileSelector', nested ? e.x.probeNested(len) : e.x.probeSelector(len));
	e.x.probeNamespaceClear();
	if (list < 0) return null;
	return scoped ? serializeScopedSelectorList(e, list, ctx) : serializeSelectorList(e, list, ctx);
}

/** A specified value as a declaration of longhand `name` keeps it. */
export function specifiedText(name: string, v: Value): string {
	// A CSS-wide keyword is the whole value: no property's canonical form applies to it.
	if (v.kind === 'wide') return serializeValue(v);
	return serializeValue(
		canonicalValue(name, layoutCanonical(name, canonical(name, v, serializeValue))),
	);
}

/**
 * A property name as declarations keep it: custom properties exactly, the rest ASCII-lowercased, and a legacy alias
 * (`-webkit-transform`) as the property it aliases.
 */
export function propertyName(name: string): string {
	if (name.startsWith('--')) return name;
	const lower = name.replace(/[A-Z]/g, (c) => c.toLowerCase());
	const e = parser();
	return e.aliasNames.includes(lower) ? e.propNames[e.propId(lower)]! : lower;
}

/** Whether the engine knows the property (custom properties included). */
export function knownProperty(name: string): boolean {
	return parser().propId(propertyName(name)) >= 0;
}

/** Every property name the engine knows, legacy aliases included, except custom properties. */
export function propertyNames(): readonly string[] {
	return [...parser().propNames.slice(1), ...parser().aliasNames];
}

/** Properties that take a path(), whose data the grammar doesn't check. */
const PATH_PROPERTIES = new Set(['clip-path', 'shape-outside', 'offset-path']);

/**
 * The declaration compiled, as the longhand declarations it sets (a shorthand's expanded), or null when the property
 * is unknown or the value invalid.
 */
export function compileDecl(rawName: string, value: string, important: boolean): Decl[] | null {
	const name = propertyName(rawName);
	const e = parser();
	if (e.propId(name) < 0) return null;
	if (longhandsOf(name)) return expandShorthand(name, value, important);
	const len = e.input(`${serializeIdent(name)}:${legacyPerspective(rawName, value)}`);
	const rec = e.check('compileValue', e.x.probeValue(len));
	if (rec < 0) return null;
	const decoded = decodeValue(e, rec);
	if (PATH_PROPERTIES.has(name) && hasInvalidPath(decoded)) return null;
	const text = specifiedText(name, decoded);
	const source = withExactColors(() => specifiedText(name, decoded));
	return [
		source === text ? { name, value: text, important } : { name, value: text, important, source },
	];
}

/**
 * Parses a declaration list (a style attribute, cssText) into declarations, the last of each name winning unless
 * an earlier one is important and it isn't.
 */
export function parseDecls(text: string): Decl[] {
	const e = parser();
	e.x.cascadeSheetsClear();
	const out: Decl[] = [];
	const raw = parseDeclList(e, text).flatMap((i) =>
		i.type === 'decl' ? [i] : i.type === 'nested' ? i.decls : [],
	);
	for (const d of raw) {
		const c = compileDecl(d.name, d.value, d.important);
		if (c) for (const x of c) setDecl(out, x);
	}
	return out;
}

/** CSSOM's set a CSS declaration over a parsed list: an important declaration isn't replaced by a normal one. */
export function setDecl(list: Decl[], d: Decl): void {
	const i = list.findIndex((o) => o.name === d.name);
	if (i >= 0) {
		if (list[i]!.important && !d.important) return;
		list.splice(i, 1);
	}
	list.push(d);
}

// ---- Conditions ----

// engine/conditions.zena's N_QUERY flags and the media type of an invalid query (`not all`).
const N_LIST = 1;
const QF_NOT = 1;
const MT_ALL = 1;

/** Which queries of a media query list are valid, in order, as compiled by the engine. */
function validQueries(e: Engine, text: string): boolean[] {
	const m = e.check('compileMedia', e.x.probeMediaList(e.input(text)));
	if (m < 0) return [];
	const view = new DataView(e.x.memory.buffer, e.x.region(R_COND), e.x.regionLen(R_COND));
	const w = (o: number) => view.getInt32(o, true);
	const out: boolean[] = [];
	if (w(m) !== N_LIST) return out;
	for (let cell = w(m + 4); cell >= 0; cell = w(cell + 4)) {
		const q = w(cell);
		const head = w(q + 4);
		out.push(!((head & 0xff) === QF_NOT && head >> 8 === MT_ALL && w(q + 8) < 0 && w(q + 12) < 0));
	}
	return out;
}

/** A media query list serialized (CSSOM's serialize a media query list); invalid queries become `not all`. */
export function serializeMedia(text: string): string {
	const e = parser();
	const queries = splitCommas(tokenize(e, text));
	if (queries.length === 1 && queries[0]!.every((t) => t.kind === K.Whitespace)) return '';
	const valid = validQueries(e, text);
	// CSSOM §4.2: the `all` type and its `and` are dropped when the query has features and isn't negated.
	return queries
		.map((q, i) =>
			valid[i] === false ? 'not all' : normalizeTokens(q).replace(/^all and (?=\()/i, ''),
		)
		.join(', ');
}

/** Each query of a media query list, serialized. */
export function mediaQueries(text: string): string[] {
	const s = serializeMedia(text);
	return s === '' ? [] : splitCommas(tokenize(parser(), s)).map((q) => normalizeTokens(q));
}

/** An @supports condition: null when invalid, else whether it holds and its serialization. */
export function compileSupports(text: string): { matches: boolean; text: string } | null {
	const e = parser();
	const r = e.check('evalSupports', e.x.probeSupports(e.input(text)));
	if (r !== 0 && r !== 1) return null;
	return { matches: r === 1, text: normalizeTokens(tokenize(e, text), false) };
}

/** Whether a declaration passes @supports (`CSS.supports(property, value)`). */
export function declSupported(property: string, value: string): boolean {
	const e = parser();
	const name = property.startsWith('--') ? serializeIdent(property) : property;
	return e.check('declSupported', e.x.probeDeclSupported(e.input(`${name}:${value}`))) === 1;
}

/** An @container prelude: null when invalid, else its conditions, serialized (src/cssom/container.ts). */
export function compileContainer(text: string): ContainerCondition[] | null {
	return containerConditions(parser(), text);
}

/** A layer name (`a.b`) in tokens, or null when they aren't one. */
export function layerName(tokens: Token[]): string | null {
	const t = tokens.filter((x) => x.kind !== K.Whitespace && x.kind !== K.EOF);
	if (t.length === 0 || t.length % 2 === 0) return null;
	const parts: string[] = [];
	for (let i = 0; i < t.length; i++) {
		const x = t[i]!;
		if (i % 2 === 0) {
			if (x.kind !== K.Ident) return null;
			const v = x.value.toLowerCase();
			if (
				[
					'initial',
					'inherit',
					'unset',
					'revert',
					'revert-layer',
					'revert-rule',
					'default',
				].includes(v) &&
				t.length === 1
			)
				return null;
			parts.push(serializeIdent(x.value));
		} else if (x.kind !== K.Delim || x.raw !== '.') return null;
	}
	// `a. b` and `a .b` aren't layer names: the dots must touch their names.
	const raw = tokens
		.filter((x) => x.kind !== K.EOF)
		.map((x) => x.raw)
		.join('')
		.trim();
	if (/\s/.test(raw)) return null;
	return parts.join('.');
}
