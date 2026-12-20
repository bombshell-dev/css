/* oxlint-disable bombshell-dev/max-params -- serializers take (values, longhands). */
// Each shorthand's text from its longhands' values. A serializer only proposes candidates, shortest first:
// serialize-declarations.ts keeps the first that parses back to the same longhands, so a candidate may be wrong.

/** A shorthand's longhands, as text. */
export interface Longhands {
	value(longhand: string): string;
	initial(longhand: string): string;
}

type Serializer = (p: Longhands, longhands: readonly string[]) => string[];

const changed = (p: Longhands, l: string) => p.value(l) !== p.initial(l);

/** Splits text at top-level occurrences of sep, outside brackets and strings. */
function split(text: string, sep: ',' | ' '): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (c === '\\') i++;
		else if (quote) {
			if (c === quote) quote = '';
		} else if (c === '"') quote = c;
		else if (c === '(' || c === '[') depth++;
		else if (c === ')' || c === ']') depth--;
		else if (depth === 0 && c === sep) {
			out.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(text.slice(start).trim());
	return out.filter((s) => s !== '');
}

/** 2 or 4 values, each left out when it repeats the one it would copy. */
function box(values: readonly string[]): string {
	const [t, r, b, l] = values;
	if (l !== r && l !== undefined) return values.join(' ');
	if (b !== t && b !== undefined) return `${t} ${r} ${b}`;
	return r === t ? t! : `${t} ${r}`;
}

/** Any shorthand without a rule of its own. */
const generic: Serializer = (p, longhands) => {
	const values = longhands.map(p.value);
	const all = values.join(' ');
	if (values.every((v) => v === values[0])) return [values[0]!, all];
	const set = longhands.filter((l) => changed(p, l)).map(p.value);
	if (set.length === 0) return [...values.filter((v) => v === 'none'), ...values, all];
	const short = [set.join(' ')];
	if (values.length === 2 || values.length === 4) short.push(box(values));
	return [...short.sort((a, b) => a.length - b.length), all];
};

/** One candidate list per layer, joined with commas: `layer` writes layer i, where `at` gives a longhand's item. */
function layered(
	p: Longhands,
	longhands: readonly string[],
	layer: (item: {
		at: (l: string) => string;
		changed: (l: string) => boolean;
		last: boolean;
	}) => string[],
): string[] {
	const items = new Map(longhands.map((l) => [l, split(p.value(l), ',')]));
	const count = items.get(longhands[0]!)!.length;
	if ([...items.values()].some((v) => v.length !== count)) return [];
	const layers = Array.from({ length: count }, (_, i) => {
		const at = (l: string) => items.get(l)![i]!;
		return layer({ at, changed: (l) => at(l) !== p.initial(l), last: i === count - 1 });
	});
	return layers[0]!.map((_, c) => layers.map((l) => l[c]!).join(', '));
}

