// Web Animations over the engine's animation model (engine/anim-abi.zena): docs/host-api.md, "Web Animations". The
// engine owns timing, playback and sampling. The DOM's objects, promises and events are the host's.
import type { Properties } from './computed.ts';
import type { Exports } from './engine.ts';
import { AnimationError, InputSizeError, ResourceError } from './errors.ts';
import type { Declaration } from './style-attribute.ts';
import { NodeType, StoreError, type Tree } from './tree-source.ts';
import { decodeValue } from './values.ts';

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
	/** Defaults to `replace`. */
	readonly composite: CompositeOperation;
	/** Defaults to `replace`. */
	readonly iterationComposite: 'replace' | 'accumulate';
}

/** What `setTiming` takes. */
export interface AnimationTimingOptions extends Partial<AnimationTiming> {
	/** An `<easing-function>` over each whole iteration. Defaults to `linear`. */
	readonly easing?: string;
}

export interface AnimationKeyframe {
	/** From 0 to 1, in ascending order. Keyframes without one are spaced evenly between their neighbors. */
	readonly offset?: number | null;
	/** An `<easing-function>` up to the next keyframe. Defaults to `linear`. */
	readonly easing?: string;
	/** Defaults to `auto`, the effect's. */
	readonly composite?: CompositeOperation | 'auto';
	/**
	 * The keyframe's declarations, as the text of a `style` attribute. Invalid, `!important` and unanimatable ones are
	 * dropped.
	 */
	readonly style: string;
}

/** What `create` takes: the keyframes and the timing. */
export interface AnimationOptions extends AnimationTimingOptions {
	readonly keyframes: readonly AnimationKeyframe[];
}

/** An animation at the current time. Times are in ms, and null while unresolved. */
export interface AnimationState {
	/** `script` for one that `create` made. */
	readonly kind: (typeof KINDS)[number];
	/** The name of a CSS animation's `@keyframes`, or the longhand a transition is of; null for `script`. */
	readonly name: string | null;
	/** The element it animates; null for none, or once that is released. */
	readonly element: number | null;
	readonly playState: (typeof PLAY_STATES)[number];
	/** Whether a play or pause waits for the next `setTime`. */
	readonly pending: boolean;
	readonly replaceState: (typeof REPLACE_STATES)[number];
	readonly currentTime: number | null;
	readonly startTime: number | null;
	readonly playbackRate: number;
	/** The timing as set, without the easing. */
	readonly timing: AnimationTiming;
	/** The rest of the DOM's `ComputedEffectTiming`. */
	readonly activeDuration: number;
	readonly endTime: number;
	readonly progress: number | null;
	readonly currentIteration: number | null;
}

/** Something that settles a promise or fires an event of the DOM's `Animation`. */
export interface AnimationChange {
	readonly animation: number;
	/** `ready`: a pending play or pause took effect. `remove`: a later animation replaced it. */
	readonly type: (typeof CHANGES)[number];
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
	composite: 256,
};

const DEFAULT_TIMING: AnimationTiming = {
	delay: 0,
	endDelay: 0,
	fill: 'auto',
	iterationStart: 0,
	iterations: 1,
	duration: 'auto',
	direction: 'normal',
	composite: 'replace',
	iterationComposite: 'replace',
};

const nullable = (n: number) => (Number.isNaN(n) ? null : n);

/** An easing for the engine, which takes no text as none given, so an empty one is sent as a space: as invalid. */
const easingText = (easing: string | undefined) => (easing === undefined ? '' : easing || ' ');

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

