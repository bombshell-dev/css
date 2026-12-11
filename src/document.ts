// The host API: one StyleDocument per engine instance, holding the tree store, the style sheets, the environment and
// the computed styles. docs/host-api.md is the reference and the rationale.
import { ComputedStyle, Properties, RecordBody } from './computed.ts';
import { instantiate, write, type Exports } from './engine.ts';
import {
	InputSizeError,
	PropertyError,
	ResourceError,
	SelectorError,
	StyleSheetError,
	SystemColorError,
} from './errors.ts';
import { StoreError, Tree } from './tree-source.ts';

/** A style sheet's cascade origin. */
export type Origin = 'user-agent' | 'user' | 'author';

/**
 * The system colors a host can set, in the engine's order (engine/values-color-compute.zena's SYSTEM). The deprecated
 * ones (CSS Color 4 Appendix A) are aliases of these and follow them.
 */
export const SYSTEM_COLORS = [
	'canvas',
	'canvastext',
	'linktext',
	'visitedtext',
	'activetext',
	'buttonface',
	'buttontext',
	'buttonborder',
	'field',
	'fieldtext',
	'highlight',
	'highlighttext',
	'selecteditem',
	'selecteditemtext',
	'mark',
	'marktext',
	'graytext',
	'accentcolor',
	'accentcolortext',
] as const;

/** A system color keyword, lowercase. */
export type SystemColor = (typeof SYSTEM_COLORS)[number];

/** What media queries and inheritance read from outside the tree. */
export interface Environment {
	/** The viewport's width in CSS px. `NaN` (the default) is unknown: features that read it match nothing. */
	readonly width: number;
	/** The viewport's height in CSS px. `NaN` (the default) is unknown. */
	readonly height: number;
	/** Dots per CSS px, for `resolution`. Defaults to 1. */
	readonly resolution: number;
	/** `prefers-color-scheme`. Defaults to `light`. */
	readonly colorScheme: 'light' | 'dark';
	/** `prefers-reduced-motion`. Defaults to `no-preference`. */
	readonly reducedMotion: 'no-preference' | 'reduce';
	/** `prefers-contrast`. Defaults to `no-preference`. */
	readonly contrast: 'no-preference' | 'more' | 'less' | 'custom';
	/** `prefers-reduced-transparency`. Defaults to `no-preference`. */
	readonly reducedTransparency: 'no-preference' | 'reduce';
	/** `prefers-reduced-data`. Defaults to `no-preference`. */
	readonly reducedData: 'no-preference' | 'reduce';
	/** `forced-colors`. Defaults to `none`. */
	readonly forcedColors: 'none' | 'active';
	/** The media type. Defaults to `screen`. */
	readonly media: 'screen' | 'print';
	/**
	 * The inherited properties whose inheritance the engine resolves: their values are copied into each element's
	 * record from its parent, and a parent's change restyles its children. Every other inherited property is left out
	 * of records for the renderer to inherit, as `@bomb.sh/tty` does for `color`. Defaults to none.
	 */
	readonly inherited: readonly string[];
	/**
	 * System colors the host knows, as 0xRRGGBB: a terminal's Canvas and CanvasText from its OSC 11 and OSC 10
	 * replies. A set color holds in both color schemes. Each one left out takes the engine's own light or dark value.
	 * Defaults to none.
	 */
	readonly systemColors: Readonly<Partial<Record<SystemColor, number>>>;
}

type Side = 'top' | 'right' | 'bottom' | 'left';

/** A scroll container's state, as `StyleDocument.setContainerScroll` reports it. Sides and axes are physical. */
export interface ScrollState {
	/** The sides a sticky-positioned container is stuck to (`scroll-state(stuck)`). */
	readonly stuck?: readonly Side[];
	/** The axes on which it is snapped to its snap container (`scroll-state(snapped)`). */
	readonly snapped?: readonly ('x' | 'y')[];
	/** The sides it can scroll toward (`scroll-state(scrollable)`). */
	readonly scrollable?: readonly Side[];
	/** The sides it last scrolled toward (`scroll-state(scrolled)`). */
	readonly scrolled?: readonly Side[];
}

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const CONTRAST: readonly Environment['contrast'][] = ['no-preference', 'more', 'less', 'custom'];

export interface StyleDocumentOptions {
	/** The starting environment; anything left out takes its default. */
	environment?: Partial<Environment>;
}

export interface StyleSheetOptions {
	/** Defaults to `author`. */
	origin?: Origin;
}

