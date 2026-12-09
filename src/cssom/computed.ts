// getComputedStyle (https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle) over slice H's records. Records hold
// computed values (engine/cascade-compute.zena): lengths in px, math simplified, keywords computed. This serializes
// them as CSSOM's resolved values, which differ from computed values where the element's layout or a legacy rule
// decides:
//
// - line-height: a number resolves to px (the used value, CSSOM's resolved value for line-height), normal stays;
// - letter-spacing: 0 is `normal` (CSS Text 3's legacy resolved value);
// - colors resolve to rgb() and `currentcolor` to the color.
//
// A flow-relative longhand and the physical one it maps to share their computed value, which the record holds under
// both names (engine/cascade-logical.zena).
//
// Properties whose resolved value is a used value that needs layout are serialized as their computed value: width,
// height, the margins, paddings and insets (and their logical forms) with percentages, `auto` or intrinsic sizes;
// transforms (a matrix); grid templates (the tracks); and the layout-dependent keywords of align and justify.
import { CSSStyleProperties } from './declaration.ts';
import type { Decl } from './compile.ts';
import type { Engine } from './engine.ts';
import { R_CREC } from './engine.ts';
import { serializeNumber } from './serialize.ts';
import type { ResolvedColor } from './color.ts';
import { isColorValue, resolveColor, resolvedColorText } from './color.ts';
import type { Value } from './values.ts';
import {
	GRADIENT_NAME,
	LIST_POSITION,
	LIST_PRELUDE,
	decodeValue,
	gradientFuncText,
	serializeColor,
	serializeValue,
} from './values.ts';
import { blockify, computedCanonical, displayInsides, webkitDisplay } from './canonical.ts';
import { resolvedCalcSize } from './calc-size.ts';
import { computedShorthand } from './shorthands.ts';
import { canonical, computed as computedRewrite, paletteMixText } from './text-values.ts';
import type { Box } from './transforms.ts';
import { computedValue, originValue, resolveLength, transformMatrix } from './transforms.ts';

/** What getComputedStyle needs from the document that owns the element. */
export interface ComputeHost {
	engine: Engine;
	/** Brings the engine's sheets up to date with the document's. */
	flush(): void;
	/** The element's parent element id, -1 at the root. */
	parent(node: number): number;
	/** Whether the element is in the document; a shorthand of one that isn't reads as ''. */
	connected?(node: number): boolean;
	/** The element's pseudo-element to read instead (engine/selectors.zena's PS_* id). */
	pseudo?: number;
}

/** The id the pseudo-element's record stands under: its parent is the element. */
const PSEUDO_NODE = 0x3fffffff;

interface Props {
	names: string[];
	inherited: boolean[];
	/** Computed initial values per longhand id, null for shorthands and custom properties. */
	initial: (Value | null)[];
}

const props = new WeakMap<Engine, Props>();

/**
 * Each element's last declarations, with the record bytes of it and its ancestors they were read from. Records are
 * self-contained, so equal bytes mean equal computed values: reading one property after another (a loop over the
 * style) reuses them instead of decoding every longhand again.
 */
/** The environment record's size (docs/contracts.md's memory map: ENV is [1536, 1704)). */
const ENV_SIZE = 168;

const memo = new WeakMap<Engine, Map<number, { key: Uint8Array[]; decls: Decl[] }>>();

function sameBytes(a: Uint8Array[], b: Uint8Array[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		const p = a[i]!;
		const q = b[i]!;
		if (p.length !== q.length) return false;
		for (let j = 0; j < p.length; j++) if (p[j] !== q[j]) return false;
	}
	return true;
}

/**
 * The engine's longhands. Inheritance stays the host's: an inherited property that inherits is absent from a record
 * and takes the parent's computed value.
 */
