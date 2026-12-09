// getComputedStyle (https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle) over slice H's records. H computes
// specified values (it resolves no units, percentages or colors), so this resolves what CSSOM's resolved values need
// most: colors to rgb(), absolute lengths and font-relative lengths to px, `currentcolor` to the color.
import { CSSStyleDeclaration } from './declaration.ts';
import type { Decl } from './compile.ts';
import type { Engine } from './engine.ts';
import { R_CREC } from './engine.ts';
import type { ResolvedColor } from './color.ts';
import { isColorValue, resolveColor, resolvedColorText } from './color.ts';
import { serializeNumber } from './serialize.ts';
import type { Value } from './values.ts';
import { decodeValue, serializeColor, serializeValue } from './values.ts';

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
	/** Initial values per longhand id, null for shorthands and custom properties. */
	initial: (Value | null)[];
}

const props = new WeakMap<Engine, Props>();

/**
 * The engine's longhands. Inheritance stays the host's: an inherited property that inherits is absent from a record
 * and takes the parent's computed value, which the cascade's copy of the specified value (`cascadeResolveProp`)
 * would get wrong for em lengths.
 */
export function prepareEngine(engine: Engine): void {
	if (props.has(engine)) return;
	const x = engine.x;
	const names = engine.propNames.slice();
	const inherited = names.map((_, p) => x.probePropInherited(p) === 1);
	const initial = names.map((_, p) => {
		if (p === 0) return null;
		const r = x.probeInitial(p);
		return r < 0 ? null : decodeValue(engine, r);
	});
	props.set(engine, { names, inherited, initial });
}

const ABSOLUTE: Record<string, number> = {
	px: 1,
	cm: 96 / 2.54,
	mm: 96 / 25.4,
	q: 96 / 101.6,
	in: 96,
	pt: 4 / 3,
	pc: 16,
};
const FONT_SIZES: Record<string, number> = {
	'xx-small': 9,
	'x-small': 10,
	small: 13,
	medium: 16,
	large: 18,
	'x-large': 24,
	'xx-large': 32,
	'xxx-large': 48,
};

interface Context {
	/** The element's font size in px, for em; the parent's when resolving font-size itself. */
	em: number;
	rem: number;
	color: ResolvedColor | null;
	/** The used color scheme: 0 light, 1 dark. */
	scheme: number;
	/** A color value resolved and serialized (color.ts), null when it can't be resolved. */
	colorText: (v: Value) => string | null;
	/** Inside an image function, where named colors are keyword records. */
	inImage?: boolean;
}

// Image functions whose arguments hold colors and images to resolve.
const IMAGE_FUNCTIONS = /gradient$|^image$|^image-set$|cross-fade$/;

function resolve(v: Value, c: Context): Value {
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
			return resolve(pick, { ...c, inImage: true });
		}
		return v;
	}
	switch (v.kind) {
		case 'func':
			// light-dark() of images where the grammar is generic (image-set()) is a plain function record.
			if (inImage && v.name === 'light-dark' && v.args.length === 2) {
				return resolve({ kind: 'light-dark', light: v.args[0]!, dark: v.args[1]! }, c);
			}
			if (!IMAGE_FUNCTIONS.test(v.name)) return v;
			return { ...v, args: v.args.map((a) => resolve(a, { ...c, inImage: true })) };
		case 'num': {
			const abs = ABSOLUTE[v.unit];
			if (abs !== undefined && v.unit !== 'px') return { ...v, value: v.value * abs, unit: 'px' };
			if (v.unit === 'em') return { ...v, value: v.value * c.em, unit: 'px' };
			if (v.unit === 'rem') return { ...v, value: v.value * c.rem, unit: 'px' };
			return v;
		}
		case 'list':
			return { ...v, items: v.items.map((i) => resolve(i, c)) };
	}
	return v;
}

function computedText(v: Value): string {
	if (v.kind === 'color') return serializeColor(v, false);
	if (v.kind === 'list') return v.items.map(computedText).join(v.sep === ',' ? ', ' : ' ');
	if (v.kind === 'num' && v.unit === 'px') return `${serializeNumber(v.value)}px`;
	return serializeValue(v);
}

