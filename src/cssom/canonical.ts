// The shortest serialization of the specified values whose spec gives one, on top of the grammar order the engine
// already writes (engine/values-grammar.zena sorts the components of `||` and `&&` into the grammar's order):
//
// - `display` (CSS Display 3 §2.1 and §2.7): the two-keyword and three-keyword forms as the precomposed keyword that
//   means the same, `block flex` as `flex`, `inline flow-root` as `inline-block`.
// - `grid-auto-flow` (CSS Grid 1 §7.7): `row` is implied by `dense`.
// - `margin-trim` (CSS Box 4 §4.1): both sides of an axis as the axis.
// - `overflow-clip-margin` (CSS Overflow 4 §3.2): the default `padding-box` and a zero length are left out.
// - `<baseline-position>` (CSS Box Alignment 3 §6.1): `first baseline` is `baseline`.
//
// Computed values (computedCanonical) also resolve what the specs resolve at computed-value time without layout:
// `display` blockification (CSS Display 3 §2.7), `overflow` with `visible` beside a scrollable value (CSS Overflow 3
// §3.1), `flex-start` and `flex-end` as the `flow-start` and `flow-end` they alias (CSS Box Alignment 3 §4.3),
// `box-shadow`'s omitted lengths and color, and `scroll-marker-group`'s omitted `links`.
import type { Value } from './values.ts';

const keyword = (name: string): Value => ({ kind: 'keyword', name });
const list = (items: Value[]): Value =>
	items.length === 1 ? items[0]! : { kind: 'list', sep: ' ', items };
const parts = (v: Value): Value[] => (v.kind === 'list' && v.sep === ' ' ? v.items : [v]);
const names = (v: Value): string[] | null => {
	const out: string[] = [];
	for (const p of parts(v)) {
		if (p.kind !== 'keyword' || p.hash) return null;
		out.push(p.name);
	}
	return out;
};
/** Keywords from space-separated text. */
const words = (text: string): Value => list(text.split(' ').map(keyword));
const isZero = (v: Value) => v.kind === 'num' && v.value === 0 && v.constant === undefined;

const OUTSIDE = new Set(['block', 'inline', 'run-in']);
const INSIDE = new Set(['flow', 'flow-root', 'table', 'flex', 'grid', 'ruby', 'math']);

interface Display {
	outside: string;
	inside: string;
	item: boolean;
}

/** The outer and inner type of a `display` value written as keywords of `<display-outside>`/`<display-inside>`. */
const LEGACY: Record<string, string> = {
	'inline-block': 'inline flow-root',
	'inline-table': 'inline table',
	'inline-flex': 'inline flex',
	'inline-grid': 'inline grid',
	'-webkit-flex': 'flex',
	'-webkit-inline-flex': 'inline flex',
};

function displayOf(v: Value): Display | null {
	const n = names(v)?.flatMap((k) => LEGACY[k]?.split(' ') ?? [k]);
	if (!n) return null;
	let outside: string | undefined;
	let inside: string | undefined;
	let item = false;
	for (const k of n) {
		if (OUTSIDE.has(k)) outside = k;
		else if (INSIDE.has(k)) inside = k;
		else if (k === 'list-item') item = true;
		else return null;
	}
	inside ??= 'flow';
	// `ruby` and `math` are inline unless the outer type says otherwise.
	outside ??= inside === 'ruby' || inside === 'math' ? 'inline' : 'block';
	return { outside, inside, item };
}

/** CSS Display 3 §2.1's shortest form of an outer and inner type. */
function displayText({ outside, inside, item }: Display): string {
	if (item) {
		return [outside === 'block' ? '' : outside, inside === 'flow' ? '' : inside, 'list-item']
			.filter(Boolean)
			.join(' ');
	}
	const fused = inside === 'ruby' || inside === 'math';
	if (outside === 'block') return fused ? `block ${inside}` : inside === 'flow' ? 'block' : inside;
	if (outside === 'inline') {
		if (fused) return inside;
		if (inside === 'flow') return 'inline';
		return inside === 'flow-root' ? 'inline-block' : `inline-${inside}`;
	}
	return inside === 'flow' ? 'run-in' : `run-in ${inside}`;
}

function display(v: Value): Value {
	if (names(v)?.some((k) => k.startsWith('-webkit-'))) return v;
	const d = displayOf(v);
	return d ? words(displayText(d)) : v;
}

