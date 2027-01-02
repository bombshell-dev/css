import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

function setup(css: string) {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const classes = (el: number, value: string) =>
		doc.tree.setAttribute(el, { localName: 'class', value });
	const add = (value: string, before: number | null = null) => {
		const el = doc.tree.createElement('div', HTML, []);
		classes(el, value);
		doc.tree.insert(html, el, before);
		return el;
	};
	/** The events as `type name@element elapsed`. */
	const take = () =>
		doc
			.takeAnimationEvents()
			.map(
				(e) =>
					`${e.type} ${'animationName' in e ? e.animationName : e.propertyName}@${e.element} ${e.elapsedTime}`,
			);
	const frame = (t: number) => {
		doc.setTime(t);
		doc.update();
		return take();
	};
	return { doc, html, add, classes, take, frame };
}

const KEYFRAMES = '@keyframes k { from { left: 0px } } @keyframes j { from { top: 0px } }';

describe('animation events', () => {
	it('fires start, iteration and end', () => {
		const { add, frame } = setup(`${KEYFRAMES} .a { animation: k 100ms 50ms 3 }`);
		const a = add('a');
		expect(frame(0)).toEqual([]);
		expect(frame(0)).toEqual([]);
		expect(frame(49)).toEqual([]);
		expect(frame(50)).toEqual([`animationstart k@${a} 0`]);
		expect(frame(149)).toEqual([]);
		expect(frame(160)).toEqual([`animationiteration k@${a} 0.1`]);
		expect(frame(250)).toEqual([`animationiteration k@${a} 0.2`]);
		expect(frame(400)).toEqual([`animationend k@${a} 0.3`]);
		expect(frame(500)).toEqual([]);
	});

	it('fires one iteration for a frame that passes several, and both ends for one that passes all', () => {
		const { add, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms infinite } .b { animation: j 50ms 10ms }`,
		);
		const a = add('a');
		const b = add('b');
		frame(0);
		expect(frame(0)).toEqual([`animationstart k@${a} 0`]);
		expect(frame(350)).toEqual([
			`animationstart j@${b} 0`,
			`animationend j@${b} 0.05`,
			`animationiteration k@${a} 0.3`,
		]);
	});

	it('starts a negative delay part way, and fires start and end for an empty duration', () => {
		const { add, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms -30ms } .b { animation: j 0s }`,
		);
		const a = add('a');
		const b = add('b');
		frame(0);
		expect(frame(0)).toEqual([
			`animationstart k@${a} 0.03`,
			`animationstart j@${b} 0`,
			`animationend j@${b} 0`,
		]);
	});

	it('fires nothing while paused, and a cancel with the time it had run', () => {
		const { add, classes, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms } .p { animation-play-state: paused }`,
		);
		const a = add('a');
		frame(0);
		expect(frame(0)).toEqual([`animationstart k@${a} 0`]);
		classes(a, 'a p');
		frame(40);
		expect(frame(40)).toEqual([]);
		expect(frame(900)).toEqual([]);
		classes(a, '');
		expect(frame(950)).toEqual([`animationcancel k@${a} 0.04`]);
	});

	it('cancels nothing that has not begun or has ended', () => {
		const { add, classes, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms } .b { animation: j 1s }`,
		);
		const a = add('a');
		frame(0);
		frame(0);
		frame(100);
		const b = add('b');
		frame(110);
		classes(a, '');
		classes(b, '');
		expect(frame(110)).toEqual([`animationstart j@${b} 0`, `animationcancel j@${b} 0`]);
		classes(b, 'b');
		frame(120);
		classes(b, '');
		frame(120);
		classes(b, 'b');
		expect(frame(120)).toEqual([]);
	});

	it('goes back into the active phase when a longer delay or duration puts the end ahead', () => {
		const { add, classes, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms } .l { animation-duration: 500ms } .d { animation-delay: 900ms }`,
		);
		const a = add('a');
		frame(0);
		frame(0);
		expect(frame(200)).toEqual([`animationend k@${a} 0.1`]);
		classes(a, 'a l');
		frame(200);
		expect(frame(210)).toEqual([`animationstart k@${a} 0.5`]);
		classes(a, 'a d');
		frame(220);
		expect(frame(230)).toEqual([`animationend k@${a} 0`]);
	});

	it('fires run, start and end for a transition', () => {
		const { add, classes, frame } = setup(
			'.a { width: 0px; transition: width 100ms 50ms } .b { width: 10px }',
		);
		const a = add('a');
		frame(0);
		classes(a, 'a b');
		expect(frame(10)).toEqual([]);
		expect(frame(20)).toEqual([`transitionrun width@${a} 0`]);
		expect(frame(70)).toEqual([`transitionstart width@${a} 0`]);
		expect(frame(200)).toEqual([`transitionend width@${a} 0.1`]);
	});

	it('cancels a reversed transition and runs the one that replaces it', () => {
		const { add, classes, frame } = setup(
			'.a { width: 0px; transition: width 100ms linear } .b { width: 10px }',
		);
		const a = add('a');
		frame(0);
		classes(a, 'a b');
		frame(0);
		expect(frame(0)).toEqual([`transitionrun width@${a} 0`, `transitionstart width@${a} 0`]);
		frame(40);
		classes(a, 'a');
		expect(frame(50)).toEqual([`transitioncancel width@${a} 0.05`]);
		expect(frame(50)).toEqual([`transitionrun width@${a} 0`, `transitionstart width@${a} 0`]);
		expect(frame(100)).toEqual([`transitionend width@${a} 0.05`]);
	});

	it('names the longhand, and orders by time, then transitions, tree, and name or position', () => {
		const { doc, add, classes, frame } = setup(
			`${KEYFRAMES} .a { animation: k 100ms, j 100ms } .t { transition: width 100ms, margin-left 100ms, height 90ms } .t.u { width: 9px; margin: 9px; height: 9px }`,
		);
		const last = add('t');
		const first = add('t', last);
		doc.addStyleSheet('.t { width: 0px; height: 0px; margin: 0px }', { origin: 'user' });
		frame(0);
		classes(last, 'a t u');
		classes(first, 'a t u');
		frame(0);
		frame(0);
		const ends = (el: number) => [
			`transitionend margin-left@${el} 0.1`,
			`transitionend width@${el} 0.1`,
		];
		const anims = (el: number) => [`animationend k@${el} 0.1`, `animationend j@${el} 0.1`];
		const events = frame(100);
		expect(events.filter((e) => e.includes('0.1'))).toEqual(
			[ends(first), ends(last), anims(first), anims(last)].flat(),
		);
		expect(events.slice(0, 2)).toEqual([
			`transitionend height@${first} 0.09`,
			`transitionend height@${last} 0.09`,
		]);
	});

	it('cancels when an element is removed, and starts over when it is back', () => {
		const { doc, html, add, frame, take } = setup(
			`${KEYFRAMES} .a { animation: k 100ms infinite }`,
		);
		const a = add('a');
		frame(0);
		frame(0);
		doc.tree.remove(a);
		doc.update();
		expect(take()).toEqual([`animationcancel k@${a} 0`]);
		expect(doc.animating).toBe(false);
		doc.tree.insert(html, a, null);
		frame(60);
		expect(frame(70)).toEqual([`animationstart k@${a} 0`]);
		// Back before the next frame, but not moved.
		doc.tree.remove(a);
		doc.tree.insert(html, a, null);
		expect(frame(90)).toEqual([`animationcancel k@${a} 0`]);
		expect(frame(100)).toEqual([`animationstart k@${a} 0`]);
		doc.tree.move(html, a, null);
		expect(frame(110)).toEqual([]);
		// The frame that is past its end comes before the restyle.
		doc.tree.remove(a);
		doc.setTime(900);
		expect(take()).toEqual([`animationcancel k@${a} 0.01`]);
	});

	it('ends a transition for good when its element is removed', () => {
		const { doc, html, add, classes, frame, take } = setup(
			'.a { width: 0px; transition: width 100ms linear } .b { width: 10px }',
		);
		const a = add('a');
		frame(0);
		classes(a, 'a b');
		frame(0);
		frame(0);
		frame(40);
		doc.tree.remove(a);
		doc.setTime(50);
		doc.tree.insert(html, a, null);
		doc.update();
		expect(take()).toEqual([`transitioncancel width@${a} 0.04`]);
		expect(doc.computedStyle(a).getPropertyValue('width')).toBe('10px');
		expect(frame(60)).toEqual([]);
		expect(doc.animating).toBe(false);
	});

	it('cancels a transition whose element is removed before its first frame', () => {
		const { doc, add, classes, frame } = setup(
			'.a { width: 0px; transition: width 100ms linear } .b { width: 10px }',
		);
		const a = add('a');
		frame(0);
		classes(a, 'a b');
		doc.update();
		doc.update();
		doc.tree.remove(a);
		expect(frame(16)).toEqual([
			`transitionrun width@${a} 0`,
			`transitionstart width@${a} 0`,
			`transitioncancel width@${a} 0`,
		]);
	});

	it.each(['own', "parent's"])('cancels for its %s display: none, in composite order', (whose) => {
		const { doc, add, classes, frame } = setup(
			`${KEYFRAMES} .a { opacity: 0; width: 0px; transition: width 1s, opacity 1s } .b { opacity: 1; width: 9px; animation: k 1s, j 1s } .n { display: none }`,
		);
		const parent = add('');
		const a = add('a');
		doc.tree.move(parent, a, null);
		frame(0);
		classes(a, 'a b');
		frame(0);
		frame(0);
		frame(40);
		if (whose === 'own') classes(a, 'a b n');
		else classes(parent, 'n');
		expect(frame(50)).toEqual([
			`transitioncancel opacity@${a} 0.05`,
			`transitioncancel width@${a} 0.05`,
			`animationcancel k@${a} 0.05`,
			`animationcancel j@${a} 0.05`,
		]);
		classes(a, 'a b');
		classes(parent, '');
		frame(60);
		expect(frame(60)).toEqual([`animationstart k@${a} 0`, `animationstart j@${a} 0`]);
	});

	it("cancels in animation-name's order, whichever came first", () => {
		const { add, classes, frame } = setup(
			`${KEYFRAMES} .a { animation: k 1s } .b { animation: j 1s, k 1s }`,
		);
		const a = add('a');
		frame(0);
		classes(a, 'b');
		frame(0);
		frame(0);
		classes(a, '');
		expect(frame(10)).toEqual([`animationcancel j@${a} 0.01`, `animationcancel k@${a} 0.01`]);
	});

	it('runs a transition that one style read starts and the next cancels', () => {
		const { doc, add, classes, take, frame } = setup(
			`${KEYFRAMES} .a { width: 0px; height: 0px; transition: width 1s, height 1s 1s } .b { width: 9px; height: 9px; animation: k 1s }`,
		);
		const a = add('a');
		frame(0);
		frame(0);
		for (const c of ['a b', '']) {
			classes(a, c);
			doc.computedStyle(a);
		}
		expect(take()).toEqual([
			`transitionrun height@${a} 0`,
			`transitionrun width@${a} 0`,
			`transitionstart width@${a} 0`,
			`transitioncancel height@${a} 0`,
			`transitioncancel width@${a} 0`,
		]);
	});

	it("keeps a released element's events from the next one with its id", () => {
		const { doc, add, frame, take } = setup(`${KEYFRAMES} .a { animation: k 100ms }`);
		const a = add('a');
		const b = add('a');
		frame(0);
		doc.setTime(0);
		doc.tree.release(a);
		expect(add('a')).toBe(a);
		expect(take()).toEqual([`animationstart k@${b} 0`]);
		expect(frame(50)).toEqual([]);
		expect(frame(60)).toEqual([`animationstart k@${a} 0`]);
		doc.setTime(100);
		doc.tree.release(b);
		doc.update();
		expect(take()).toEqual([]);
	});

	it('keeps events until they are taken, and forgets them with the tree', () => {
		const { doc, add, frame, take } = setup(`${KEYFRAMES} .a { animation: k 100ms }`);
		const els = Array.from({ length: 40 }, () => add('a'));
		frame(0);
		doc.setTime(0);
		doc.setTime(Number.NaN);
		doc.setTime(100);
		expect(take()).toEqual([
			...els.map((el) => `animationstart k@${el} 0`),
			...els.map((el) => `animationend k@${el} 0.1`),
		]);
		add('a');
		frame(0);
		doc.setTime(0);
		doc.tree.createRoot(false);
		expect(take()).toEqual([]);
	});

	it('takes the frames between two calls as one', () => {
		const { doc, add, classes, take } = setup(
			`${KEYFRAMES} .a { animation: k 100ms infinite } .t { opacity: 0; transition: opacity 100ms } .t.u { opacity: 1 }`,
		);
		const run = (...times: number[]) => {
			for (const t of times) {
				doc.setTime(t);
				doc.update();
			}
		};
		const a = add('a');
		const t = add('t');
		run(0, 0, 110, 210);
		// The first call reports what is running.
		expect(take()).toEqual([`animationstart k@${a} 0`]);
		classes(t, 't u');
		run(220, 220);
		expect(take()).toEqual([`transitionrun opacity@${t} 0`, `transitionstart opacity@${t} 0`]);
		run(310);
		run(410, 510);
		// The transition ended in a frame that was not taken, so retargeting it cancels nothing.
		classes(t, 't');
		run(520);
		expect(take()).toEqual([
			`animationiteration k@${a} 0.3`,
			`transitionend opacity@${t} 0.1`,
			`animationiteration k@${a} 0.5`,
		]);
	});

	it('piles nothing up in a host that never takes events, or stops', () => {
		const { doc, add, take } = setup(`${KEYFRAMES} .a { animation: k 1ms infinite }`);
		const a = add('a');
		let time = 0;
		const run = () => {
			for (let i = 0; i < 500; i++) {
				const b = add('a');
				doc.update();
				doc.setTime(++time);
				doc.tree.remove(b);
				doc.setTime(++time);
			}
		};
		run();
		expect(take()).toEqual([`animationstart k@${a} 0`]);
		run();
		// The frame after the call queues its own, with one element's start and cancel; the other 999 count as one.
		expect(take().map((e) => e.split(' ')[0])).toEqual([
			'animationiteration',
			'animationstart',
			'animationcancel',
			'animationiteration',
		]);
	});
});

describe('animation events of what a script does', () => {
	type Document = StyleDocument['animations'];
	/** What Chromium fires when a script does this to a CSS animation (and a transition) 30ms into its 100ms. */
	const CASES: [name: string, act: (x: Document, a: number) => void, events: string[]][] = [
		['cancel', (x, a) => x.cancel(a), ['cancel 0.03']],
		['cancel twice', (x, a) => (x.cancel(a), x.cancel(a)), ['cancel 0.03']],
		['cancel and play', (x, a) => (x.cancel(a), x.play(a)), ['cancel 0.03', 'begin 0']],
		['cancel, play and cancel', (x, a) => (x.cancel(a), x.play(a), x.cancel(a)), ['cancel 0.03']],
		['seek and cancel', (x, a) => (x.setCurrentTime(a, 60), x.cancel(a)), ['cancel 0.06']],
		['finish', (x, a) => x.finish(a), ['end 0.1']],
		['remove the effect', (x, a) => x.setEffect(a, null), ['end 0.1']],
		['remove the effect and cancel', (x, a) => (x.setEffect(a, null), x.cancel(a)), ['end 0.1']],
		[
			'remove the effect and put it back',
			(x, a) => {
				const e = x.getEffect(a);
				x.setEffect(a, null);
				x.setEffect(a, e);
			},
			['end 0.1', 'start 0.1'],
		],
		[
			'cancel and remove the effect',
			(x, a) => (x.cancel(a), x.setEffect(a, null)),
			['cancel 0.03'],
		],
		['give the effect away', (x, a) => void x.create(x.getEffect(a)), ['end 0.1']],
		['add a delay', (x, a) => x.setTiming(x.getEffect(a)!, { delay: 50 }), ['end 0']],
		['remove the timeline', (x, a) => x.setTimeline(a, null), ['cancel 0']],
		['reverse', (x, a) => x.reverse(a), []],
	];
	const start = (kind: 'animation' | 'transition') => {
		const all = setup(
			`${KEYFRAMES} .a { animation: k 100ms } .t { left: 0px; transition: left 100ms } .u { left: 9px }`,
		);
		const el = all.add(kind === 'animation' ? 'a' : 't');
		all.frame(0);
		if (kind === 'transition') all.classes(el, 't u');
		all.frame(0);
		all.frame(0);
		all.frame(30);
		const [a] = all.doc.animations.list(el) as [number];
		const name = `${kind === 'animation' ? 'k' : 'left'}@${el}`;
		const expected = (events: string[]) =>
			events.flatMap((e) => {
				const [type, time] = e.split(' ') as [string, string];
				const types =
					type !== 'begin' ? [type] : kind === 'animation' ? ['start'] : ['run', 'start'];
				return types.map((t) => `${kind}${t} ${name} ${time}`);
			});
		return { ...all, a, el, expected };
	};

	for (const kind of ['animation', 'transition'] as const) {
		for (const [name, act, events] of CASES) {
			it(`${kind}: ${name}`, () => {
				const { doc, a, frame, expected } = start(kind);
				act(doc.animations, a);
				expect([...frame(30), ...frame(31), ...frame(32)]).toEqual(expected(events));
			});
		}

		it(`${kind}: cancels once when style lets go of a canceled one`, () => {
			const { doc, a, el, frame, classes, expected } = start(kind);
			doc.animations.cancel(a);
			classes(el, '');
			expect([...frame(30), ...frame(31)]).toEqual(expected(['cancel 0.03']));
		});
	}

	it('leaves out script animations', () => {
		const { doc, add, frame } = setup('');
		const el = add('');
		const x = doc.animations;
		const a = x.create(
			x.createEffect(el, { keyframes: [{ properties: { left: '1px' } }], duration: 10 }),
		);
		x.play(a);
		expect([...frame(0), ...frame(0), ...frame(5)]).toEqual([]);
		x.cancel(a);
		x.play(a);
		expect([...frame(5), ...frame(50)]).toEqual([]);
	});
});