/** Elements' computed values, read from their records. */
class Computed {
	readonly #engine: Engine;
	readonly #host: ComputeHost;
	readonly #props: Props;
	readonly #fontSize = new Map<number, number>();
	readonly #color = new Map<number, ResolvedColor | null>();
	readonly #scheme = new Map<number, number>();
	readonly #texts = new Map<number, string[]>();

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

	#fontSizeOf(node: number): number {
		if (node < 0) return 16;
		const memo = this.#fontSize.get(node);
		if (memo !== undefined) return memo;
		const parentSize = this.#fontSizeOf(this.#host.parent(node));
		const v = this.#own(node, this.#engine.propId('font-size'));
		let px = parentSize;
		if (v?.kind === 'num') {
			if (v.unit === '%') px = (parentSize * v.value) / 100;
			else if (v.unit === 'em') px = parentSize * v.value;
			else if (v.unit === 'rem') px = this.#fontSizeOf(this.#root(node)) * v.value;
			else if (ABSOLUTE[v.unit] !== undefined) px = v.value * ABSOLUTE[v.unit]!;
		} else if (v?.kind === 'keyword') {
			px =
				FONT_SIZES[v.name] ??
				(v.name === 'larger'
					? parentSize * 1.2
					: v.name === 'smaller'
						? parentSize / 1.2
						: parentSize);
		}
		this.#fontSize.set(node, px);
		return px;
	}

	/** node's computed color, for currentcolor: its `color` resolved against the parent's. */
	#colorOf(node: number): ResolvedColor | null {
		const memo = this.#color.get(node);
		if (memo !== undefined) return memo;
		const p = this.#engine.propId('color');
		const parent = this.#host.parent(node);
		const parentColor = parent < 0 ? null : this.#colorOf(parent);
		const v = this.#own(node, p) ?? (parent < 0 ? (this.#props.initial[p] ?? null) : null);
		const color =
			v === null
				? parentColor
				: resolveColor(
						this.#engine,
						v,
						{
							current: parentColor,
							scheme: this.#schemeOf(node),
							em: this.#fontSizeOf(node),
							rem: this.#fontSizeOf(this.#root(node)),
						},
						serializeValue,
					);
		this.#color.set(node, color);
		return color;
	}

	/**
	 * node's used color scheme (CSS Color Adjust 1): dark when its `color-scheme` lists dark and either not light or
	 * the environment prefers dark.
	 */
	#schemeOf(node: number): number {
		const memo = this.#scheme.get(node);
		if (memo !== undefined) return memo;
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

	#root(node: number): number {
		let n = node;
		for (let p = this.#host.parent(n); p >= 0; p = this.#host.parent(n)) n = p;
		return n;
	}

	/** node's computed value of every longhand, by property id ('' for properties without an initial value). */
	#textsOf(node: number): string[] {
		const memo = this.#texts.get(node);
		if (memo) return memo;
		const { names, inherited, initial } = this.#props;
		const parent = this.#host.parent(node);
		const parentTexts = parent < 0 ? null : this.#textsOf(parent);
		const em = this.#fontSizeOf(node);
		const rem = this.#fontSizeOf(this.#root(node));
		const color = this.#colorOf(node);
		const scheme = this.#schemeOf(node);
		const ctx: Context = {
			em,
			rem,
			color,
			scheme,
			colorText: (v) => {
				const r = resolveColor(
					this.#engine,
					v,
					{ current: color, scheme, em, rem },
					serializeValue,
				);
				return r ? resolvedColorText(r) : null;
			},
		};
		const out = names.map((name, p) => {
			if (p === 0 || !initial[p]) return '';
			if (name === 'font-size') return `${serializeNumber(em)}px`;
			if (name === 'color') return ctx.color ? resolvedColorText(ctx.color) : '';
			const v = this.#own(node, p);
			if (v === null && inherited[p] && parentTexts) return parentTexts[p]!;
			return computedText(resolve(v ?? initial[p]!, ctx));
		});
		this.#texts.set(node, out);
		return out;
	}

	decls(node: number): Decl[] {
		const x = this.#engine.x;
		this.#host.flush();
		this.#engine.check('cascadeCompute', x.cascadeComputeProbe(node));
		const { names } = this.#props;
		const texts = this.#textsOf(node);
		const out: Decl[] = [];
		for (let p = 1; p < names.length; p++) {
			if (texts[p]) out.push({ name: names[p]!, value: texts[p]!, important: false });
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
	});
}
