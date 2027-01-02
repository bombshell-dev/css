import { describe, expect, it } from 'vitest';
import {
	AnimationError,
	Dirty,
	serializeValue,
	StoreError,
	StyleDocument,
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
	/** An animation of el's width from 0 to 100px, played. */
	const grow = (timing: AnimationTimingOptions = { duration: 100 }) => {
		const a = animations.create(el, {
			keyframes: [{ style: 'width: 0px' }, { style: 'width: 100px' }],
			...timing,
		});
		animations.play(a);
		return a;
	};
	const changes = () => animations.takeChanges().map((c) => `${c.type} ${c.animation}`);
	return { doc, html, el, add, frame, get, animations, grow, changes };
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
		const { doc, el, frame, get, animations, changes } = setup('.a { width: 7px }');
		frame(0);
		const a = animations.create(el, {
			keyframes: [{ style: 'width: 0px' }, { style: 'width: 100px' }],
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
			element: el,
			currentTime: 50,
			startTime: 10,
			pending: false,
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
		const { frame, get, animations, grow } = setup('.a { width: 10px }');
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
		const { timing, endTime } = animations.read(a);
		expect(timing).toMatchObject({
			delay: 50,
			iterations: Infinity,
			composite: 'add',
			fill: 'auto',
		});
		expect(endTime).toBe(Infinity);
		// Only what is given changes: the easing stays.
		animations.setTiming(a, { delay: 0, direction: 'normal' });
		expect(get('width')).toBe('110px');
	});

	it('spaces keyframes, and takes their easing and composite', () => {
		const { el, frame, get, animations } = setup('.a { width: 10px }');
		frame(0);
		const a = animations.create(el, {
			keyframes: [
				{ style: 'width: 0px', easing: 'step-end' },
				{ style: 'width: 20px; height: 1px !important; nope: 1' },
				{ style: 'width: 40px', composite: 'add' },
			],
			duration: 100,
		});
		animations.play(a);
		frame(0);
		frame(49);
		expect(get('width')).toBe('0px');
		frame(75);
		expect(get('width')).toBe('35px');
		animations.setKeyframes(a, [{ style: 'width: 90px' }]);
		frame(50);
		expect(get('width')).toBe('50px');
	});

	it('runs above CSS animations, and lists both in composite order', () => {
		const { doc, html, el, add, frame, get, animations, grow } = setup(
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
		expect(all.map((a) => animations.read(a).element)).toEqual([el, el, later, el]);
		expect(animations.list(html)).toEqual([]);
	});

	it('keeps what a script sets on a CSS animation', () => {
		const { doc, el, frame, get, animations } = setup(
			`@keyframes k { from { width: 0px } to { width: 100px } }
			.a { animation: k 100ms linear }
			.b { animation-play-state: paused; animation-duration: 400ms; animation-delay: -10ms }`,
		);
		frame(0);
		frame(0);
		const [a] = animations.list(el) as [number];
		animations.pause(a);
		animations.play(a);
		animations.setTiming(a, { duration: 200 });
		animations.setKeyframes(a, [{ style: 'height: 0px' }, { style: 'height: 100px' }]);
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
		const { doc, el, frame, get, animations } = setup(
			'.a { width: 10px; font-size: 10px; --x: 0 }',
		);
		frame(0);
		const a = animations.create(el, {
			keyframes: [{ style: 'width: 2em; --x: 1; padding-inline-start: 3px; color: red' }],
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
		const { doc, html, el, add, frame, get, animations, grow } = setup();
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
		expect(animations.read(a).element).toBeNull();
		animations.setElement(a, next);
		expect(animations.list(next)).toEqual([a, b].sort());
		animations.setElement(a, null);
		animations.release(a);
		frame(100);
		expect(doc.animating).toBe(false);
	});

	it('throws for what the DOM would, and changes nothing', () => {
		const { html, el, doc, frame, get, animations, grow } = setup();
		const text = doc.tree.createText('x');
		doc.tree.insert(html, text, null);
		expect(() => animations.create(text, { keyframes: [] })).toThrow(StoreError);
		const a = grow({ duration: 100, iterations: Infinity });
		expect(reason(() => animations.reverse(a))).toBe('state');
		frame(0);
		frame(50);
		for (const easing of ['nope', '', ' ', 'ease, linear', 'inherit', 'var(--x)']) {
			expect(reason(() => animations.setTiming(a, { easing, duration: 1 }))).toBe('value');
			expect(reason(() => animations.setKeyframes(a, [{ style: '' }, { style: '', easing }]))).toBe(
				'value',
			);
		}
		for (const timing of [
			{ duration: -1 },
			{ iterations: Number.NaN },
			{ delay: Infinity },
			{ iterationStart: -1 },
			{ fill: 'x' as 'none' },
		]) {
			expect(reason(() => animations.create(el, { keyframes: [], ...timing }))).toBe('value');
		}
		for (const offsets of [[0.5, 0.2], [2], [-1], [Number.NaN]]) {
			const keyframes = offsets.map((offset) => ({ offset, style: '' }));
			expect(reason(() => animations.setKeyframes(a, keyframes))).toBe('value');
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
