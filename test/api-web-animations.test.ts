import { describe, expect, it } from 'vitest';
import {
	AnimationError,
	Dirty,
	serializeValue,
	StoreError,
	StyleDocument,
	type AnimationEffectOptions,
	type AnimationTimingOptions,
} from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

function setup(css = '') {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const add = (parent: number, name: string) => {
		const n = doc.tree.createElement('div', HTML, [attr('class', name)]);
		doc.tree.insert(parent, n, null);
		return n;
	};
	const el = add(html, 'a');
	const frame = (t: number) => {
		doc.setTime(t);
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const get = (p: string, node = el) => {
		doc.update();
		return doc.computedStyle(node).getPropertyValue(p);
	};
	const { animations } = doc;
	/** An animation of node whose effect nothing else holds. */
	const make = (node: number | null, options: AnimationEffectOptions) => {
		const effect = animations.createEffect(node, options);
		const a = animations.create(effect);
		animations.releaseEffect(effect);
		return a;
	};
	const fx = (a: number) => animations.getEffect(a)!;
	/** An animation of el's width from 0 to 100px, played. */
	const grow = (timing: AnimationTimingOptions = { duration: 100 }) => {
		const a = make(el, {
			keyframes: [{ properties: { width: '0px' } }, { properties: { width: '100px' } }],
			...timing,
		});
		animations.play(a);
		return a;
	};
	const changes = () => animations.takeChanges().map((c) => `${c.type} ${c.animation}`);
	return { doc, html, el, add, frame, get, animations, make, fx, grow, changes };
}

const reason = (f: () => unknown) => {
	try {
		f();
	} catch (error) {
		if (error instanceof AnimationError) return error.reason;
		throw error;
	}
	return undefined;
};

describe('StyleDocument.animations', () => {
	it('is idle until played, then runs from the next frame', () => {
		const { doc, el, frame, get, animations, changes, make, fx } = setup('.a { width: 7px }');
		frame(0);
		const a = make(el, {
			keyframes: [{ properties: { width: '0px' } }, { properties: { width: '100px' } }],
			duration: 100,
		});
		expect(animations.read(a)).toMatchObject({ playState: 'idle', currentTime: null });
		expect(get('width')).toBe('7px');
		animations.play(a);
		expect(doc.animating).toBe(true);
		expect(animations.read(a)).toMatchObject({ playState: 'running', pending: true });
		expect(get('width')).toBe('0px');
		expect(changes()).toEqual([]);
		frame(10);
		expect(changes()).toEqual([`ready ${a}`]);
		expect(frame(60)).toContain(el);
		expect(get('width')).toBe('50px');
		expect(animations.read(a)).toMatchObject({
			kind: 'script',
			name: null,
			timeline: 'document',
			currentTime: 50,
			startTime: 10,
			pending: false,
		});
		expect(animations.readEffect(fx(a))).toMatchObject({
			element: el,
			localTime: 50,
			progress: 0.5,
			currentIteration: 0,
			activeDuration: 100,
			endTime: 100,
		});
		frame(110);
		expect(changes()).toEqual([`finish ${a}`]);
		expect(get('width')).toBe('7px');
		expect(doc.animating).toBe(false);
	});

	it('pauses, seeks, reverses, finishes and cancels', () => {
		const { frame, get, animations, grow, changes } = setup('.a { width: 7px }');
		frame(0);
		const a = grow({ duration: 100, fill: 'both' });
		frame(0);
		frame(20);
		animations.pause(a);
		frame(30);
		frame(90);
		expect(get('width')).toBe('30px');
		expect(animations.read(a)).toMatchObject({ playState: 'paused', startTime: null });
		animations.setCurrentTime(a, 80);
		expect(get('width')).toBe('80px');
		animations.reverse(a);
		frame(100);
		frame(120);
		expect(get('width')).toBe('60px');
		expect(animations.read(a).playbackRate).toBe(-1);
		animations.setPlaybackRate(a, 2);
		animations.updatePlaybackRate(a, 1);
		frame(120);
		frame(130);
		expect(get('width')).toBe('70px');
		animations.setStartTime(a, 100);
		expect(get('width')).toBe('30px');
		changes();
		animations.finish(a);
		expect(changes()).toEqual([`finish ${a}`]);
		expect(get('width')).toBe('100px');
		animations.cancel(a);
		expect(changes()).toEqual([`cancel ${a}`]);
		expect(get('width')).toBe('7px');
		animations.cancel(a);
		expect(changes()).toEqual([]);
	});

	it('applies delay, iterations, direction, easing and composite', () => {
		const { frame, get, animations, grow, fx } = setup('.a { width: 10px }');
		frame(0);
		const a = grow({
			delay: 50,
			duration: 100,
			iterations: Infinity,
			direction: 'alternate',
			composite: 'add',
			easing: 'steps(2, start)',
		});
		frame(0);
		frame(25);
		expect(get('width')).toBe('10px');
		frame(60);
		expect(get('width')).toBe('60px');
		frame(160);
		expect(get('width')).toBe('110px');
		const { timing, endTime } = animations.readEffect(fx(a));
		expect(timing).toMatchObject({
			delay: 50,
			iterations: Infinity,
			composite: 'add',
			fill: 'auto',
		});
		expect(endTime).toBe(Infinity);
		// Only what is given changes: the easing stays.
		animations.setTiming(fx(a), { delay: 0, direction: 'normal' });
		expect(get('width')).toBe('110px');
	});

	it('spaces keyframes, and takes their easing and composite', () => {
		const { el, frame, get, animations, make, fx } = setup('.a { width: 10px }');
		frame(0);
		const a = make(el, {
			keyframes: [
				{ properties: { width: '0px' }, easing: 'step-end' },
				{ properties: { width: '20px', height: '1px !important', nope: '1' } },
				{ properties: { width: '40px' }, composite: 'add' },
			],
			duration: 100,
		});
		animations.play(a);
		frame(0);
		frame(49);
		expect(get('width')).toBe('0px');
		frame(75);
		expect(get('width')).toBe('35px');
		animations.setKeyframes(fx(a), [{ properties: { width: '90px' } }]);
		frame(50);
		expect(get('width')).toBe('50px');
	});

	it('runs above CSS animations, and lists both in composite order', () => {
		const { doc, html, el, add, frame, get, animations, grow, fx } = setup(
			`@keyframes k { from { width: 1px } to { width: 1px } }
			.a, .c { animation: k 100ms; height: 0px; transition: height 100ms }
			.b { height: 10px }`,
		);
		const later = add(html, 'c');
		frame(0);
		const script = grow();
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(0);
		frame(50);
		expect(get('width')).toBe('50px');
		const list = animations.list(el);
		expect(list.map((a) => animations.read(a)).map((s) => [s.kind, s.name])).toEqual([
			['css-transition', 'height'],
			['css-animation', 'k'],
			['script', null],
		]);
		expect(list[2]).toBe(script);
		expect(animations.list(el)).toEqual(list);
		const all = animations.list(0, { subtree: true });
		expect(all.map((a) => animations.readEffect(fx(a)).element)).toEqual([el, el, later, el]);
		expect(animations.list(html)).toEqual([]);
	});

	it('keeps what a script sets on a CSS animation', () => {
		const { doc, el, frame, get, animations, fx } = setup(
			`@keyframes k { from { width: 0px } to { width: 100px } }
			.a { animation: k 100ms linear }
			.b { animation-play-state: paused; animation-duration: 400ms; animation-delay: -10ms }`,
		);
		frame(0);
		frame(0);
		const [a] = animations.list(el) as [number];
		animations.pause(a);
		animations.play(a);
		animations.setTiming(fx(a), { duration: 200 });
		animations.setKeyframes(fx(a), [
			{ properties: { height: '0px' } },
			{ properties: { height: '100px' } },
		]);
		frame(0);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(0);
		frame(90);
		expect(get('height')).toBe('50px');
		expect(get('width')).toBe('auto');
		expect(animations.read(a).playState).toBe('running');
	});

	it('reports and keeps a CSS animation that style cancels while it is held', () => {
		const { doc, el, frame, animations, changes } = setup(
			'@keyframes k { from { width: 0px } } .a { animation: k 100ms }',
		);
		frame(0);
		frame(10);
		const [a] = animations.list(el) as [number];
		doc.tree.setAttribute(el, attr('class', ''));
		frame(20);
		expect(changes()).toEqual([`cancel ${a}`]);
		expect(animations.read(a)).toMatchObject({
			kind: 'css-animation',
			name: 'k',
			playState: 'idle',
		});
		animations.release(a);
		expect(reason(() => animations.read(a))).toBe('released');
	});

	it('runs a released animation to its end, then reuses its number', () => {
		const { doc, el, frame, get, animations, grow, changes } = setup('.a { width: 7px }');
		frame(0);
		const a = grow();
		frame(0);
		animations.release(a);
		frame(50);
		expect(get('width')).toBe('50px');
		expect(doc.animating).toBe(true);
		expect(changes()).toEqual([]);
		// Still going, so its number isn't free, and it can be had again.
		expect(grow()).not.toBe(a);
		expect(animations.list(el)).toContain(a);
		animations.release(a);
		frame(100);
		expect(get('width')).not.toBe('7px');
		expect(grow()).toBe(a);
	});

	it('removes a filling animation once a later one replaces it, unless it persists', () => {
		const { el, frame, animations, grow, changes } = setup();
		frame(0);
		const fill = () => grow({ duration: 10, fill: 'forwards' });
		const [a, b, c] = [fill(), fill(), fill()];
		animations.persist(b);
		frame(0);
		changes();
		frame(20);
		expect(changes()).toEqual([`finish ${a}`, `finish ${b}`, `finish ${c}`, `remove ${a}`]);
		expect(animations.read(a).replaceState).toBe('removed');
		expect(animations.list(el)).toEqual([b, c]);
	});

	it('holds no more animations than are in use, however many a host plays and releases', () => {
		const { frame, animations, grow } = setup();
		let most = 0;
		for (let t = 0; t < 2000; t += 10) {
			frame(t);
			const a = grow({ duration: 20, fill: 'forwards' });
			most = Math.max(most, a);
			animations.release(a);
		}
		expect(most).toBeLessThan(8);
	});

	it('gives the values that commitStyles writes', () => {
		const { doc, el, frame, get, animations, make } = setup(
			'.a { width: 10px; font-size: 10px; --x: 0 }',
		);
		frame(0);
		const a = make(el, {
			keyframes: [
				{ properties: { width: '2em', '--x': '1', 'padding-inline-start': '3px', color: 'red' } },
			],
			duration: 10,
			fill: 'forwards',
		});
		animations.play(a);
		frame(0);
		frame(10);
		const text = animations
			.committedStyles(a)
			.map((d) => `${d.property}: ${serializeValue(d.value)}`)
			.sort();
		expect(text).toEqual(['--x: 1', 'color: rgb(255, 0, 0)', 'padding-left: 3px', 'width: 20px']);
		doc.tree.setAttribute(el, attr('style', text.join(';')));
		animations.cancel(a);
		expect(get('width')).toBe('20px');
	});

	it('stops animating a released element, not the next one to get its number', () => {
		const { doc, html, el, add, frame, get, animations, grow, fx } = setup();
		frame(0);
		const a = grow({ duration: 100, iterations: Infinity });
		const loose = grow({ duration: 100, iterations: Infinity });
		animations.release(loose);
		frame(0);
		doc.tree.release(el);
		const next = add(html, 'a');
		expect(next).toBe(el);
		const b = grow();
		frame(0);
		frame(50);
		expect(get('width', next)).toBe('50px');
		expect(animations.list(next)).toEqual([b]);
		expect(animations.readEffect(fx(a)).element).toBeNull();
		animations.setElement(fx(a), next);
		expect(animations.list(next)).toEqual([a, b].sort());
		animations.setElement(fx(a), null);
		animations.releaseEffect(fx(a));
		animations.release(a);
		frame(100);
		expect(doc.animating).toBe(false);
	});

	it('moves effects between animations, and reads them without one', () => {
		const { el, frame, get, animations, grow, changes } = setup('.a { width: 7px }');
		frame(0);
		const a = grow();
		frame(0);
		frame(50);
		changes();
		const effect = animations.getEffect(a)!;
		expect(animations.getEffect(a)).toBe(effect);
		const b = animations.create(null);
		expect(animations.getEffect(b)).toBeNull();
		animations.setCurrentTime(b, 20);
		animations.setEffect(b, effect);
		expect(animations.getEffect(a)).toBeNull();
		expect(animations.read(a).playState).toBe('finished');
		expect(animations.readEffect(effect)).toMatchObject({ localTime: 20, progress: 0.2 });
		expect(get('width')).toBe('20px');
		expect(animations.list(el)).toEqual([b]);
		animations.setEffect(b, null);
		expect(get('width')).toBe('7px');
		expect(animations.readEffect(effect)).toMatchObject({
			element: el,
			localTime: null,
			progress: null,
			endTime: 100,
		});
		// Each has its own number, and is freed on its own.
		animations.setEffect(a, effect);
		expect(animations.read(a).playState).toBe('running');
		expect(get('width')).toBe('50px');
		// It never ended, as far as promises go.
		expect(changes()).toEqual([]);
		animations.release(b);
		animations.release(a);
		frame(200);
		// The effect still tells its animation's time, and can make it go on.
		expect(animations.readEffect(effect).localTime).toBe(100);
		animations.setTiming(effect, { duration: 400 });
		frame(300);
		expect(get('width')).not.toBe('7px');
		frame(600);
		animations.releaseEffect(effect);
		expect(reason(() => animations.readEffect(effect))).toBe('released');
		expect(grow()).toBeLessThan(2);
	});

	it('replaces the effect of a CSS animation, which CSS then leaves alone but for its play state', () => {
		const { doc, el, frame, get, animations, changes } = setup(
			`@keyframes k { from { width: 0px } to { width: 100px } }
			.a { animation: k 100ms linear; width: 7px }
			.b { animation-play-state: paused; animation-duration: 400ms; animation-composition: add }`,
		);
		frame(0);
		frame(0);
		frame(50);
		const [a] = animations.list(el) as [number];
		const old = animations.getEffect(a)!;
		const next = animations.createEffect(el, {
			keyframes: [{ properties: { height: '0px' } }, { properties: { height: '100px' } }],
			duration: 200,
		});
		animations.setEffect(a, next);
		expect([get('width'), get('height')]).toEqual(['7px', '25px']);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(60);
		frame(70);
		frame(100);
		expect(get('height')).toBe('35px');
		expect(animations.readEffect(next).timing).toMatchObject({
			duration: 200,
			composite: 'replace',
		});
		animations.setEffect(a, null);
		doc.tree.setAttribute(el, attr('class', 'a'));
		changes();
		frame(110);
		expect(animations.read(a).playState).toBe('finished');
		expect(animations.keyframes(old)).toHaveLength(2);
		doc.tree.setAttribute(el, attr('class', ''));
		frame(120);
		expect(animations.read(a).playState).toBe('idle');
	});

	it('finishes, or runs again, as soon as the timing says so', () => {
		const { frame, animations, fx, grow, changes } = setup();
		frame(0);
		const a = grow({ duration: 100 });
		frame(0);
		frame(50);
		changes();
		animations.setTiming(fx(a), { duration: 25 });
		expect(animations.read(a)).toMatchObject({ playState: 'finished', currentTime: 50 });
		expect(changes()).toEqual([`finish ${a}`]);
		animations.setTiming(fx(a), { duration: 200 });
		expect(animations.read(a).playState).toBe('running');
		animations.setTiming(fx(a), { duration: 25 });
		animations.setTiming(fx(a), { duration: 200 });
		expect(changes()).toEqual([]);
	});

	it('runs without a timeline only as far as Web Animations has it', () => {
		const { doc, el, frame, get, animations, grow } = setup('.a { width: 7px }');
		frame(0);
		const a = grow();
		frame(0);
		frame(50);
		animations.setTimeline(a, null);
		expect(animations.read(a)).toMatchObject({
			timeline: null,
			playState: 'running',
			currentTime: null,
			startTime: 0,
		});
		expect(get('width')).toBe('7px');
		doc.setTime(doc.time);
		expect(doc.animating).toBe(false);
		animations.setTimeline(a, 'document');
		expect(get('width')).toBe('50px');

		const effect = animations.createEffect(el, {
			keyframes: [{ properties: { height: '100px' } }],
			duration: 100,
		});
		const b = animations.create(effect, { timeline: null });
		animations.setCurrentTime(b, 50);
		expect(animations.read(b)).toMatchObject({ playState: 'paused', currentTime: 50 });
		animations.setTimeline(b, 'document');
		expect(animations.read(b)).toMatchObject({ playState: 'paused', currentTime: 50 });
		animations.play(b);
		animations.setTimeline(b, null);
		frame(60);
		expect(animations.read(b).pending).toBe(true);
		animations.setTimeline(b, 'document');
		frame(70);
		expect(animations.read(b)).toMatchObject({ playState: 'running', startTime: 20 });
		// Nothing can move one that the host let go of.
		animations.setTimeline(a, null);
		animations.release(a);
		expect(animations.create(null)).toBe(a);
	});

	it("reads a CSS animation's keyframes and timing as the DOM's getKeyframes and getTiming", () => {
		const { frame, el, animations } = setup(
			`@keyframes k {
				from { width: 1px; animation-timing-function: step-end }
				from { height: 2em; margin: 1px; animation-timing-function: linear }
				from { width: 3px; animation-timing-function: steps(1) }
				50% { color: red; --x: 1; top: 1px !important; animation-composition: add }
				50%, 75% { --w: 9px; left: calc(var(--w) + var(--v)); padding: var(--v) }
				to { height: 4px; animation-duration: 1s }
			}
			.a { animation: k 2s 1s ease-in infinite; font-size: 10px; width: 5px; --w: 1px; --v: 2px }`,
		);
		frame(0);
		const [a] = animations.list(el) as [number];
		const effect = animations.getEffect(a)!;
		expect(animations.readEffect(effect).timing).toEqual({
			delay: 1000,
			endDelay: 0,
			fill: 'none',
			iterationStart: 0,
			iterations: Infinity,
			duration: 2000,
			direction: 'normal',
			easing: 'linear',
			composite: 'replace',
			iterationComposite: 'replace',
		});
		const at = (offset: number, rest: object) => ({
			offset,
			computedOffset: offset,
			easing: 'ease-in',
			composite: 'auto',
			...rest,
		});
		const box = (name: string, value: string) =>
			Object.fromEntries(
				['top', 'right', 'bottom', 'left'].map((side) => [`${name}-${side}`, value]),
			);
		const base = { color: 'canvastext', left: 'auto', ...box('padding', '0px') };
		const used = { left: '11px', ...box('padding', '2px') };
		expect(animations.keyframes(effect)).toEqual([
			at(0, { easing: 'steps(1)', properties: { width: '3px' } }),
			at(0, { easing: 'linear', properties: { height: '20px', ...box('margin', '1px') } }),
			at(0, { composite: 'replace', properties: base }),
			at(0.5, { composite: 'add', properties: { color: 'red' } }),
			at(0.5, { properties: used }),
			at(0.75, { properties: used }),
			at(1, {
				properties: {
					height: '4px',
					width: '5px',
					...base,
					...box('margin', '0px'),
				},
			}),
		]);
	});

	it('gives keyframes that were set as they were set', () => {
		const { frame, el, animations } = setup(
			'@keyframes k { to { width: 1px } } .a { animation: k 1s ease-in }',
		);
		frame(0);
		const [a] = animations.list(el) as [number];
		const effect = animations.getEffect(a)!;
		const keyframes = [
			{
				offset: null,
				easing: 'ease-out',
				composite: 'add' as const,
				properties: { '--x': 'a b', height: '1em' },
			},
		];
		animations.setKeyframes(effect, keyframes);
		frame(10);
		expect(animations.keyframes(effect)).toEqual([{ ...keyframes[0], computedOffset: 1 }]);
		expect(animations.keyframes(animations.createEffect(null))).toEqual([]);
	});

	it("reads a transition's keyframes and easing, and lists transitions by generation, then name", () => {
		const { doc, el, frame, animations } = setup(
			`.a { width: 0px; top: 0px; left: 0px; transition: 1s steps(2, end) }
			.a { transition-property: width, top, left }
			.b { width: 10px; left: 1em } .c { top: 10px }`,
		);
		frame(0);
		doc.tree.setAttribute(el, attr('class', 'a c'));
		frame(0);
		doc.tree.setAttribute(el, attr('class', 'a b c'));
		frame(10);
		const list = animations.list(el);
		expect(list.map((a) => animations.read(a).name)).toEqual(['top', 'left', 'width']);
		const effect = animations.getEffect(list[1]!)!;
		expect(animations.readEffect(effect).timing.easing).toBe('steps(2)');
		const frames = { easing: 'linear', composite: 'auto' };
		expect(animations.keyframes(effect)).toEqual([
			{ offset: 0, computedOffset: 0, ...frames, properties: { left: '0px' } },
			{ offset: 1, computedOffset: 1, ...frames, properties: { left: '16px' } },
		]);
	});

	it('takes the properties of a keyframe in any order, each value on its own', () => {
		const { frame, get, el, animations, make } = setup('.a { --a: 0; --b: 0 }');
		frame(0);
		const a = make(el, {
			keyframes: [
				{
					properties: {
						'margin-left': '1px',
						'margin-inline-start': '2px',
						margin: '3px',
						'border-top': '4px solid',
						'border-width': '5px',
						border: '6px solid',
						width: '7px; height: 7px',
						height: '8px',
						'max-width': '9px !important',
						'--a': 'x; y',
						'--b': '(x; y)',
						nope: '1px',
						'min-width': '',
						'animation-composition': 'add',
						'animation-timing-function': 'step-end',
					},
				},
			],
			duration: 1,
			fill: 'both',
		});
		animations.finish(a);
		expect(animations.keyframes(animations.getEffect(a)!)[0]).toMatchObject({
			composite: 'auto',
			easing: 'linear',
		});
		expect(
			['margin-left', 'margin-top', 'border-top-width', 'border-left-width'].map((p) => get(p)),
		).toEqual(['1px', '3px', '4px', '5px']);
		expect(['width', 'height', 'max-width', '--a', '--b'].map((p) => get(p))).toEqual([
			'auto',
			'8px',
			'none',
			'0',
			'(x; y)',
		]);
	});

	it('cancels a CSS animation whose @keyframes goes away', () => {
		const { doc, el, frame, animations, changes } = setup('.a { animation: k 1s }');
		const sheet = doc.addStyleSheet('@keyframes k { to { width: 1px } }');
		frame(0);
		const [a] = animations.list(el) as [number];
		doc.replaceStyleSheet(sheet, '');
		frame(10);
		expect(changes()).toEqual([`ready ${a}`, `cancel ${a}`]);
		expect(animations.list(el)).toEqual([]);
	});

	it('pauses once, and keeps a pending rate when canceled', () => {
		const { frame, animations, grow, changes } = setup();
		frame(0);
		const a = grow();
		frame(0);
		animations.pause(a);
		frame(10);
		changes();
		animations.pause(a);
		expect(animations.read(a).pending).toBe(false);
		animations.play(a);
		frame(10);
		animations.reverse(a);
		animations.cancel(a);
		expect(animations.read(a).playbackRate).toBe(-1);
	});

	it('reports the finishes of a frame by when they were due, then by composite order', () => {
		const { frame, animations, grow, changes } = setup();
		frame(0);
		const [a, b, c] = [30, 20, 30].map((duration) => grow({ duration })) as [
			number,
			number,
			number,
		];
		frame(0);
		changes();
		frame(100);
		expect(animations.takeChanges()).toEqual([
			{ animation: b, type: 'finish', time: 20 },
			{ animation: a, type: 'finish', time: 30 },
			{ animation: c, type: 'finish', time: 30 },
		]);
	});

	it('does not remove a finished animation that animates nothing', () => {
		const { el, frame, animations, make } = setup();
		frame(0);
		const a = make(el, { keyframes: [], duration: 1, fill: 'forwards' });
		animations.play(a);
		frame(0);
		frame(10);
		expect(animations.read(a)).toMatchObject({ playState: 'finished', replaceState: 'active' });
	});

	it("keeps a script's composite on a CSS animation until the animation's style changes", () => {
		const { doc, el, frame, animations, fx } = setup(
			'@keyframes k { to { width: 1px } } .a { animation: k 1s } .b { color: red } .c { animation-duration: 2s }',
		);
		frame(0);
		const [a] = animations.list(el) as [number];
		animations.setTiming(fx(a), { composite: 'add' });
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(10);
		expect(animations.readEffect(fx(a)).timing.composite).toBe('add');
		doc.tree.setAttribute(el, attr('class', 'a b c'));
		frame(20);
		expect(animations.readEffect(fx(a)).timing.composite).toBe('replace');
	});

	describe('with CSS transitions', () => {
		const px = (width: string) => ({ properties: { width } });
		/** el halfway through a transition of its width from 100px to 300px. */
		const halfway = (css = '') => {
			const all = setup(
				`.a { width: 100px; transition: width 100ms linear } .b { width: 300px } .c { width: 50px } ${css}`,
			);
			const { doc, el, frame, get } = all;
			const cls = (name: string) => doc.tree.setAttribute(el, attr('class', name));
			frame(0);
			cls('a b');
			frame(0);
			frame(10);
			frame(60);
			expect(get('width')).toBe('200px');
			return { ...all, cls };
		};
		const over = (all: ReturnType<typeof setup>, options: AnimationEffectOptions) => {
			const a = all.make(all.el, { duration: 1000, ...options });
			all.animations.play(a);
			return a;
		};

		it('shows a script animation over a running one, which goes on underneath', () => {
			const all = halfway();
			const a = over(all, { keyframes: [px('7px'), px('7px')] });
			expect(all.get('width')).toBe('7px');
			all.frame(70);
			expect(all.get('width')).toBe('7px');
			all.animations.cancel(a);
			expect(all.get('width')).toBe('220px');
		});

		it('adds to the style without the transition, as Chromium does', () => {
			const all = halfway();
			const a = over(all, { keyframes: [px('7px'), px('7px')], composite: 'add' });
			expect(all.get('width')).toBe('307px');
			expect(all.animations.committedStyles(a)).toMatchObject([
				{ property: 'width', value: { value: 307, unit: 'px' } },
			]);
		});

		it('shows a CSS animation that starts during one', () => {
			const { cls, get, frame } = halfway(
				'@keyframes k { from, to { width: 7px } } .k { animation: k 20ms }',
			);
			cls('a b k');
			expect(get('width')).toBe('7px');
			frame(70);
			expect(get('width')).toBe('7px');
			frame(95);
			expect(get('width')).toBe('270px');
		});

		it('leaves what an animation over one shows to an !important declaration', () => {
			const all = halfway('.b { width: 300px !important }');
			over(all, { keyframes: [px('7px'), px('7px')] });
			expect(all.get('width')).toBe('300px');
		});

		it('starts none when a script ends an animation, however it does', () => {
			const ends: Record<string, (all: ReturnType<typeof setup>, a: number) => void> = {
				cancel: ({ animations }, a) => animations.cancel(a),
				effect: ({ animations }, a) => animations.setEffect(a, null),
				keyframes: ({ animations, fx }, a) =>
					animations.setKeyframes(fx(a), [{ properties: { height: '1px' } }]),
				target: ({ animations, fx, html }, a) => animations.setElement(fx(a), html),
				timing: ({ animations, fx }, a) =>
					animations.setTiming(fx(a), { duration: 1, fill: 'none' }),
			};
			for (const [name, end] of Object.entries(ends)) {
				const all = setup(
					'.a { width: 100px; transition: width 100ms linear } .b { width: 300px }',
				);
				all.frame(0);
				const a = over(all, { keyframes: [px('5px'), px('5px')], fill: 'both' });
				all.frame(10);
				all.frame(20);
				expect(all.get('width'), name).toBe('5px');
				end(all, a);
				all.doc.tree.setAttribute(all.el, attr('class', 'a b'));
				expect(all.get('width'), name).toBe('300px');
				// A later change transitions again.
				all.frame(30);
				all.doc.tree.setAttribute(all.el, attr('class', 'a'));
				all.frame(30);
				all.frame(40);
				all.frame(90);
				expect(all.get('width'), name).toBe('200px');
			}
		});

		it('transitions a property whose animation was replaced and its replacement canceled', () => {
			const all = setup('.a { width: 100px; transition: width 100ms linear } .b { width: 300px }');
			const { animations, frame, get, doc, el } = all;
			frame(0);
			const a = over(all, { keyframes: [px('5px'), px('5px')], duration: 1, fill: 'both' });
			const b = over(all, { keyframes: [px('6px'), px('6px')], duration: 1, fill: 'both' });
			frame(0);
			frame(10);
			frame(20);
			expect(animations.read(a).replaceState).toBe('removed');
			animations.cancel(b);
			frame(30);
			doc.tree.setAttribute(el, attr('class', 'a b'));
			frame(40);
			frame(50);
			frame(100);
			expect(get('width')).toBe('200px');
		});

		it('cancels one that a script ended when style ends it, and not one that ran to its end', () => {
			for (const scripted of [true, false]) {
				const { animations, el, frame, changes, cls } = halfway();
				const [t] = animations.list(el) as [number];
				animations.play(t);
				if (scripted) animations.finish(t);
				else frame(150);
				frame(160);
				changes();
				cls('a');
				frame(160);
				expect(changes()).toEqual(scripted ? [`cancel ${t}`] : []);
			}
		});

		it('starts the next one over a finished one that fills', () => {
			const { animations, el, get, frame, cls } = halfway();
			const [t] = animations.list(el) as [number];
			animations.setTiming(animations.getEffect(t)!, { fill: 'both' });
			frame(200);
			expect(get('width')).toBe('300px');
			cls('a c');
			frame(200);
			frame(200);
			frame(250);
			expect(get('width')).toBe('175px');
		});

		it('turns around from what a script made of one', () => {
			const { animations, el, get, frame, cls } = halfway();
			const [t] = animations.list(el) as [number];
			animations.setKeyframes(animations.getEffect(t)!, [px('10em'), px('20em')]);
			expect(get('width')).toBe('240px');
			cls('a c');
			expect(get('width')).toBe('240px');
			frame(110);
			expect(Number.parseFloat(get('width'))).toBeLessThan(160);
		});
	});

	it('removes a finished animation that animates nothing when there is another', () => {
		const { el, frame, animations, make, grow } = setup();
		frame(0);
		const empty = make(el, { keyframes: [], duration: 1, fill: 'forwards' });
		animations.play(empty);
		const other = grow({ duration: 1, fill: 'forwards' });
		frame(0);
		frame(10);
		expect(animations.read(empty).replaceState).toBe('removed');
		expect(animations.read(other).replaceState).toBe('active');
	});

	it("gives a CSS animation's keyframes as computed values of physical properties", () => {
		const { el, frame, animations } = setup(
			`@keyframes k {
				from { inline-size: 2em; font-weight: bold; opacity: inherit }
				to { width: calc(1em + 2px); font-weight: initial; opacity: 50% }
			}
			.a { font-size: 20px; animation: k 1s }`,
		);
		frame(0);
		const [a] = animations.list(el) as [number];
		const values = () => animations.keyframes(animations.getEffect(a)!).map((k) => k.properties);
		expect(values()).toEqual([
			{ width: '40px', 'font-weight': '700', opacity: '1' },
			{ width: '22px', 'font-weight': '400', opacity: '0.5' },
		]);
		// A script's stay as they are given.
		animations.setKeyframes(animations.getEffect(a)!, [{ properties: { 'inline-size': '2em' } }]);
		expect(values()).toEqual([{ 'inline-size': '2em' }]);
	});

	it('asks for the frame that reports what a change between frames did', () => {
		const { doc, el, frame, animations, grow } = setup(
			'@keyframes k { from { width: 1px } } .k { animation: k 100ms }',
		);
		doc.tree.setAttribute(el, attr('class', 'k'));
		const ends: ((a: number) => void)[] = [
			(a) => animations.finish(a),
			(a) => animations.setCurrentTime(a, 100),
			(a) => animations.setStartTime(a, -1000),
			(a) => animations.setTiming(animations.getEffect(a)!, { duration: 1 }),
		];
		for (const end of ends) {
			doc.tree.setAttribute(el, attr('class', 'k'));
			frame(0);
			frame(0);
			frame(10);
			doc.takeAnimationEvents();
			end((animations.list(el) as [number])[0]);
			expect(doc.animating).toBe(true);
			frame(10);
			expect(doc.takeAnimationEvents().map((e) => e.type)).toEqual(['animationend']);
			expect(doc.animating).toBe(false);
			doc.tree.setAttribute(el, attr('class', ''));
			frame(10);
		}
		const first = grow({ fill: 'forwards' });
		animations.finish(first);
		animations.finish(grow({ fill: 'forwards' }));
		expect(doc.animating).toBe(true);
		frame(20);
		expect(animations.read(first).replaceState).toBe('removed');
		expect(doc.animating).toBe(false);
	});

	it('reports what became ready in the order of the calls', () => {
		const { frame, grow, animations, changes } = setup();
		frame(0);
		const [a, b, c] = [grow(), grow(), grow()] as [number, number, number];
		frame(0);
		changes();
		for (const x of [c, a, b]) animations.pause(x);
		frame(1);
		expect(changes()).toEqual([`ready ${c}`, `ready ${a}`, `ready ${b}`]);
	});

	it('lists nothing for an element outside the document', () => {
		const { doc, html, el, frame, animations, grow } = setup();
		frame(0);
		const a = grow();
		doc.tree.remove(el);
		expect(animations.list(el)).toEqual([]);
		expect(animations.read(a).playState).toBe('running');
		doc.tree.insert(html, el, null);
		expect(animations.list(el)).toEqual([a]);
	});

	it('throws for what the DOM would, and changes nothing', () => {
		const { html, el, doc, frame, get, animations, grow, fx } = setup();
		const text = doc.tree.createText('x');
		doc.tree.insert(html, text, null);
		expect(() => animations.createEffect(text, { keyframes: [] })).toThrow(StoreError);
		const a = grow({ duration: 100, iterations: Infinity });
		expect(reason(() => animations.reverse(a))).toBe('state');
		frame(0);
		frame(50);
		for (const easing of ['nope', '', ' ', 'ease, linear', 'inherit', 'var(--x)']) {
			expect(reason(() => animations.setTiming(fx(a), { easing, duration: 1 }))).toBe('value');
			expect(
				reason(() =>
					animations.setKeyframes(fx(a), [{ properties: {} }, { properties: {}, easing }]),
				),
			).toBe('value');
		}
		for (const timing of [
			{ duration: -1 },
			{ iterations: Number.NaN },
			{ delay: Infinity },
			{ iterationStart: -1 },
			{ fill: 'x' as 'none' },
		]) {
			expect(reason(() => animations.createEffect(el, { keyframes: [], ...timing }))).toBe('value');
		}
		for (const offsets of [[0.5, 0.2], [2], [-1], [Number.NaN]]) {
			const keyframes = offsets.map((offset) => ({ offset, properties: {} }));
			expect(reason(() => animations.setKeyframes(fx(a), keyframes))).toBe('value');
		}
		expect(reason(() => animations.finish(a))).toBe('state');
		expect(reason(() => animations.setCurrentTime(a, null))).toBe('value');
		expect(reason(() => animations.setPlaybackRate(a, Infinity))).toBe('value');
		expect(get('width')).toBe('50px');
		animations.release(a);
		for (const f of [
			() => animations.release(a),
			() => animations.play(a),
			() => animations.play(99),
		])
			expect(reason(f)).toBe('released');
	});
});
