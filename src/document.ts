// The host API: one StyleDocument per engine instance, holding the tree store, the style sheets, the environment and
// the computed styles. docs/host-api.md is the reference and the rationale.
import { Animations } from './animations.ts';
import { APPLIED_TEXT_DECORATIONS, ComputedStyle, Properties, RecordBody } from './computed.ts';
import { instantiate, write, type Exports } from './engine.ts';
import {
	InputSizeError,
	PropertyError,
	ResourceError,
	SelectorError,
	StyleSheetError,
	SystemColorError,
} from './errors.ts';
import { PSEUDO_ELEMENTS, pseudoId, type PseudoElement } from './pseudo.ts';
import { StoreError, Tree } from './tree-source.ts';

/** The event types, in the order of engine/anim-events.zena's EV_*. */
const EVENT_TYPES = [
	'animationstart',
	'animationiteration',
	'animationend',
	'animationcancel',
	'transitionstart',
	'transitionrun',
	'transitionend',
	'transitioncancel',
] as const;
type EventType = (typeof EVENT_TYPES)[number];

/** An event a CSS animation or transition fired: what a host needs to dispatch it. */
export type AnimationEventRecord = {
	/** The element that has the animation or transition. */
	readonly element: number;
	/** The pseudo-element of `element` that has it, when one does: the DOM events' `pseudoElement`. */
	readonly pseudoElement?: PseudoElement;
	/** How long it had run, in seconds and without its delay, as the DOM events' `elapsedTime`. */
	readonly elapsedTime: number;
} & (
	| {
			readonly type: Extract<EventType, `animation${string}`>;
			/** The name of its `@keyframes`. */
			readonly animationName: string;
	  }
	| {
			readonly type: Extract<EventType, `transition${string}`>;
			/** The longhand it transitions. */
			readonly propertyName: string;
	  }
);

/** A style sheet's cascade origin. */
export type Origin = 'user-agent' | 'user' | 'author';

/**
 * The system colors a host can set, in the engine's order (engine/values-color-compute.zena's SYSTEM). The deprecated
 * ones (CSS Color 4 Appendix A) are aliases of these and follow them. The last 16 are the terminal palette's, colors 0
 * to 15.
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
	'-ansi-black',
	'-ansi-red',
	'-ansi-green',
	'-ansi-yellow',
	'-ansi-blue',
	'-ansi-magenta',
	'-ansi-cyan',
	'-ansi-white',
	'-ansi-bright-black',
	'-ansi-bright-red',
	'-ansi-bright-green',
	'-ansi-bright-yellow',
	'-ansi-bright-blue',
	'-ansi-bright-magenta',
	'-ansi-bright-cyan',
	'-ansi-bright-white',
] as const;

/** A system color keyword, lowercase. */
export type SystemColor = (typeof SYSTEM_COLORS)[number];

/** A terminal palette color's keyword, lowercase. */
export type PaletteColor = Extract<SystemColor, `-ansi-${string}`>;

/** What a host sets each system color to: 0xRRGGBB, or for all but the palette's own, a palette color's name. */
export type SystemColors = {
	readonly [K in SystemColor]?: K extends PaletteColor ? number : number | PaletteColor;
};

/** What media queries and inheritance read from outside the tree. */
export interface Environment {
	/** The viewport's width in CSS px. `NaN` (the default) is unknown: features that read it match nothing. */
	readonly width: number;
	/** The viewport's height in CSS px. `NaN` (the default) is unknown. */
	readonly height: number;
	/** Dots per CSS px, for `resolution`. Defaults to 1. */
	readonly resolution: number;
	/** `prefers-color-scheme`, and the scheme `light-dark()` reads unless `color-scheme` picks one. Defaults to `light`. */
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
	 * of records for the renderer to inherit, as `@bomb.sh/tty` does for `color`. `accent-color` is always resolved,
	 * for `AccentColor`, except in forced colors. Defaults to none.
	 */
	readonly inherited: readonly string[];
	/**
	 * System colors the host knows, as 0xRRGGBB: a terminal's Canvas and CanvasText from its OSC 11 and OSC 10
	 * replies, and its palette (`-ansi-*`) from OSC 4's. One can also name a palette color, as `accentcolor:
	 * '-ansi-cyan'`. A set color holds in both color schemes, and styles that use it compute to it. Each one
	 * left out keeps its keyword. `accentcolor` and `accentcolortext` apply where `accent-color` is `auto`;
	 * `accentcolortext` contrasts with a set `accentcolor` when it is left out itself. Defaults to none.
	 */
	readonly systemColors: SystemColors;
}

