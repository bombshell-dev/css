/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- wasm calls keep the engine's positional signatures, and the TypeErrors are WebIDL's. */
// The JavaScript API of Web Animations 1 and 2, CSS Animations 2 and CSS Transitions 2, over the engine's animation
// ABI (engine/anim-abi.zena): docs/contracts.md#animations-and-transitions. The engine owns the model (timing,
// procedures, sampling, CSS animations and transitions). This file owns what JavaScript owns: object identity,
// promises, events, argument processing and the frame loop. A JavaScript object holds an engine id and caches no
// engine state, except what it passed in (keyframes and easing, for `getKeyframes()` and `getTiming()`).
import { specifiedText } from './compile.ts';
import { CSSStyleProperties } from './declaration.ts';
import type { Engine, EngineExports } from './engine.ts';
import { IN_BASE, R_MOUT } from './engine.ts';
import { decodeValue } from './values.ts';
import type { Value } from './values.ts';

// ---- Engine ABI ----

interface AnimExports extends EngineExports {
	inbuf(cap: number): number;
	animAnimatable(p: number): number;
	animTime(): number;
	animRunning(): number;
	animEffectNew(): number;
	animEffectFree(e: number): number;
	animEffectTarget(e: number, node: number, pe: number): number;
	animEffectTiming(e: number): number;
	animEffectComposite(e: number, c: number, ic: number): number;
	animKeyframesClear(e: number): number;
	animKeyframeAdd(e: number): number;
	animKeyframeOffset(e: number, k: number): number;
	animKeyframeRead(e: number, k: number): number;
	animKeyframeDeclRead(e: number, k: number, i: number): number;
	animKeyframeEasing(e: number, k: number): number;
	animReplace(): number;
	animCommit(a: number): number;
	animBaseValue(node: number, p: number, name: number): number;
	animEffectComputed(e: number): number;
	animEffectRead(e: number): number;
	animNew(e: number, timeline: number): number;
	animFree(a: number): number;
	animHold(a: number, delta: number): number;
	animHoldNew(on: number): number;
	animSetEffect(a: number, e: number): number;
	animSetTimeline(a: number, t: number): number;
	animPlay(a: number, autoRewind: number): number;
	animPause(a: number): number;
	animFinish(a: number): number;
	animCancel(a: number): number;
	animReverse(a: number): number;
	animPersist(a: number): number;
	animUpdateRate(a: number): number;
	animSetRate(a: number): number;
	animSetCurrentTime(a: number): number;
	animSetStartTime(a: number): number;
	animOverride(a: number, bits: number): number;
	animRead(a: number): number;
	animLogOn(on: number): number;
	animLog(): number;
	animList(node: number, subtree: number): number;
}

const ST_TYPE = -2;
const ST_STATE = -7;

const AK_SCRIPT = 0;
const AK_CSS_ANIMATION = 1;
const AK_CSS_TRANSITION = 2;

const PS_IDLE = 0;
const PS_RUNNING = 1;
const PS_PAUSED = 2;
const PS_FINISHED = 3;

const TASK_NONE = 0;

const RS_ACTIVE = 0;
const RS_REMOVED = 1;

const AL_CREATED = 1;
const AL_CANCELLED = 2;
const AL_READY = 3;
const AL_FINISHED = 4;
const AL_REMOVED = 5;

const PH_IDLE = 0;
const PH_BEFORE = 1;
const PH_ACTIVE = 2;
const PH_AFTER = 3;

const OV_PLAY_STATE = 1;
const OV_DELAY = 8;
const OV_DURATION = 16;
const OV_ITERATIONS = 32;
const OV_FILL = 64;
const OV_DIRECTION = 128;

const FILLS = ['none', 'forwards', 'backwards', 'both', 'auto'] as const;
const DIRECTIONS = ['normal', 'reverse', 'alternate', 'alternate-reverse'] as const;
const COMPOSITES = ['replace', 'add', 'accumulate'] as const;
const PLAY_STATES = ['idle', 'running', 'paused', 'finished'] as const;
const REPLACE_STATES = ['active', 'removed', 'persisted'] as const;

type Fill = (typeof FILLS)[number];
type Direction = (typeof DIRECTIONS)[number];
type Composite = (typeof COMPOSITES)[number];

const encoder = new TextEncoder();

/** The host an animation host binds a document to: what the engine can't know. */
export interface AnimationEnv {
	engine: Engine;
	/** Brings the document's style up to date, which creates, updates and cancels its CSS animations. */
	flushStyle(): void;
	/** The DOM object for a node id. */
	element(id: number): EventTarget | null;
	/** The engine id of an element of this document, -1 for anything else. */
	nodeOf(target: unknown): number;
	/** The engine's pseudo-element id for text such as `::before`, undefined when it isn't one. */
	pseudoId(text: string): number | undefined;
	/** Whether node a comes before node b in tree order. */
	before(a: number, b: number): boolean;
	/** Asks for a frame: the host's next call of `frame()`. */
	wake(): void;
	/** Whether the element is being rendered: connected, with no `display: none` on it or an ancestor. */
	rendered(id: number): boolean;
	/** The element's inline style declaration, null for one that can't have a style attribute. */
	styleOf(id: number): CSSStyleProperties | null;
}

/** What the DOM binds this file to: the animation host of an element, and of the current document. */
export interface AnimationBinding {
	hostOf(target: unknown): AnimationHost | null;
	current(): AnimationHost;
}

let binding: AnimationBinding | undefined;

export function bindAnimations(b: AnimationBinding): void {
	binding = b;
}

function bound(): AnimationBinding {
	if (!binding) throw new TypeError('Animations are not bound to a document');
	return binding;
}

// ---- Argument conversion ----

function isObject(v: unknown): v is Record<string | symbol, unknown> {
	return (typeof v === 'object' && v !== null) || typeof v === 'function';
}

/** WebIDL `double`: a finite number or a TypeError. */
function toDouble(v: unknown, what: string): number {
	const n = Number(v);
	if (!Number.isFinite(n)) throw new TypeError(`${what} must be a finite number`);
	return n;
}

function toEnum<T extends string>(v: unknown, values: readonly T[], what: string): T {
	const s = String(v);
	if (!(values as readonly string[]).includes(s))
		throw new TypeError(`'${s}' is not a valid ${what}`);
	return s as T;
}

/** A time as JavaScript sees it: unresolved is null, and negative zero is zero. */
function nanToNull(n: number): number | null {
	return Number.isNaN(n) ? null : n + 0;
}

function stateError(message: string): DOMException {
	return new DOMException(message, 'InvalidStateError');
}

function abortError(): DOMException {
	return new DOMException('The animation was aborted', 'AbortError');
}

// ---- Timing ----

/** EffectTiming as JavaScript holds it. */
interface Timing {
	delay: number;
	endDelay: number;
	fill: Fill;
	iterationStart: number;
	iterations: number;
	duration: number | 'auto';
	direction: Direction;
	easing: string;
}

type TimingInput = Partial<Timing>;

const TIMING_ORDER = [
	'delay',
	'direction',
	'duration',
	'easing',
	'endDelay',
	'fill',
	'iterationStart',
	'iterations',
] as const;

function readMember(dict: Record<string | symbol, unknown>, key: string): unknown {
	return dict[key];
}

/** Converts a dictionary to EffectTiming (members in lexicographic order, WebIDL), validating as `updateTiming` does. */
function readTiming(
	dict: Record<string | symbol, unknown>,
	easing: (text: string) => string,
): TimingInput {
	const out: TimingInput = {};
	for (const key of TIMING_ORDER) {
		const v = readMember(dict, key);
		if (v === undefined) continue;
		switch (key) {
			case 'delay':
				out.delay = toDouble(v, 'delay');
				break;
			case 'direction':
				out.direction = toEnum(v, DIRECTIONS, 'direction');
				break;
			case 'duration':
				if (typeof v === 'number') {
					if (Number.isNaN(v) || v < 0) throw new TypeError('duration must not be negative');
					out.duration = v;
				} else if (String(v) === 'auto') out.duration = 'auto';
				else throw new TypeError(`'${String(v)}' is not a valid duration`);
				break;
			case 'easing':
				out.easing = easing(String(v));
				break;
			case 'endDelay':
				out.endDelay = toDouble(v, 'endDelay');
				break;
			case 'fill':
				out.fill = toEnum(v, FILLS, 'fill');
				break;
			case 'iterationStart': {
				const n = toDouble(v, 'iterationStart');
				if (n < 0) throw new TypeError('iterationStart must not be negative');
				out.iterationStart = n;
				break;
			}
			case 'iterations': {
				const n = Number(v);
				if (Number.isNaN(n) || n < 0) throw new TypeError('iterations must not be negative');
				out.iterations = n;
				break;
			}
		}
	}
	return out;
}

/** The duration a bare number as `options` stands for. */
function numberTiming(v: unknown): TimingInput {
	const n = Number(v);
	if (Number.isNaN(n) || n < 0) throw new TypeError('duration must not be negative');
	return { duration: n };
}

function defaultTiming(): Timing {
	return {
		delay: 0,
		endDelay: 0,
		fill: 'auto',
		iterationStart: 0,
		iterations: 1,
		duration: 'auto',
		direction: 'normal',
		easing: 'linear',
	};
}

// ---- Keyframes ----

/** One keyframe as JavaScript processed it. Property names are CSS names (`margin-left`) and values serialized. */
export interface ProcessedKeyframe {
	offset: number | null;
	easing: string;
	composite: Composite | 'auto';
	props: [string, string][];
}

