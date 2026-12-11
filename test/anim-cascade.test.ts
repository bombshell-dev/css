// The animation model, timing, easing and the animation and transition origins at the engine's ABI
// (engine/anim-*.zena, engine/cascade-anim.zena): docs/contracts.md#animations-and-transitions.
import { describe, expect, it } from 'vitest';
import { R_MOUT } from '../src/cssom/engine.ts';
import { CascadeEngine } from './cascade.ts';
import { doc, el } from './match.ts';
import type { RefElement } from './reference-match.ts';
import { css, decode } from './values.ts';

interface AnimProbe {
	memory: WebAssembly.Memory;
	inbuf(cap: number): number;
	animTime(): number;
	animRunning(): number;
	animEffectNew(): number;
	animEffectTarget(e: number, node: number, pe: number): number;
	animEffectTiming(e: number): number;
	animEffectComposite(e: number, c: number, ic: number): number;
	animKeyframeAdd(e: number): number;
	animEffectComputed(e: number): number;
	animNew(e: number, timeline: number): number;
	animPlay(a: number, autoRewind: number): number;
	animPause(a: number): number;
	animFinish(a: number): number;
	animCancel(a: number): number;
	animSetCurrentTime(a: number): number;
	animRead(a: number): number;
	animLogOn(on: number): number;
	animLog(): number;
	animList(node: number, subtree: number): number;
	animHold(a: number, delta: number): number;
	animStoreProbe(node: number): number;
	animPersist(a: number): number;
	animReplace(): number;
	animCommit(a: number): number;
	animBaseValue(node: number, p: number, name: number): number;
	animKeyframeRead(e: number, k: number): number;
	animKeyframeDeclRead(e: number, k: number, i: number): number;
	animKeyframeEasing(e: number, k: number): number;
	region(r: number): number;
}

class AnimProbeError extends Error {
	constructor(call: string, status: number) {
		super(`${call} returned ${status}`);
		this.name = 'AnimProbeError';
	}
}

const enc = new TextEncoder();

interface Timing {
	delay?: number;
	duration?: number;
	iterations?: number;
	iterationStart?: number;
	fill?: number;
	direction?: number;
	easing?: string;
}

interface Animate {
	node: number;
	frames: Keyframe[];
	timing: Timing;
	composite?: number;
}

interface Keyframe {
	offset?: number;
	easing?: string;
	decls: string;
	composite?: number;
}

