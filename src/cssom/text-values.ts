/* oxlint-disable bombshell-dev/max-params -- canonical and computed take (property, value, context). */
// Serialization rules of the text, text decoration and font properties that the grammar alone doesn't give: the
// shortest forms CSS Fonts 4, CSS Fonts 5, CSS Lists 3 and CSS Text Decoration 4 serialize, as a rewrite of the
// decoded value before it is written out. `canonical` is for specified values (and what a declaration keeps),
// `computed` for the extra rewrites of computed values. Neither changes what the value means.
import { serializeNumber } from './serialize.ts';
import type { Value } from './values.ts';

type Serialize = (v: Value) => string;

const num = (value: number, unit = ''): Value => ({ kind: 'num', value, unit, int: unit === '' });
const keyword = (name: string): Value => ({ kind: 'keyword', name });

/** The items of a space-separated list value, or the value as the only item. */
function itemsOf(v: Value, sep: ' ' | ','): Value[] {
	return v.kind === 'list' && v.sep === sep ? v.items : [v];
}

function listOf(items: Value[], sep: ' ' | ','): Value {
	return items.length === 1 ? items[0]! : { kind: 'list', sep, items };
}

/** The comma-separated items of a value, each rewritten by f. */
function mapGroups(v: Value, f: (item: Value) => Value): Value {
	if (v.kind === 'list' && v.sep === ',') return { ...v, items: v.items.map(f) };
	return f(v);
}

// CSS Fonts 4: the generic families, and the keywords an unquoted family name can't be.
const GENERIC = new Set(
	'serif sans-serif system-ui cursive fantasy math monospace ui-serif ui-sans-serif ui-monospace ui-rounded'.split(
		' ',
	),
);
const RESERVED = new Set(
	'initial inherit unset revert revert-layer revert-rule default'.split(' '),
);
const IDENT = /^(?:-?[A-Za-z_\u0080-\u{10ffff}]|--)[A-Za-z0-9_\u0080-\u{10ffff}-]*$/u;

/**
 * A quoted family name as the identifier sequence it can be written as, or null: every word must be an identifier
 * that isn't a CSS-wide keyword, and the first can't be a generic family (which would read as the generic family).
 */
function unquoted(name: string): Value | null {
	const words = name.split(' ');
	if (!words.every((w) => IDENT.test(w) && !RESERVED.has(w.toLowerCase()))) return null;
	if (GENERIC.has(words[0]!.toLowerCase())) return null;
	const items = words.map(keyword);
	return listOf(items, ' ');
}

/** `font-family`: a quoted name that is a sequence of identifiers serializes as one. */
function fontFamily(v: Value): Value {
	return mapGroups(v, (item) => (item.kind === 'string' ? (unquoted(item.text) ?? item) : item));
}

/** `font-feature-settings`: a value of 1 or `on` is left out and `off` is 0. */
function featureSettings(v: Value): Value {
	if (v.kind === 'keyword') return v;
	return mapGroups(v, (item) => {
		if (item.kind !== 'list' || item.items.length !== 2) return item;
		const [tag, on] = item.items as [Value, Value];
		if (on.kind === 'keyword' && on.name === 'on') return tag;
		if (on.kind === 'keyword' && on.name === 'off') return { ...item, items: [tag, num(0)] };
		if (on.kind === 'num' && on.unit === '' && on.value === 1) return tag;
		return item;
	});
}

/** The tag and its value text of a feature or variation setting. */
function setting(item: Value): { tag: string; value: Value } | null {
	if (item.kind === 'string') return { tag: item.text, value: num(1) };
	if (item.kind === 'list' && item.items[0]?.kind === 'string')
		return { tag: item.items[0].text, value: item.items[1]! };
	return null;
}

/**
 * The computed value of font-feature-settings and font-variation-settings is a map: the last setting of a tag
 * wins, and the tags are in ascending order.
 */