export function prepareEngine(engine: Engine): void {
	if (props.has(engine)) return;
	const x = engine.x;
	const names = engine.propNames.slice();
	const inherited = names.map((_, p) => x.probePropInherited(p) === 1);
	const initial = names.map((_, p) => {
		if (p === 0) return null;
		const r = x.cascadeInitialProbe(p);
		return r < 0 ? null : decodeValue(engine, r);
	});
	props.set(engine, { names, inherited, initial });
}

interface Context {
	/** The used color scheme: 0 light, 1 dark. */
	scheme: number;
	/** A color value resolved and serialized (color.ts), null when it can't be resolved. */
	colorText: (v: Value) => string | null;
	/** Inside an image function, where named colors are keyword records. */
	inImage?: boolean;
}

// Image functions whose arguments hold colors and images to resolve.
const IMAGE_FUNCTIONS = /gradient$|^image$|^image-set$|cross-fade$|^drop-shadow$/;

/** v with its colors resolved (CSS Color 4 "resolving color values"), including those inside image functions. */
function resolveColors(v: Value, c: Context): Value {
	const inImage = c.inImage === true;
	// Inside an image function a named color is a keyword record, resolved when it names a color.
	if (isColorValue(v) || (inImage && v.kind === 'keyword')) {
		const text = c.colorText(v);
		if (text !== null) return { kind: 'unparsed', text };
		// light-dark() of images (CSS Color 5 §8): the scheme's image, `none` as image(transparent).
		if (v.kind === 'light-dark') {
			const pick = c.scheme === 1 ? v.dark : v.light;
			if (pick.kind === 'keyword' && pick.name === 'none') {
				return { kind: 'unparsed', text: 'image(rgba(0, 0, 0, 0))' };
			}
			return resolveColors(pick, { ...c, inImage: true });
		}
		return v;
	}
	switch (v.kind) {
		case 'func':
			// light-dark() of images where the grammar is generic (image-set(), cursor) is a plain function record.
			if (v.name === 'light-dark' && v.args.length === 2) {
				return resolveColors({ kind: 'light-dark', light: v.args[0]!, dark: v.args[1]! }, c);
			}
			if (!IMAGE_FUNCTIONS.test(v.name)) return v;
			return { ...v, args: v.args.map((a) => resolveColors(a, { ...c, inImage: true })) };
		case 'list':
			return { ...v, items: v.items.map((i) => resolveColors(i, c)) };
	}
	return v;
}

// ---- Images and <position> (CSS Images 4, CSS Values 4) ----

type Num = Extract<Value, { kind: 'num' }>;

const pct = (value: number): Num => ({
	kind: 'num',
	value,
	unit: '%',
	int: Number.isInteger(value),
});

type Physical = Record<string, string>;

// Flow-relative and axis keywords as physical ones, for a horizontal-tb, ltr writing mode.
const PHYSICAL: Physical = {
	'x-start': 'left',
	'x-end': 'right',
	'y-start': 'top',
	'y-end': 'bottom',
	'inline-start': 'left',
	'inline-end': 'right',
	'block-start': 'top',
	'block-end': 'bottom',
};

/**
 * The axis keywords as physical ones in a writing mode (CSS Values 5 §4.1, CSS Writing Modes 4): the x axis starts
 * at the right in rtl horizontal text and in the right-to-left vertical modes; the y axis at the bottom in rtl
 * vertical text and in ltr sideways-lr.
 */
export function physicalKeywords(writingMode: string, direction: string): Physical {
	const rtl = direction === 'rtl';
	const horizontal = writingMode === 'horizontal-tb' || writingMode === '';
	const xRight = horizontal ? rtl : writingMode.endsWith('-rl');
	const yBottom = !horizontal && (writingMode === 'sideways-lr' ? !rtl : rtl);
	const x = xRight ? ['right', 'left'] : ['left', 'right'];
	const y = yBottom ? ['bottom', 'top'] : ['top', 'bottom'];
	return { ...PHYSICAL, 'x-start': x[0]!, 'x-end': x[1]!, 'y-start': y[0]!, 'y-end': y[1]! };
}