/** A style sheet added to a StyleDocument, for replacing or removing it. */
export interface StyleSheet {
	readonly origin: Origin;
}

const DEFAULT_ENVIRONMENT: Environment = {
	width: Number.NaN,
	height: Number.NaN,
	resolution: 1,
	colorScheme: 'light',
	reducedMotion: 'no-preference',
	contrast: 'no-preference',
	reducedTransparency: 'no-preference',
	reducedData: 'no-preference',
	forcedColors: 'none',
	media: 'screen',
	inherited: [],
	systemColors: {},
};

const ORIGIN: Record<Origin, number> = { 'user-agent': 0, user: 1, author: 2 };
const ST_MEMORY = 1;
const ST_INPUT = 2;
const ST_SELECTOR = 4;

class Sheet implements StyleSheet {
	readonly origin: Origin;
	readonly owner: StyleDocument;
	readonly id: number;
	removed = false;
	constructor(owner: StyleDocument, init: { origin: Origin; id: number }) {
		this.owner = owner;
		this.origin = init.origin;
		this.id = init.id;
	}
}

/**
 * A document's tree, style sheets and environment, and the computed style of each of its elements. Each one owns an
 * engine instance. Nodes are numbers: 0 is the root, which starts as an empty document.
 */
export class StyleDocument {
	/** The tree: `@bomb.sh/html`'s `TreeSink<number>`, the DOM's mutations, and `tree.source`, a `TreeSource<number>`. */
	readonly tree: Tree;
	readonly #x: Exports;
	readonly #props: Properties;
	#env: Environment = DEFAULT_ENVIRONMENT;
	#time = Number.NaN;

	constructor(options: StyleDocumentOptions = {}) {
		const x = instantiate();
		this.#x = x;
		const seed = globalThis.crypto.getRandomValues(new Int32Array(4));
		x.storeSeed(seed[0]!, seed[1]!, seed[2]!, seed[3]!);
		this.tree = new Tree({ ...x, storeResetProbe: (kind) => x.storeReset(kind) });
		this.tree.createRoot(false);
		this.#props = new Properties(x);
		this.setEnvironment(options.environment ?? {});
	}

	// ---- Style sheets ----