const isPalette = (name: unknown): name is PaletteColor =>
	typeof name === 'string' &&
	name.startsWith('-ansi-') &&
	(SYSTEM_COLORS as readonly string[]).includes(name);

const CONTRAST: readonly Environment['contrast'][] = ['no-preference', 'more', 'less', 'custom'];

export interface StyleDocumentOptions {
	/** The starting environment; anything left out takes its default. */
	environment?: Partial<Environment>;
}

/** Options for `StyleDocument.computedStyle`. */
export interface ComputedStyleOptions {
	/**
	 * Whether inherited properties the element doesn't set itself resolve from its ancestors (the default). With
	 * `false`, only the element's own record is read, so they are `undefined` for a renderer that inherits them
	 * itself. Custom properties always resolve.
	 */
	inherit?: boolean;
}

export interface PseudoStyleOptions extends ComputedStyleOptions {
	/** Reads the style of this pseudo-element of the element instead of the element's own. */
	pseudo: PseudoElement;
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
	/** The animations a script creates, and CSS's, as Web Animations sees them. */
	readonly animations: Animations;
	readonly #x: Exports;
	readonly #props: Properties;
	#env: Environment = DEFAULT_ENVIRONMENT;
	#time = Number.NaN;
	#resolved: ReadonlySet<number> = new Set();

