// Web Animations over the engine's animation model (engine/anim-abi.zena): docs/host-api.md, "Web Animations". The
// engine owns timing, playback and sampling. The DOM's objects, promises and events are the host's.
import type { Properties } from './computed.ts';
import type { Exports } from './engine.ts';
import { AnimationError, InputSizeError, ResourceError } from './errors.ts';
import type { Declaration } from './style-attribute.ts';
import { PSEUDO_ELEMENTS, pseudoId, subjectOf, type PseudoElement } from './pseudo.ts';
import { NodeType, StoreError, type Tree } from './tree-source.ts';
import { decodeValue, serializeIdent, serializeValue } from './values.ts';

// In the order of engine/anim-timing.zena's FILL_* and DIR_*, and engine/anim-store.zena's KC_*, PS_*, RS_*, AK_* and
// AL_* (which starts at 2).
const FILLS = ['none', 'forwards', 'backwards', 'both', 'auto'] as const;
const DIRECTIONS = ['normal', 'reverse', 'alternate', 'alternate-reverse'] as const;
const COMPOSITES = ['replace', 'add', 'accumulate', 'auto'] as const;
const PLAY_STATES = ['idle', 'running', 'paused', 'finished'] as const;
const REPLACE_STATES = ['active', 'removed', 'persisted'] as const;
const KINDS = ['script', 'css-animation', 'css-transition'] as const;
const CHANGES = ['cancel', 'ready', 'finish', 'remove'] as const;

/** How an effect's values combine with the ones below them. */
export type CompositeOperation = 'replace' | 'add' | 'accumulate';

/** An effect's timing, as the DOM's `EffectTiming` and `KeyframeEffectOptions`. Times are in ms. */
export interface AnimationTiming {
	/** Defaults to 0. */
	readonly delay: number;
	/** Defaults to 0. */
	readonly endDelay: number;
	/** Defaults to `auto`, which is `none`. */
	readonly fill: (typeof FILLS)[number];
	/** Defaults to 0. */
	readonly iterationStart: number;
	/** `Infinity` repeats forever. Defaults to 1. */
	readonly iterations: number;
	/** One iteration's. Defaults to `auto`, which is 0. */
	readonly duration: number | 'auto';
	/** Defaults to `normal`. */
	readonly direction: (typeof DIRECTIONS)[number];
	/** An `<easing-function>` over each whole iteration. Defaults to `linear`. */
	readonly easing: string;
	/** Defaults to `replace`. */
	readonly composite: CompositeOperation;
	/** Defaults to `replace`. */
	readonly iterationComposite: 'replace' | 'accumulate';
}

/** What `setTiming` takes. */
export type AnimationTimingOptions = Partial<AnimationTiming>;

export interface AnimationKeyframe {
	/** From 0 to 1, in ascending order. Keyframes without one are spaced evenly between their neighbors. */
	readonly offset?: number | null;
	/** An `<easing-function>` up to the next keyframe. Defaults to `linear`. */
	readonly easing?: string;
	/** Defaults to `auto`, the effect's. */
	readonly composite?: CompositeOperation | 'auto';
	/**
	 * CSS text by property name. Invalid, `!important` and unanimatable ones are dropped. Their order means nothing: a
	 * longhand beats a shorthand that also sets it, and a smaller shorthand a larger one.
	 */
	readonly properties: Readonly<Record<string, string>>;
}

/** A keyframe as `keyframes` gives it, like the DOM's `ComputedKeyframe`. */
export interface AnimationComputedKeyframe extends Required<AnimationKeyframe> {
	readonly offset: number | null;
	readonly computedOffset: number;
}

/** What `createEffect` takes: the keyframes, the timing and the pseudo-element. */
export interface AnimationEffectOptions extends AnimationTimingOptions {
	/** Animates this pseudo-element of the element, while there is one. Null, the default, is the element itself. */
	readonly pseudoElement?: PseudoElement | null;
	readonly keyframes: readonly AnimationKeyframe[];
}

