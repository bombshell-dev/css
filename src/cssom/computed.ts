// getComputedStyle (https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle) over slice H's records. Records hold
// computed values (engine/cascade-compute.zena): lengths in px, math simplified, keywords computed. This serializes
// them as CSSOM's resolved values, which differ from computed values where the element's layout or a legacy rule
// decides:
//
// - line-height: a number resolves to px (the used value, CSSOM's resolved value for line-height), normal stays;
// - letter-spacing: 0 is `normal` (CSS Text 3's legacy resolved value);
// - colors resolve to rgb() and `currentcolor` to the color.
//
// Properties whose resolved value is a used value that needs layout are serialized as their computed value: width,
// height, the margins, paddings and insets (and their logical forms) with percentages, `auto` or intrinsic sizes;
// transforms (a matrix); grid templates (the tracks); and the layout-dependent keywords of align and justify.
import { CSSStyleDeclaration } from './declaration.ts';
import type { Decl } from './compile.ts';
import type { Engine } from './engine.ts';
import { R_CREC } from './engine.ts';
import { serializeNumber } from './serialize.ts';
import type { ResolvedColor } from './color.ts';
import { isColorValue, resolveColor, resolvedColorText } from './color.ts';
import type { Value } from './values.ts';
import { decodeValue, serializeColor, serializeValue } from './values.ts';
import { computedShorthand } from './shorthands.ts';

/** What getComputedStyle needs from the document that owns the element. */
export interface ComputeHost {
	engine: Engine;
	/** Brings the engine's sheets up to date with the document's. */
	flush(): void;
	/** The element's parent element id, -1 at the root. */
	parent(node: number): number;
}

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
/** The environment record's size (docs/contracts.md's memory map: ENV is [1536, 1600)). */
const ENV_SIZE = 64;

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
const IMAGE_FUNCTIONS = /gradient$|^image$|^image-set$|cross-fade$/;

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
			// light-dark() of images where the grammar is generic (image-set()) is a plain function record.
			if (inImage && v.name === 'light-dark' && v.args.length === 2) {
				return resolveColors({ kind: 'light-dark', light: v.args[0]!, dark: v.args[1]! }, c);
			}
			if (!IMAGE_FUNCTIONS.test(v.name)) return v;
			return { ...v, args: v.args.map((a) => resolveColors(a, { ...c, inImage: true })) };
		case 'list':
			return { ...v, items: v.items.map((i) => resolveColors(i, c)) };
	}
	return v;
}

/** A computed value as CSSOM serializes it. */
function computedText(v: Value): string {
	switch (v.kind) {
		case 'color':
			return serializeColor(v, false);
		case 'list':
			return v.items.map(computedText).join(v.sep === ',' ? ', ' : ' ');
		case 'func': {
			const [open, close] = ['()', '[]', '()', '{}'][v.form]!;
			return `${v.name}${open}${v.args.map(computedText).join(', ')}${close}`;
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

	constructor(host: ComputeHost) {
		this.#engine = host.engine;
		this.#host = host;
		prepareEngine(host.engine);
		this.#props = props.get(host.engine)!;
	}

	/** The value of property p in node's record, or null when it's absent (inherited or initial). */
	#own(node: number, p: number): Value | null {
		const x = this.#engine.x;
		const rec = x.cascadeRecordOf(node);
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
		for (let p = this.#host.parent(n); p >= 0; p = this.#host.parent(n)) n = p;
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
		const parent = this.#host.parent(node);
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
		const parent = this.#host.parent(node);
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
		const parent = this.#host.parent(node);
		const parentValues = parent < 0 ? null : this.#valuesOf(parent);
		const own: boolean[] = [];
		const out = names.map((_, p) => {
			if (p === 0 || !initial[p]) return null;
			const v = this.#own(node, p);
			if (v === null && inherited[p] && parentValues) return parentValues[p]!;
			own[p] = true;
			return v ?? initial[p]!;
		});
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
		for (let n = node; n >= 0; n = this.#host.parent(n)) {
			const rec = x.cascadeRecordOf(n);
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
		const v = values[p]!;
		const name = this.#props.names[p]!;
		if (name === 'color') {
			const c = this.#colorOf(node);
			return c ? resolvedColorText(c) : '';
		}
		if (name === 'line-height' && v.kind === 'num' && v.unit === '') {
			const fs = values[this.#engine.propId('font-size')];
			if (fs?.kind === 'num') return `${serializeNumber(v.value * fs.value)}px`;
		}
		if (name === 'letter-spacing' && v.kind === 'num' && v.value === 0) return 'normal';
		const ctx = this.#colorContext(node, this.#colorOf(node));
		const colorText = (c: Value) => {
			const r = resolveColor(this.#engine, c, ctx, serializeValue);
			return r ? resolvedColorText(r) : null;
		};
		return computedText(resolveColors(v, { scheme: ctx.scheme, colorText }));
	}

	decls(node: number): Decl[] {
		const x = this.#engine.x;
		this.#host.flush();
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
		const values = this.#valuesOf(node);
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
		const rec = x.cascadeRecordOf(node);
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
export function computedStyle(host: ComputeHost, node: number): CSSStyleDeclaration {
	return new CSSStyleDeclaration([], {
		computed: () => new Computed(host).decls(node),
		computedShorthand: (name) => new Computed(host).shorthand(node, name),
	});
}