/**
 * The animations of a StyleDocument as Web Animations sees them: the ones a script creates, and CSS's. An animation is
 * a number that stays valid until `release`, and has one effect, which animates one element.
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

	/** A new animation of element, or of nothing yet for null. It is idle until `play`. */
	create(element: number | null, { keyframes, ...timing }: AnimationOptions): number {
		const x = this.#x;
		const target = this.#element(element);
		const effect = this.#effect(keyframes);
		try {
			this.#setTiming(effect, { base: DEFAULT_TIMING, changes: timing });
			this.#done(x.animEffectTarget(effect, target, -1));
			return this.#done(x.animNew(effect));
		} catch (error) {
			x.animEffectFree(effect);
			throw error;
		}
	}

	/**
	 * Lets go of an animation: its number can't be used again. One still running, or filling, carries on until it ends
	 * or is replaced. An animation that is never released stays in memory.
	 */
	release(animation: number): void {
		this.#done(this.#x.animRelease(animation));
	}

	/** Animates element instead, or nothing for null. */
	setElement(animation: number, element: number | null): void {
		const effect = this.#done(this.#x.animEffect(animation));
		this.#done(this.#x.animEffectTarget(effect, this.#element(element), -1));
	}

	/** Replaces the keyframes, as `KeyframeEffect.setKeyframes`. */
	setKeyframes(animation: number, keyframes: readonly AnimationKeyframe[]): void {
		this.#done(this.#x.animEffect(animation));
		this.#done(this.#x.animKeyframesTake(animation, this.#effect(keyframes)));
	}

	/** Changes the timing members given, as `AnimationEffect.updateTiming`. */
	setTiming(animation: number, timing: AnimationTimingOptions): void {
		const effect = this.#done(this.#x.animEffect(animation));
		this.#setTiming(effect, { base: this.#timing(effect).timing, changes: timing });
		let bits = 0;
		for (const [name, bit] of Object.entries(OVERRIDES)) {
			if (timing[name as keyof AnimationTimingOptions] !== undefined) bits |= bit;
		}
		this.#x.animOverride(animation, bits);
	}

	/** Plays from the current time, or from the start once it has ended. */
	play(animation: number): void {
		this.#done(this.#x.animPlay(animation, 1), 'play an endless animation backwards');
	}

	pause(animation: number): void {
		this.#done(this.#x.animPause(animation), 'pause an endless animation at its end');
	}

	/** Seeks to the end, or the start when playing backwards. */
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
		this.#done(this.#x.animEffect(animation));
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
			playState: PLAY_STATES[v.getInt32(40, true)]!,
			pending: v.getInt32(44, true) !== 0,
			replaceState: REPLACE_STATES[v.getInt32(48, true)]!,
			currentTime: nullable(v.getFloat64(0, true)),
			startTime: nullable(v.getFloat64(8, true)),
			playbackRate: v.getFloat64(16, true),
			// Last: it reuses the buffer.
			...this.#timing(v.getInt32(56, true)),
		};
	}

	/**
	 * The animations affecting element, or about to, in composite order, as `Element.getAnimations`: CSS's as of the
	 * last `update`. With `subtree`, those of its descendants too; 0 with `subtree` lists the document's. Each stays
	 * valid until `release`, including a CSS animation that style has since canceled, and always has the same number.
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
				const owner = v.getInt32(60, true);
				// Transitions, CSS animations, then the rest, which a CSS animation joins once style lets go of it.
				const rank = owner < 0 ? 0 : v.getInt32(52, true);
				return [
					id,
					{
						rank: [2, 1, 0][rank]!,
						owner,
						index: owner < 0 ? 0 : v.getInt32(68, true),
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
				p.index - q.index ||
				p.order - q.order
			);
		});
	}

	/**
	 * What `Animation.commitStyles` writes to the element's `style` attribute: the computed value of each property the
	 * animation animates, with the animations below it applied. Empty without an element.
	 */
	committedStyles(animation: number): Declaration[] {
		const x = this.#x;
		const count = this.#done(x.animCommit(animation));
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
		const words = new Int32Array(x.memory.buffer, x.results(), count * 2);
		return Array.from({ length: count }, (_, i) => ({
			animation: words[i * 2]!,
			type: CHANGES[words[i * 2 + 1]! - 2]!,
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
			for (const { offset, easing, composite = 'auto', style } of keyframes) {
				const comp = index(COMPOSITES, { value: composite, what: 'composite operation' });
				const { at, lengths } = this.#text(20, [easingText(easing), style]);
				const v = new DataView(x.memory.buffer, at, 20);
				v.setFloat64(0, offset ?? Number.NaN, true);
				v.setInt32(8, comp, true);
				v.setInt32(12, lengths[0]!, true);
				v.setInt32(16, lengths[1]!, true);
				this.#easing(x.animKeyframeAdd(effect), easing);
			}
		} catch (error) {
			x.animEffectFree(effect);
			throw error;
		}
		return effect;
	}

	/** Sets effect's timing to base with changes, checking everything first. */
	#setTiming(
		effect: number,
		{ base, changes }: { base: AnimationTiming; changes: AnimationTimingOptions },
	): void {
		const x = this.#x;
		const given = Object.entries(changes).filter(([, v]) => v !== undefined);
		const { easing, ...t }: AnimationTiming & { easing?: string } = {
			...base,
			...Object.fromEntries(given),
		};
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
		const { at, lengths } = this.#text(52, [easingText(easing)]);
		const v = new DataView(x.memory.buffer, at, 52);
		times.forEach((n, i) => v.setFloat64(i * 8, n, true));
		v.setInt32(40, fill, true);
		v.setInt32(44, direction, true);
		v.setInt32(48, lengths[0]!, true);
		this.#easing(x.animEffectTiming(effect), easing);
		x.animEffectComposite(effect, composite, iteration);
	}

	#timing(
		effect: number,
	): Pick<
		AnimationState,
		'element' | 'timing' | 'activeDuration' | 'endTime' | 'progress' | 'currentIteration'
	> {
		const x = this.#x;
		const at = x.inbuf(72);
		this.#done(x.animEffectRead(effect));
		const v = new DataView(x.memory.buffer, at, 72);
		const element = v.getInt32(56, true);
		const duration = v.getFloat64(32, true);
		const timing: AnimationTiming = {
			delay: v.getFloat64(0, true),
			endDelay: v.getFloat64(8, true),
			fill: FILLS[v.getInt32(40, true)]!,
			iterationStart: v.getFloat64(16, true),
			iterations: v.getFloat64(24, true),
			duration: Number.isNaN(duration) ? 'auto' : duration,
			direction: DIRECTIONS[v.getInt32(44, true)]!,
			composite: COMPOSITES[v.getInt32(48, true)] as CompositeOperation,
			iterationComposite: v.getInt32(52, true) === 0 ? 'replace' : 'accumulate',
		};
		x.animEffectComputed(effect);
		return {
			element: element < 0 ? null : element,
			timing,
			activeDuration: v.getFloat64(8, true),
			endTime: v.getFloat64(16, true),
			progress: nullable(v.getFloat64(24, true)),
			currentIteration: nullable(v.getFloat64(32, true)),
		};
	}

	/** Writes texts one after another at offset in the input, with room before them. */
	#text(offset: number, texts: readonly string[]): { at: number; lengths: number[] } {
		const x = this.#x;
		const bytes = texts.map((t) => encoder.encode(t));
		const size = bytes.reduce((n, b) => n + b.length, offset);
		const at = x.inbuf(size);
		if (at === 0) throw new InputSizeError(size);
		let to = at + offset;
		for (const b of bytes) {
			new Uint8Array(x.memory.buffer, to, b.length).set(b);
			to += b.length;
		}
		return { at, lengths: bytes.map((b) => b.length) };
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
		throw new AnimationError('released', 'the animation was released, or never existed');
	}
}

const encoder = new TextEncoder();