/** Whether a computed `display` makes a flex or grid container, whose in-flow children are blockified. */
export function displayInsides(v: Value): boolean {
	const d = displayOf(v);
	return d !== null && !d.item && (d.inside === 'flex' || d.inside === 'grid');
}

/**
 * CSS Overflow 4 §6: `-webkit-box` and `-webkit-inline-box` with a vertical `-webkit-box-orient` and a clamp compute
 * to `flow-root` and `inline-block`; the Compat Standard maps `-webkit-flex` and `-webkit-inline-flex` to `flex` and
 * `inline-flex`.
 */
export function webkitDisplay(v: Value, clamped: boolean): Value {
	if (v.kind !== 'keyword') return v;
	if (v.name === '-webkit-flex') return keyword('flex');
	if (v.name === '-webkit-inline-flex') return keyword('inline-flex');
	if (clamped && v.name === '-webkit-box') return keyword('flow-root');
	if (clamped && v.name === '-webkit-inline-box') return keyword('inline-block');
	return v;
}

/** CSS Display 3 §2.7's blockification of a computed `display`. */
export function blockify(v: Value): Value {
	const single = v.kind === 'keyword' ? v.name : null;
	if (single !== null && (single.startsWith('table-') || single.startsWith('ruby-')))
		return keyword('block');
	const d = displayOf(v);
	if (!d) return v;
	if (d.outside === 'block') return v;
	// inline-block (`inline flow-root`) is `block`: the legacy keyword's block box needs no new formatting context.
	const inside = d.outside === 'inline' && d.inside === 'flow-root' && !d.item ? 'flow' : d.inside;
	return words(displayText({ ...d, outside: 'block', inside }));
}

function gridAutoFlow(v: Value): Value {
	const n = names(v);
	if (!n) return v;
	const column = n.includes('column');
	const dense = n.includes('dense');
	return list([
		keyword(column ? 'column' : dense ? 'dense' : 'row'),
		...(column && dense ? [keyword('dense')] : []),
	]);
}

function marginTrim(v: Value): Value {
	const n = names(v);
	if (!n || n[0] === 'none') return v;
	const start = n.includes('block-start');
	const end = n.includes('block-end');
	if (n.includes('block') || (start && end)) return keyword('block');
	return v;
}

const VISUAL_BOX = new Set(['content-box', 'padding-box', 'border-box']);

function overflowClipMargin(v: Value): Value {
	const box = parts(v).find((p) => p.kind === 'keyword' && VISUAL_BOX.has(p.name));
	const length = parts(v).find((p) => p.kind !== 'keyword');
	const out: Value[] = [];
	if (box && box.kind === 'keyword' && box.name !== 'padding-box') out.push(box);
	if (length && (!isZero(length) || out.length === 0)) out.push(length);
	else if (out.length === 0) out.push({ kind: 'num', value: 0, unit: 'px', int: true });
	return list(out);
}

/** `first baseline` is `baseline`: the `first` is the default. */
function baseline(v: Value): Value {
	const n = names(v);
	if (!n || n.length !== 2 || n[0] !== 'first' || n[1] !== 'baseline') return v;
	return keyword('baseline');
}

/** A grid line: `span 1 i` is `span i`, as the 1 is the count `span` has without one. */
function gridLine(v: Value): Value {
	const items = parts(v);
	const one = items.findIndex((i) => i.kind === 'num' && i.value === 1 && i.unit === '');
	if (
		one < 0 ||
		items[0]?.kind !== 'keyword' ||
		items[0].name !== 'span' ||
		!items.some((i) => i.kind === 'keyword' && i.name !== 'span')
	)
		return v;
	return list(items.filter((_, i) => i !== one));
}

const isEmptyNames = (v: Value) => v.kind === 'func' && v.form === 1 && v.args.length === 0;

/** Grid 1 §7.2: empty line name lists are left out of a track list. */
function trackList(v: Value): Value {
	if (v.kind === 'func' && v.name === 'repeat') {
		return { ...v, args: v.args.map((a, i) => (i === 0 ? a : trackList(a))) };
	}
	if (v.kind !== 'list' || v.sep !== ' ') return v;
	if (v.items[0]?.kind === 'keyword' && v.items[0].name === 'subgrid') return v;
	const items = v.items.filter((i) => !isEmptyNames(i)).map(trackList);
	return items.length === 0 ? v : list(items);
}

/** Applies a rule to each of a comma list's items. */
function perLayer(v: Value, rule: (item: Value) => Value): Value {
	return v.kind === 'list' && v.sep === ',' ? { ...v, items: v.items.map(rule) } : rule(v);
}