	constructor(options: StyleDocumentOptions = {}) {
		const x = instantiate();
		this.#x = x;
		const seed = globalThis.crypto.getRandomValues(new Int32Array(4));
		x.storeSeed(seed[0]!, seed[1]!, seed[2]!, seed[3]!);
		this.tree = new Tree(x);
		this.tree.createRoot(false);
		this.#props = new Properties(x);
		this.animations = new Animations(x, { props: this.#props, tree: this.tree });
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
		this.#props.forgetOffsets();
		this.#check(this.#x.sheetReplace(s.id, len), { what: 'replace a style sheet', len });
	}

	/** Removes a sheet. Its handle can't be used again. */
	removeStyleSheet(sheet: StyleSheet): void {
		const s = this.#sheet(sheet, 'remove a style sheet');
		this.#props.forgetOffsets();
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

	/**
	 * Changes part of the environment. The next `update` restyles only if a media query's or `light-dark()`'s result
	 * changed, or a system color that a style reads.
	 */
	setEnvironment(changes: Partial<Environment>): void {
		// A field given as undefined keeps its value, as one left out does.
		const given = Object.entries(changes).filter(([, v]) => v !== undefined);
		const env: Environment = { ...this.#env, ...Object.fromEntries(given) };
		if (changes.systemColors) this.#setSystemColors(changes.systemColors);
		this.#resolve(env);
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
		for (const [name, color] of Object.entries(colors)) {
			if (!(SYSTEM_COLORS as readonly string[]).includes(name))
				throw new SystemColorError(name, 'is not a system color a host can set');
			if (color === undefined || (isPalette(color) && !isPalette(name))) continue;
			if (!(Number.isInteger(color) && Number(color) >= 0 && Number(color) <= 0xffffff)) {
				const or = isPalette(name) ? '' : ' or the name of a palette color';
				throw new SystemColorError(name, `must be an integer 0xRRGGBB${or}, not ${color}`);
			}
		}
		this.#props.forgetInitial();
		const x = this.#x;
		SYSTEM_COLORS.forEach((name, i) => {
			const color = colors[name] ?? -1;
			// A name goes through the input, its length n as -1 - n.
			x.setSystemColor(i, typeof color === 'string' ? -1 - write(x, color)[1] : color);
		});
	}

	// ---- Query containers ----

	/**
	 * The elements whose computed `container-type` makes them size query containers, in document order, as of the last
	 * `update`: the ones whose size the host reports.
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

	#resolve({ inherited, forcedColors }: Environment): void {
		const want = new Set<number>();
		for (const name of inherited) {
			const p = this.#props.id(name);
			if (p === undefined) throw new PropertyError(name, 'is not a property the engine knows');
			if (!this.#props.inherited[p]) throw new PropertyError(name, 'is not an inherited property');
			want.add(p);
		}
		// AccentColor reads it, unless colors are forced (CSS Color 4 §6.2).
		const accent = this.#props.id('accent-color')!;
		if (forcedColors === 'active') want.delete(accent);
		else want.add(accent);
		// ComputedStyle.textDecorations reads the decorations the cascade propagates into each record.
		want.add(this.#props.id(APPLIED_TEXT_DECORATIONS)!);
		for (const p of this.#resolved) if (!want.has(p)) this.#x.resolveInherited(p, 0);
		for (const p of want) this.#x.resolveInherited(p, 1);
		this.#resolved = want;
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
	 * The CSS animation and transition events fired since the last call, in the order to dispatch them. `setTime` fires
	 * them, except a cancel that a style change causes, which the restyle does. So the host calls this once per frame,
	 * after `update()`. Frames it skips count as one long frame: nothing piles up when it never calls this. A released
	 * element's events are dropped.
	 */
	takeAnimationEvents(): AnimationEventRecord[] {
		const x = this.#x;
		const n = this.#check(x.animEvents(), { what: 'take animation events' });
		const v = new DataView(x.memory.buffer, x.results(), n * 24);
		return Array.from({ length: n }, (_, i) => {
			const at = i * 24;
			const type = EVENT_TYPES[v.getInt32(at, true)]!;
			const element = v.getInt32(at + 4, true);
			const name = this.#props.atom(v.getInt32(at + 8, true));
			const pseudoElement = PSEUDO_ELEMENTS[v.getInt32(at + 12, true)];
			const elapsedTime = v.getFloat64(at + 16, true) / 1000;
			const target = pseudoElement ? { element, pseudoElement } : { element };
			return type.startsWith('animation')
				? { type, ...target, animationName: name, elapsedTime }
				: { type, ...target, propertyName: name, elapsedTime };
		}) as AnimationEventRecord[];
	}

	/**
	 * Brings every element's computed style up to date and returns, in document order, every element carrying the
	 * `Build` bit: elements whose computed style changed, and their ancestor elements. The host clears `Build`
	 * (`tree.clearDirty(element, Dirty.Build)`) once it has rebuilt one. The root carries `Build` as well, since the
	 * bit propagates to it, but has no style and isn't listed.
	 */
	update(): number[] {
		return this.#results(this.#check(this.#x.update(), { what: 'update styles' }));
	}

	/**
	 * An element's computed style, as a synchronous `getComputedStyle`. It is brought up to date first: the whole
	 * document if animations or transitions are declared and the element is in it, else the element and its ancestors.
	 * With `pseudo`, the style of that pseudo-element, or `undefined` when no rule matches it; for
	 * `::before` and `::after`, when none that sets `content` does.
	 */
	computedStyle(element: number, options: PseudoStyleOptions): ComputedStyle | undefined;
	computedStyle(element: number, options?: ComputedStyleOptions): ComputedStyle;
	computedStyle(
		element: number,
		{ inherit = true, pseudo }: Partial<PseudoStyleOptions> = {},
	): ComputedStyle | undefined {
		const x = this.#x;
		this.#record(element);
		const body = (rec: number) => {
			const bytes = new Uint8Array(x.memory.buffer, x.recordAddr(rec), x.recordSize(rec)).slice();
			return new RecordBody(bytes, this.#props);
		};
		const chain: RecordBody[] = [];
		// The node or pseudo-element the style is of.
		let id = element;
		const add = (rec: number) => {
			if (rec < 0) return;
			chain.push(body(rec));
		};
		if (pseudo !== undefined) {
			const k = PSEUDO_ELEMENTS.indexOf(pseudo);
			id = pseudoId(element, k);
			if (k >= 0) add(x.recordOf(id));
			if (chain.length === 0) return undefined;
		}
		for (let n = element; n >= 0 && (inherit || chain.length === 0); n = x.nodeParent(n)) {
			add(x.recordOf(n));
		}
		const rec = x.currentRecord(id, inherit ? 1 : 0);
		let current: RecordBody | 'initial' | undefined;
		if (rec >= 0) current = body(rec);
		else if (rec === -1) current = 'initial';
		return new ComputedStyle(chain, { props: this.#props, inherit, current });
	}

	/**
	 * An element's computed style packed as `@bomb.sh/tty`'s element property groups: the bytes that follow the
	 * element id in an `OP_OPEN_ELEMENT` op. Brought up to date first, as `computedStyle` is.
	 */
	packedStyle(element: number): Uint8Array {
		const x = this.#x;
		this.#record(element);
		const n = this.#check(x.pack(element), { what: 'pack a style' });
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