/** `<body><div><p/></div></body>` under sheet, with helpers over the animation ABI. */
function setup(sheet = '') {
	const e = new CascadeEngine();
	(e.x as unknown as AnimProbe).animLogOn(1);
	e.env({});
	if (sheet) e.sheet('author', sheet);
	const p = el('p');
	const d = el('div', {}, p);
	const { id } = e.load(doc(el('body', {}, d)));
	e.full();
	const x = e.x as unknown as AnimProbe;
	const f64 = ({
		values,
		i32s = [],
		bytes = '',
	}: {
		values: number[];
		i32s?: number[];
		bytes?: string;
	}) => {
		const b = enc.encode(bytes);
		const at = x.inbuf(values.length * 8 + i32s.length * 4 + b.length + 8);
		const v = new DataView(x.memory.buffer, at);
		values.forEach((n, i) => v.setFloat64(i * 8, n, true));
		i32s.forEach((n, i) => v.setInt32(values.length * 8 + i * 4, n, true));
		new Uint8Array(x.memory.buffer, at + values.length * 8 + i32s.length * 4, b.length).set(b);
		return at;
	};
	const check = (call: string, r: number) => {
		if (r < 0) throw new AnimProbeError(call, r);
		return r;
	};
	const time = (ms: number) => {
		f64({ values: [ms] });
		check('animTime', x.animTime());
	};
	/** An effect on node with timing and keyframes, played by a new animation on the document timeline. */
	const animate = ({ node, frames, timing, composite = 0 }: Animate) => {
		const fx = check('animEffectNew', x.animEffectNew());
		check('animEffectTarget', x.animEffectTarget(fx, node, -1));
		const easing = timing.easing ?? '';
		f64({
			values: [
				timing.delay ?? 0,
				0,
				timing.iterationStart ?? 0,
				timing.iterations ?? 1,
				timing.duration ?? 0,
			],
			i32s: [timing.fill ?? 0, timing.direction ?? 0, enc.encode(easing).length],
			bytes: easing,
		});
		check('animEffectTiming', x.animEffectTiming(fx));
		check('animEffectComposite', x.animEffectComposite(fx, composite, 0));
		for (const k of frames) {
			const ke = k.easing ?? '';
			f64({
				values: [k.offset ?? Number.NaN],
				i32s: [k.composite ?? 3, enc.encode(ke).length, enc.encode(k.decls).length],
				bytes: ke + k.decls,
			});
			check('animKeyframeAdd', x.animKeyframeAdd(fx));
		}
		const a = check('animNew', x.animNew(fx, 0));
		check('animPlay', x.animPlay(a, 1));
		return a;
	};
	const read = (a: number) => {
		check('animRead', x.animRead(a));
		const v = new DataView(x.memory.buffer, x.inbuf(80));
		return {
			currentTime: v.getFloat64(0, true),
			startTime: v.getFloat64(8, true),
			playState: v.getInt32(40, true),
			pending: v.getInt32(44, true),
			kind: v.getInt32(52, true),
		};
	};
	const log = () => {
		const n = x.animLog();
		const v = new Int32Array(x.memory.buffer, x.region(R_MOUT), n * 2);
		return Array.from({ length: n }, (_, i) => [v[i * 2]!, v[i * 2 + 1]!]);
	};
	const text = (n: RefElement, prop: string) => {
		e.update();
		return e.text(e.record(id.get(n)!), prop);
	};
	return { e, x, p, d, id, time, animate, read, log, text, f64, check };
}

const FILL_BOTH = 3;
const FILL_FORWARDS = 1;
const ALTERNATE = 2;

describe('timing', () => {
	it('starts pending, resolves its start time at the next frame, and runs on the timeline', () => {
		const { p, id, time, animate, read, text } = setup();
		time(1000);
		const a = animate({
			node: id.get(p)!,
			frames: [{ decls: 'opacity: 0' }, { decls: 'opacity: 1' }],
			timing: {
				duration: 100,
			},
		});
		expect(read(a).pending).toBe(1);
		expect(text(p, 'opacity')).toBe('0');
		time(1016);
		expect(read(a).startTime).toBe(1016);
		expect(read(a).pending).toBe(0);
		time(1041);
		expect(read(a).currentTime).toBe(25);
		expect(text(p, 'opacity')).toBe('0.25');
		time(1200);
		expect(read(a).playState).toBe(3);
		expect(text(p, 'opacity')).toBe(null);
	});

	it('applies delay with fill, iterations and alternate direction', () => {
		const { p, id, time, animate, text } = setup();
		time(0);
		animate({
			node: id.get(p)!,
			frames: [{ decls: 'margin-left: 0px' }, { decls: 'margin-left: 100px' }],
			timing: {
				duration: 100,
				delay: 50,
				iterations: 2,
				direction: ALTERNATE,
				fill: FILL_BOTH,
			},
		});
		time(0);
		expect(text(p, 'margin-left')).toBe('0px');
		time(125);
		expect(text(p, 'margin-left')).toBe('75px');
		time(175);
		expect(text(p, 'margin-left')).toBe('75px');
		time(1000);
		expect(text(p, 'margin-left')).toBe('0px');
	});

	it.each([
		['steps(4, jump-end)', 30, 0.25],
		['steps(4, jump-start)', 30, 0.5],
		['linear(0, 0.8 50%, 1)', 25, 0.4],
		['ease-in', 50, 0.315],
		['cubic-bezier(0, 0, 1, 1)', 40, 0.4],
	])('eases with %s', (easing, at, want) => {
		const { p, id, time, animate, text } = setup();
		time(0);
		animate({
			node: id.get(p)!,
			frames: [{ decls: 'opacity: 0' }, { decls: 'opacity: 1' }],
			timing: { duration: 100, easing },
		});
		time(0);
		time(at);
		expect(Number(text(p, 'opacity'))).toBeCloseTo(want, 2);
	});

	it('reports a finished event and finishes on finish()', () => {
		const { x, p, id, time, animate, log, text } = setup();
		time(0);
		const a = animate({
			node: id.get(p)!,
			frames: [{ decls: 'opacity: 0' }, { decls: 'opacity: 0.5' }],
			timing: {
				duration: 100,
				fill: FILL_FORWARDS,
			},
		});
		expect(x.animFinish(a)).toBe(0);
		expect(text(p, 'opacity')).toBe('0.5');
		expect(log()).toContainEqual([a, 4]);
	});
});