const isKeyword = (v: Value | undefined, name: string) => v?.kind === 'keyword' && v.name === name;

/** CSS Backgrounds 3 §3.9: both sizes, unless they are both `auto`. */
function backgroundSize(v: Value): Value {
	return perLayer(v, (layer) => {
		const items = parts(layer);
		if (items.length === 1 && items[0]!.kind !== 'keyword')
			return list([items[0]!, keyword('auto')]);
		if (items.length === 2 && isKeyword(items[0], 'auto') && isKeyword(items[1], 'auto'))
			return keyword('auto');
		return layer;
	});
}

/** CSS Backgrounds 3 §3.4: a pair of one keyword is that keyword, `repeat no-repeat` is `repeat-x`. */
function backgroundRepeat(v: Value): Value {
	return perLayer(v, (layer) => {
		const n = names(layer);
		if (n?.length !== 2) return layer;
		if (n[0] === n[1]) return keyword(n[0]!);
		if (n[0] === 'repeat' && n[1] === 'no-repeat') return keyword('repeat-x');
		if (n[0] === 'no-repeat' && n[1] === 'repeat') return keyword('repeat-y');
		return layer;
	});
}

/** CSS Backgrounds 3 §6.3: `space space` is `space`. */
function borderImageRepeat(v: Value): Value {
	const n = names(v);
	return n?.length === 2 && n[0] === n[1] ? keyword(n[0]!) : v;
}

const ALIGNMENT = new Set([
	'align-content',
	'align-items',
	'align-self',
	'justify-content',
	'justify-items',
	'justify-self',
]);

/** The specified value of a longhand in its shortest serialization. */
export function canonical(name: string, v: Value): Value {
	if (name === 'display') return display(v);
	if (name === 'grid-auto-flow') return gridAutoFlow(v);
	if (name === 'margin-trim') return marginTrim(v);
	if (name.startsWith('overflow-clip-margin-')) return overflowClipMargin(v);
	if (ALIGNMENT.has(name)) return baseline(v);
	if (/^grid-(row|column)-(start|end)$/.test(name)) return gridLine(v);
	if (name === 'border-image-repeat') return borderImageRepeat(v);
	if (name === 'background-size') return backgroundSize(v);
	if (name === 'background-repeat') return backgroundRepeat(v);
	if (name === 'grid-template-columns' || name === 'grid-template-rows') return trackList(v);
	return v;
}

/** The computed value of a longhand: what the cascade alone decides. */
export function computedCanonical(name: string, v: Value): Value {
	if (ALIGNMENT.has(name)) return flowKeywords(canonical(name, v));
	if (name === 'box-shadow') return boxShadow(v);
	if (name === 'scroll-marker-group') return scrollMarkerGroup(v);
	return canonical(name, v);
}

const zero = (): Value => ({ kind: 'num', value: 0, unit: 'px', int: true });

/** CSS Backgrounds 3 §7.2: a shadow computes with its color, four lengths and `inset` when it has one. */
function boxShadow(v: Value): Value {
	const group = (g: Value): Value => {
		const items = parts(g);
		if (items.length === 1 && items[0]!.kind === 'keyword' && items[0]!.name === 'none') return g;
		const inset = items.filter((i) => i.kind === 'keyword' && i.name === 'inset');
		const lengths: Value[] = items.filter((i) => i.kind === 'num' || i.kind === 'math');
		const color =
			items.find((i) => !lengths.includes(i) && !inset.includes(i)) ?? keyword('currentcolor');
		while (lengths.length < 4) lengths.push(zero());
		return list([color, ...lengths, ...inset]);
	};
	return v.kind === 'list' && v.sep === ',' ? { ...v, items: v.items.map(group) } : group(v);
}

/** CSS Overflow 5 §3.2: the omitted `links` is part of the computed value. */
function scrollMarkerGroup(v: Value): Value {
	const n = names(v);
	if (!n || n[0] === 'none') return v;
	return n.some((k) => k === 'links' || k === 'tabs') ? v : list([...parts(v), keyword('links')]);
}

function flowKeywords(v: Value): Value {
	const swap = (p: Value): Value =>
		p.kind === 'keyword' && (p.name === 'flex-start' || p.name === 'flex-end')
			? keyword(`flow-${p.name.slice(5)}`)
			: p;
	return v.kind === 'list' ? { ...v, items: v.items.map(swap) } : swap(v);
}