/** What `create` takes. */
export interface AnimationOptions {
	/** Null for no timeline, without which an animation has no current time of its own. Defaults to `document`. */
	readonly timeline?: 'document' | null;
}

/** An effect at its animation's current time. Times are in ms, and null while unresolved. */
export interface AnimationEffectState {
	/** The element it animates; null for none, or once that is released. */
	readonly element: number | null;
	/** The pseudo-element of it that it animates instead; null for none. */
	readonly pseudoElement: PseudoElement | null;
	/** The timing as set. */
	readonly timing: AnimationTiming;
	/** The rest of the DOM's `ComputedEffectTiming`. */
	readonly activeDuration: number;
	readonly endTime: number;
	readonly localTime: number | null;
	readonly progress: number | null;
	readonly currentIteration: number | null;
}

/** An animation at the current time. Times are in ms, and null while unresolved. */
export interface AnimationState {
	/** `script` for one that `create` made. */
	readonly kind: (typeof KINDS)[number];
	/** The name of a CSS animation's `@keyframes`, or the longhand a transition is of; null for `script`. */
	readonly name: string | null;
	readonly timeline: 'document' | null;
	readonly playState: (typeof PLAY_STATES)[number];
	/** Whether a play or pause waits for the next `setTime`. */
	readonly pending: boolean;
	readonly replaceState: (typeof REPLACE_STATES)[number];
	readonly currentTime: number | null;
	readonly startTime: number | null;
	readonly playbackRate: number;
}

/** Something that settles a promise or fires an event of the DOM's `Animation`. */
export interface AnimationChange {
	readonly animation: number;
	/** `ready`: a pending play or pause took effect. `remove`: a later animation replaced it. */
	readonly type: (typeof CHANGES)[number];
	/**
	 * The document time it was scheduled for, in ms; null before the first `setTime`. A `finish` has the time the
	 * animation reached its end, which can be before the frame that reports it. The DOM sorts its events by it.
	 */
	readonly time: number | null;
}

// engine/region.zena's and engine/anim-store.zena's statuses.
const ST_MEMORY = 1;
const ST_INPUT = 2;
const ST_STATE = 7;

// engine/anim-store.zena's OV_*: what CSS stops changing on a CSS animation once script has set it.
const OVERRIDES: Partial<Record<keyof AnimationTimingOptions, number>> = {
	delay: 8,
	duration: 16,
	iterations: 32,
	fill: 64,
	direction: 128,
};

/** A property's name on the DOM's `CSSStyleDeclaration`. */
const domName = (property: string) =>
	property === 'float' ? 'cssFloat' : property.replace(/-(.)/g, (_, c: string) => c.toUpperCase());

const DEFAULT_TIMING: AnimationTiming = {
	delay: 0,
	endDelay: 0,
	fill: 'auto',
	iterationStart: 0,
	iterations: 1,
	duration: 'auto',
	direction: 'normal',
	easing: 'linear',
	composite: 'replace',
	iterationComposite: 'replace',
};

/** An element and its pseudo-elements in the order their CSS animations have (Web Animations' composite order). */
const PSEUDO_ORDER: readonly (PseudoElement | null)[] = [
	null,
	'::before',
	'::checkmark',
	'::picker-icon',
	'::after',
];

const nullable = (n: number) => (Number.isNaN(n) ? null : n);

/** An easing for the engine, which takes no text as none given, so an empty one is sent as a space: as invalid. */
const easingText = (easing: string | undefined) => (easing === undefined ? '' : easing || ' ');

/** An easing as browsers write it: a steps() in its shortest form (CSS Easing 1, "Serialization"). */
function easingName(text = 'linear'): string {
	if (text === 'step-end') return 'steps(1)';
	if (text === 'step-start') return 'steps(1, start)';
	return text.replace(/^(steps\(.*), (?:jump-)?end\)$/, '$1)');
}

/** The index of value in names. */
function index(names: readonly string[], { value, what }: { value: string; what: string }): number {
	const i = names.indexOf(value);
	if (i < 0) throw new AnimationError('value', `${JSON.stringify(value)} is not a valid ${what}`);
	return i;
}