const COMPOSITE_OR_AUTO = ['replace', 'add', 'accumulate', 'auto'] as const;

interface Names {
	/** camelCase attribute name to CSS name. */
	camel: Map<string, string>;
	/** Shorthands' longhand counts, by CSS name. */
	shorthand: Map<string, number>;
	/** The CSS names of the properties that animate (engine animAnimatable). */
	animatable: Set<string>;
}

const namesCache = new WeakMap<Engine, Names>();

function camelOf(name: string): string {
	const base = name.startsWith('-webkit-') ? `webkit-${name.slice(8)}` : name;
	return base.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

function namesOf(engine: Engine): Names {
	let names = namesCache.get(engine);
	if (names) return names;
	const x = engine.x;
	const camel = new Map<string, string>();
	const shorthand = new Map<string, number>();
	const animatable = new Set<string>();
	const add = (name: string, p: number) => {
		if (p > 0 && (x as AnimExports).animAnimatable(p) === 1) animatable.add(name);
		if (name === 'float') camel.set('cssFloat', name);
		else if (name === 'offset') camel.set('cssOffset', name);
		else camel.set(camelOf(name), name);
		const n = p >= 0 ? x.probeLonghandCount(p) : 0;
		if (n > 0) shorthand.set(name, n);
	};
	engine.propNames.forEach((name, p) => {
		if (p > 0) add(name, p);
	});
	engine.aliasNames.forEach((name) => add(name, engine.propId(name)));
	names = { camel, shorthand, animatable };
	namesCache.set(engine, names);
	return names;
}

let scratchDecl: CSSStyleProperties | undefined;

/** A declaration as CSSOM serializes it, or null when it doesn't parse. */
function serializeDeclaration(name: string, value: string): string | null {
	const decl = (scratchDecl ??= new CSSStyleProperties());
	decl.cssText = '';
	decl.setProperty(name, value);
	if (decl.length === 0) return null;
	const out = decl.getPropertyValue(name);
	// A shorthand with a pending substitution has no serialization: it keeps its text.
	return out === '' ? value.trim() : out;
}

/** The text of easing, canonical as the CSSOM gives it, or null when it isn't one `<easing-function>`. */
function canonicalEasing(text: string): string | null {
	if (/^\s*(?:initial|inherit|unset|revert|revert-layer)\s*$/i.test(text) || /var\(/i.test(text))
		return null;
	const decl = (scratchDecl ??= new CSSStyleProperties());
	decl.cssText = '';
	decl.setProperty('animation-timing-function', text);
	if (decl.length === 0) return null;
	const out = decl.getPropertyValue('animation-timing-function');
	if (out === '' || out.includes(',')) {
		// A list with a top-level comma isn't one easing function; `linear(0, 1)` and `cubic-bezier(...)` hold commas.
		if (!/^[a-z-]+\(.*\)$/i.test(out) || /\)\s*,/.test(out)) return null;
	}
	return out;
}

function checkEasing(text: string): string {
	const out = canonicalEasing(text);
	if (out === null) throw new TypeError(`'${text}' is not a valid easing`);
	return out;
}

function iterableOf(v: unknown): Iterable<unknown> | null {
	if (!isObject(v)) return null;
	const method = v[Symbol.iterator];
	if (method === undefined || method === null) return null;
	if (typeof method !== 'function') throw new TypeError('Symbol.iterator is not a function');
	const it: unknown = (method as () => unknown).call(v);
	if (!isObject(it)) throw new TypeError('Symbol.iterator did not return an object');
	return { [Symbol.iterator]: () => it as unknown as Iterator<unknown> };
}

/** An offset as WebIDL `double?` takes it, plus the string forms Web Animations 2 allows (`'0.5'`, `'calc(0.5)'`). */
function toOffset(v: unknown): number | null {
	if (v === null || v === undefined) return null;
	if (typeof v === 'string') {
		const s = v.trim();
		const m = /^calc\(\s*([^()]*)\s*\)$/i.exec(s);
		const n = Number(m ? m[1] : s);
		if (s === '' || !Number.isFinite(n)) throw new TypeError(`'${v}' is not a valid offset`);
		return n;
	}
	return toDouble(v, 'offset');
}

function cssNameOf(names: Names, key: string): string | null {
	if (key.startsWith('--') && key.length > 2) return key;
	const name = names.camel.get(key);
	if (name === undefined || !names.animatable.has(name)) return null;
	return name;
}

/** Keys of v that are own, enumerable and strings (EnumerableOwnProperties). */
function ownKeys(v: Record<string | symbol, unknown>): string[] {
	const out: string[] = [];
	for (const key of Reflect.ownKeys(v)) {
		if (typeof key !== 'string') continue;
		const d = Reflect.getOwnPropertyDescriptor(v, key);
		if (d?.enumerable) out.push(key);
	}
	return out;
}

function sortedProperties(names: Names, keys: string[]): [string, string][] {
	const list: [string, string][] = [];
	for (const key of keys) {
		const css = cssNameOf(names, key);
		if (css !== null) list.push([key, css]);
	}
	const count = (css: string) => names.shorthand.get(css) ?? 0;
	return list.sort(([a, ca], [b, cb]) => {
		const sa = count(ca);
		const sb = count(cb);
		if (sa !== sb) {
			if (sa === 0) return 1;
			if (sb === 0) return -1;
			return sa - sb;
		}
		return a < b ? -1 : a > b ? 1 : 0;
	});
}

function toCompositeOrAuto(v: unknown): Composite | 'auto' {
	return toEnum(v, COMPOSITE_OR_AUTO, 'composite operation');
}

function listOf<T>(
	v: unknown,
	allowLists: boolean,
	convert: (x: unknown) => T,
): { list: T[]; wasList: boolean } {
	if (allowLists && isObject(v) && typeof v !== 'function') {
		const it = iterableOf(v);
		if (it) return { list: Array.from(it, convert), wasList: true };
	}
	return { list: [convert(v)], wasList: false };
}

/** Process a keyframe-like object (Web Animations 1 §6.6.3), allow lists false. */
function processKeyframe(
	names: Names,
	input: Record<string | symbol, unknown> | null,
): ProcessedKeyframe {
	const frame: ProcessedKeyframe = { offset: null, easing: 'linear', composite: 'auto', props: [] };
	if (input === null) return frame;
	const composite = input.composite;
	if (composite !== undefined) frame.composite = toCompositeOrAuto(composite);
	const easing = input.easing;
	if (easing !== undefined) frame.easing = String(easing);
	const offset = input.offset;
	if (offset !== undefined) frame.offset = toOffset(offset);
	for (const [key, css] of sortedProperties(names, ownKeys(input))) {
		const raw = input[key];
		const value = String(raw);
		const text = serializeDeclaration(css, value);
		if (text !== null) frame.props.push([css, text]);
	}
	return frame;
}

function processPropertyIndexed(
	names: Names,
	input: Record<string | symbol, unknown>,
): ProcessedKeyframe[] {
	const composites: (Composite | 'auto')[] = [];
	const easings: string[] = [];
	const offsets: (number | null)[] = [];
	const c = input.composite;
	if (c !== undefined) composites.push(...listOf(c, true, toCompositeOrAuto).list);
	const e = input.easing;
	if (e !== undefined) easings.push(...listOf(e, true, (x) => String(x)).list);
	const o = input.offset;
	if (o !== undefined) offsets.push(...listOf(o, true, toOffset).list);
	// Each value sits at its place among its property's values: i / (n - 1), or 1 for a lone value.
	const placed: { at: number; frame: ProcessedKeyframe }[] = [];
	for (const [key, css] of sortedProperties(names, ownKeys(input))) {
		const values = listOf(input[key], true, (x) => String(x)).list;
		values.forEach((value, i) => {
			const at = values.length === 1 ? 1 : i / (values.length - 1);
			let slot = placed.find((p) => p.at === at);
			if (!slot) {
				slot = { at, frame: { offset: null, easing: 'linear', composite: 'auto', props: [] } };
				placed.push(slot);
				placed.sort((a, b) => a.at - b.at);
			}
			const text = serializeDeclaration(css, value);
			if (text !== null) slot.frame.props.push([css, text]);
		});
	}
	const frames = placed.map((p) => p.frame);
	for (const easing of easings) checkEasing(easing);
	if (easings.length === 0) easings.push('linear');
	if (composites.length === 0) composites.push('auto');
	frames.forEach((frame, i) => {
		frame.offset = i < offsets.length ? offsets[i]! : null;
		frame.easing = easings[i % easings.length]!;
		frame.composite = composites[i % composites.length]!;
	});
	return frames;
}

/** Process a keyframes argument (Web Animations 1 §6.6.3). */
function processKeyframes(engine: Engine, input: unknown): ProcessedKeyframe[] {
	if (input === null || input === undefined) return [];
	const names = namesOf(engine);
	let frames: ProcessedKeyframe[];
	const iter = iterableOf(input);
	if (iter) {
		frames = [];
		for (const item of iter) {
			if (item !== null && item !== undefined && !isObject(item))
				throw new TypeError('A keyframe must be an object');
			frames.push(
				processKeyframe(
					names,
					item === undefined ? null : (item as Record<string, unknown> | null),
				),
			);
		}
	} else if (isObject(input)) {
		frames = processPropertyIndexed(names, input);
	} else throw new TypeError('keyframes must be an object or a sequence');
	let last = -Infinity;
	for (const f of frames) {
		if (f.offset === null) continue;
		if (f.offset < last) throw new TypeError('Keyframe offsets must be in ascending order');
		last = f.offset;
	}
	for (const f of frames)
		if (f.offset !== null && (f.offset < 0 || f.offset > 1))
			throw new TypeError('Keyframe offsets must be between 0 and 1');
	// Easings are parsed last, so every property has been read when an invalid one is reported.
	for (const f of frames) f.easing = checkEasing(f.easing);
	return frames;
}

// ---- The host ----

/** A keyframe as the engine holds it (for a CSS animation or transition). */
interface EngineKeyframe {
	offset: number | null;
	computedOffset: number;
	composite: Composite | 'auto';
	easing: string | null;
	props: [string, string | null][];
}

/** A frame `getKeyframes()` returns, before it is an object. */
interface FrameGroup {
	offset: number;
	easing: string;
	composite: Composite | 'auto';
	props: Map<string, string>;
	/** Whether a declaration of an animatable property was in a keyframe that has this easing and composite. */
	declared: boolean;
}

/** A transition's frames: its two keyframes, whose easing is linear (the transition's own is on its effect). */
function transitionGroups(frames: EngineKeyframe[]): FrameGroup[] {
	return frames.map((f) => ({
		offset: f.computedOffset,
		easing: 'linear',
		composite: f.composite,
		props: new Map(f.props.filter((p): p is [string, string] => p[1] !== null)),
		declared: true,
	}));
}

interface Deferred {
	promise: Promise<unknown>;
	resolve(v: unknown): void;
	reject(e: unknown): void;
	settled: boolean;
}

function deferred(resolved?: unknown): Deferred {
	let resolve!: (v: unknown) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<unknown>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	// A rejection nobody listens to is not an unhandled rejection (Web Animations 1 §4.5.14).
	promise.catch(() => {});
	const d: Deferred = {
		promise,
		settled: false,
		resolve: (v) => {
			d.settled = true;
			resolve(v);
		},
		reject: (e) => {
			d.settled = true;
			reject(e);
		},
	};
	if (resolved !== undefined) d.resolve(resolved);
	return d;
}

interface PendingEvent {
	time: number;
	seq: number;
	target: EventTarget;
	event: Event;
}

/** The phase a CSS animation or transition was last seen in, for the events of CSS Animations 2 §4.2. */
interface Track {
	phase: number;
	iteration: number;
	/** The active time last seen, in ms: what an animationcancel reports. */
	active: number;
	/** What the engine forgets when it cancels: the owner, the animation or property name and the kind. */
	owner: number;
	name: number;
	kind: number;
}

const PH_PENDING = 4;

interface AnimState {
	currentTime: number;
	startTime: number;
	playbackRate: number;
	effectiveRate: number;
	factor: number;
	playState: number;
	pending: number;
	replaceState: number;
	kind: number;
	effect: number;
	owner: number;
	name: number;
	index: number;
	order: number;
	timeline: number;
}

interface EffectComputed {
	localTime: number;
	activeDuration: number;
	endTime: number;
	progress: number;
	currentIteration: number;
	activeTime: number;
	simpleProgress: number;
	directedProgress: number;
	phase: number;
}

interface EffectState {
	delay: number;
	endDelay: number;
	iterationStart: number;
	iterations: number;
	duration: number;
	fill: number;
	direction: number;
	composite: number;
	iterationComposite: number;
	target: number;
	pseudo: number;
	keyframes: number;
	animation: number;
}

let adopting: { host: AnimationHost; id: number } | null = null;

function adopt<T>(host: AnimationHost, id: number, make: () => T): T {
	adopting = { host, id };
	try {
		return make();
	} finally {
		adopting = null;
	}
}

export class AnimationHost {
	readonly env: AnimationEnv;
	readonly x: AnimExports;
	readonly engine: Engine;
	/** The document timeline's time, the last frame's. */
	time: number;
	readonly timeline: DocumentTimeline;
	readonly #animations = new Map<number, Animation>();
	readonly #effects = new Map<number, KeyframeEffect>();
	readonly #tracks = new Map<number, Track>();
	#events: PendingEvent[] = [];
	#seq = 0;
	#scratch = -1;
	#afterStyle = false;

	constructor(env: AnimationEnv, now: number) {
		this.env = env;
		this.engine = env.engine;
		this.x = env.engine.x as unknown as AnimExports;
		// The engine frees a CSS animation style let go of only once this host lets go of its id (docs/contracts.md
		// #lifetime-of-css-animations): each one starts held for its track, and every wrapper holds its id.
		this.x.animHoldNew(1);
		// The engine logs events only for a host that reads them (docs/contracts.md#the-animation-log).
		this.x.animLogOn(1);
		this.time = now;
		this.writeTime(now);
		this.timeline = adopt(this, 0, () => new DocumentTimeline());
	}

	// ---- ABI helpers ----

	/** The input buffer, with room for size bytes, as a view. */
	view(size: number): DataView {
		const at = this.x.inbuf(size + 8);
		return new DataView(this.x.memory.buffer, at);
	}

	/** The input buffer after a call, as a view. */
	result(): DataView {
		return new DataView(this.x.memory.buffer, IN_BASE);
	}

	bytes(at: number, length: number): Uint8Array {
		return new Uint8Array(this.x.memory.buffer, IN_BASE + at, length);
	}

	writeTime(t: number): void {
		this.view(8).setFloat64(0, t, true);
		this.x.animTime();
	}

	/** Calls with one f64 argument at the input's start. */
	withF64(call: (n: number) => number, a: number, n: number): number {
		this.view(8).setFloat64(0, n, true);
		return call(a);
	}

	static throwFor(status: number, what: string): void {
		if (status === ST_TYPE) throw new TypeError(what);
		if (status === ST_STATE) throw stateError(what);
		if (status < 0) throw new TypeError(`${what} (engine status ${status})`);
	}

	// ---- Wrappers ----

	animationFor(id: number): Animation {
		let a = this.#animations.get(id);
		if (a) return a;
		const s = this.readAnimation(id);
		a = adopt(this, id, () => {
			if (s.kind === AK_CSS_ANIMATION) return new CSSAnimation();
			if (s.kind === AK_CSS_TRANSITION) return new CSSTransition();
			return new Animation();
		});
		this.#animations.set(id, a);
		this.x.animHold(id, 1);
		return a;
	}

	effectFor(id: number): KeyframeEffect | null {
		if (id < 0) return null;
		let e = this.#effects.get(id);
		if (!e) {
			e = adopt(this, id, () => new KeyframeEffect());
			this.#effects.set(id, e);
		}
		return e;
	}

	register(a: Animation, id: number): void {
		this.#animations.set(id, a);
	}

	registerEffect(e: KeyframeEffect, id: number): void {
		this.#effects.set(id, e);
	}

	// ---- Reading ----

	readAnimation(id: number): AnimState {
		const r = this.x.animRead(id);
		if (r < 0) throw stateError('The animation is gone');
		const v = this.result();
		return {
			currentTime: v.getFloat64(0, true),
			startTime: v.getFloat64(8, true),
			playbackRate: v.getFloat64(16, true),
			effectiveRate: v.getFloat64(24, true),
			factor: v.getFloat64(32, true),
			playState: v.getInt32(40, true),
			pending: v.getInt32(44, true),
			replaceState: v.getInt32(48, true),
			kind: v.getInt32(52, true),
			effect: v.getInt32(56, true),
			owner: v.getInt32(60, true),
			name: v.getInt32(64, true),
			index: v.getInt32(68, true),
			order: v.getInt32(72, true),
			timeline: v.getInt32(76, true),
		};
	}

	readEffect(id: number): EffectState {
		this.x.animEffectRead(id);
		const v = this.result();
		return {
			delay: v.getFloat64(0, true),
			endDelay: v.getFloat64(8, true),
			iterationStart: v.getFloat64(16, true),
			iterations: v.getFloat64(24, true),
			duration: v.getFloat64(32, true),
			fill: v.getInt32(40, true),
			direction: v.getInt32(44, true),
			composite: v.getInt32(48, true),
			iterationComposite: v.getInt32(52, true),
			target: v.getInt32(56, true),
			pseudo: v.getInt32(60, true),
			keyframes: v.getInt32(64, true),
			animation: v.getInt32(68, true),
		};
	}

	computed(id: number): EffectComputed {
		this.x.animEffectComputed(id);
		const v = this.result();
		return {
			localTime: v.getFloat64(0, true),
			activeDuration: v.getFloat64(8, true),
			endTime: v.getFloat64(16, true),
			progress: v.getFloat64(24, true),
			currentIteration: v.getFloat64(32, true),
			activeTime: v.getFloat64(40, true),
			simpleProgress: v.getFloat64(48, true),
			directedProgress: v.getFloat64(56, true),
			phase: v.getInt32(64, true),
		};
	}

	/** The atom's text. */
	atomText(atom: number): string {
		return this.engine.atom(atom);
	}

	// ---- Writing effects ----

	/** Sets effect e's timing to t (every member given) and its easing. Status 0, or a negative status. */
	writeTiming(e: number, t: Timing): number {
		const easing = encoder.encode(t.easing);
		const v = this.view(52 + easing.length);
		v.setFloat64(0, t.delay, true);
		v.setFloat64(8, t.endDelay, true);
		v.setFloat64(16, t.iterationStart, true);
		v.setFloat64(24, t.iterations, true);
		v.setFloat64(32, t.duration === 'auto' ? Number.NaN : t.duration, true);
		v.setInt32(40, FILLS.indexOf(t.fill), true);
		v.setInt32(44, DIRECTIONS.indexOf(t.direction), true);
		v.setInt32(48, easing.length, true);
		this.bytes(52, easing.length).set(easing);
		return this.x.animEffectTiming(e);
	}

	/** Whether text is one `<easing-function>` the engine takes. */
	validEasing(text: string): boolean {
		if (this.#scratch < 0 || this.x.animEffectRead(this.#scratch) < 0)
			this.#scratch = this.x.animEffectNew();
		return this.writeTiming(this.#scratch, { ...defaultTiming(), easing: text }) >= 0;
	}

	writeKeyframe(e: number, f: ProcessedKeyframe): number {
		const easing = encoder.encode(f.easing);
		const decls = encoder.encode(f.props.map(([n, v]) => `${n}: ${v}`).join('; '));
		const v = this.view(20 + easing.length + decls.length);
		v.setFloat64(0, f.offset ?? Number.NaN, true);
		v.setInt32(8, f.composite === 'auto' ? 3 : COMPOSITES.indexOf(f.composite), true);
		v.setInt32(12, easing.length, true);
		v.setInt32(16, decls.length, true);
		this.bytes(20, easing.length).set(easing);
		this.bytes(20 + easing.length, decls.length).set(decls);
		return this.x.animKeyframeAdd(e);
	}

	/** Replaces effect e's keyframes with frames. */
	writeKeyframes(e: number, frames: ProcessedKeyframe[]): void {
		this.x.animKeyframesClear(e);
		for (const f of frames) this.writeKeyframe(e, f);
	}

	computedOffset(e: number, k: number): number {
		this.x.animKeyframeOffset(e, k);
		return this.result().getFloat64(0, true);
	}

	// ---- Reading keyframes and values the engine holds ----

	/** The CSS name of longhand p, or of the custom property whose name is atom. */
	cssName(p: number, atom: number): string {
		return p === 0 ? this.atomText(atom) : (this.engine.propNames[p] ?? '');
	}

	/** The text of the R_VAL value at off, as a declaration of property name keeps it. */
	valueText(name: string, off: number): string {
		return specifiedText(name, decodeValue(this.engine, off));
	}

	/** Keyframe k's own easing as text, or with k = -1 the effect's default for its keyframes; null when it has none. */
	easingText(e: number, k: number): string | null {
		const off = this.x.animKeyframeEasing(e, k);
		if (off < 0) return null;
		const text = this.valueText('animation-timing-function', off);
		return canonicalEasing(text) ?? text;
	}

	/** Effect e's keyframes as the engine holds them: values as text, null for a shorthand's omitted longhand. */
	readKeyframes(e: number): EngineKeyframe[] {
		const out: EngineKeyframe[] = [];
		const count = this.readEffect(e).keyframes;
		for (let k = 0; k < count; k++) {
			this.x.animKeyframeRead(e, k);
			const v = this.result();
			const offset = v.getFloat64(0, true);
			const computedOffset = v.getFloat64(8, true);
			const composite = v.getInt32(16, true);
			const declarations = v.getInt32(20, true);
			const decoded: { name: string; value: Value | null }[] = [];
			for (let i = 0; i < declarations; i++) {
				const off = this.x.animKeyframeDeclRead(e, k, i);
				const r = this.result();
				const name = this.cssName(r.getInt32(0, true), r.getInt32(4, true));
				decoded.push({ name, value: off < 0 ? null : decodeValue(this.engine, off) });
			}
			out.push({
				offset: nanToNull(offset),
				computedOffset,
				composite: composite === 3 ? 'auto' : (COMPOSITES[composite] ?? 'replace'),
				easing: this.easingText(e, k),
				props: decoded.map(({ name, value }) => [
					name,
					value === null ? null : specifiedText(name, value),
				]),
			});
		}
		return out;
	}

	/** Longhand name's computed value on element node without animations, as text; null when it has none. */
	baseText(node: number, name: string): string | null {
		const p = this.engine.propId(name);
		if (node < 0 || p <= 0) return null;
		const off = this.x.animBaseValue(node, p, -1);
		return off < 0 ? null : this.valueText(name, off);
	}

	/** `getKeyframes()` of the effect e of a CSS animation or transition (CSS Animations 2, CSS Transitions 2). */
	cssKeyframes(e: number): Record<string, unknown>[] {
		this.env.flushStyle();
		const s = this.readEffect(e);
		if (s.animation < 0) return [];
		const transition = this.readAnimation(s.animation).kind === AK_CSS_TRANSITION;
		const frames = this.readKeyframes(e);
		const groups = transition
			? transitionGroups(frames)
			: this.animationGroups(e, s.target, frames);
		return groups.map((g) => {
			const out: Record<string, unknown> = {
				offset: g.offset,
				computedOffset: g.offset,
				easing: g.easing,
				composite: g.composite,
			};
			for (const [name, value] of g.props) out[cssToAttribute(name)] = value;
			return out;
		});
	}

	/**
	 * A CSS animation's frames: for each offset, the last declaration of each property wins, and the properties that
	 * share an easing and composite operation share a frame; a property that has no value at 0% or 100% takes the
	 * element's computed value there, in a frame of the animation's own easing (CSS Animations 2 §4.2, Web Animations 1).
	 */
	private animationGroups(e: number, target: number, frames: EngineKeyframe[]): FrameGroup[] {
		const fallback = this.easingText(e, -1) ?? 'ease';
		const winner = new Map<string, number>();
		frames.forEach((f, i) => {
			for (const [name] of f.props)
				if (!name.startsWith('--')) winner.set(`${f.computedOffset}|${name}`, i);
		});
		const groups: FrameGroup[] = [];
		frames.forEach((f, i) => {
			const easing = f.easing ?? fallback;
			let g = groups.find(
				(x) => x.offset === f.computedOffset && x.easing === easing && x.composite === f.composite,
			);
			if (!g) {
				g = {
					offset: f.computedOffset,
					easing,
					composite: f.composite,
					props: new Map(),
					declared: false,
				};
				groups.push(g);
			}
			for (const [name, text] of f.props) {
				if (name.startsWith('--') || text === null) continue;
				g.declared = true;
				if (winner.get(`${f.computedOffset}|${name}`) === i) g.props.set(name, text);
			}
		});
		const kept = groups.filter((g) => g.props.size > 0 || !g.declared);
		const names = new Set(kept.flatMap((g) => [...g.props.keys()]));
		if (names.size === 0) return [];
		for (const offset of [0, 1])
			this.fillImplicit(kept, { offset, target, names, easing: fallback });
		return kept;
	}

	/** Gives the properties with no value at offset their computed value, in a frame of the animation's easing. */
	private fillImplicit(
		groups: FrameGroup[],
		at: { offset: number; target: number; names: Set<string>; easing: string },
	): void {
		const { offset, target, names, easing } = at;
		const values: [string, string][] = [];
		for (const name of names) {
			if (groups.some((g) => g.offset === offset && g.props.has(name))) continue;
			const text = this.baseText(target, name);
			if (text !== null) values.push([name, text]);
		}
		if (values.length === 0) return;
		let g = groups.find((x) => x.offset === offset && x.easing === easing);
		if (!g) {
			g = { offset, easing, composite: 'replace', props: new Map(), declared: false };
			let index = 0;
			groups.forEach((x, i) => {
				if (x.offset <= offset) index = i + 1;
			});
			groups.splice(index, 0, g);
		}
		for (const [name, text] of values) g.props.set(name, text);
	}

	/**
	 * Commits what animation a's effect stack gives its target's properties to the element's style attribute (Web
	 * Animations 1 §6.4.6 "Commit computed styles").
	 */
	commit(a: number, style: CSSStyleProperties): void {
		const n = this.x.animCommit(a);
		if (n <= 0) return;
		const words = Array.from(new Int32Array(this.x.memory.buffer, this.x.region(R_MOUT), n * 3));
		const decoded: { name: string; value: Value }[] = [];
		for (let i = 0; i < n; i++) {
			const name = this.cssName(words[i * 3]!, words[i * 3 + 1]!);
			decoded.push({ name, value: decodeValue(this.engine, words[i * 3 + 2]!) });
		}
		for (const { name, value } of decoded) style.setProperty(name, specifiedText(name, value));
	}

	// ---- The log ----

	/**
	 * Takes what the engine logged and acts on it: promises resolve and reject, events queue. A finish that script
	 * caused outside `finish()` notifies in a microtask (Web Animations 1 §4.5.12), a frame's at once.
	 */
	drain(sync: boolean): void {
		const n = this.x.animLog();
		if (n === 0) return;
		const words = new Int32Array(this.x.memory.buffer, this.x.region(R_MOUT), n * 2);
		const entries: [number, number][] = [];
		for (let i = 0; i < n; i++) entries.push([words[i * 2]!, words[i * 2 + 1]!]);
		for (const [id, kind] of entries) this.handle(id, kind, sync);
	}

	private handle(id: number, kind: number, sync: boolean): void {
		if (kind === AL_CREATED) {
			const s = this.readAnimation(id);
			this.#tracks.set(id, {
				phase: PH_IDLE,
				iteration: Number.NaN,
				active: 0,
				owner: s.owner,
				name: s.name,
				kind: s.kind,
			});
			this.env.wake();
			return;
		}
		if (kind === AL_REMOVED) {
			this.#animations.get(id)?.removed();
			return;
		}
		const a = this.#animations.get(id);
		if (kind === AL_CANCELLED) {
			a?.cancelled();
			this.cssCancel(id, undefined);
			return;
		}
		if (!a) return;
		if (kind === AL_READY) a.readied();
		else if (kind === AL_FINISHED) {
			if (sync) a.finishNotification();
			else queueMicrotask(() => a.finishNotification());
		}
	}

	// ---- Events ----

	queue(target: EventTarget, event: Event, time: number): void {
		this.#events.push({ time, seq: this.#seq++, target, event });
		this.env.wake();
	}

	/** Dispatches the pending animation events in scheduled time order. */
	dispatchEvents(): void {
		const events = this.#events;
		this.#events = [];
		events.sort((a, b) => a.time - b.time || a.seq - b.seq);
		for (const e of events) e.target.dispatchEvent(e.event);
	}

	/** Whether a frame is needed: something runs, or something waits to be sent. */
	needsFrame(): boolean {
		return this.x.animRunning() === 1 || this.#events.length > 0;
	}

	/** What happens after style: the engine's log, and a frame for what style started. */
	afterStyle(): void {
		if (this.#afterStyle) return;
		this.#afterStyle = true;
		queueMicrotask(() => {
			this.#afterStyle = false;
			this.drain(false);
			this.env.wake();
		});
	}

	/** One frame, as HTML's "update animations and send events" has it: the timeline's time first. */
	frame(now: number): void {
		this.time = Math.max(now, this.time);
		this.writeTime(this.time);
		this.env.flushStyle();
		// Replacement again, now that the style a flow-relative property maps through is current.
		this.x.animReplace();
		this.drain(true);
		this.cssEvents();
		this.dispatchEvents();
	}

	// ---- CSS animation and transition events (CSS Animations 2 §4.2, CSS Transitions 2 §6) ----

	private cssEvents(): void {
		for (const [id, track] of this.#tracks) {
			if (this.x.animRead(id) < 0) {
				this.#tracks.delete(id);
				continue;
			}
			if (this.cssStep(id, track)) {
				this.#tracks.delete(id);
				this.x.animHold(id, -1);
			}
		}
	}

	/** The active time of animation a now, in ms (0 when it has none). */
	activeTimeOf(s: AnimState): number {
		if (s.effect < 0) return 0;
		const t = this.computed(s.effect).activeTime;
		return Number.isNaN(t) ? 0 : t;
	}

	/** Queues CSS animation or transition id's events since the last frame; true once none can follow. */
	private cssStep(id: number, track: Track): boolean {
		const s = this.readAnimation(id);
		this.cssPhaseEvents(id, track, s);
		// Without an owning element no events are sent (CSS Animations 2 §4.2, CSS Transitions 2 §6), so the track ends
		// once the last one, an end or a cancel, is queued.
		return (
			s.owner < 0 &&
			s.pending === TASK_NONE &&
			(track.phase === PH_IDLE || track.phase === PH_AFTER)
		);
	}

	private cssPhaseEvents(id: number, track: Track, s: AnimState): void {
		if (s.kind === AK_SCRIPT) return;
		let phase = PH_IDLE;
		let c: EffectComputed | null = null;
		if (s.timeline >= 0 && s.effect >= 0) {
			c = this.computed(s.effect);
			phase = s.pending !== TASK_NONE ? PH_PENDING : c.phase;
		}
		// A pending task is a moment between phases, which a frame settles.
		if (phase === PH_PENDING) return;
		const prev = track.phase;
		const prevIteration = track.iteration;
		track.phase = phase;
		track.iteration = c && phase === PH_ACTIVE ? c.currentIteration : Number.NaN;
		if (c && !Number.isNaN(c.activeTime)) track.active = c.activeTime;
		if (!c) return;
		const e = this.readEffect(s.effect);
		const intervalStart = Math.max(Math.min(-e.delay, c.activeDuration), 0);
		const intervalEnd = Math.max(Math.min(c.endTime - e.delay, c.activeDuration), 0);
		const emit = (type: string, elapsed: number, now = false) =>
			this.cssEvent(id, { track, s, e }, { type, elapsed, now });
		const fromIdle = prev === PH_IDLE || prev === PH_PENDING;
		const transition = s.kind === AK_CSS_TRANSITION;
		const kind = transition ? 'transition' : 'animation';
		if (phase === prev) {
			if (phase === PH_ACTIVE && c.currentIteration !== prevIteration) {
				const duration = Number.isNaN(e.duration) ? 0 : e.duration;
				if (!transition) {
					const boundary = c.currentIteration < prevIteration ? prevIteration : c.currentIteration;
					emit('animationiteration', (boundary - e.iterationStart) * duration);
				}
			}
			return;
		}
		if (transition && fromIdle && phase !== PH_IDLE) emit('transitionrun', intervalStart);
		if (fromIdle || prev === PH_BEFORE) {
			if (phase === PH_ACTIVE) emit(`${kind}start`, intervalStart);
			else if (phase === PH_AFTER) {
				emit(`${kind}start`, intervalStart);
				emit(`${kind}end`, intervalEnd);
			}
		} else if (prev === PH_ACTIVE) {
			if (phase === PH_BEFORE) emit(`${kind}end`, intervalStart);
			else if (phase === PH_AFTER) emit(`${kind}end`, intervalEnd);
		} else if (prev === PH_AFTER) {
			if (phase === PH_ACTIVE) emit(`${kind}start`, intervalEnd);
			else if (phase === PH_BEFORE) {
				emit(`${kind}start`, intervalEnd, true);
				emit(`${kind}end`, intervalStart, true);
			}
		}
		if (phase === PH_IDLE && prev !== PH_IDLE && prev !== PH_AFTER)
			emit(`${kind}cancel`, track.active);
	}

	/** Queues an animation or transition event of CSS animation or transition id. */
	private cssEvent(
		id: number,
		at: { track: Track; s: AnimState; e: EffectState },
		event: { type: string; elapsed: number; now?: boolean },
	): void {
		const { track, s, e } = at;
		const target = this.env.element(track.owner);
		if (!target) return;
		const seconds = event.elapsed / 1000;
		const init = {
			bubbles: true,
			elapsedTime: seconds,
			pseudoElement: '',
			animation: this.animationFor(id),
		};
		const made =
			track.kind === AK_CSS_TRANSITION
				? new TransitionEvent(event.type, {
						...init,
						propertyName: this.engine.propNames[track.name] ?? '',
					})
				: new AnimationEvent(event.type, { ...init, animationName: this.atomText(track.name) });
		const rate = s.playbackRate === 0 || Number.isNaN(s.playbackRate) ? 1 : s.playbackRate;
		const start = Number.isNaN(s.startTime) ? this.time : s.startTime;
		this.queue(target, made, event.now ? this.time : start + (e.delay + event.elapsed) / rate);
	}

	/** A CSS animation or transition was cancelled: its cancel event, with the active time it had (hint, ms). */
	cssCancel(id: number, active: number | undefined): void {
		const track = this.#tracks.get(id);
		if (!track) return;
		const prev = track.phase;
		track.phase = PH_IDLE;
		track.iteration = Number.NaN;
		if (prev === PH_IDLE || prev === PH_AFTER || this.x.animRead(id) < 0) return;
		const s = this.readAnimation(id);
		const e = s.effect >= 0 ? this.readEffect(s.effect) : null;
		if (!e) return;
		const kind = track.kind === AK_CSS_TRANSITION ? 'transition' : 'animation';
		this.cssEvent(id, { track, s, e }, { type: `${kind}cancel`, elapsed: active ?? track.active });
	}

	// ---- Lists ----

	/** The relevant animations of node (or of it and its subtree), in composite order. */
	list(node: number, options: { subtree: boolean; pseudo?: number }): Animation[] {
		const { subtree, pseudo } = options;
		this.env.flushStyle();
		this.drain(false);
		const n = this.x.animList(node, subtree ? 1 : 0);
		const ids = Array.from(new Int32Array(this.x.memory.buffer, this.x.region(R_MOUT), n));
		const infos = ids.map((id) => ({ id, s: this.readAnimation(id) }));
		const out = infos
			.filter(({ s }) => {
				const own = this.pseudoOf(s);
				if (pseudo !== undefined) return own === pseudo;
				return subtree || own < 0;
			})
			.sort((p, q) => this.compose(p.s, q.s));
		return out.map(({ id }) => this.animationFor(id));
	}

	private pseudoOf(s: AnimState): number {
		if (s.effect < 0) return -1;
		return this.readEffect(s.effect).pseudo;
	}

	private compose(a: AnimState, b: AnimState): number {
		const rank = (k: number) => (k === AK_CSS_TRANSITION ? 0 : k === AK_CSS_ANIMATION ? 1 : 2);
		if (rank(a.kind) !== rank(b.kind)) return rank(a.kind) - rank(b.kind);
		if (a.kind !== AK_SCRIPT && a.owner !== b.owner)
			return this.env.before(a.owner, b.owner) ? -1 : 1;
		if (a.kind === AK_CSS_ANIMATION) return a.index - b.index || a.order - b.order;
		if (a.kind === AK_CSS_TRANSITION) {
			const na = this.engine.propNames[a.name] ?? '';
			const nb = this.engine.propNames[b.name] ?? '';
			if (na !== nb) return na < nb ? -1 : 1;
		}
		return a.order - b.order;
	}
}

// ---- Interfaces ----

export class AnimationTimeline {
	constructor() {
		if (new.target === AnimationTimeline) throw new TypeError('Illegal constructor');
	}

	get currentTime(): number | null {
		return null;
	}

	get duration(): number | null {
		return null;
	}
}

interface DocumentTimelineOptions {
	originTime?: number;
}

export class DocumentTimeline extends AnimationTimeline {
	readonly #host: AnimationHost;
	readonly #origin: number;

	constructor(options?: DocumentTimelineOptions) {
		const host = adopting?.host ?? bound().current();
		const dict = isObject(options) ? options : {};
		const origin = dict.originTime === undefined ? 0 : toDouble(dict.originTime, 'originTime');
		super();
		this.#host = host;
		this.#origin = origin;
	}

	override get currentTime(): number | null {
		return this.#host.time - this.#origin;
	}

	/** @internal */
	_host(): AnimationHost {
		return this.#host;
	}
}

type EventHandler = ((this: unknown, event: Event) => unknown) | null;

export class AnimationPlaybackEvent extends Event {
	readonly #currentTime: number | null;
	readonly #timelineTime: number | null;

	constructor(type: string, init: Record<string, unknown> = {}) {
		super(type, init as EventInit);
		const dict = isObject(init) ? init : {};
		const read = (key: string) => {
			const v = dict[key];
			return v === undefined || v === null ? null : toDouble(v, key);
		};
		this.#currentTime = read('currentTime');
		this.#timelineTime = read('timelineTime');
	}

	get currentTime(): number | null {
		return this.#currentTime;
	}

	get timelineTime(): number | null {
		return this.#timelineTime;
	}
}

/** The members the CSS animation and transition event interfaces share (their init dictionaries). */
function readCssEventInit(
	init: unknown,
	key: 'animationName' | 'propertyName',
): { name: string; elapsed: number; pseudo: string; animation: Animation | null } {
	const dict = isObject(init) ? init : {};
	const animation = dict.animation;
	if (animation !== undefined && animation !== null && !(animation instanceof Animation))
		throw new TypeError('animation must be an Animation or null');
	return {
		name: dict[key] === undefined ? '' : String(dict[key]),
		elapsed: dict.elapsedTime === undefined ? 0 : toDouble(dict.elapsedTime, 'elapsedTime'),
		pseudo: dict.pseudoElement === undefined ? '' : String(dict.pseudoElement),
		animation: animation === undefined ? null : animation,
	};
}

export class AnimationEvent extends Event {
	readonly #init: ReturnType<typeof readCssEventInit>;

	constructor(type: string, init: Record<string, unknown> = {}) {
		if (arguments.length === 0) throw new TypeError('AnimationEvent requires a type');
		super(type, init as EventInit);
		this.#init = readCssEventInit(init, 'animationName');
	}

	get animationName(): string {
		return this.#init.name;
	}

	get elapsedTime(): number {
		return this.#init.elapsed;
	}

	get pseudoElement(): string {
		return this.#init.pseudo;
	}

	get animation(): Animation | null {
		return this.#init.animation;
	}
}

export class TransitionEvent extends Event {
	readonly #init: ReturnType<typeof readCssEventInit>;

	constructor(type: string, init: Record<string, unknown> = {}) {
		if (arguments.length === 0) throw new TypeError('TransitionEvent requires a type');
		super(type, init as EventInit);
		this.#init = readCssEventInit(init, 'propertyName');
	}

	get propertyName(): string {
		return this.#init.name;
	}

	get elapsedTime(): number {
		return this.#init.elapsed;
	}

	get pseudoElement(): string {
		return this.#init.pseudo;
	}

	get animation(): Animation | null {
		return this.#init.animation;
	}
}

// ---- AnimationEffect and KeyframeEffect ----

export class AnimationEffect {
	/** @internal */
	_host!: AnimationHost;
	/** @internal */
	_id = -1;

	constructor() {
		if (new.target === AnimationEffect) throw new TypeError('Illegal constructor');
	}

	getTiming(): Timing {
		return this._timing();
	}

	/** @internal The timing as set, with the effect's own easing text. */
	_timing(): Timing {
		throw new TypeError('Illegal invocation');
	}

	getComputedTiming(): Record<string, unknown> {
		throw new TypeError('Illegal invocation');
	}

	updateTiming(_timing?: unknown): void {
		throw new TypeError('Illegal invocation');
	}
}

export class KeyframeEffect extends AnimationEffect {
	#target: EventTarget | null = null;
	#pseudo: string | null = null;
	#frames: ProcessedKeyframe[] = [];
	#easing = 'linear';
	/** Whether the engine made this effect (a CSS animation's or transition's), and script hasn't replaced its keyframes. */
	#adopted = false;
	/** @internal */
	_animation: Animation | null = null;

	constructor(target?: unknown, keyframes?: unknown, options?: unknown) {
		const adopted = adopting;
		super();
		if (adopted && adopting === adopted && target === undefined && arguments.length === 0) {
			this._host = adopted.host;
			this._id = adopted.id;
			this.#adopted = true;
			return;
		}
		if (target instanceof KeyframeEffect) {
			this.#copy(target);
			return;
		}
		if (arguments.length < 2) throw new TypeError('KeyframeEffect requires a target and keyframes');
		this.#construct(target, keyframes, options);
	}

	#construct(target: unknown, keyframes: unknown, options: unknown): void {
		if (target !== null && !isObject(target))
			throw new TypeError('target must be an Element or null');
		const host = (target === null ? null : bound().hostOf(target)) ?? bound().current();
		if (target !== null && bound().hostOf(target) === null)
			throw new TypeError('target must be an Element or null');
		this._host = host;
		const dict = isObject(options) ? options : null;
		const timing = dict
			? readTiming(dict, (t) => this.#checkEasing(t))
			: options === undefined || options === null
				? {}
				: numberTiming(options);
		let pseudo: string | null = null;
		let composite: Composite = 'replace';
		let iterationComposite: Composite = 'replace';
		if (dict) {
			const c = dict.composite;
			if (c !== undefined) composite = toEnum(c, COMPOSITES, 'composite operation');
			const ic = dict.iterationComposite;
			if (ic !== undefined)
				iterationComposite = toEnum(ic, ['replace', 'accumulate'], 'iteration composite');
			const p = dict.pseudoElement;
			if (p !== undefined && p !== null) pseudo = this.#normalizePseudo(host, String(p));
		}
		const frames = processKeyframes(host.engine, keyframes);
		this._id = host.x.animEffectNew();
		host.registerEffect(this, this._id);
		this.#target = target as EventTarget | null;
		this.#pseudo = pseudo;
		this.#writeTarget();
		this.#applyTiming(timing);
		host.x.animEffectComposite(
			this._id,
			COMPOSITES.indexOf(composite),
			iterationComposite === 'accumulate' ? 2 : 0,
		);
		this.#setFrames(frames);
	}

	#copy(source: KeyframeEffect): void {
		const host = source._host;
		this._host = host;
		this._id = host.x.animEffectNew();
		host.registerEffect(this, this._id);
		this.#target = source.#target;
		this.#pseudo = source.#pseudo;
		this.#writeTarget();
		this.#easing = source.#easing;
		this.#applyTiming({}, source._timing());
		const s = host.readEffect(source._id);
		host.x.animEffectComposite(this._id, s.composite, s.iterationComposite);
		this.#setFrames(
			source.#frames.map((f) => ({ ...f, props: f.props.map((p) => [...p] as [string, string]) })),
		);
	}

	#checkEasing(text: string): string {
		const out = canonicalEasing(text);
		if (out === null || !this._host.validEasing(out))
			throw new TypeError(`'${text}' is not a valid easing`);
		return out;
	}

	#normalizePseudo(host: AnimationHost, text: string): string {
		const m = /^(::?)([a-z-]+)$/i.exec(text);
		const name = m ? `::${m[2]!.toLowerCase()}` : text;
		if (host.env.pseudoId(text) === undefined)
			throw new DOMException(`'${text}' is not a valid pseudo-element`, 'SyntaxError');
		return name;
	}

	#writeTarget(): void {
		const host = this._host;
		let node = -1;
		let pe = -1;
		if (this.#target) {
			node = host.env.nodeOf(this.#target);
			if (this.#pseudo !== null) pe = host.env.pseudoId(this.#pseudo) ?? -1;
		}
		host.x.animEffectTarget(this._id, node, pe);
	}

	/** Applies timing input over the current timing (a full replacement when `base` is given). */
	#applyTiming(input: TimingInput, base?: Timing): void {
		const t: Timing = { ...(base ?? this._timing()), ...input };
		if (input.easing !== undefined) this.#easing = input.easing;
		t.easing = this.#easing;
		const status = this._host.writeTiming(this._id, t);
		if (status < 0) throw new TypeError('Invalid timing');
		this._host.env.wake();
	}

	#setFrames(frames: ProcessedKeyframe[]): void {
		this._host.writeKeyframes(this._id, frames);
		this.#frames = frames;
		this.#adopted = false;
		this._host.env.wake();
	}

	override _timing(): Timing {
		const s = this._host.readEffect(this._id);
		return {
			delay: s.delay,
			endDelay: s.endDelay,
			fill: FILLS[s.fill] ?? 'auto',
			iterationStart: s.iterationStart,
			iterations: s.iterations,
			duration: Number.isNaN(s.duration) ? 'auto' : s.duration,
			direction: DIRECTIONS[s.direction] ?? 'normal',
			easing: this.#easing,
		};
	}

	override getTiming(): Timing {
		return this._timing();
	}

	override getComputedTiming(): Record<string, unknown> {
		const t = this._timing();
		const c = this._host.computed(this._id);
		return {
			startTime: 0,
			delay: t.delay,
			endDelay: t.endDelay,
			fill: t.fill === 'auto' ? 'none' : t.fill,
			iterationStart: t.iterationStart,
			iterations: t.iterations,
			duration: t.duration === 'auto' ? 0 : t.duration,
			direction: t.direction,
			easing: t.easing,
			endTime: c.endTime,
			activeDuration: c.activeDuration,
			localTime: nanToNull(c.localTime),
			progress: nanToNull(c.progress),
			currentIteration: nanToNull(c.currentIteration),
		};
	}

	override updateTiming(timing?: unknown): void {
		const input = isObject(timing) ? readTiming(timing, (t) => this.#checkEasing(t)) : {};
		const next: Timing = { ...this._timing(), ...input };
		this.#validate(next);
		this.#applyTiming(input);
		const owner = this._animation;
		if (owner) owner.timingChanged(input);
	}

	#validate(t: Timing): void {
		if (t.iterationStart < 0) throw new TypeError('iterationStart must not be negative');
	}

	get target(): EventTarget | null {
		return this.#target;
	}

	set target(value: unknown) {
		if (value !== null && !(isObject(value) && this._host.env.nodeOf(value) >= 0))
			throw new TypeError('target must be an Element or null');
		this.#target = value as EventTarget | null;
		this.#writeTarget();
		this._host.env.wake();
	}

	get pseudoElement(): string | null {
		return this.#pseudo;
	}

	set pseudoElement(value: unknown) {
		this.#pseudo = value === null ? null : this.#normalizePseudo(this._host, String(value));
		this.#writeTarget();
		this._host.env.wake();
	}

	get composite(): Composite {
		return COMPOSITES[this._host.readEffect(this._id).composite] ?? 'replace';
	}

	set composite(value: unknown) {
		const c = toEnum(value, COMPOSITES, 'composite operation');
		const s = this._host.readEffect(this._id);
		this._host.x.animEffectComposite(this._id, COMPOSITES.indexOf(c), s.iterationComposite);
		this._host.env.wake();
	}

	get iterationComposite(): 'replace' | 'accumulate' {
		return this._host.readEffect(this._id).iterationComposite === 2 ? 'accumulate' : 'replace';
	}

	set iterationComposite(value: unknown) {
		const c = toEnum(value, ['replace', 'accumulate'] as const, 'iteration composite');
		const s = this._host.readEffect(this._id);
		this._host.x.animEffectComposite(this._id, s.composite, c === 'accumulate' ? 2 : 0);
		this._host.env.wake();
	}

	getKeyframes(): Record<string, unknown>[] {
		if (this.#adopted) return this._host.cssKeyframes(this._id);
		return this.#frames.map((f, i) => {
			const out: Record<string, unknown> = {
				offset: f.offset,
				computedOffset: this.#computedOffset(i, f),
				easing: f.easing,
				composite: f.composite,
			};
			for (const [name, value] of f.props) out[cssToAttribute(name)] = value;
			return out;
		});
	}

	#computedOffset(i: number, f: ProcessedKeyframe): number {
		if (f.offset !== null) return f.offset;
		return this._host.computedOffset(this._id, i);
	}

	setKeyframes(keyframes: unknown): void {
		this.#setFrames(processKeyframes(this._host.engine, keyframes));
	}
}

