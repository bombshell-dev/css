/* oxlint-disable bombshell-dev/max-params -- shorthand helpers take a declaration's (name, value, important) and its longhands. */
// Shorthands in the CSSOM (https://drafts.csswg.org/cssom/#serializing-css-values): a declaration block holds only
// longhands. Setting a shorthand expands it as the cascade does (engine/cascade-expand.zena, through probeExpand),
// and reading one serializes it from its longhands (shorthand-serialize.ts), or gives the empty string when they
// can't be expressed as it.
import { parser, propertyName, specifiedText } from './compile.ts';
import type { Decl } from './compile.ts';
import { R_MOUT } from './engine.ts';
import { serializeIdent } from './serialize.ts';
import { differentMapping } from './logical.ts';
import { sameLonghand, serializeShorthand } from './shorthand-serialize.ts';
import type { Parts } from './shorthand-serialize.ts';
import { canonicalValue } from './transforms.ts';
import { decodeValue, serializeValue } from './values.ts';

const WIDE = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);
const SYSTEM_SET = new Set([
	'font-style',
	'font-weight',
	'font-width',
	'font-size',
	'line-height',
	'font-family',
]);
const SYSTEM_FONTS = new Set([
	'caption',
	'icon',
	'menu',
	'message-box',
	'small-caption',
	'status-bar',
]);

interface Table {
	/** Each shorthand's longhands, in the engine's order. `all` is left out. */
	longhands: Map<string, string[]>;
	/** Each longhand's shorthands, in CSSOM's preferred order. */
	shorthands: Map<string, string[]>;
	/** The longhands `all` sets. */
	all: string[];
	/** Longhands' initial values, serialized as specified values. */
	initial: Map<string, string>;
}

let table: Table | undefined;