/** n, unless it isn't finite. */
function finite(n: number, what: string): number {
	if (!Number.isFinite(n)) throw new AnimationError('value', `${n} is not a valid ${what}`);
	return n;
}

/** A keyframe being put together from a CSS animation's. */
interface KeyframeGroup {
	readonly offset: number;
	readonly easing: string;
	readonly composite: CompositeOperation | 'auto';
	readonly properties: Map<string, string>;
	/** Whether a later keyframe has one of its values instead. */
	overridden: boolean;
}

/**
 * The animations of a StyleDocument as Web Animations sees them: the ones a script creates, and CSS's. Animations and
 * their effects are numbers, each valid until it is released.
 */
export class Animations {
	readonly #x: Exports;
	readonly #props: Properties;
	readonly #tree: Tree;

	constructor(x: Exports, { props, tree }: { props: Properties; tree: Tree }) {
		this.#x = x;
		this.#props = props;
		this.#tree = tree;
	}

	/** A new effect on element, or on nothing yet for null, as `new KeyframeEffect`. */
	createEffect(
		element: number | null,
		{ keyframes, pseudoElement = null, ...timing }: AnimationEffectOptions = { keyframes: [] },
	): number {
		const target = this.#element(element);
		const pseudo = this.#pseudo(pseudoElement);
		const effect = this.#effect(keyframes);
		try {
			this.#setTiming(effect, { base: DEFAULT_TIMING, changes: timing });
			this.#done(this.#x.animEffectPseudo(effect, pseudo));
			this.#done(this.#x.animEffectTarget(effect, target));
			return effect;
		} catch (error) {
			this.#x.animEffectRelease(effect);
			throw error;
		}
	}

	/** Lets go of an effect: its number can't be used again. It stays while its animation does. */
	releaseEffect(effect: number): void {
		this.#done(this.#x.animEffectRelease(effect));
	}

	/** Animates element instead, or nothing for null. Its pseudo-element stays the one set. */
	setElement(effect: number, element: number | null): void {
		this.#done(this.#x.animEffectTarget(effect, this.#element(element)));
	}

	/** Animates this pseudo-element of its element instead, or the element itself for null. */
	setPseudoElement(effect: number, pseudo: PseudoElement | null): void {
		this.#done(this.#x.animEffectPseudo(effect, this.#pseudo(pseudo)));
	}

	/** Replaces the keyframes, as `KeyframeEffect.setKeyframes`. */
	setKeyframes(effect: number, keyframes: readonly AnimationKeyframe[]): void {
		const x = this.#x;
		this.#done(x.animEffectRead(effect));
		this.#done(x.animKeyframesTake(effect, this.#effect(keyframes)));
	}

	/**
	 * The effect's keyframes. A CSS animation's or transition's are what `getKeyframes` returns for it, as of the last
	 * `update`: longhands, without custom properties, and with the computed values that missing 0% and 100% keyframes
	 * stand for. Ones that were set come back as the engine took them, with shorthands expanded.
	 */
	keyframes(effect: number): AnimationComputedKeyframe[] {
		const frames = this.#engineKeyframes(effect);
		const easing = this.#valueAt(this.#x.animKeyframeEasing(effect, -1));
		if (easing !== undefined) return this.#grouped(frames, { effect, easing: easingName(easing) });
		return frames;
	}

	/** Changes the timing members given, as `AnimationEffect.updateTiming`. */
	setTiming(effect: number, timing: AnimationTimingOptions): void {
		this.#setTiming(effect, { base: this.readEffect(effect).timing, changes: timing });
		let bits = 0;
		for (const [name, bit] of Object.entries(OVERRIDES)) {
			if (timing[name as keyof AnimationTimingOptions] !== undefined) bits |= bit;
		}
		this.#done(this.#x.animEffectOverride(effect, bits));
	}