function cssToAttribute(name: string): string {
	if (name.startsWith('--')) return name;
	if (name === 'float') return 'cssFloat';
	if (name === 'offset') return 'cssOffset';
	return camelOf(name);
}

// ---- Animation ----

interface TimelineLike {
	_host(): AnimationHost;
}

function isTimeline(v: unknown): v is DocumentTimeline {
	return v instanceof DocumentTimeline;
}

export class Animation extends EventTarget {
	#host!: AnimationHost;
	#id = -1;
	#name = '';
	#effect: KeyframeEffect | null = null;
	#timeline: DocumentTimeline | null = null;
	#ready: Deferred = deferred(this);
	#finished: Deferred = deferred();
	#handlers = new Map<string, { fn: EventHandler; wrapper: (e: Event) => void }>();

	constructor(effect?: unknown, timeline?: unknown) {
		super();
		const adopted = adopting;
		if (adopted && effect === undefined && timeline === undefined) {
			this.#host = adopted.host;
			this.#id = adopted.id;
			this.#timeline = adopted.host.timeline;
			return;
		}
		if (effect !== undefined && effect !== null && !(effect instanceof AnimationEffect))
			throw new TypeError('effect must be an AnimationEffect or null');
		if (timeline !== undefined && timeline !== null && !isTimeline(timeline))
			throw new TypeError('timeline must be an AnimationTimeline or null');
		let host: AnimationHost;
		if (isTimeline(timeline)) host = (timeline as unknown as TimelineLike)._host();
		else host = (effect as KeyframeEffect | null | undefined)?._host ?? bound().current();
		this.#host = host;
		const fx = effect instanceof KeyframeEffect ? effect : null;
		const tl = timeline === undefined ? host.timeline : (timeline as DocumentTimeline | null);
		const owner = fx?._animation;
		this.#id = host.x.animNew(fx ? fx._id : -1, tl ? 0 : -1);
		host.register(this, this.#id);
		this.#timeline = tl;
		if (fx) {
			if (owner) owner.#detach(fx);
			this.#attach(fx);
		}
		host.env.wake();
	}

	/** @internal */
	_id(): number {
		return this.#id;
	}

	#attach(fx: KeyframeEffect): void {
		this.#effect = fx;
		fx._animation = this;
	}