/** `100% - offset` for an offset from the right or bottom edge. */
function fromFarEdge(o: Value): Value {
	if (o.kind === 'num' && o.unit === '%') return pct(100 - o.value);
	// A sum of numbers, as computed calc() leaves a percentage and lengths.
	const terms: Num[] =
		o.kind === 'num'
			? [o]
			: o.kind === 'math' &&
				  o.op === 'calc' &&
				  o.args[0]?.kind === 'math' &&
				  o.args[0].op === 'sum' &&
				  o.args[0].args.every((a) => a?.kind === 'num')
				? (o.args[0].args as Num[])
				: [];
	if (!terms.length) return { kind: 'unparsed', text: `calc(100% - ${serializeValue(o)})` };
	const p = terms.filter((t) => t.unit === '%').reduce((s, t) => s + t.value, 0);
	let text = `${serializeNumber(100 - p)}%`;
	for (const t of terms) {
		if (t.unit === '%') continue;
		text +=
			t.value < 0
				? ` + ${serializeNumber(-t.value)}${t.unit}`
				: ` - ${serializeNumber(t.value)}${t.unit}`;
	}
	return { kind: 'unparsed', text: `calc(${text})` };
}

/**
 * A <position>'s computed value (CSS Values 4 §4.4.4): a pair of offsets from the left and top edges, a keyword as
 * its percentage and an offset from the right or bottom as `100% - offset`.
 */
function positionOffsets(
	v: Extract<Value, { kind: 'list' }>,
	{ physical, box = null }: { physical: Physical; box?: Box | null },
): Value {
	// Axis entries in order: a keyword, an offset, or (in the three- and four-value forms) an edge and its offset.
	const entries: { edge: string; offset: Value | null }[] = [];
	for (const item of v.items) {
		const last = entries[entries.length - 1];
		if (item.kind === 'keyword') entries.push({ edge: item.name, offset: null });
		else if (v.items.length > 2 && last?.offset === null) last.offset = item;
		else entries.push({ edge: '', offset: item });
	}
	const edges = entries.map((e, i) => {
		if (e.edge === 'start') return { ...e, edge: i === 0 ? 'top' : 'left' };
		if (e.edge === 'end') return { ...e, edge: i === 0 ? 'bottom' : 'right' };
		return { ...e, edge: physical[e.edge] ?? e.edge };
	});
	if (edges[0]!.edge === 'top' || edges[0]!.edge === 'bottom') edges.reverse();
	const basis = box ? [box.width, box.height] : null;
	const items = edges.map(({ edge, offset }, i): Value => {
		const far = edge === 'right' || edge === 'bottom';
		// With a box, an offset is a length in px, from the far edge for right and bottom.
		const px = basis
			? resolveLength(offset ?? pct(far ? 0 : edge === 'center' ? 50 : 0), basis[i]!)
			: null;
		if (px !== null && basis) {
			const at = edge === 'center' ? basis[i]! / 2 : far ? basis[i]! - px : px;
			return { kind: 'num', value: Math.round(at * 1e6) / 1e6, unit: 'px', int: false };
		}
		if (edge === 'center') return pct(50);
		if (far) return offset ? fromFarEdge(offset) : pct(100);
		return offset ?? pct(0);
	});
	return { kind: 'list', sep: ' ', items, flags: LIST_POSITION };
}

/**
 * background-position-x's or -y's computed value (Backgrounds 4), as background-position's: each layer's offset from
 * the left or top edge, a keyword as its percentage and an offset from the right or bottom as `100% - offset`.
 */