	/** The effect's state now. */
	readEffect(effect: number): AnimationEffectState {
		const x = this.#x;
		const at = x.inbuf(72);
		this.#done(x.animEffectRead(effect));
		const v = new DataView(x.memory.buffer, at, 72);
		const element = v.getInt32(56, true);
		const target = {
			element: element < 0 ? null : element,
			pseudoElement: PSEUDO_ELEMENTS[v.getInt32(60, true)] ?? null,
		};
		const duration = v.getFloat64(32, true);
		const timing = {
			delay: v.getFloat64(0, true),
			endDelay: v.getFloat64(8, true),
			fill: FILLS[v.getInt32(40, true)]!,
			iterationStart: v.getFloat64(16, true),
			iterations: v.getFloat64(24, true),
			duration: Number.isNaN(duration) ? ('auto' as const) : duration,
			direction: DIRECTIONS[v.getInt32(44, true)]!,
			composite: COMPOSITES[v.getInt32(48, true)] as CompositeOperation,
			iterationComposite:
				v.getInt32(52, true) === 0 ? ('replace' as const) : ('accumulate' as const),
		};
		x.animEffectComputed(effect);
		const computed = {
			localTime: nullable(v.getFloat64(0, true)),
			activeDuration: v.getFloat64(8, true),
			endTime: v.getFloat64(16, true),
			progress: nullable(v.getFloat64(24, true)),
			currentIteration: nullable(v.getFloat64(32, true)),
		};
		// Last: it can grow the memory that v is of.
		const easing = easingName(this.#valueAt(x.animEffectEasing(effect)));
		return { ...target, timing: { ...timing, easing }, ...computed };
	}

	/**
	 * A new animation of effect, or of none for null, as `new Animation`. It is idle until `play`. An effect has one
	 * animation at a time, so it leaves the one it had.
	 */
	create(effect: number | null, { timeline = 'document' }: AnimationOptions = {}): number {
		return this.#done(this.#x.animNew(effect ?? -1, timeline === null ? -1 : 0));
	}

	/**
	 * Lets go of an animation: its number can't be used again. One still running, or filling, carries on until it ends
	 * or is replaced, and one whose effect is still held for as long as that. An animation that is never released stays
	 * in memory.
	 */
	release(animation: number): void {
		this.#done(this.#x.animRelease(animation));
	}

	/**
	 * An animation's effect, null for none: a CSS animation's too. It stays valid until `releaseEffect`, and is always
	 * the same number.
	 */
	getEffect(animation: number): number | null {
		const effect = this.#done(this.#x.animEffect(animation)) - 1;
		return effect < 0 ? null : effect;
	}

	/** Gives an animation another effect, or none for null, as setting `Animation.effect`. */
	setEffect(animation: number, effect: number | null): void {
		this.#done(this.#x.animSetEffect(animation, effect ?? -1));
	}

	/** Moves an animation to the document's timeline, or to none, as setting `Animation.timeline`. */
	setTimeline(animation: number, timeline: 'document' | null): void {
		this.#done(this.#x.animSetTimeline(animation, timeline === null ? -1 : 0));
	}

	/** Plays from the current time, or from the start once it has ended. */
	play(animation: number): void {
		this.#done(this.#x.animPlay(animation, 1), 'play an endless animation backwards');
	}

	pause(animation: number): void {
		this.#done(this.#x.animPause(animation), 'pause an endless animation at its end');
	}

	/**
	 * Seeks to the end, or the start when playing backwards. It finishes at once, so take its change before another call
	 * undoes it.
	 */
	finish(animation: number): void {
		this.#done(this.#x.animFinish(animation), 'finish an endless or stopped animation');
	}

	/** Makes the animation idle, which drops its effect. */
	cancel(animation: number): void {
		this.#done(this.#x.animCancel(animation));
	}

	/** Plays in the other direction. Needs a document time (`setTime`). */
	reverse(animation: number): void {
		this.#done(
			this.#x.animReverse(animation),
			'reverse an endless animation, or one without a document time',
		);
	}

	/** Keeps the animation when a later one replaces it, as `Animation.persist`. */
	persist(animation: number): void {
		this.#done(this.#x.animPersist(animation));
	}