describe('origins', () => {
	it('puts animations above normal author declarations and below important ones', () => {
		const { p, id, time, animate, text } = setup(
			'p { margin-left: 5px; margin-right: 5px !important }',
		);
		time(0);
		animate({
			node: id.get(p)!,
			frames: [
				{ decls: 'margin-left: 10px; margin-right: 10px' },
				{ decls: 'margin-left: 20px; margin-right: 20px' },
			],
			timing: { duration: 100 },
		});
		time(0);
		time(50);
		expect(text(p, 'margin-left')).toBe('15px');
		expect(text(p, 'margin-right')).toBe('5px');
	});

	it('composites with add onto the underlying value, and fills missing keyframes from it', () => {
		const { p, id, time, animate, text } = setup('p { margin-left: 10px }');
		time(0);
		animate({
			node: id.get(p)!,
			frames: [{ decls: 'margin-left: 100px', offset: 1 }],
			timing: { duration: 100 },
		});
		time(0);
		time(50);
		expect(text(p, 'margin-left')).toBe('55px');
		const s = setup('p { margin-left: 10px }');
		s.time(0);
		s.animate({
			node: s.id.get(s.p)!,
			frames: [{ decls: 'margin-left: 0px' }, { decls: 'margin-left: 100px' }],
			timing: {
				duration: 100,
			},
			composite: 1,
		});
		s.time(0);
		s.time(50);
		expect(s.text(s.p, 'margin-left')).toBe('60px');
	});

	it('recomputes what depends on an animated value', () => {
		const { p, id, time, animate, text } = setup('p { font-size: 10px; margin-left: 2em }');
		time(0);
		animate({
			node: id.get(p)!,
			frames: [{ decls: 'font-size: 20px' }, { decls: 'font-size: 40px' }],
			timing: {
				duration: 100,
			},
		});
		time(0);
		time(50);
		expect(text(p, 'font-size')).toBe('30px');
		expect(text(p, 'margin-left')).toBe('60px');
	});
});

describe('CSS Animations', () => {
	it('creates an animation from animation-name and @keyframes, and cancels it when the name goes', () => {
		const { e, x, p, id, time, text, log } = setup(
			'@keyframes k { to { margin-left: 100px } from { margin-left: 0px } } p { animation: k 100ms linear }',
		);
		time(0);
		expect(text(p, 'margin-left')).toBe('0px');
		time(0);
		time(25);
		expect(text(p, 'margin-left')).toBe('25px');
		const n = x.animList(id.get(p)!, 0);
		expect(n).toBe(1);
		const a = new Int32Array(x.memory.buffer, x.region(R_MOUT), 1)[0]!;
		expect(log()).toContainEqual([a, 1]);
		e.sheet('author', 'p { animation-name: none }');
		expect(text(p, 'margin-left')).toBe(null);
		expect(log()).toContainEqual([a, 2]);
	});

	it('eases a missing from keyframe with animation-timing-function', () => {
		// cubic-bezier(0, y, 1, y) maps progress 0.5 to 0.75 y + 0.125: y = 0.5 gives 0.5, y = 0.1 gives 0.2.
		const { p, time, text } = setup(
			'@keyframes k { to { margin-left: 100px } } p { margin-left: 0px; animation: k 100ms cubic-bezier(0, 0.1, 1, 0.1) }',
		);
		time(0);
		time(0);
		time(50);
		expect(text(p, 'margin-left')).toBe('20px');
	});

	it('pauses with animation-play-state', () => {
		const { p, time, text } = setup(
			'@keyframes k { from { opacity: 0 } to { opacity: 1 } } p { animation: k 100ms linear paused }',
		);
		time(0);
		time(50);
		expect(text(p, 'opacity')).toBe('0');
	});
});