function axisOffsets(v: Value): Value {
	const one = (item: Value): Value => {
		const parts = item.kind === 'list' && item.sep === ' ' ? item.items : [item];
		const [edge, offset = null] =
			parts[0]?.kind === 'keyword' ? [parts[0].name, parts[1]] : ['', parts[0]];
		const physical = PHYSICAL[edge] ?? edge;
		if (physical === 'center') return pct(50);
		if (physical === 'right' || physical === 'bottom')
			return offset ? fromFarEdge(offset) : pct(100);
		return offset ?? pct(0);
	};
	if (v.kind === 'list' && v.sep === ',') return { ...v, items: v.items.map(one) };
	// WPT keeps a lone flow-relative keyword as written (background-position-x-computed.html), though it computes a
	// list of them to offsets.
	if (v.kind === 'keyword' && /^[xy]-(start|end)$/.test(v.name)) return v;
	return one(v);
}

const clampNum = (v: Value, [lo, hi]: [number, number]): Value =>
	v.kind === 'num' ? { ...v, value: Math.min(hi, Math.max(lo, v.value)) } : v;

/**
 * Computed image values: <position>s as offsets, a radial gradient's size at least 0 (a calc() the range clamps) and
 * cross-fade()'s percentages within [0%, 100%].
 */
function computedImages(v: Value, physical: Physical = PHYSICAL): Value {
	switch (v.kind) {
		case 'list': {
			const items = v.items.map((i) => computedImages(i, physical));
			if (v.flags !== undefined && v.flags & LIST_POSITION)
				return positionOffsets({ ...v, items }, { physical });
			return { ...v, items };
		}
		case 'func': {
			let args = v.args.map((a) => computedImages(a, physical));
			if (v.name.endsWith('radial-gradient'))
				args = args.map((a, i) => (i === 0 ? radialSize(a) : a));
			if (v.name === 'cross-fade') {
				args = args.map((a) =>
					a.kind === 'list' ? { ...a, items: [a.items[0]!, clampNum(a.items[1]!, [0, 100])] } : a,
				);
			}
			return { ...v, args };
		}
	}
	return v;
}

/** A radial gradient's prelude with negative computed sizes as 0 (<length-percentage [0,inf]>). */
function radialSize(prelude: Value): Value {
	if (prelude.kind !== 'list' || prelude.flags === undefined || !(prelude.flags & LIST_PRELUDE))
		return prelude;
	const end = prelude.items.findIndex(
		(p) => p.kind === 'keyword' && (p.name === 'at' || p.name === 'in'),
	);
	return {
		...prelude,
		items: prelude.items.map((p, i) => (end < 0 || i < end ? clampNum(p, [0, Infinity]) : p)),
	};
}

/** `text-align: match-parent` (CSS Text 3): the parent's value, `start` and `end` as the parent's left or right. */
function matchParent(parent: Value | null, direction: Value | null | undefined): Value {
	if (parent?.kind !== 'keyword') return { kind: 'keyword', name: 'start' };
	const rtl = direction?.kind === 'keyword' && direction.name === 'rtl';
	if (parent.name === 'start') return { kind: 'keyword', name: rtl ? 'right' : 'left' };
	if (parent.name === 'end') return { kind: 'keyword', name: rtl ? 'left' : 'right' };
	return parent;
}

/** A computed value as CSSOM serializes it. */
function computedText(v: Value, physical?: Physical): string {
	return computedTextOf(computedImages(v, physical));
}