	/** Seeks. Null is only for an animation whose current time is null already. */
	setCurrentTime(animation: number, ms: number | null): void {
		this.read(animation);
		this.#number(ms === null ? Number.NaN : finite(ms, 'current time'));
		if (this.#x.animSetCurrentTime(animation) < 0) {
			throw new AnimationError('value', 'the current time cannot become null');
		}
	}

	/** Sets the document time it starts at; null pauses it. */
	setStartTime(animation: number, ms: number | null): void {
		this.#number(ms === null ? Number.NaN : finite(ms, 'start time'));
		this.#done(this.#x.animSetStartTime(animation));
	}

	/** Changes the rate at once, as setting `Animation.playbackRate`. */
	setPlaybackRate(animation: number, rate: number): void {
		this.#number(finite(rate, 'playback rate'));
		this.#done(this.#x.animSetRate(animation));
	}

	/** Changes the rate at the next `setTime`, without a jump, as `Animation.updatePlaybackRate`. */
	updatePlaybackRate(animation: number, rate: number): void {
		this.#number(finite(rate, 'playback rate'));
		this.#done(this.#x.animUpdateRate(animation), 'play an endless animation backwards');
	}

	/** The animation's state now. */
	read(animation: number): AnimationState {
		const x = this.#x;
		const at = x.inbuf(80);
		this.#done(x.animRead(animation));
		const v = new DataView(x.memory.buffer, at, 80);
		const kind = KINDS[v.getInt32(52, true)]!;
		const name = v.getInt32(64, true);
		const names = {
			script: () => null,
			'css-animation': () => this.#props.atom(name),
			'css-transition': () => this.#props.names[name]!,
		};
		return {
			kind,
			name: names[kind](),
			timeline: v.getInt32(76, true) < 0 ? null : 'document',
			playState: PLAY_STATES[v.getInt32(40, true)]!,
			pending: v.getInt32(44, true) !== 0,
			replaceState: REPLACE_STATES[v.getInt32(48, true)]!,
			currentTime: nullable(v.getFloat64(0, true)),
			startTime: nullable(v.getFloat64(8, true)),
			playbackRate: v.getFloat64(16, true),
		};
	}

