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
import type { ColorValue, Value } from './values.ts';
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
	/** Computed initial values per longhand id, null for shorthands and custom properties. */
	initial: (Value | null)[];
}

const props = new WeakMap<Engine, Props>();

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

/** The current color, for `currentcolor`. */
function resolveColor(v: Value, color: ColorValue | null): Value {
	if (v.kind === 'keyword' && v.name === 'currentcolor' && color) return color;
	if (v.kind === 'list') return { ...v, items: v.items.map((i) => resolveColor(i, color)) };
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
	readonly #color = new Map<number, ColorValue | null>();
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

	/** node's computed color, for currentcolor. */
	#colorOf(node: number): ColorValue | null {
		const memo = this.#color.get(node);
		if (memo !== undefined) return memo;
		const p = this.#engine.propId('color');
		const parent = this.#host.parent(node);
		const v = this.#own(node, p) ?? (parent < 0 ? (this.#props.initial[p] ?? null) : null);
		const color = v === null ? this.#colorOf(parent) : v.kind === 'color' ? v : null;
		this.#color.set(node, color);
		return color;
	}

	/** node's computed value of every longhand, by property id (null for properties without an initial value). */
	#valuesOf(node: number): (Value | null)[] {
		const memo = this.#values.get(node);
		if (memo) return memo;
		const { names, inherited, initial } = this.#props;
		const parent = this.#host.parent(node);
		const parentValues = parent < 0 ? null : this.#valuesOf(parent);
		const out = names.map((_, p) => {
			if (p === 0 || !initial[p]) return null;
			const v = this.#own(node, p);
			if (v === null && inherited[p] && parentValues) return parentValues[p]!;
			return v ?? initial[p]!;
		});
		this.#values.set(node, out);
		return out;
	}

	/** The resolved value of longhand p as text, given node's computed values. */
	#resolved(node: number, p: number): string {
		const values = this.#valuesOf(node);
		const v = values[p]!;
		const name = this.#props.names[p]!;
		if (name === 'color') {
			const c = this.#colorOf(node);
			return c ? serializeColor(c, false) : '';
		}
		if (name === 'line-height' && v.kind === 'num' && v.unit === '') {
			const fs = values[this.#engine.propId('font-size')];
			if (fs?.kind === 'num') return `${serializeNumber(v.value * fs.value)}px`;
		}
		if (name === 'letter-spacing' && v.kind === 'num' && v.value === 0) return 'normal';
		return computedText(resolveColor(v, this.#colorOf(node)));
	}

	decls(node: number): Decl[] {
		const x = this.#engine.x;
		this.#host.flush();
		this.#engine.check('cascadeCompute', x.cascadeComputeProbe(node));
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
	});
}