function computedTextOf(v: Value): string {
	switch (v.kind) {
		case 'color':
			return serializeColor(v, false);
		case 'list':
			return v.items.map(computedTextOf).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			if (GRADIENT_NAME.test(v.name)) return gradientFuncText(v, computedTextOf);
			if (v.name === 'palette-mix') return paletteMixText(v.args, computedTextOf);
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(computedTextOf).join(', ')}${close}`;
		}
	}
	return serializeValue(v);
}

/** Elements' computed values, read from their records. */
class Computed {
	readonly #engine: Engine;
	readonly #host: ComputeHost;
	readonly #props: Props;
	readonly #color = new Map<number, ResolvedColor | null>();
	readonly #scheme = new Map<number, number>();
	readonly #values = new Map<number, (Value | null)[]>();
	/** The pseudo-element's record and its element, once decls computed it. */
	#pseudoRec = -1;
	#origin = -1;

	constructor(host: ComputeHost) {
		this.#engine = host.engine;
		this.#host = host;
		prepareEngine(host.engine);
		this.#props = props.get(host.engine)!;
	}

	#record(node: number): number {
		return node === PSEUDO_NODE ? this.#pseudoRec : this.#engine.x.cascadeRecordOf(node);
	}

	#parent(node: number): number {
		return node === PSEUDO_NODE ? this.#origin : this.#host.parent(node);
	}

	/** The value of property p in node's record, or null when it's absent (inherited or initial). */
	#own(node: number, p: number): Value | null {
		const x = this.#engine.x;
		const rec = this.#record(node);
		if (rec < 0) return null;
		const off = x.cascadeRecordValue(rec, p);
		return off < 0
			? null
			: decodeValue(this.#engine, off, x.region(R_CREC) + x.cascadeRecordBody(rec));
	}

	/** node's computed font size in px, which the engine computed (16 above the root). */
	#fontPx(node: number): number {
		if (node < 0) return 16;
		const v = this.#valuesOf(node)[this.#engine.propId('font-size')];
		return v?.kind === 'num' ? v.value : 16;
	}

	#root(node: number): number {
		let n = node;
		for (let p = this.#parent(n); p >= 0; p = this.#parent(n)) n = p;
		return n;
	}

	/** What resolving node's colors needs. */
	#colorContext(node: number, current: ResolvedColor | null) {
		return {
			current,
			scheme: this.#schemeOf(node),
			em: this.#fontPx(node),
			rem: this.#fontPx(this.#root(node)),
		};
	}

	/** node's computed color, for currentcolor: its `color` resolved against the parent's. */
	#colorOf(node: number): ResolvedColor | null {
		const known = this.#color.get(node);
		if (known !== undefined) return known;
		const p = this.#engine.propId('color');
		const parent = this.#parent(node);
		const parentColor = parent < 0 ? null : this.#colorOf(parent);
		const v = this.#own(node, p) ?? (parent < 0 ? (this.#props.initial[p] ?? null) : null);
		const color =
			v === null
				? parentColor
				: resolveColor(this.#engine, v, this.#colorContext(node, parentColor), serializeValue);
		this.#color.set(node, color);
		return color;
	}

	/**
	 * node's used color scheme (CSS Color Adjust 1): dark when its `color-scheme` lists dark and either not light or
	 * the environment prefers dark.
	 */
	#schemeOf(node: number): number {
		const known = this.#scheme.get(node);
		if (known !== undefined) return known;
		const parent = this.#parent(node);
		const v = this.#own(node, this.#engine.propId('color-scheme'));
		let scheme = 0;
		if (v === null) {
			scheme = parent < 0 ? 0 : this.#schemeOf(parent);
		} else {
			const items = v.kind === 'list' ? v.items : [v];
			const names = items.map((i) => (i.kind === 'keyword' ? i.name : ''));
			const x = this.#engine.x;
			const prefersDark = new DataView(x.memory.buffer).getInt32(x.env() + 24, true) === 1;
			if (names.includes('dark') && (!names.includes('light') || prefersDark)) scheme = 1;
		}
		this.#scheme.set(node, scheme);
		return scheme;
	}

	/** node's computed value of every longhand, by property id (null for properties without an initial value). */
	#valuesOf(node: number): (Value | null)[] {
		const known = this.#values.get(node);
		if (known) return known;
		const { names, inherited, initial } = this.#props;
		const parent = this.#parent(node);
		const parentValues = parent < 0 ? null : this.#valuesOf(parent);
		const own: boolean[] = [];
		const out = names.map((_, p) => {
			if (p === 0 || !initial[p]) return null;
			const v = this.#own(node, p);
			if (v === null && inherited[p] && parentValues) return parentValues[p]!;
			own[p] = true;
			return v ?? initial[p]!;
		});
		// CSS Text 3's text-align: match-parent is the parent's value, with start and end as the parent's left or right.
		// (text-align-last's computed value is as specified.)
		const align = this.#engine.propId('text-align-all');
		const specified = out[align];
		if (own[align] && specified?.kind === 'keyword' && specified.name === 'match-parent') {
			const direction = parentValues?.[this.#engine.propId('direction')];
			out[align] = matchParent(parentValues?.[align] ?? null, direction);
		}
		this.#values.set(node, out);
		// System colors and light-dark() compute to absolute colors against this element's scheme (CSS Color 4
		// "resolving color values"), so children inherit the color, not the keyword. currentcolor stays: with no
		// current color, a value that needs one doesn't resolve here.
		const ctx = this.#colorContext(node, null);
		const colorText = (c: Value) => {
			const r = resolveColor(this.#engine, c, ctx, serializeValue);
			return r ? resolvedColorText(r) : null;
		};
		for (let p = 1; p < out.length; p++) {
			if (own[p] && names[p] !== 'color')
				out[p] = resolveColors(out[p]!, { scheme: ctx.scheme, colorText });
		}
		return out;
	}

	/**
	 * What node's resolved values depend on, as views of memory: the environment record (prefers-color-scheme), then
	 * node's record and each ancestor's (color-scheme, color and font sizes come from them).
	 */
	#key(node: number): Uint8Array[] {
		const x = this.#engine.x;
		const key: Uint8Array[] = [new Uint8Array(x.memory.buffer, x.env(), ENV_SIZE)];
		for (let n = node; n >= 0; n = this.#parent(n)) {
			const rec = this.#record(n);
			if (rec < 0) key.push(new Uint8Array(0));
			else
				key.push(
					new Uint8Array(
						x.memory.buffer,
						x.region(R_CREC) + x.cascadeRecordBody(rec),
						x.cascadeRecordSize(rec),
					),
				);
		}
		return key;
	}

	/** The resolved value of longhand p as text, given node's computed values. */
	#resolved(node: number, p: number): string {
		const values = this.#valuesOf(node);
		const name = this.#props.names[p]!;
		const v = this.#adjusted(node, p);
		if (name === 'color') {
			const c = this.#colorOf(node);
			return c ? resolvedColorText(c) : '';
		}
		if (name === 'line-height' && v.kind === 'num' && v.unit === '') {
			const fs = values[this.#engine.propId('font-size')];
			if (fs?.kind === 'num') return `${serializeNumber(v.value * fs.value)}px`;
		}
		if (name === 'letter-spacing' && v.kind === 'num' && v.value === 0) return 'normal';
		// The flow-relative forms share their physical longhand's computed value (CSS Logical 1 §4).
		if (/^background-position-(x|y|inline|block)$/.test(name)) {
			return computedText(axisOffsets(v));
		}
		const ctx = this.#colorContext(node, this.#colorOf(node));
		const colorText = (c: Value) => {
			const r = resolveColor(this.#engine, c, ctx, serializeValue);
			return r ? resolvedColorText(r) : null;
		};
		const keyword = (n: string) => {
			const k = values[this.#engine.propId(n)];
			return k?.kind === 'keyword' ? k.name : '';
		};
		const physical = physicalKeywords(keyword('writing-mode'), keyword('direction'));
		const mode = keyword('writing-mode');
		const vertical = mode !== '' && mode !== 'horizontal-tb';
		let canonicalV = resolvedCalcSize(name, computedValue(name, v));
		if (name === 'animation-duration') {
			// Resolved `auto` is 0s whenever the used value is (CSS Animations 2 §4.1): a time-based animation, which a
			// lone `animation-timeline: auto` makes every one.
			const t = values[this.#engine.propId('animation-timeline')];
			if (t?.kind === 'keyword' && t.name === 'auto') canonicalV = autoToZero(canonicalV);
		}
		if (name === 'transform-origin')
			return computedText(originValue(canonicalV, this.#box(values)));
		if (name === 'perspective-origin' && canonicalV.kind === 'list') {
			return computedText(positionOffsets(canonicalV, { physical, box: this.#box(values) }));
		}
		if (name === 'transform') {
			const matrix = transformMatrix(canonicalV, this.#box(values));
			if (matrix !== null) return matrix;
		}
		const resolved = resolveColors(canonicalV, { scheme: ctx.scheme, colorText });
		return computedText(
			computedRewrite(name, canonical(name, resolved, serializeValue), vertical),
			physical,
		);
	}

	/**
	 * The element's border box in px when its width and height are, and nothing around them is a percentage: the
	 * reference box of transform-origin and perspective-origin (CSS Transforms 1, transform-box's initial view-box is
	 * the border box for a CSS box). The engine has no layout, so a size that isn't specified in px is unknown.
	 */
	#box(values: (Value | null)[]): Box | null {
		const px = (name: string): number | null => {
			const v = values[this.#engine.propId(name)];
			return v?.kind === 'num' && v.unit === 'px' ? v.value : null;
		};
		const width = px('width');
		const height = px('height');
		if (width === null || height === null) return null;
		const sizing = values[this.#engine.propId('box-sizing')];
		if (sizing?.kind === 'keyword' && sizing.name === 'border-box') return { width, height };
		const sum = (sides: string[]): number | null => {
			let total = 0;
			for (const side of sides) {
				const n = px(side);
				if (n === null) return null;
				total += n;
			}
			return total;
		};
		const across = sum([
			'padding-left',
			'padding-right',
			'border-left-width',
			'border-right-width',
		]);
		const down = sum(['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width']);
		return across === null || down === null
			? null
			: { width: width + across, height: height + down };
	}

	/** A computed value that the cascade alone settles after the engine's record: the rules of canonical.ts. */
	#adjusted(node: number, p: number): Value {
		const values = this.#valuesOf(node);
		const name = this.#props.names[p]!;
		const keyword = (n: string) => {
			const k = values[this.#engine.propId(n)];
			return k?.kind === 'keyword' ? k.name : '';
		};
		let v = values[p]!;
		if (name === 'display') {
			const text = (n: string) => {
				const k = values[this.#engine.propId(n)];
				return k ? serializeValue(k) : '';
			};
			const vertical = ['vertical', 'block-axis'].includes(keyword('-webkit-box-orient'));
			const clamped =
				text('max-lines') !== 'auto' ||
				text('block-ellipsis') !== 'no-ellipsis' ||
				!['auto', 'normal'].includes(text('continue'));
			v = webkitDisplay(v, vertical && clamped);
			const parent = this.#parent(node);
			const container =
				parent >= 0 && displayInsides(this.#valuesOf(parent)[this.#engine.propId('display')]!);
			const position = keyword('position');
			if (
				parent < 0 ||
				container ||
				position === 'absolute' ||
				position === 'fixed' ||
				keyword('float') !== 'none'
			)
				v = blockify(v);
		} else if (
			name === 'outline-color' &&
			v.kind === 'keyword' &&
			v.name === 'auto' &&
			keyword('outline-style') !== 'auto'
		) {
			// CSS UI 4 §outline-color: `auto` computes to currentcolor unless outline-style is `auto`.
			v = { kind: 'keyword', name: 'currentcolor' };
		} else if (name === 'justify-items' && v.kind === 'keyword' && v.name === 'legacy') {
			// CSS Box Alignment 3 §6.2: a bare `legacy` is the parent's `legacy left|right|center`, else `normal`.
			const parent = this.#parent(node);
			const inherited = parent < 0 ? null : this.#adjusted(parent, p);
			const legacy =
				inherited?.kind === 'list' &&
				inherited.items.some((i) => i.kind === 'keyword' && i.name === 'legacy');
			v = legacy ? inherited : { kind: 'keyword', name: 'normal' };
		} else if (name === 'overflow-x' || name === 'overflow-y') {
			// CSS Overflow 3 §3.1: `visible` beside a scrollable value computes to `auto`.
			const other = keyword(name === 'overflow-x' ? 'overflow-y' : 'overflow-x');
			if (
				v.kind === 'keyword' &&
				v.name === 'visible' &&
				['hidden', 'scroll', 'auto'].includes(other)
			)
				v = { kind: 'keyword', name: 'auto' };
		}
		return computedCanonical(name, v);
	}

	decls(node: number): Decl[] {
		const x = this.#engine.x;
		this.#host.flush();
		const pe = this.#host.pseudo;
		if (pe !== undefined) {
			this.#pseudoRec = this.#engine.check(
				'cascadeComputePseudo',
				x.cascadeComputePseudoProbe(node, pe),
			);
			this.#origin = node;
			return this.#decls(PSEUDO_NODE);
		}
		this.#engine.check('cascadeCompute', x.cascadeComputeProbe(node));
		let byNode = memo.get(this.#engine);
		if (!byNode) memo.set(this.#engine, (byNode = new Map()));
		const key = this.#key(node);
		const last = byNode.get(node);
		if (last && sameBytes(last.key, key)) return last.decls;
		const out = this.#decls(node);
		byNode.set(node, { key: key.map((k) => k.slice()), decls: out });
		return out;
	}

	/** Shorthand name's resolved value, from node's longhands: '' when they can't be expressed as it. */
	shorthand(node: number, name: string): string {
		const byName = new Map(this.decls(node).map((d) => [d.name, d.value]));
		const values = this.#valuesOf(this.#host.pseudo === undefined ? node : PSEUDO_NODE);
		const { initial } = this.#props;
		return computedShorthand(name, {
			v: (l) => byName.get(l) ?? '',
			initial: (l) => {
				const p = this.#engine.propId(l);
				const v = values[p];
				const i = initial[p];
				return !!v && !!i && serializeValue(v) === serializeValue(i);
			},
			initialText: (l) => {
				const i = initial[this.#engine.propId(l)];
				return i ? serializeValue(i) : '';
			},
			computed: true,
		});
	}

	#decls(node: number): Decl[] {
		const x = this.#engine.x;
		const { names } = this.#props;
		const values = this.#valuesOf(node);
		const out: Decl[] = [];
		for (let p = 1; p < names.length; p++) {
			// A color the engine doesn't resolve yet (a system color) serializes as '' and is left out.
			const value = values[p] ? this.#resolved(node, p) : '';
			if (value) out.push({ name: names[p]!, value, important: false });
		}
		const rec = this.#record(node);
		if (rec >= 0) {
			const base = x.region(R_CREC) + x.cascadeRecordBody(rec);
			const n = x.cascadeCustomCount(rec);
			for (let i = 0; i < n; i++) {
				const name = this.#engine.atom(x.cascadeCustomName(rec, i));
				const v = decodeValue(this.#engine, x.cascadeCustomValue(rec, i), base);
				out.push({
					name,
					value: v.kind === 'unparsed' ? v.text.trim() : serializeValue(v),
					important: false,
				});
			}
		}
		return out;
	}
}

/** The live, read-only computed style of the element with id node. */
export function computedStyle(host: ComputeHost, node: number): CSSStyleProperties {
	return new CSSStyleProperties([], {
		// CSSOM's getComputedStyle: an element that isn't connected has no computed style at all.
		computed: () => (host.connected?.(node) === false ? [] : new Computed(host).decls(node)),
		computedShorthand: (name) =>
			host.connected?.(node) === false ? '' : new Computed(host).shorthand(node, name),
	});
}

/** An animation-duration's `auto` items as 0s. */
function autoToZero(v: Value): Value {
	if (v.kind === 'keyword' && v.name === 'auto')
		return { kind: 'num', value: 0, unit: 's', int: false };
	if (v.kind === 'list') return { ...v, items: v.items.map(autoToZero) };
	return v;
}