	/**
	 * The animations affecting element, or about to, in composite order, as `Element.getAnimations`: CSS's as of the
	 * last `update`. With `subtree`, those of its pseudo-elements and descendants too; 0 with `subtree` lists the
	 * document's. Each stays valid until `release`, including a CSS animation that style has since canceled, and always
	 * has the same number.
	 */
	list(element: number, { subtree = false }: { subtree?: boolean } = {}): number[] {
		const x = this.#x;
		const count = this.#done(x.animList(element, subtree ? 1 : 0));
		const ids = Array.from(new Int32Array(x.memory.buffer, x.results(), count));
		const at = x.inbuf(80);
		const keys = new Map(
			ids.map((id) => {
				x.animRead(id);
				const v = new DataView(x.memory.buffer, at, 80);
				const { element: owner, pseudoElement } = subjectOf(v.getInt32(60, true));
				// Transitions, CSS animations, then the rest, which a CSS animation joins once style lets go of it.
				const rank = owner === null ? 0 : v.getInt32(52, true);
				const property = rank === 2 ? this.#props.names[v.getInt32(64, true)]! : '';
				return [
					id,
					{
						rank: [2, 1, 0][rank]!,
						owner: owner ?? -1,
						pseudo: PSEUDO_ORDER.indexOf(pseudoElement),
						// The place in animation-name, or the style change that started a transition.
						index: owner === null ? 0 : v.getInt32(68, true),
						property,
						order: v.getInt32(72, true),
					},
				];
			}),
		);
		const place = new Map<number, number>();
		if (new Set([...keys.values()].map((k) => k.owner)).size > 1) {
			for (const node of this.#walk(element)) place.set(node, place.size);
		}
		const placeOf = (node: number) => place.get(node) ?? 0;
		return ids.sort((a, b) => {
			const p = keys.get(a)!;
			const q = keys.get(b)!;
			return (
				p.rank - q.rank ||
				placeOf(p.owner) - placeOf(q.owner) ||
				p.pseudo - q.pseudo ||
				p.index - q.index ||
				(p.property < q.property ? -1 : Number(p.property > q.property)) ||
				p.order - q.order
			);
		});
	}

	/**
	 * What `Animation.commitStyles` writes to the element's `style` attribute: the computed value of each property the
	 * animation animates, with the animations below it applied. Empty without an element, and an error for a
	 * pseudo-element, which has no such attribute.
	 */
	committedStyles(animation: number): Declaration[] {
		const x = this.#x;
		const count = this.#done(x.animCommit(animation), 'commit the styles of a pseudo-element');
		const words = new Int32Array(x.memory.buffer, x.results(), count * 3);
		const source = {
			view: new DataView(x.memory.buffer, x.values()),
			atom: (id: number) => this.#props.atom(id),
		};
		return Array.from({ length: count }, (_, i) => {
			const [prop, name, value] = words.subarray(i * 3, i * 3 + 3) as unknown as [
				number,
				number,
				number,
			];
			return {
				property: prop === 0 ? this.#props.atom(name) : this.#props.names[prop]!,
				value: decodeValue(source, value),
				important: false,
			};
		});
	}

	/**
	 * What happened since the last call to the animations that `create` and `list` returned, in order, whether a frame,
	 * a style change or a call here caused it. Call it after each of those calls and once per frame, after `update`.
	 */
	takeChanges(): AnimationChange[] {
		const x = this.#x;
		const count = this.#done(x.animLog());
		const v = new DataView(x.memory.buffer, x.results(), count * 16);
		return Array.from({ length: count }, (_, i) => ({
			animation: v.getInt32(i * 16 + 8, true),
			type: CHANGES[v.getInt32(i * 16 + 12, true) - 2]!,
			time: nullable(v.getFloat64(i * 16, true)),
		}));
	}

	// ---- Internals ----

	/** root and the nodes below it, in tree order. */
	*#walk(root: number): Generator<number> {
		const x = this.#x;
		let n = root;
		while (n >= 0) {
			yield n;
			let next = x.nodeFirst(n);
			while (next < 0 && n !== root && n >= 0) {
				next = x.nodeNext(n);
				n = x.nodeParent(n);
			}
			n = next;
		}
	}