function shorthandTable(): Table {
	if (table) return table;
	const e = parser();
	const longhands = new Map<string, string[]>();
	const all: string[] = [];
	for (let p = 1; p < e.propNames.length; p++) {
		const name = e.propNames[p]!;
		const n = e.x.probeLonghandCount(p);
		if (n > 0) {
			longhands.set(
				name,
				Array.from({ length: n }, (_, i) => e.propNames[e.x.probeLonghandAt(p, i)]!),
			);
		} else if (name !== 'all' && name !== 'direction' && name !== 'unicode-bidi') {
			all.push(name);
		}
	}
	// CSSOM's preferred order: lexicographic, `-` prefixes last (`-webkit-` before the others), then by how many
	// longhands each has, most first.
	const rank = (s: string) => (s.startsWith('-') ? (s.startsWith('-webkit-') ? 1 : 2) : 0);
	const order = [...longhands.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	order.sort((a, b) => rank(a) - rank(b));
	order.sort((a, b) => longhands.get(b)!.length - longhands.get(a)!.length);
	const shorthands = new Map<string, string[]>();
	for (const s of order) {
		for (const l of longhands.get(s)!) {
			if (!shorthands.has(l)) shorthands.set(l, []);
			shorthands.get(l)!.push(s);
		}
	}
	table = { longhands, shorthands, all, initial: new Map() };
	return table;
}

/** The longhands shorthand `name` sets, or null for a longhand. */
export function longhandsOf(name: string): readonly string[] | null {
	const t = shorthandTable();
	if (name === 'all') return t.all;
	return t.longhands.get(name) ?? null;
}

/** The shorthands that set longhand `name`, in CSSOM's preferred order. */
export function shorthandsOf(name: string): readonly string[] {
	return shorthandTable().shorthands.get(name) ?? [];
}

/** A longhand's initial value, as CSSOM serializes a specified value. */
export function initialText(name: string): string {
	const t = shorthandTable();
	let s = t.initial.get(name);
	if (s === undefined) {
		const e = parser();
		const r = e.check('initialValue', e.x.probeInitial(e.propId(name)));
		s = r < 0 ? '' : serializeValue(canonicalValue(name, decodeValue(e, r)));
		t.initial.set(name, s);
	}
	return s;
}

/**
 * The longhand declarations a valid declaration of shorthand `name` (`all` included) sets, or null when the value
 * is invalid. A value pending substitution (CSS Values 5) sets every longhand to the pending value, as does a system
 * font for `font`: each longhand then serializes as the empty string, and the shorthand as the value.
 */
export function expandShorthand(name: string, value: string, important: boolean): Decl[] | null {
	const e = parser();
	const lhs = longhandsOf(name)!;
	if (name === 'all') {
		const r = e.check('compileValue', e.x.probeValue(e.input(`all:${value}`)));
		if (r < 0) return null;
		const v = decodeValue(e, r);
		if (v.kind === 'wide') return lhs.map((l) => ({ name: l, value: v.name, important }));
		if (v.kind === 'unparsed') return pending(lhs, name, v.text.trim(), important);
		return null;
	}
	const n = e.check('expand', e.x.probeExpand(e.input(`${serializeIdent(name)}:${value}`)));
	if (n <= 0) return null;
	const pairs = new Int32Array(e.x.memory.buffer, e.x.region(R_MOUT), n * 2).slice();
	const out: Decl[] = [];
	for (let i = 0; i < n; i++) {
		const l = e.propNames[pairs[i * 2]!]!;
		const off = pairs[i * 2 + 1]!;
		if (off < 0) {
			out.push({ name: l, value: initialText(l), important });
			continue;
		}
		const v = decodeValue(e, off);
		if (v.kind === 'unparsed') return pending(lhs, name, v.text.trim(), important);
		out.push({ name: l, value: specifiedText(l, v), important });
	}
	if (name === 'font') {
		const t = value.trim().toLowerCase();
		if (SYSTEM_FONTS.has(t)) return pending(lhs, name, t, important);
	}
	return out;
}

function pending(lhs: readonly string[], from: string, text: string, important: boolean): Decl[] {
	return lhs.map((l) => ({ name: l, value: text, important, pending: from }));
}

/** A declaration's value as getPropertyValue reads it: empty while pending substitution. */
export function declValue(d: Decl): string {
	return d.pending ? '' : d.value;
}

/**
 * CSSOM's getPropertyValue for shorthand `name` over a block's declarations: its value serialized from the
 * longhands, or the empty string when one is missing, their priorities differ, or they can't be expressed as it.
 */
export function shorthandValue(name: string, find: (l: string) => Decl | undefined): string {
	const lhs = longhandsOf(name);
	if (!lhs) return '';
	const list: Decl[] = [];
	for (const l of lhs) {
		const d = find(l);
		if (!d) return '';
		list.push(d);
	}
	return serializeList(name, lhs, list);
}

/** The shorthand's value from its longhands' declarations, in the order of lhs. */
function serializeList(name: string, lhs: readonly string[], decls: Decl[]): string {
	// Fonts 4: a system font only sets the properties of SYSTEM_SET; for any other shorthand its other
	// longhands are their initial values.
	const list =
		name === 'font'
			? decls
			: decls.map((d) =>
					d.pending === 'font' && SYSTEM_FONTS.has(d.value) && !SYSTEM_SET.has(d.name)
						? { name: d.name, value: initialText(d.name), important: d.important }
						: d,
				);
	const first = list[0]!;
	if (list.some((d) => d.important !== first.important)) return '';
	if (list.some((d) => d.pending)) {
		return list.every((d) => d.pending === name && d.value === first.value) ? first.value : '';
	}
	const wide = list.filter((d) => WIDE.has(d.value));
	if (wide.length > 0) {
		return wide.length === list.length && wide.every((d) => d.value === first.value)
			? first.value
			: '';
	}
	if (name === 'all') return '';
	const values = new Map(list.map((d) => [d.name, d.value]));
	const key = `${name}:${lhs.map((l) => values.get(l)).join('\u0000')}`;
	const known = memo.get(key);
	if (known !== undefined) return known;
	const parts: Parts = {
		v: (l) => values.get(l) ?? '',
		initial: (l) => values.get(l) === initialText(l),
		initialText,
		computed: false,
	};
	const s = serializeShorthand(name, lhs, parts);
	// The serialization must set exactly these longhands again; when it wouldn't, the shorthand can't express them.
	const text =
		(typeof s === 'string' ? [s] : s).find((t) => t !== '' && roundTrips(name, t, values)) ?? '';
	if (memo.size > 4096) memo.clear();
	memo.set(key, text);
	return text;
}

const memo = new Map<string, string>();

function roundTrips(name: string, text: string, values: Map<string, string>): boolean {
	const again = expandShorthand(name, text, false);
	return (
		again !== null &&
		again.length === values.size &&
		again.every((d) => !d.pending && sameLonghand(d.name, values.get(d.name) ?? '', d.value))
	);
}

/**
 * CSSOM's serialize a CSS declaration block: each longhand as part of the first shorthand (in preferred order)
 * whose longhands are all in the block, not yet serialized, of one priority, and expressible as it; else on its own.
 */
export function serializeBlock(decls: readonly Decl[]): string {
	const out: string[] = [];
	const done = new Set<string>();
	const byName = new Map(decls.map((d) => [d.name, d]));
	const t = shorthandTable();
	// `all` comes first in preferred order (it sets the most longhands), so it is tried once, up front.
	const all = byName.size >= t.all.length ? allValue(byName, t) : '';
	const inAll = new Set(all ? t.all : []);
	for (const [at, d] of decls.entries()) {
		if (done.has(d.name)) continue;
		if (inAll.has(d.name)) {
			out.push(`all: ${all}${d.important ? ' !important' : ''};`);
			for (const l of t.all) done.add(l);
			continue;
		}
		// A shorthand pending substitution is written where the last longhand it still sets is, so that what was set
		// on its own between them keeps its place.
		if (d.pending && decls.some((x, i) => i > at && samePending(x, d))) continue;
		if (!d.name.startsWith('--')) {
			const found = blockShorthand(d, decls, byName, done) ?? pendingShorthand(d, decls, done);
			if (found) {
				out.push(found);
				continue;
			}
		}
		out.push(`${d.name}: ${declValue(d)}${d.important ? ' !important' : ''};`);
		done.add(d.name);
	}
	return out.join(' ');
}

/**
 * A longhand pending substitution whose shorthand's other longhands were since set on their own: the shorthand,
 * written where the longhand is, when each longhand it no longer sets comes later in the block and so still wins.
 */
function pendingShorthand(d: Decl, decls: readonly Decl[], done: Set<string>): string | null {
	if (!d.pending) return null;
	const at = decls.indexOf(d);
	const lhs = longhandsOf(d.pending) ?? [];
	for (const l of lhs) {
		const i = decls.findIndex((x) => x.name === l);
		const x = decls[i];
		if (!x || done.has(l)) return null;
		if (!samePending(x, d) && (i < at || (d.important && !x.important))) return null;
	}
	for (const l of lhs)
		if (
			samePending(
				decls.find((y) => y.name === l)!,
				d,
			)
		)
			done.add(l);
	return `${d.pending}: ${d.value}${d.important ? ' !important' : ''};`;
}

/** Whether x was set by the same shorthand pending substitution as d. */
function samePending(x: Decl, d: Decl): boolean {
	return x.pending === d.pending && x.value === d.value && x.important === d.important;
}

function allValue(byName: Map<string, Decl>, t: Table): string {
	const list: Decl[] = [];
	for (const l of t.all) {
		const x = byName.get(l);
		if (!x) return '';
		list.push(x);
	}
	return serializeList('all', t.all, list);
}

/**
 * Whether a declaration between the first and last of longhands lhs in decls is in the same logical property group as
 * one of them with a different mapping logic: the shorthand would move it across them (CSSOM's serialize a CSS
 * declaration block).
 */
function crossesMapping(decls: readonly Decl[], lhs: readonly string[]): boolean {
	const set = new Set(lhs);
	const at = decls.flatMap((x, i) => (set.has(x.name) ? [i] : []));
	for (let i = at[0]! + 1; i < at[at.length - 1]!; i++) {
		const x = decls[i]!;
		if (!set.has(x.name) && lhs.some((l) => differentMapping(x.name, l))) return true;
	}
	return false;
}

function blockShorthand(
	d: Decl,
	decls: readonly Decl[],
	byName: Map<string, Decl>,
	done: Set<string>,
): string | null {
	for (const s of shorthandsOf(d.name)) {
		const lhs = longhandsOf(s)!;
		// A shorthand of one longhand (color-adjust, inset-top, ...) would only rename the declaration.
		if (lhs.length === 1) continue;
		const list: Decl[] = [];
		for (const l of lhs) {
			const x = byName.get(l);
			if (!x || done.has(l)) break;
			list.push(x);
		}
		if (list.length !== lhs.length || crossesMapping(decls, lhs)) continue;
		const value = serializeList(s, lhs, list);
		if (value === '') continue;
		for (const l of lhs) done.add(l);
		return `${s}: ${value}${d.important ? ' !important' : ''};`;
	}
	return null;
}

/** A shorthand's resolved value from its longhands' computed values (getComputedStyle), or ''. */
export function computedShorthand(name: string, parts: Parts): string {
	const lhs = longhandsOf(name);
	if (!lhs || name === 'all') return '';
	if (lhs.some((l) => parts.v(l) === '')) return '';
	const s = serializeShorthand(name, lhs, parts);
	return typeof s === 'string' ? s : (s[0] ?? '');
}

/** Whether name (as given) is a shorthand, `all` included. */
export function isShorthand(name: string): boolean {
	return longhandsOf(propertyName(name)) !== null;
}