describe('CSS Transitions', () => {
	it('starts a transition when a computed value changes, and reverses it', () => {
		const { e, p, time, text } = setup(
			'p { transition: margin-left 100ms linear; margin-left: 0px }',
		);
		time(0);
		expect(text(p, 'margin-left')).toBe('0px');
		const s = e.sheet('author', 'p { margin-left: 100px }');
		expect(s).toBeGreaterThanOrEqual(0);
		expect(text(p, 'margin-left')).toBe('0px');
		time(16);
		time(66);
		expect(text(p, 'margin-left')).toBe('50px');
		time(200);
		expect(text(p, 'margin-left')).toBe('100px');
	});

	it('transitions from initial and from an inherited value, with the WPT timing', () => {
		// The interpolation harness: a huge duration, half of it as a negative delay, and cubic-bezier(0, y, 1, y)
		// with y = (0.25 - 0.125) / 0.75 for progress 0.25 at the midpoint.
		const tr =
			'transition: all 2000s cubic-bezier(0, 0.16666666666666666, 1, 0.16666666666666666) -1000s';
		const { e, p, time, text } = setup(`p { ${tr}; margin-left: initial; font-size: inherit }`);
		time(0);
		e.sheet('author', 'p { margin-left: 80px; font-size: 32px }');
		time(0);
		expect(text(p, 'margin-left')).toBe('20px');
		expect(text(p, 'font-size')).toBe('20px');
	});

	it('does not transition out of display: none', () => {
		const { e, p, time, text } = setup(
			'p { transition: all 100ms; display: none; margin-left: 0px }',
		);
		time(0);
		expect(text(p, 'display')).toBe('none');
		e.sheet('author', 'p { display: block; margin-left: 100px }');
		expect(text(p, 'margin-left')).toBe('100px');
	});

	it('does not transition with a zero duration or between unchanged values', () => {
		const { e, p, time, text } = setup('p { transition: opacity 0s; opacity: 0 }');
		time(0);
		expect(text(p, 'opacity')).toBe('0');
		e.sheet('author', 'p { opacity: 1 }');
		expect(text(p, 'opacity')).toBe('1');
	});
});