	#pseudo(name: PseudoElement | null): number {
		return name === null ? -1 : index(PSEUDO_ELEMENTS, { value: name, what: 'pseudo-element' });
	}

	#element(element: number | null): number {
		if (element === null) return -1;
		const node = this.#tree.source.type(element);
		if (node !== NodeType.Element) throw new StoreError(3, `animate node ${element}`);
		return element;
	}

	/** A new effect with keyframes. */
	#effect(keyframes: readonly AnimationKeyframe[]): number {
		const x = this.#x;
		let last = 0;
		for (const { offset } of keyframes) {
			if (offset === undefined || offset === null) continue;
			if (!(offset >= last && offset <= 1)) {
				throw new AnimationError('value', 'keyframe offsets must ascend from 0 to 1');
			}
			last = offset;
		}
		const effect = this.#done(x.animEffectNew());
		try {
			for (const { offset, easing, composite = 'auto', properties } of keyframes) {
				const comp = index(COMPOSITES, { value: composite, what: 'composite operation' });
				const { at, length } = this.#text(16, easingText(easing));
				const v = new DataView(x.memory.buffer, at, 16);
				v.setFloat64(0, offset ?? Number.NaN, true);
				v.setInt32(8, comp, true);
				v.setInt32(12, length, true);
				this.#easing(x.animKeyframeAdd(effect), easing);
				for (const [name, value] of this.#ordered(properties)) {
					this.#done(x.animKeyframeDecl(this.#text(0, `${serializeIdent(name)}:${value}`).length));
				}
			}
		} catch (error) {
			x.animEffectRelease(effect);
			throw error;
		}
		return effect;
	}

	/** A keyframe's properties, the ones that win over others last (Web Animations 1, "computed keyframes"). */
	#ordered(properties: Readonly<Record<string, string>>): [string, string][] {
		const entries = Object.entries(properties);
		if (entries.length < 2) return entries;
		const ranked = entries.map((entry) => {
			const rank = this.#x.animPropertyRank(this.#props.id(entry[0]) ?? 0);
			return { entry, rank, name: rank > 1 ? domName(entry[0]) : '' };
		});
		ranked.sort((a, b) => b.rank - a.rank || (a.name < b.name ? 1 : -Number(a.name > b.name)));
		return ranked.map((r) => r.entry);
	}

	/** The text of the value a call gave, undefined for none. */
	#valueAt(r: number): string | undefined {
		const offset = this.#done(r) - 1;
		if (offset < 0) return undefined;
		const x = this.#x;
		const view = new DataView(x.memory.buffer, x.values());
		return serializeValue(decodeValue({ view, atom: (id) => this.#props.atom(id) }, offset));
	}

	#engineKeyframes(effect: number): AnimationComputedKeyframe[] {
		const x = this.#x;
		const at = x.inbuf(72);
		this.#done(x.animEffectRead(effect));
		const words = () => new DataView(x.memory.buffer, at, 72);
		return Array.from({ length: words().getInt32(64, true) }, (_, k) => {
			this.#done(x.animKeyframeRead(effect, k));
			const v = words();
			const frame = {
				offset: nullable(v.getFloat64(0, true)),
				computedOffset: v.getFloat64(8, true),
				composite: COMPOSITES[v.getInt32(16, true)]!,
			};
			const count = v.getInt32(20, true);
			const properties: Record<string, string> = {};
			for (let i = 0; i < count; i++) {
				const text = this.#valueAt(x.animKeyframeDeclRead(effect, k, i));
				const prop = words().getInt32(0, true);
				const name =
					prop === 0 ? this.#props.atom(words().getInt32(4, true)) : this.#props.names[prop]!;
				// Without a value, it is one that a shorthand left out.
				properties[name] = text ?? serializeValue(this.#props.initial(prop)!);
			}
			const easing = easingName(this.#valueAt(x.animKeyframeEasing(effect, k)));
			return { ...frame, easing, properties };
		});
	}

	/**
	 * A CSS animation's keyframes as `getKeyframes` has them (CSS Animations 2, "Keyframes"). The ones with the same
	 * offset, easing and composite are one, a property's last value at an offset is its only one, and a property without
	 * a value at 0% or 100% has its computed one there, in a keyframe of the animation's own easing.
	 */
	#grouped(
		frames: readonly AnimationComputedKeyframe[],
		{ effect, easing }: { effect: number; easing: string },
	): AnimationComputedKeyframe[] {
		const last = new Map<string, number>();
		const own = frames.map((f) =>
			Object.entries(f.properties).filter(([name]) => !name.startsWith('--')),
		);
		own.forEach((values, i) => {
			for (const [name] of values) last.set(`${frames[i]!.computedOffset} ${name}`, i);
		});
		let groups: KeyframeGroup[] = [];
		frames.forEach((f, i) => {
			const offset = f.computedOffset;
			let g = groups.find(
				(x) => x.offset === offset && x.easing === f.easing && x.composite === f.composite,
			);
			if (!g) {
				const { easing: own, composite } = f;
				g = { offset, easing: own, composite, properties: new Map(), overridden: false };
				groups.push(g);
			}
			for (const [name, value] of own[i]!) {
				if (last.get(`${offset} ${name}`) === i) g.properties.set(name, value);
				else g.overridden = true;
			}
		});
		groups = groups.filter((g) => g.properties.size > 0 || !g.overridden);
		const names = new Set(groups.flatMap((g) => [...g.properties.keys()]));
		if (names.size === 0) return [];
		const { element, pseudoElement } = this.readEffect(effect);
		const pseudo = this.#pseudo(pseudoElement);
		const subject = element !== null && pseudo >= 0 ? pseudoId(element, pseudo) : element;
		for (const offset of [0, 1]) {
			const at = groups.filter((g) => g.offset === offset);
			const missing = [...names].filter((name) => !at.some((g) => g.properties.has(name)));
			if (subject === null || missing.length === 0) continue;
			let g = at.find((x) => x.easing === easing);
			if (!g) {
				g = { offset, easing, composite: 'replace', properties: new Map(), overridden: false };
				const after = groups.findIndex((x) => x.offset > offset);
				groups.splice(after < 0 ? groups.length : after, 0, g);
			}
			for (const name of missing) {
				const value = this.#valueAt(this.#x.animBaseValue(subject, this.#props.id(name)!));
				if (value !== undefined) g.properties.set(name, value);
			}
		}
		return groups.map(({ offset, easing: own, composite, properties }) => ({
			offset,
			computedOffset: offset,
			easing: own,
			composite,
			properties: Object.fromEntries(properties),
		}));
	}

	/** Sets effect's timing to base with changes, checking everything first. */
	#setTiming(
		effect: number,
		{ base, changes }: { base: AnimationTiming; changes: AnimationTimingOptions },
	): void {
		const x = this.#x;
		const { easing } = changes;
		const given = Object.entries(changes).filter(([, v]) => v !== undefined);
		const t: AnimationTiming = { ...base, ...Object.fromEntries(given) };
		const notNegative = (n: number, what: string) => {
			if (!(n >= 0)) throw new AnimationError('value', `${n} is not a valid ${what}`);
			return n;
		};
		const times = [
			finite(t.delay, 'delay'),
			finite(t.endDelay, 'end delay'),
			finite(notNegative(t.iterationStart, 'iteration start'), 'iteration start'),
			notNegative(t.iterations, 'iteration count'),
			t.duration === 'auto' ? Number.NaN : notNegative(t.duration, 'duration'),
		];
		const fill = index(FILLS, { value: t.fill, what: 'fill' });
		const direction = index(DIRECTIONS, { value: t.direction, what: 'direction' });
		const composite = index(COMPOSITES.slice(0, 3), {
			value: t.composite,
			what: 'composite operation',
		});
		const iteration =
			index(['replace', 'accumulate'], {
				value: t.iterationComposite,
				what: 'iteration composite',
			}) * 2;
		const { at, length } = this.#text(52, easingText(easing));
		const v = new DataView(x.memory.buffer, at, 52);
		times.forEach((n, i) => v.setFloat64(i * 8, n, true));
		v.setInt32(40, fill, true);
		v.setInt32(44, direction, true);
		v.setInt32(48, length, true);
		this.#easing(x.animEffectTiming(effect), easing);
		x.animEffectComposite(effect, composite, iteration);
	}

	/** Writes text at offset in the input, with room before it. */
	#text(offset: number, text: string): { at: number; length: number } {
		const x = this.#x;
		const bytes = encoder.encode(text);
		const size = offset + bytes.length;
		const at = x.inbuf(size);
		if (at === 0) throw new InputSizeError(size);
		new Uint8Array(x.memory.buffer, at + offset, bytes.length).set(bytes);
		return { at, length: bytes.length };
	}

	#number(n: number): void {
		const x = this.#x;
		new DataView(x.memory.buffer, x.inbuf(8)).setFloat64(0, n, true);
	}

	#easing(r: number, easing: string | undefined): void {
		if (r === -ST_INPUT) {
			throw new AnimationError('value', `${JSON.stringify(easing)} is not a valid easing`);
		}
		this.#done(r);
	}

	/** r, or its error: state is what the animation's state doesn't allow. */
	#done(r: number, state = 'do that'): number {
		if (r >= 0) return r;
		if (r === -ST_MEMORY) throw new ResourceError('animate');
		if (r === -ST_STATE) throw new AnimationError('state', `cannot ${state}`);
		throw new AnimationError('released', 'the animation or effect was released, or never existed');
	}
}

const encoder = new TextEncoder();
