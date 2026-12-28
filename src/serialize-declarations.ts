/* oxlint-disable bombshell-dev/max-params -- helpers take a name, its text and its longhands. */
// CSSOM's "serialize a CSS declaration block" (https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block):
// longhands folded back into the shorthands that set them.
import { shorthandCandidates } from './shorthands.ts';
import { parseStyleAttribute, sharedProperties, type Declaration } from './style-attribute.ts';
import { serializeIdent, serializeValue, type CssValue } from './values.ts';

/** Text with the brackets it leaves open closed, as the end of the input closed them. */
function closeBrackets(text: string): string {
	const open: string[] = [];
	// Escapes, strings, comments and unquoted URLs hold brackets that open nothing.
	const tokens =
		/\\[^]|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|\/\*[^]*?\*\/|(?<![\w\\-]|[^\0-\x7f])url\(\s*(?!["'\s])(?:\\[^]|[^)\\])*\)|[([{}\])]/gi;
	for (const [token] of text.matchAll(tokens)) {
		if (token === '(') open.push(')');
		else if (token === '[') open.push(']');
		else if (token === '{') open.push('}');
		else if (token.length === 1) open.pop();
	}
	return text + open.reverse().join('');
}

/**
 * A value whose text can stand in a declaration: serializeValue writes unclosed brackets as they were, and an sRGB
 * color with a `none` channel as color(), which the engine doesn't parse.
 */
function writable(v: CssValue): CssValue {
	switch (v.type) {
		case 'unparsed':
			return { ...v, value: closeBrackets(v.value) };
		case 'color': {
			if (v.space !== 'srgb' || v.legacy) return v;
			const number = (value: number): CssValue => ({
				type: 'number',
				value,
				unit: '',
				integer: false,
			});
			const [r, g, b] = v.channels.map((c) => (c === null ? null : number(c * 255)));
			let alpha: CssValue | null = { type: 'keyword', value: 'none' };
			if (v.alpha !== null) alpha = v.alpha === 1 ? null : number(v.alpha);
			return { type: 'color-function', space: 'srgb', channels: [r!, g!, b!], alpha };
		}
		case 'list':
			return { ...v, items: v.items.map(writable) };
		case 'function':
			return { ...v, args: v.args.map(writable) };
		case 'light-dark':
			return { ...v, light: writable(v.light), dark: writable(v.dark) };
		case 'color-function':
			return v.origin ? { ...v, origin: writable(v.origin) } : v;
		case 'color-mix':
			return { ...v, items: v.items.map((i) => ({ ...i, color: writable(i.color) })) };
		default:
			return v;
	}
}

const WIDE = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer', 'revert-rule']);

interface Table {
	/** Each shorthand's longhands, in the engine's order. */
	longhands: Map<string, string[]>;
	/** Each longhand's shorthands, in CSSOM's preferred order. */
	shorthands: Map<string, string[]>;
}

let table: Table | undefined;

function shorthandTable(): Table {
	if (table) return table;
	const longhands = new Map<string, string[]>();
	for (const name of sharedProperties().names.slice(1)) {
		// A CSS-wide keyword is valid for every property and sets every longhand.
		const set = parseStyleAttribute(`${name}: inherit`).map((d) => d.property);
		// A shorthand of one longhand would only rename it.
		if (set.length > 1) longhands.set(name, set);
	}
	const shorthands = new Map<string, string[]>();
	// The most longhands first, then by name.
	const order = [...longhands].sort(
		([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : Number(a > b)),
	);
	for (const [name, set] of order) {
		for (const l of set) shorthands.set(l, [...(shorthands.get(l) ?? []), name]);
	}
	table = { longhands, shorthands };
	return table;
}

const initials = new Map<string, string>();

/**
 * A longhand's initial value as text. The engine gives the computed one, which a shorthand's reset differs from for
 * line widths and font-weight. A wrong answer here can only make the text longer: what is written is checked.
 */
function initialText(longhand: string): string {
	let text = initials.get(longhand);
	if (text === undefined) {
		const props = sharedProperties();
		const value = props.initial(props.id(longhand)!);
		text = value ? serializeValue(value) : '';
		if (/^(border-(?!image)|outline-|column-rule-).*width$/.test(longhand)) text = 'medium';
		if (longhand === 'font-weight') text = 'normal';
		initials.set(longhand, text);
	}
	return text;
}

/** Whether a and b are the same value of longhand: `background` may write an offset's default edge. */
function sameValue(longhand: string, a: string, b: string): boolean {
	if (a === b) return true;
	if (!longhand.startsWith('background-position-')) return false;
	const bare = (v: string) => v.replace(/(^|, )(left|top) (?=[-+.\d]|[a-z-]+\()/g, '$1');
	return bare(a) === bare(b);
}

/** Whether `name: text` sets exactly these longhands. */
function sets(name: string, text: string, values: Map<string, string>): boolean {
	const again = parseStyleAttribute(`${name}: ${text}`);
	return (
		again.length === values.size &&
		again.every(
			(d) =>
				!d.shorthand &&
				sameValue(d.property, values.get(d.property) ?? '', serializeValue(writable(d.value))),
		)
	);
}

/** Shorthand `name`'s value from its longhands' declarations, or '' when it can't express them. */
function shorthandText(name: string, list: readonly Declaration[]): string {
	const first = list[0]!;
	const text = serializeValue(first.value);
	if (list.some((d) => d.important !== first.important)) return '';
	const uniform = list.every((d) => serializeValue(d.value) === text);
	if (list.some((d) => d.shorthand)) {
		return uniform && list.every((d) => d.shorthand === name) ? text : '';
	}
	const values = new Map(list.map((d) => [d.property, serializeValue(d.value)]));
	if ([...values.values()].some((v) => WIDE.has(v))) return uniform ? text : '';
	const longhands = [...values.keys()];
	const candidates = shorthandCandidates(name, longhands, {
		value: (l) => values.get(l)!,
		initial: initialText,
	});
	return candidates.find((c) => c !== '' && sets(name, c, values)) ?? '';
}

// A side, corner or axis in a longhand's name, physical or flow-relative.
const SIDE =
	/(^|-)((?:top|bottom)-(?:left|right)|top|right|bottom|left|[xy]|(?:block|inline)-(?:start|end)|(?:start|end)-(?:start|end)|block|inline)(?=-|$)/;

/** A longhand's logical property group (CSS Logical 1), and whether it is the flow-relative way to set it. */
function mapping(name: string): { group: string; flow: boolean } | undefined {
	const side = SIDE.exec(name)?.[2];
	if (side === undefined) return undefined;
	return {
		group: name.replace(SIDE, '$1*').replace('inset-', ''),
		flow: /block|inline|start|end/.test(side),
	};
}

/**
 * Whether writing longhands `set` as one declaration would move one of them across a declaration whose order with it
 * matters: `all`, the same side set the other way (`padding-left` and `padding-inline-start`), or a shorthand
 * holding var() that a longhand overrides.
 */
function reorders(declarations: readonly Declaration[], set: readonly string[]): boolean {
	const at = declarations.flatMap((d, i) => (set.includes(d.property) ? [i] : []));
	return declarations.slice(at[0]! + 1, at.at(-1)).some((d) => {
		if (set.includes(d.property)) return false;
		if (d.property === 'all') return true;
		if (
			d.shorthand &&
			shorthandTable()
				.longhands.get(d.shorthand)
				?.some((l) => set.includes(l))
		) {
			return true;
		}
		const x = mapping(d.property);
		return set.some((l) => {
			const y = mapping(l);
			return x !== undefined && x.group === y?.group && x.flow !== y.flow;
		});
	});
}

/** The declarations `all` doesn't override. It leaves custom properties alone. */
function effective(declarations: readonly Declaration[]): readonly Declaration[] {
	const at = declarations.findIndex((d) => d.property === 'all');
	if (at < 0) return declarations;
	const all = declarations[at]!;
	return declarations.filter((d, i) => {
		if (i === at || d.property.startsWith('--')) return true;
		return d.important === all.important ? i > at : d.important;
	});
}

const write = (name: string, text: string, important: boolean) =>
	`${serializeIdent(name)}: ${text}${important ? ' !important' : ''};`;

/**
 * Serializes declarations as a browser's `style.cssText`: each longhand as part of the first shorthand that can
 * express it along with its other longhands, else on its own. It takes what `parseStyleAttribute` returns, with at
 * most one declaration of each property.
 */
export function serializeDeclarations(input: readonly Declaration[]): string {
	const declarations = effective(input).map((d) => ({ ...d, value: writable(d.value) }));
	const { longhands, shorthands } = shorthandTable();
	const byName = new Map(declarations.map((d) => [d.property, d]));
	const done = new Set<string>();

	/** The shorthand declaration that sets d and its other longhands, marking them done. */
	const fold = (d: Declaration): string | undefined => {
		for (const name of shorthands.get(d.property) ?? []) {
			const set = longhands.get(name)!;
			if (!set.every((l) => byName.has(l) && !done.has(l)) || reorders(declarations, set)) continue;
			const text = shorthandText(
				name,
				set.map((l) => byName.get(l)!),
			);
			if (text === '') continue;
			for (const l of set) done.add(l);
			return write(name, text, d.important);
		}
		return undefined;
	};

	/**
	 * A shorthand holding var() some of whose longhands were set on their own since: the shorthand as written, when
	 * each of those still wins, by importance or by coming after it.
	 */
	const foldPending = (d: Declaration): string | undefined => {
		const set = longhands.get(d.shorthand!) ?? [d.property];
		const text = serializeValue(d.value);
		const from = (x: Declaration) =>
			x.shorthand === d.shorthand &&
			x.important === d.important &&
			serializeValue(x.value) === text;
		const last = declarations.findLastIndex(from);
		const kept = set.filter((l) => byName.has(l) && from(byName.get(l)!));
		const wins = set.every((l) => {
			const x = byName.get(l);
			if (!x) return false;
			if (from(x) || x.important !== d.important) return from(x) || x.important;
			return declarations.indexOf(x) > last;
		});
		if (!wins || reorders(declarations, kept)) return undefined;
		for (const l of kept) done.add(l);
		return write(d.shorthand!, text, d.important);
	};

	const out: string[] = [];
	for (const d of declarations) {
		if (done.has(d.property)) continue;
		const folded = fold(d) ?? (d.shorthand ? foldPending(d) : undefined);
		// As in browsers, a longhand whose shorthand's var() can't be written has no text.
		out.push(folded ?? write(d.property, d.shorthand ? '' : serializeValue(d.value), d.important));
		done.add(d.property);
	}
	return out.join(' ');
}