	/** Compiles a style sheet and adds it after every sheet already added. Sheets cascade in the order added. */
	addStyleSheet(css: string, options: StyleSheetOptions = {}): StyleSheet {
		const origin = options.origin ?? 'author';
		const [, len] = write(this.#x, css);
		const id = this.#check(this.#x.sheetAdd(len, ORIGIN[origin]), {
			what: 'add a style sheet',
			len,
		});
		return new Sheet(this, { origin, id });
	}

	/** Replaces a sheet's text, keeping its origin and its place in the cascade. */
	replaceStyleSheet(sheet: StyleSheet, css: string): void {
		const s = this.#sheet(sheet, 'replace a style sheet');
		const [, len] = write(this.#x, css);
		this.#check(this.#x.sheetReplace(s.id, len), { what: 'replace a style sheet', len });
	}

	/** Removes a sheet. Its handle can't be used again. */
	removeStyleSheet(sheet: StyleSheet): void {
		const s = this.#sheet(sheet, 'remove a style sheet');
		this.#x.sheetRemove(s.id);
		s.removed = true;
	}

	#sheet(sheet: StyleSheet, what: string): Sheet {
		if (!(sheet instanceof Sheet) || sheet.owner !== this || sheet.removed) {
			throw new StyleSheetError(what);
		}
		return sheet;
	}

	// ---- Selectors ----

	/** Whether `element` matches `selector`, as `Element.matches`: `:scope` is the element. */
	matches(element: number, selector: string): boolean {
		return this.#query(selector, (len) => this.#x.selectorMatches(len, element)) === 1;
	}

	/** `element` or its nearest ancestor element that matches `selector`, as `Element.closest`; null for none. */
	closest(element: number, selector: string): number | null {
		const n = this.#query(selector, (len) => this.#x.selectorClosest(len, element));
		return n === 0 ? null : this.#results(1)[0]!;
	}

	/**
	 * The first element below `root`, in document order, that matches `selector`; null for none. `:scope` is `root`,
	 * or `:root` when `root` is a document or fragment, as `querySelector`.
	 */
	querySelector(root: number, selector: string): number | null {
		const n = this.#query(selector, (len) => this.#x.selectorQuery(len, root));
		return n === 0 ? null : this.#results(1)[0]!;
	}

	/** Every element below `root` that matches `selector`, in document order, as `querySelectorAll`. */
	querySelectorAll(root: number, selector: string): number[] {
		return this.#results(this.#query(selector, (len) => this.#x.selectorQueryAll(len, root)));
	}

	#query(selector: string, call: (len: number) => number): number {
		const [, len] = write(this.#x, selector);
		return this.#check(call(len), { what: 'match a selector', len, selector });
	}

	#results(count: number): number[] {
		return Array.from(new Int32Array(this.#x.memory.buffer, this.#x.results(), count));
	}

	// ---- The environment ----

	/** The environment media queries and inheritance read. */
	get environment(): Environment {
		return this.#env;
	}

	/** Changes part of the environment. The next `update` restyles only if a media query's result changed. */
	setEnvironment(changes: Partial<Environment>): void {
		// A field given as undefined keeps its value, as one left out does.
		const given = Object.entries(changes).filter(([, v]) => v !== undefined);
		const env: Environment = { ...this.#env, ...Object.fromEntries(given) };
		if (changes.systemColors) this.#setSystemColors(changes.systemColors);
		if (changes.inherited) this.#resolve(changes.inherited);
		const v = new DataView(this.#x.memory.buffer, this.#x.env(), 36);
		v.setFloat64(0, env.width, true);
		v.setFloat64(8, env.height, true);
		v.setFloat64(16, env.resolution, true);
		v.setInt32(24, env.colorScheme === 'dark' ? 1 : 0, true);
		v.setInt32(28, env.reducedMotion === 'reduce' ? 1 : 0, true);
		v.setInt32(32, env.media === 'print' ? 1 : 0, true);
		const prefs = new DataView(this.#x.memory.buffer, this.#x.env() + 36, 16);
		prefs.setInt32(0, CONTRAST.indexOf(env.contrast), true);
		prefs.setInt32(4, env.reducedTransparency === 'reduce' ? 1 : 0, true);
		prefs.setInt32(8, env.reducedData === 'reduce' ? 1 : 0, true);
		prefs.setInt32(12, env.forcedColors === 'active' ? 1 : 0, true);
		this.#env = { ...env, inherited: [...env.inherited], systemColors: { ...env.systemColors } };
	}

	#setSystemColors(colors: Environment['systemColors']): void {
		for (const [name, rgb] of Object.entries(colors)) {
			if (!(SYSTEM_COLORS as readonly string[]).includes(name))
				throw new SystemColorError(name, 'is not a system color a host can set');
			if (rgb !== undefined && !(Number.isInteger(rgb) && rgb >= 0 && rgb <= 0xffffff))
				throw new SystemColorError(name, `must be an integer 0xRRGGBB, not ${rgb}`);
		}
		const map: Partial<Record<string, number>> = colors;
		SYSTEM_COLORS.forEach((name, i) => this.#x.setSystemColor(i, map[name] ?? -1));
	}

	// ---- Query containers ----

	/**
	 * The elements whose computed `container-type` makes them size or scroll-state query containers, in document
	 * order, as of the last `update`: the ones whose size and scroll state the host reports.
	 */
	get containers(): number[] {
		return this.#results(this.#check(this.#x.containers(), { what: 'list query containers' }));
	}

	/**
	 * Reports a query container's content box in CSS px, after layout. Size queries and container query units read
	 * it; until a container's first report, its size is unknown, so size queries on it match nothing and its units fall
	 * back to small viewport units. A change restyles, on the next `update`, the elements that read it.
	 */
	setContainerSize(element: number, { width, height }: { width: number; height: number }): void {
		const x = this.#x;
		const ptr = x.inbuf(16);
		if (ptr === 0) throw new InputSizeError(16);
		const v = new DataView(x.memory.buffer, ptr, 16);
		v.setFloat64(0, width, true);
		v.setFloat64(8, height, true);
		this.#check(x.containerSize(element), { what: `report the size of node ${element}` });
	}

	/**
	 * Reports a scroll container's scroll state, for `scroll-state()` queries: the sides it is stuck to, the axes it
	 * snaps on, and the sides it can scroll toward and last scrolled toward (all physical). Until the first report,
	 * none of them. A change restyles the elements that read it on the next `update`.
	 */
	setContainerScroll(element: number, state: ScrollState): void {
		let bits = 0;
		for (const s of state.stuck ?? []) bits |= 1 << SIDES.indexOf(s);
		for (const a of state.snapped ?? []) bits |= a === 'x' ? 16 : 32;
		for (const s of state.scrollable ?? []) bits |= 1 << (8 + SIDES.indexOf(s));
		for (const s of state.scrolled ?? []) bits |= 1 << (12 + SIDES.indexOf(s));
		this.#check(this.#x.containerScroll(element, bits), {
			what: `report the scroll state of node ${element}`,
		});
	}

	#resolve(names: readonly string[]): void {
		const want = new Set<number>();
		for (const name of names) {
			const p = this.#props.id(name);
			if (p === undefined) throw new PropertyError(name, 'is not a property the engine knows');
			if (!this.#props.inherited[p]) throw new PropertyError(name, 'is not an inherited property');
			want.add(p);
		}
		for (const name of this.#env.inherited) {
			const p = this.#props.id(name)!;
			if (!want.has(p)) this.#x.resolveInherited(p, 0);
		}
		for (const p of want) this.#x.resolveInherited(p, 1);
	}

	/**
	 * Whether any live sheet's media queries read the viewport, so that a resize can restyle. Known as of the last
	 * `update`, `computedStyle` or `packedStyle`: sheets compile into the cascade lazily.
	 */
	get viewportDependent(): boolean {
		return this.#x.viewportDependent() === 1;
	}

	// ---- The lifecycle ----

	/**
	 * Sets the document timeline's current time in ms (`NaN`: inactive) and runs the frame's animation step: pending
	 * plays and pauses commit, finished animations settle, and every element an animation affects is marked `Style`.
	 * The engine has no clock, so the host calls this once per frame, before `update()`.
	 */
	setTime(ms: number): void {
		const x = this.#x;
		new DataView(x.memory.buffer, x.inbuf(8)).setFloat64(0, ms, true);
		x.animTime();
		this.#time = ms;
	}

	/** The time last given to `setTime`; `NaN` before the first call. */
	get time(): number {
		return this.#time;
	}

	/** Whether any animation or transition is running or pending, as of the last `setTime`: whether to keep ticking. */
	get animating(): boolean {
		return this.#x.animRunning() === 1;
	}

	/**
	 * Brings every element's computed style up to date (RFC bombshell-dev/ui#168's StyleClean) and returns, in
	 * document order, every element carrying the `Build` bit: elements whose computed style changed, and their
	 * ancestor elements. The host clears `Build` (`tree.clearDirty(element, Dirty.Build)`) once it has rebuilt one.
	 * The root carries `Build` as well, since the bit propagates to it, but has no style and isn't listed.
	 */
	update(): number[] {
		return this.#results(this.#check(this.#x.update(), { what: 'update styles' }));
	}

	/**
	 * An element's computed style, brought up to date first for it and its ancestors only, as a synchronous
	 * `getComputedStyle`.
	 */
	computedStyle(element: number): ComputedStyle {
		const x = this.#x;
		this.#record(element);
		const chain: RecordBody[] = [];
		for (let n = element; n >= 0; n = x.nodeParent(n)) {
			const rec = x.recordOf(n);
			if (rec < 0) continue;
			const bytes = new Uint8Array(x.memory.buffer, x.recordAddr(rec), x.recordSize(rec)).slice();
			chain.push(new RecordBody(bytes, this.#props));
		}
		return new ComputedStyle(chain, this.#props);
	}

	/**
	 * An element's computed style packed as `@bomb.sh/tty`'s element property groups: the bytes that follow the
	 * element id in an `OP_OPEN_ELEMENT` op. Brought up to date first, as `computedStyle` is.
	 */
	packedStyle(element: number): Uint8Array {
		const x = this.#x;
		const n = this.#check(x.pack(this.#record(element)), { what: 'pack a style' });
		return new Uint8Array(x.memory.buffer, x.packed(), n).slice();
	}

	#record(element: number): number {
		return this.#check(this.#x.compute(element), {
			what: `compute the style of node ${element}`,
		});
	}

	// ---- Internals ----

	#check(r: number, at: { what: string; len?: number; selector?: string }): number {
		if (r >= 0) return r;
		switch (-r) {
			case ST_MEMORY:
				throw new ResourceError(at.what);
			case ST_INPUT:
				throw new InputSizeError(at.len ?? 0);
			case ST_SELECTOR:
				throw new SelectorError(at.selector ?? '');
			default:
				throw new StoreError(-r, at.what);
		}
	}
}