describe('lifetime of CSS animations', () => {
	/** Effects and animations the store keeps for node, and its table sizes. */
	const kept = (x: AnimProbe, node: number) => {
		x.animStoreProbe(node);
		const [effects, animations, effectSlots, animationSlots] = new Int32Array(
			x.memory.buffer,
			x.inbuf(16),
			4,
		);
		return { effects, animations, effectSlots, animationSlots };
	};

	/** Toggles `on` (a declaration list for p) 1,000 times: half mid-transition, half after it finished. */
	const toggle = (sheet: string, on: string) => {
		const s = setup(sheet);
		const node = s.id.get(s.p)!;
		const rule = s.e.sheet('author', 'p {}');
		let now = 0;
		s.time(now);
		s.e.update();
		for (let i = 0; i < 1000; i++) {
			s.e.replace(rule, i % 2 ? 'p {}' : `p { ${on} }`);
			now += i < 500 ? 30 : 250;
			s.time(now);
			s.e.update();
		}
		return { ...s, node, now, rule };
	};

	it('frees transitions as they end, so 1,000 toggles keep a bounded store', () => {
		const { x, node } = toggle(
			'p { transition: margin-left 100ms linear, opacity 100ms; margin-left: 0px }',
			'margin-left: 100px; opacity: 0.5',
		);
		const k = kept(x, node);
		expect(k.effects).toBeLessThanOrEqual(2);
		expect(k.animations).toBeLessThanOrEqual(2);
		expect(k.effectSlots).toBeLessThanOrEqual(4);
		expect(k.animationSlots).toBeLessThanOrEqual(4);
	});

	it('frees CSS animations as their name goes away', () => {
		const { x, node } = toggle(
			'@keyframes k { to { margin-left: 100px } } p { margin-left: 0px }',
			'animation: k 100ms',
		);
		const k = kept(x, node);
		expect(k.effects).toBeLessThanOrEqual(1);
		expect(k.animations).toBeLessThanOrEqual(1);
		expect(k.animationSlots).toBeLessThanOrEqual(2);
	});

	it('keeps an animation the host holds until it lets go', () => {
		const { e, x, p, node, rule, now, time, read, check, text } = toggle(
			'p { transition: margin-left 100ms linear; margin-left: 0px }',
			'margin-left: 100px',
		);
		e.replace(rule, 'p { margin-left: 100px }');
		time(now + 16);
		expect(text(p, 'margin-left')).not.toBe('100px');
		expect(x.animList(node, 0)).toBe(1);
		const a = new Int32Array(x.memory.buffer, x.region(R_MOUT), 1)[0]!;
		check('animHold', x.animHold(a, 1));
		e.replace(rule, 'p {}');
		time(now + 32);
		e.update();
		// Cancelled and disowned, but held: the id still names it, and no new animation took its slot.
		expect(read(a).kind).toBe(2);
		expect(read(a).playState).toBe(0);
		check('animHold', x.animHold(a, -1));
		expect(x.animRead(a)).toBeLessThan(0);
	});
});

describe('custom properties', () => {
	const run = (registered: boolean, [syntax, from, to] = ['<length>', '0px', '100px']) => {
		const s = setup();
		if (registered) s.e.register('--x', syntax, false, from);
		s.e.full();
		s.time(0);
		s.animate({
			node: s.id.get(s.p)!,
			frames: [{ decls: `--x: ${from}` }, { decls: `--x: ${to}` }],
			timing: { duration: 100 },
		});
		s.time(0);
		s.time(30);
		s.e.update();
		return s.e.customs(s.e.record(s.id.get(s.p)!)).get('--x');
	};

	it('interpolates a registered property by its syntax', () => {
		expect(run(true)).toBe('30px');
	});

	it('interpolates <transform-list> as transform, and `+` lists item by item', () => {
		expect(run(true, ['<transform-list>', 'translateX(0px)', 'translateX(100px)'])).toBe(
			'translateX(30px)',
		);
		expect(run(true, ['<length>+', '0px 10px', '100px 20px'])).toBe('30px 13px');
		expect(run(true, ['<custom-ident>', 'a', 'b'])).toBe('a');
	});

	it('flips an unregistered property at the midpoint', () => {
		expect(run(false)).toBe('0px');
	});
});

describe('replacing animations', () => {
	const run = (frames: [string, string]) => {
		const s = setup();
		s.time(0);
		const timing = { duration: 10, fill: FILL_FORWARDS };
		const a = s.animate({ node: s.id.get(s.p)!, frames: [{ decls: frames[0] }], timing });
		const b = s.animate({ node: s.id.get(s.p)!, frames: [{ decls: frames[1] }], timing });
		s.time(0);
		s.time(5);
		s.log();
		s.time(20);
		const state = (n: number) => {
			s.check('animRead', s.x.animRead(n));
			return new DataView(s.x.memory.buffer, s.x.inbuf(80)).getInt32(48, true);
		};
		return { ...s, a, b, state };
	};

	it('removes a finished animation whose properties a later one covers, and logs it', () => {
		const { a, b, state, log } = run(['opacity: 0.5', 'opacity: 0.8']);
		expect(state(a)).toBe(1);
		expect(state(b)).toBe(0);
		expect(log()).toContainEqual([a, 5]);
	});

	it('keeps an animation with a property nothing later covers', () => {
		const { a, b, state } = run(['opacity: 0.5; margin-left: 4px', 'opacity: 0.8']);
		expect(state(a)).toBe(0);
		expect(state(b)).toBe(0);
	});

	it('stops a removed animation contributing, and lets persist() bring it back', () => {
		const { x, a, state, text, p } = run(['opacity: 0.5', 'opacity: 0.8']);
		expect(state(a)).toBe(1);
		expect(text(p, 'opacity')).toBe('0.8');
		x.animPersist(a);
		expect(state(a)).toBe(2);
	});

	it('maps flow-relative properties onto physical ones', () => {
		const { a, state } = run(['margin-left: 1px', 'margin-inline-start: 2px']);
		expect(state(a)).toBe(1);
	});
});