/** background-position-x and -y as one <position>: beside an edge with an offset, a lone offset names its edge. */
function position(x: string, y: string): string {
	const edged = /^[a-z-]+\s+\S/;
	if (!edged.test(x) && !edged.test(y)) return `${x} ${y}`;
	const lone = /^[-+.\d]|^[a-z-]+\(/;
	return `${lone.test(x) ? `left ${x}` : x} ${lone.test(y) ? `top ${y}` : y}`;
}

const background: Serializer = (p, longhands) =>
	layered(
		p,
		longhands.filter((l) => l !== 'background-color' && l !== 'background-blend-mode'),
		({ at, changed: has, last }) => {
			const [image, x, y, size, repeat, attachment, origin, clip] = longhands as string[];
			const out: string[] = [];
			if (has(image!)) out.push(at(image!));
			if (has(size!) || has(x!) || has(y!)) out.push(position(at(x!), at(y!)));
			if (has(size!)) out.push(`/ ${at(size!)}`);
			if (has(repeat!)) out.push(at(repeat!));
			if (has(attachment!)) out.push(at(attachment!));
			if (has(origin!) || has(clip!)) {
				out.push(at(origin!));
				if (at(origin!) !== at(clip!)) out.push(at(clip!));
			}
			if (last && changed(p, 'background-color')) out.push(p.value('background-color'));
			return [out.join(' ') || 'none'];
		},
	);

/** animation and transition: the duration is written when there is a delay, which would be read as it. */
const timed =
	(prefix: 'animation' | 'transition', order: readonly string[], empty: string): Serializer =>
	(p, longhands) =>
		layered(p, longhands, ({ at, changed: has }) => {
			const names = order.map((l) => `${prefix}-${l}`);
			const set = names.filter(
				(l) => has(l) || (l.endsWith('-duration') && has(`${prefix}-delay`)),
			);
			return [set.map(at).join(' ') || empty, names.map(at).join(' ')];
		});

const borderImage: Serializer = (p, longhands) => {
	const [source, slice, width, outset, repeat] = longhands as string[];
	const sides = (l: string) => {
		const parts = split(p.value(l), ' ');
		return parts.length === 4 || parts.length === 2 ? box(parts) : p.value(l);
	};
	const out: string[] = changed(p, source!) ? [p.value(source!)] : [];
	if (changed(p, outset!)) {
		out.push(
			`${sides(slice!)} /${changed(p, width!) ? ` ${sides(width!)}` : ''} / ${sides(outset!)}`,
		);
	} else if (changed(p, width!)) out.push(`${sides(slice!)} / ${sides(width!)}`);
	else if (changed(p, slice!)) out.push(sides(slice!));
	if (changed(p, repeat!)) out.push(sides(repeat!));
	const v = p.value;
	return [
		out.join(' ') || v(source!),
		`${v(source!)} ${v(slice!)} / ${v(width!)} / ${v(outset!)} ${v(repeat!)}`,
	];
};

/** Groups of longhands separated by ` / `, up to the last that isn't initial. */
const slashed =
	(...groups: string[][]): Serializer =>
	(p) => {
		const last = groups.findLastIndex((g) => g.some((l) => changed(p, l)));
		const parts = groups.slice(0, Math.max(last, 0) + 1).map((g) => {
			const set = g.filter((l) => changed(p, l));
			return (set.length > 0 ? set : g.slice(0, 1)).map(p.value).join(' ');
		});
		return [parts.join(' / ')];
	};

/** border-block and border-inline, and border after its four sides: one width, style and color for every side. */
const border: Serializer = (p, longhands) => {
	const lines = longhands.filter((l) => !l.startsWith('border-image-'));
	if (longhands.some((l) => !lines.includes(l) && changed(p, l))) return [];
	const parts = ['width', 'style', 'color'].map((part) => lines.filter((l) => l.endsWith(part)));
	if (parts.some((ls) => ls.some((l) => p.value(l) !== p.value(ls[0]!)))) return [];
	return generic(
		p,
		parts.map((ls) => ls[0]!),
	);
};

const font: Serializer = (p) => {
	const out = ['font-style', 'font-weight', 'font-width'].filter((l) => changed(p, l)).map(p.value);
	const line = changed(p, 'line-height') ? ` / ${p.value('line-height')}` : '';
	return [[...out, p.value('font-size') + line, p.value('font-family')].join(' ')];
};

const listStyle: Serializer = (p) => {
	const [place, image, type] = ['position', 'image', 'type'].map((l) => `list-style-${l}`);
	const out = [place!, image!, type!].filter((l) => changed(p, l)).map(p.value);
	return [
		// One `none` sets both the image and the type.
		out.join(' ') || p.value(place!),
		[place!, image!, type!].map(p.value).join(' '),
	];
};

/** Grid lines, with as few written as set the rest. */
const gridLines: Serializer = (p, longhands) => {
	const values = longhands.map(p.value);
	return values.map((_, i) => values.slice(0, i + 1).join(' / '));
};

/** grid-template's text: with areas, each row's string and then its size. */
function gridTemplate(p: Longhands): string {
	const rows = p.value('grid-template-rows');
	const columns = p.value('grid-template-columns');
	const areas = p.value('grid-template-areas');
	if (areas === 'none')
		return rows === 'none' && columns === 'none' ? 'none' : `${rows} / ${columns}`;
	const strings = split(areas, ' ');
	const tracks = rows === 'none' ? strings.map(() => 'auto') : split(rows, ' ');
	const out = tracks.flatMap((t) => {
		if (t.startsWith('[')) return [t];
		const row = strings.shift() ?? '';
		return t === 'auto' ? [row] : [row, t];
	});
	return [...out, ...strings].join(' ') + (columns === 'none' ? '' : ` / ${columns}`);
}

const grid: Serializer = (p) => {
	const flow = p.value('grid-auto-flow');
	const dense = flow.includes('dense') ? ' dense' : '';
	const auto = (l: string) => `auto-flow${dense}${changed(p, l) ? ` ${p.value(l)}` : ''}`;
	return [
		gridTemplate(p),
		flow.startsWith('column')
			? `${p.value('grid-template-rows')} / ${auto('grid-auto-columns')}`
			: `${auto('grid-auto-rows')} / ${p.value('grid-template-columns')}`,
	];
};

const SERIALIZERS: Record<string, Serializer> = {
	animation: timed(
		'animation',
		[
			'duration',
			'timing-function',
			'delay',
			'iteration-count',
			'direction',
			'fill-mode',
			'play-state',
			'name',
		],
		'none',
	),
	background,
	'background-position': (p, longhands) =>
		layered(p, longhands, ({ at }) => [position(at(longhands[0]!), at(longhands[1]!))]),
	border,
	'border-block': border,
	'border-image': borderImage,
	'border-inline': border,
	'border-radius': (p, longhands) => {
		const radii = longhands.map((l) => split(p.value(l), ' '));
		const across = box(radii.map((r) => r[0]!));
		const down = box(radii.map((r) => r[1] ?? r[0]!));
		return [across === down ? across : `${across} / ${down}`];
	},
	columns: slashed(['column-width', 'column-count'], ['column-height']),
	container: slashed(['container-name'], ['container-type']),
	flex: (p, longhands) => [longhands.map(p.value).join(' ')],
	font,
	grid,
	'grid-area': gridLines,
	'grid-column': gridLines,
	'grid-row': gridLines,
	'grid-template': (p) => [gridTemplate(p)],
	'line-clamp': (p) => [
		'none',
		p.value('max-lines'),
		`${p.value('max-lines')} ${p.value('block-ellipsis')}`,
	],
	'list-style': listStyle,
	// The order Chromium and Firefox write; WebKit's is the grammar's.
	outline: (p) => generic(p, ['outline-color', 'outline-style', 'outline-width']),
	'text-align': (p) => [p.value('text-align-all'), 'justify-all', 'match-parent'],
	transition: timed(
		'transition',
		['property', 'duration', 'timing-function', 'delay', 'behavior'],
		'all',
	),
	'white-space': (p, longhands) => [
		'normal',
		'pre',
		'pre-wrap',
		'pre-line',
		...generic(p, longhands),
	],
};

/** Texts that may set shorthand `name`'s longhands to these values, in the order to try them. */
export function shorthandCandidates(
	name: string,
	longhands: readonly string[],
	p: Longhands,
): string[] {
	return (SERIALIZERS[name] ?? generic)(p, longhands);
}