	#detach(fx: KeyframeEffect): void {
		if (this.#effect === fx) this.#effect = null;
		if (fx._animation === this) fx._animation = null;
	}

	// ---- Reading ----

	#state() {
		const host = this.#host;
		const s = host.readAnimation(this.#id);
		if (s.kind === AK_SCRIPT) return s;
		// A CSS animation or transition is what style makes it: pending style changes apply before it is read.
		host.env.flushStyle();
		host.afterStyle();
		return host.readAnimation(this.#id);
	}

	get id(): string {
		return this.#name;
	}

	set id(value: unknown) {
		this.#name = String(value);
	}

	get effect(): KeyframeEffect | null {
		const s = this.#state();
		if (s.kind !== AK_SCRIPT) {
			const fx = s.effect < 0 ? null : this.#host.effectFor(s.effect);
			if (fx && fx._animation === null) fx._animation = this;
			return fx;
		}
		return this.#effect;
	}

	set effect(value: unknown) {
		if (value !== null && !(value instanceof AnimationEffect))
			throw new TypeError('effect must be an AnimationEffect or null');
		const next = value as KeyframeEffect | null;
		const current = this.effect;
		if (next === current) return;
		if (next?._animation && next._animation !== this) {
			const previous = next._animation;
			previous.#detach(next);
			this.#host.x.animSetEffect(previous.#id, -1);
		}
		if (current) this.#detach(current);
		this.#host.x.animSetEffect(this.#id, next ? next._id : -1);
		if (next) this.#attach(next);
		this.#sync();
	}

	get timeline(): DocumentTimeline | null {
		return this.#timeline;
	}

	set timeline(value: unknown) {
		if (value !== null && !isTimeline(value))
			throw new TypeError('timeline must be an AnimationTimeline or null');
		if (value === this.#timeline) return;
		this.#timeline = value;
		this.#host.x.animSetTimeline(this.#id, value ? 0 : -1);
		this.#sync();
	}

	get startTime(): number | null {
		return nanToNull(this.#state().startTime);
	}

	set startTime(value: unknown) {
		const n = value === null ? Number.NaN : toDouble(value, 'startTime');
		this.#host.withF64((a) => this.#host.x.animSetStartTime(a), this.#id, n);
		this.#sync();
	}

	get currentTime(): number | null {
		return nanToNull(this.#state().currentTime);
	}

	set currentTime(value: unknown) {
		const n = value === null ? Number.NaN : toDouble(value, 'currentTime');
		const status = this.#host.withF64((a) => this.#host.x.animSetCurrentTime(a), this.#id, n);
		AnimationHost.throwFor(
			status,
			'currentTime must not be null on an animation with a current time',
		);
		this.#sync();
	}

	get playbackRate(): number {
		return this.#state().playbackRate;
	}

	set playbackRate(value: unknown) {
		const n = toDouble(value, 'playbackRate');
		this.#host.withF64((a) => this.#host.x.animSetRate(a), this.#id, n);
		this.#sync();
	}

	get playState(): (typeof PLAY_STATES)[number] {
		return PLAY_STATES[this.#state().playState] ?? 'idle';
	}

	get replaceState(): (typeof REPLACE_STATES)[number] {
		return REPLACE_STATES[this.#state().replaceState] ?? 'active';
	}

	get pending(): boolean {
		return this.#state().pending !== TASK_NONE;
	}

	get ready(): Promise<this> {
		return this.#ready.promise as Promise<this>;
	}

	get finished(): Promise<this> {
		this.#refreshFinished();
		return this.#finished.promise as Promise<this>;
	}

	get overallProgress(): number | null {
		const s = this.#state();
		if (Number.isNaN(s.currentTime) || s.effect < 0) return null;
		const end = this.#host.computed(s.effect).endTime;
		if (end === 0) return s.currentTime < 0 ? 0 : 1;
		if (end === Infinity) return 0;
		return Math.min(Math.max(s.currentTime / end, 0), 1);
	}

	// ---- Handlers ----

	#handler(type: string): EventHandler {
		return this.#handlers.get(type)?.fn ?? null;
	}

	#setHandler(type: string, value: unknown): void {
		const fn = typeof value === 'function' ? (value as EventHandler) : null;
		const entry = this.#handlers.get(type);
		if (fn === null) {
			if (entry) {
				this.removeEventListener(type, entry.wrapper);
				this.#handlers.delete(type);
			}
			return;
		}
		if (entry) {
			entry.fn = fn;
			return;
		}
		const created = {
			fn,
			wrapper: (e: Event) => {
				const f = this.#handlers.get(type)?.fn;
				f?.call(this, e);
			},
		};
		this.#handlers.set(type, created);
		this.addEventListener(type, created.wrapper);
	}

	get onfinish(): EventHandler {
		return this.#handler('finish');
	}

	set onfinish(value: unknown) {
		this.#setHandler('finish', value);
	}

	get oncancel(): EventHandler {
		return this.#handler('cancel');
	}

	set oncancel(value: unknown) {
		this.#setHandler('cancel', value);
	}

	get onremove(): EventHandler {
		return this.#handler('remove');
	}

	set onremove(value: unknown) {
		this.#setHandler('remove', value);
	}

	// ---- Procedures ----

	/** What every script call that may have changed state does after: the log, the ready promise, a frame. */
	#sync(sync = false): void {
		const host = this.#host;
		host.drain(sync);
		const s = host.readAnimation(this.#id);
		if (s.pending !== TASK_NONE && this.#ready.settled) this.#ready = deferred();
		this.#refreshFinished();
		host.env.wake();
	}

	#refreshFinished(): void {
		if (!this.#finished.settled) return;
		if (this.#state().playState !== PS_FINISHED) this.#finished = deferred();
	}

	play(): void {
		const s = this.#host.x.animPlay(this.#id, 1);
		AnimationHost.throwFor(s, 'Cannot play a reversed animation with an infinite effect');
		this.#overrideCss(OV_PLAY_STATE);
		this.#sync();
	}

	pause(): void {
		const s = this.#host.x.animPause(this.#id);
		AnimationHost.throwFor(
			s,
			'Cannot pause an animation with an infinite effect that plays backwards',
		);
		this.#overrideCss(OV_PLAY_STATE);
		this.#sync();
	}

	finish(): void {
		const s = this.#host.x.animFinish(this.#id);
		AnimationHost.throwFor(
			s,
			'Cannot finish an animation with a zero playback rate or an infinite effect',
		);
		this.#sync(true);
	}

	cancel(): void {
		const before = this.#state();
		const active = before.kind === AK_SCRIPT ? 0 : this.#host.activeTimeOf(before);
		this.#host.x.animCancel(this.#id);
		// Canceled from script, a CSS animation stays idle whatever animation-play-state does after.
		this.#overrideCss(OV_PLAY_STATE);
		if (before.playState !== PS_IDLE) this.cancelled();
		if (before.kind !== AK_SCRIPT) this.#host.cssCancel(this.#id, active);
		this.#host.drain(false);
		this.#host.env.wake();
	}

	reverse(): void {
		const s = this.#host.x.animReverse(this.#id);
		AnimationHost.throwFor(
			s,
			'Cannot reverse an animation without a timeline or with an infinite effect',
		);
		this.#overrideCss(OV_PLAY_STATE);
		this.#sync();
	}

	updatePlaybackRate(rate: unknown): void {
		const n = toDouble(rate, 'playbackRate');
		const status = this.#host.withF64((a) => this.#host.x.animUpdateRate(a), this.#id, n);
		AnimationHost.throwFor(status, 'Cannot update the playback rate');
		this.#sync();
	}

	persist(): void {
		this.#host.x.animPersist(this.#id);
	}

	/** Web Animations 1 §6.4.6: writes the values the effect stack gives the target, up to this animation, to its style. */
	commitStyles(): void {
		const host = this.#host;
		const effect = this.effect;
		if (!effect) return;
		const target = effect.target;
		const node = target === null ? -1 : host.env.nodeOf(target);
		const style = node < 0 || effect.pseudoElement !== null ? null : host.env.styleOf(node);
		if (!style)
			throw new DOMException(
				'The target of the animation cannot have a style attribute',
				'NoModificationAllowedError',
			);
		host.env.flushStyle();
		if (!host.env.rendered(node))
			throw stateError('The target of the animation is not being rendered');
		host.commit(this.#id, style);
	}

	/** Marks what script set on a CSS animation, before style can read it again. */
	#overrideCss(bits: number): void {
		if (this.#host.readAnimation(this.#id).kind !== AK_SCRIPT)
			this.#host.x.animOverride(this.#id, bits);
	}

	// ---- What the host calls ----

	/** @internal A timing change on the effect of a CSS animation: the members that map to animation-* stop following CSS. */
	timingChanged(input: TimingInput): void {
		let bits = 0;
		if (input.delay !== undefined) bits |= OV_DELAY;
		if (input.duration !== undefined) bits |= OV_DURATION;
		if (input.iterations !== undefined) bits |= OV_ITERATIONS;
		if (input.fill !== undefined) bits |= OV_FILL;
		if (input.direction !== undefined) bits |= OV_DIRECTION;
		if (bits !== 0) this.#overrideCss(bits);
		this.#sync();
	}

	/** @internal A pending task committed. */
	readied(): void {
		this.#ready.resolve(this);
	}

	/** @internal The finish notification steps (Web Animations 1 §4.5.15). */
	finishNotification(): void {
		const s = this.#host.readAnimation(this.#id);
		if (s.playState !== PS_FINISHED) return;
		this.#finished.resolve(this);
		const host = this.#host;
		const event = new AnimationPlaybackEvent('finish', {
			currentTime: nanToNull(s.currentTime),
			timelineTime: host.time,
		});
		host.queue(this, event, host.time);
	}

	/** @internal The cancel steps (Web Animations 1 §4.5.14), after the engine cancelled. */
	cancelled(): void {
		const host = this.#host;
		if (!this.#ready.settled) {
			this.#ready.reject(abortError());
		}
		this.#ready = deferred(this);
		if (!this.#finished.settled) this.#finished.reject(abortError());
		this.#finished = deferred();
		const event = new AnimationPlaybackEvent('cancel', {
			currentTime: null,
			timelineTime: host.time,
		});
		host.queue(this, event, host.time);
	}

	/** @internal Replace-state removal. */
	removed(): void {
		const host = this.#host;
		const event = new AnimationPlaybackEvent('remove', {
			currentTime: this.currentTime,
			timelineTime: host.time,
		});
		host.queue(this, event, host.time);
	}

	/** @internal */
	_host(): AnimationHost {
		return this.#host;
	}

	/** @internal */
	_state(): AnimState {
		return this.#state();
	}
}

export class CSSAnimation extends Animation {
	constructor() {
		if (!adopting) throw new TypeError('Illegal constructor');
		super();
	}

	get animationName(): string {
		const s = this._state();
		return this._host().atomText(s.name);
	}
}

export class CSSTransition extends Animation {
	constructor() {
		if (!adopting) throw new TypeError('Illegal constructor');
		super();
	}

	get transitionProperty(): string {
		const s = this._state();
		return this._host().engine.propNames[s.name] ?? '';
	}
}

// ---- Element and Document ----

export interface AnimationOptions {
	subtree?: boolean;
}

/** Element.animate() (Web Animations 1 §6.5.1). */
export function animateElement(target: object, keyframes: unknown, options: unknown): Animation {
	const dict = isObject(options) ? options : null;
	const effect = new KeyframeEffect(target, keyframes, options === undefined ? {} : options);
	const timeline = dict?.timeline;
	if (timeline !== undefined && timeline !== null && !isTimeline(timeline))
		throw new TypeError('timeline must be an AnimationTimeline or null');
	const animation = new Animation(
		effect,
		timeline === undefined ? effect._host.timeline : timeline,
	);
	const id = dict?.id;
	if (id !== undefined) animation.id = id;
	animation.play();
	return animation;
}

/** Element.getAnimations() and its subtree and pseudo-element forms. */
export function elementAnimations(target: object, options?: unknown): Animation[] {
	const host = bound().hostOf(target);
	if (!host) return [];
	const dict = isObject(options) ? options : {};
	const subtree = Boolean(dict.subtree);
	let pseudo: number | undefined;
	const text = dict.pseudoElement;
	if (text !== undefined && text !== null) {
		pseudo = host.env.pseudoId(String(text));
		if (pseudo === undefined)
			throw new DOMException(`'${String(text)}' is not a valid pseudo-element`, 'SyntaxError');
	}
	return host.list(host.env.nodeOf(target), { subtree, pseudo });
}

/** Document.getAnimations(). */
export function documentAnimations(host: AnimationHost): Animation[] {
	return host.list(0, { subtree: true });
}

export {
	AK_CSS_ANIMATION,
	AK_CSS_TRANSITION,
	PH_ACTIVE,
	PH_AFTER,
	PH_BEFORE,
	PH_IDLE,
	RS_ACTIVE,
	RS_REMOVED,
};
export { PS_PAUSED, PS_RUNNING, OV_PLAY_STATE };

for (const [cls, name] of [
	[Animation, 'Animation'],
	[AnimationEffect, 'AnimationEffect'],
	[AnimationEvent, 'AnimationEvent'],
	[AnimationPlaybackEvent, 'AnimationPlaybackEvent'],
	[AnimationTimeline, 'AnimationTimeline'],
	[CSSAnimation, 'CSSAnimation'],
	[CSSTransition, 'CSSTransition'],
	[DocumentTimeline, 'DocumentTimeline'],
	[KeyframeEffect, 'KeyframeEffect'],
	[TransitionEvent, 'TransitionEvent'],
] as const) {
	Object.defineProperty(cls.prototype, Symbol.toStringTag, { value: name, configurable: true });
}