describe('committing styles and reading keyframes', () => {
	const value = (x: AnimProbe, off: number) => css(decode(x as never, off));

	it('evaluates the stack up to an animation over the base style', () => {
		const { x, e, p, id, time, animate, check } = setup('p { opacity: 0.1 }');
		time(0);
		const timing = { duration: 1000 };
		const a = animate({
			node: id.get(p)!,
			frames: [{ decls: 'opacity: 0.2' }, { decls: 'opacity: 0.7' }],
			timing,
		});
		const b = animate({ node: id.get(p)!, frames: [{ decls: 'opacity: 0.9' }], timing });
		time(0);
		time(500);
		expect(check('animCommit', x.animCommit(a))).toBe(1);
		const v = new Int32Array(x.memory.buffer, x.region(R_MOUT), 3);
		expect([v[0], v[1]]).toEqual([e.id('opacity'), -1]);
		expect(value(x, v[2]!)).toBe('0.45');
		expect(check('animCommit', x.animCommit(b))).toBe(1);
		const w = new Int32Array(x.memory.buffer, x.region(R_MOUT), 3);
		expect(Number(value(x, w[2]!))).toBeCloseTo(0.675, 3);
	});

	it('gives a property nothing in the stack animates its underlying value', () => {
		const { x, p, id, time, animate, check } = setup('p { opacity: 0.1 }');
		time(0);
		const a = animate({
			node: id.get(p)!,
			frames: [{ decls: 'opacity: 0.9' }],
			timing: { duration: 100, delay: 1000 },
		});
		time(0);
		time(10);
		expect(check('animCommit', x.animCommit(a))).toBe(1);
		const v = new Int32Array(x.memory.buffer, x.region(R_MOUT), 3);
		expect(value(x, v[2]!)).toBe('0.1');
	});

	it('reads a CSS animation keyframes, with each keyframe easing and the default one', () => {
		const { x, e, p, id, time, check } = setup(
			'@keyframes k { from { opacity: 0.2 } to { opacity: 0.7; animation-timing-function: step-end } } p { animation: k 100ms }',
		);
		time(0);
		e.update();
		expect(x.animList(id.get(p)!, 0)).toBe(1);
		const a = new Int32Array(x.memory.buffer, x.region(R_MOUT), 1)[0]!;
		check('animRead', x.animRead(a));
		const fx = new DataView(x.memory.buffer, x.inbuf(80)).getInt32(56, true);
		check('animKeyframeRead', x.animKeyframeRead(fx, 1));
		const read = new DataView(x.memory.buffer, x.inbuf(32));
		expect([read.getFloat64(0, true), read.getFloat64(8, true)]).toEqual([1, 1]);
		expect([read.getInt32(16, true), read.getInt32(20, true)]).toEqual([3, 1]);
		const off = check('animKeyframeDeclRead', x.animKeyframeDeclRead(fx, 1, 0));
		const at = new DataView(x.memory.buffer, x.inbuf(8));
		expect(at.getInt32(0, true)).toBe(e.id('opacity'));
		expect(value(x, off)).toBe('0.7');
		expect(value(x, check('animKeyframeEasing', x.animKeyframeEasing(fx, 1)))).toBe('step-end');
		expect(value(x, check('animKeyframeEasing', x.animKeyframeEasing(fx, 0)))).toBe('ease');
		expect(value(x, check('animKeyframeEasing', x.animKeyframeEasing(fx, -1)))).toBe('ease');
		expect(x.animKeyframeRead(fx, 2)).toBeLessThan(0);
	});
});