function settingsMap(v: Value): Value {
	if (v.kind !== 'list' || v.sep !== ',') return v;
	const byTag = new Map<string, Value>();
	for (const item of v.items) {
		const s = setting(item);
		if (!s) return v;
		byTag.set(s.tag, item);
	}
	const tags = [...byTag.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	const items = tags.map((t) => byTag.get(t)!);
	return items.length === 1 ? items[0]! : { ...v, items };
}

/** `font-language-override`: a string's trailing spaces are not significant. */
function languageOverride(v: Value): Value {
	return v.kind === 'string' ? { ...v, text: v.text.replace(/ +$/, '') } : v;
}

/**
 * CSS Lists 3: the counter properties serialize every counter name with its integer, the default when it was
 * left out (a `reversed()` name keeps its integer implicit).
 */
function counters(v: Value, fallback: number): Value {
	if (v.kind === 'keyword' && v.name === 'none') return v;
	const items = itemsOf(v, ' ');
	const out: Value[] = [];
	items.forEach((item, i) => {
		out.push(item);
		const next = items[i + 1]?.kind;
		if (item.kind === 'keyword' && next !== 'num' && next !== 'math') out.push(num(fallback));
	});
	return listOf(out, ' ');
}

/** `text-decoration-inset`: two equal lengths are one. */
function inset(v: Value, ser: Serialize): Value {
	if (v.kind === 'list' && v.items.length === 2 && ser(v.items[0]!) === ser(v.items[1]!))
		return v.items[0]!;
	return v;
}

/** `text-emphasis-position`: `right` is the default of its axis. */
function emphasisPosition(v: Value): Value {
	if (v.kind !== 'list' || v.items.length !== 2) return v;
	const last = v.items[1]!;
	return last.kind === 'keyword' && last.name === 'right' ? v.items[0]! : v;
}

/** `hyphenate-limit-chars`: the third value is left out when it is the second, the second when it is `auto`. */
function limitChars(v: Value, ser: Serialize): Value {
	const out = [...itemsOf(v, ' ')];
	if (out.length === 3 && ser(out[2]!) === ser(out[1]!)) out.pop();
	if (out.length === 2 && ser(out[1]!) === 'auto') out.pop();
	return listOf(out, ' ');
}

/** The value rewritten to the form CSS serializes as specified. */
export function canonical(name: string, v: Value, ser: Serialize): Value {
	switch (name) {
		case 'font-family':
			return fontFamily(v);
		case 'font-feature-settings':
			return featureSettings(v);
		case 'font-language-override':
			return languageOverride(v);
		case 'counter-increment':
			return counters(v, 1);
		case 'counter-reset':
		case 'counter-set':
			return counters(v, 0);
		case 'text-decoration-inset':
			return inset(v, ser);
		case 'text-emphasis-position':
			return emphasisPosition(v);
		case 'hyphenate-limit-chars':
			return limitChars(v, ser);
		case 'ruby-overhang':
			return v.kind === 'keyword' && v.name === 'none' ? keyword('spaces') : v;
		case 'list-style-type':
			return symbols(v);
		case 'content':
		case 'string-set':
		case 'bookmark-label':
			return counterFunctions(v);
		case 'font-size-adjust':
			return sizeAdjust(v);
		case 'font-style':
			return obliqueZero(v);
	}
	return v;
}

/** `font-style`: `oblique 0deg` is `normal` (the computed form the engine already uses). */
function obliqueZero(v: Value): Value {
	if (v.kind !== 'list' || v.items.length !== 2) return v;
	const [oblique, angle] = v.items as [Value, Value];
	return oblique.kind === 'keyword' &&
		oblique.name === 'oblique' &&
		angle.kind === 'num' &&
		angle.value === 0
		? keyword('normal')
		: v;
}

/**
 * CSS Lists 3: counter() and counters() leave out their style when it is `decimal` (ASCII case-insensitively), and a
 * symbols() style its default `symbolic`, wherever the function is in the value.
 */
function counterFunctions(v: Value): Value {
	switch (v.kind) {
		case 'list':
			return { ...v, items: v.items.map(counterFunctions) };
		case 'func': {
			if (v.name !== 'counter' && v.name !== 'counters') return v;
			const last = v.name === 'counter' ? 2 : 3;
			const args = v.args.map((a, i) => (i === last - 1 ? symbols(a) : a));
			const style = args[last - 1];
			if (
				args.length === last &&
				style?.kind === 'keyword' &&
				style.name.toLowerCase() === 'decimal'
			)
				args.pop();
			return { ...v, args };
		}
	}
	return v;
}

/** `list-style-type`: symbols() is symbolic unless it says otherwise. */
function symbols(v: Value): Value {
	if (v.kind !== 'func' || v.name !== 'symbols') return v;
	const list = v.args[0];
	if (list?.kind !== 'list' || list.sep !== ' ') return v;
	const [type, ...rest] = list.items;
	if (type?.kind !== 'keyword' || type.name !== 'symbolic' || rest.length === 0) return v;
	return { ...v, args: [listOf(rest, ' ')] };
}

/** `font-size-adjust`: the default basis, ex-height, is left out. */
function sizeAdjust(v: Value): Value {
	if (v.kind !== 'list' || v.items.length !== 2) return v;
	const [basis, value] = v.items as [Value, Value];
	return basis.kind === 'keyword' && basis.name === 'ex-height' ? value : v;
}

// CSS Fonts 4: the keywords of font-width as percentages.
const WIDTHS: Record<string, number> = {
	'ultra-condensed': 50,
	'extra-condensed': 62.5,
	condensed: 75,
	'semi-condensed': 87.5,
	normal: 100,
	'semi-expanded': 112.5,
	expanded: 125,
	'extra-expanded': 150,
	'ultra-expanded': 200,
};

/** What computing a property rewrites, given the writing mode's vertical flag. */
export function computed(name: string, v: Value, vertical: boolean): Value {
	switch (name) {
		case 'font-feature-settings':
		case 'font-variation-settings':
			return settingsMap(v);
		case 'font-width':
		case 'font-stretch':
			return v.kind === 'keyword' && v.name in WIDTHS ? num(WIDTHS[v.name]!, '%') : v;
		case 'text-emphasis-style':
			return emphasisStyle(v, vertical);
		case 'text-justify':
			return justify(v);
		case 'text-fit':
			return withoutKeyword(v, 'consistent');
	}
	return v;
}

/** CSS Text Decoration 3: `filled` is the default fill, and a lone fill or shape names the writing mode's shape. */
function emphasisStyle(v: Value, vertical: boolean): Value {
	const items = itemsOf(v, ' ');
	if (!items.every((i) => i.kind === 'keyword')) return v;
	const names = items.map((i) => (i as Extract<Value, { kind: 'keyword' }>).name);
	const open = names.includes('open');
	const fill = names.includes('filled');
	const shape = names.find((n) => n !== 'open' && n !== 'filled' && n !== 'none');
	if (names[0] === 'none' || (!open && !fill && !shape)) return v;
	const out = [keyword(shape ?? (vertical ? 'sesame' : 'circle'))];
	if (open) out.unshift(keyword('open'));
	return listOf(out, ' ');
}

/** The serialization of a palette-mix() function (CSS Fonts 5), its operands serialized by ser. */
export function paletteMixText(args: Value[], ser: Serialize): string {
	const first = args[0];
	const isMethod =
		first?.kind === 'list' && first.items[0]?.kind === 'keyword' && first.items[0].name === 'in';
	const method = isMethod ? interpolation(first.items.slice(1)) : '';
	const items = (isMethod ? args.slice(1) : args).map((a) => {
		const parts = a.kind === 'list' && a.sep === ' ' ? a.items : [a];
		const pct = parts.find((p) => p.kind === 'num' || p.kind === 'math');
		const palette = parts.find((p) => p !== pct)!;
		return { palette, pct: pct ?? null };
	});
	const known = items.every((i) => i.pct === null || i.pct.kind === 'num');
	let percents = items.map((i) => (i.pct as Extract<Value, { kind: 'num' }> | null)?.value ?? null);
	if (known) percents = normalize(percents);
	const parts = items.map((item, i) => {
		const text = ser(item.palette);
		if (!known) return item.pct ? `${text} ${ser(item.pct)}` : text;
		const p = percents[i];
		return p === null ? text : `${text} ${serializeNumber(p!)}%`;
	});
	return `palette-mix(${[...(method ? [method] : []), ...parts].join(', ')})`;
}

/** The interpolation method without its defaults: oklab, and shorter hue. */
function interpolation(words: Value[]): string {
	const names = words.map((w) => (w.kind === 'keyword' ? w.name : ''));
	if (names[0] === 'xyz') names[0] = 'xyz-d65';
	if (names.length === 3 && names[1] === 'shorter') names.length = 1;
	if (names.length === 1 && names[0] === 'oklab') return '';
	return `in ${names.join(' ')}`;
}

/**
 * The percentages of a mix as serialized: the omitted ones share what the specified ones leave, and percentages
 * that are all the even split are left out.
 */
function normalize(given: (number | null)[]): (number | null)[] {
	if (given.every((p) => p === null)) return given;
	const left = 100 - given.reduce<number>((s, p) => s + (p ?? 0), 0);
	const missing = given.filter((p) => p === null).length;
	const all = given.map((p) => p ?? Math.max(0, left) / missing);
	const even = 100 / all.length;
	return all.every((p) => Math.abs(p - even) < 1e-9) ? given.map(() => null) : all;
}

/** Text 3: the legacy `distribute` computes to `inter-character`. */
function justify(v: Value): Value {
	const map = (i: Value): Value =>
		i.kind === 'keyword' && i.name === 'distribute' ? keyword('inter-character') : i;
	return v.kind === 'list' ? { ...v, items: v.items.map(map) } : map(v);
}

/** Text 4: `consistent` is text-fit's default method, which a resolved value leaves out. */
function withoutKeyword(v: Value, name: string): Value {
	if (v.kind !== 'list') return v;
	return listOf(
		v.items.filter((i) => i.kind !== 'keyword' || i.name !== name),
		' ',
	);
}
