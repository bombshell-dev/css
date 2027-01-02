import { describe, expect, it, vi } from 'vitest';
import { Dirty, StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

function setup(css: string) {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const el = doc.tree.createElement('div', HTML, [attr('class', 'a')]);
	doc.tree.insert(html, el, null);
	const frame = (t: number) => {
		doc.setTime(t);
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const px = (p: string) => Number.parseFloat(doc.computedStyle(el).getPropertyValue(p));
	return { doc, html, el, frame, px };
}

/** setup(), with the memory of the document's engine. */
function setupMeasured(css: string) {
	const { Instance } = WebAssembly;
	let memory: WebAssembly.Memory | undefined;
	const spy = vi.spyOn(WebAssembly, 'Instance').mockImplementation(function (module, imports) {
		const made = new Instance(module, imports);
		memory = made.exports.memory as WebAssembly.Memory;
		return made;
	});
	const page = setup(css);
	spy.mockRestore();
	return { ...page, memory: memory! };
}

describe('StyleDocument animation clock', () => {
	it('starts with no time and nothing animating', () => {
		const { doc } = setup('');
		expect(doc.time).toBeNaN();
		expect(doc.animating).toBe(false);
	});

	it('keeps a finished animation finished when its delay grows', () => {
		const { doc, el, frame, px } = setup(
			'@keyframes w { from { width: 0px } } .a { width: 100px; animation: w 200ms linear backwards } .a.b { animation-delay: 100ms }',
		);
		frame(0);
		frame(10);
		frame(1000);
		expect(px('width')).toBe(100);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(1016);
		expect(px('width')).toBe(100);
	});

	it('resolves var() in a keyframe against the animated element', () => {
		const { doc, el, frame, px } = setup(
			'@keyframes w { from { width: var(--w) } } .a { --w: 300px; width: 100px; animation: w 100ms linear } .b { --w: 200px }',
		);
		frame(0);
		frame(10);
		frame(60);
		expect(px('width')).toBe(200);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(60);
		expect(px('width')).toBe(150);
	});

	it('holds no memory from frame to frame for var() beside an animated custom property', () => {
		const { memory, frame } = setupMeasured(
			'@keyframes w { from { --x: 1px; height: 0px; width: var(--w) } to { --x: 2px; height: 900px; width: var(--w) } } .a { --w: 5px; animation: w 7919ms linear infinite }',
		);
		for (let i = 0; i < 100; i++) frame(i * 17);
		const early = memory.buffer.byteLength;
		for (let i = 100; i < 10_000; i++) frame(i * 17);
		expect(memory.buffer.byteLength).toBe(early);
	});

	it('holds no memory for released animated elements, and keeps the running ones going', () => {
		const { doc, html, el, memory, frame, px } = setupMeasured(
			'@keyframes w { from { width: 0px; color: red } 50% { height: 10px } to { width: 100px } } .a { width: 5px; animation: w 1000s steps(1000) } .b { width: 0px; transition: width 1s cubic-bezier(0.1, 0.2, 0.3, 0.4) } .b.c { width: 100px }',
		);
		frame(0);
		frame(0);
		let time = 0;
		const cycles = (n: number) => {
			for (let i = 0; i < n; i++) {
				const kids = ['a', 'b'].map((name) =>
					doc.tree.createElement('div', HTML, [attr('class', name)]),
				);
				for (const kid of kids) doc.tree.insert(html, kid, null);
				frame(++time);
				doc.tree.setAttribute(kids[1]!, attr('class', 'b c'));
				frame(++time);
				for (const kid of kids) doc.tree.release(kid);
			}
		};
		cycles(1000);
		const early = memory.buffer.byteLength;
		cycles(9000);
		expect(memory.buffer.byteLength).toBe(early);
		frame(500_000);
		expect(px('width')).toBe(50);
		expect(doc.computedStyle(el).getPropertyValue('height')).toBe('10px');
	});

	it('resolves var() in a keyframe for siblings that start together', () => {
		const { doc, html, frame } = setup(
			'@keyframes w { from { width: var(--w) } } .p { --w: 300px } .q { --w: 500px } .c { width: 100px; animation: w 100ms linear backwards }',
		);
		const kids = ['p', 'q'].flatMap((name) => {
			const parent = doc.tree.createElement('div', HTML, [attr('class', name)]);
			doc.tree.insert(html, parent, null);
			return [0, 1].map(() => {
				const kid = doc.tree.createElement('div', HTML, [attr('class', 'c')]);
				doc.tree.insert(parent, kid, null);
				return kid;
			});
		});
		frame(0);
		expect(kids.map((kid) => doc.computedStyle(kid).getPropertyValue('width'))).toEqual([
			'300px',
			'300px',
			'500px',
			'500px',
		]);
	});

	it('resolves a CSS-wide keyword and a fallback from var() in a keyframe', () => {
		const { frame, px } = setup(
			'@keyframes w { from { width: var(--none, 300px); margin-left: var(--w) } } .a { --w: initial; width: 100px; margin-left: 40px; animation: w 100ms linear }',
		);
		frame(0);
		frame(10);
		frame(60);
		expect(px('width')).toBe(200);
		expect(px('margin-left')).toBe(20);
	});

	it('expands a shorthand in a keyframe once its var() resolves', () => {
		const { frame, px } = setup(
			'@keyframes w { from { margin: 1px var(--m) } } .a { --m: 80px 3px; animation: w 100ms linear }',
		);
		frame(0);
		frame(10);
		frame(60);
		expect(px('margin-right')).toBe(40);
		expect(px('margin-bottom')).toBe(1.5);
		expect(px('margin-left')).toBe(40);
	});

	it('takes a keyframe value whose var() cannot resolve as unset', () => {
		const { frame, px } = setup(
			'@keyframes w { from { margin-left: var(--none) } } .a { margin-left: 100px; animation: w 100ms linear }',
		);
		frame(0);
		frame(10);
		frame(60);
		expect(px('margin-left')).toBe(50);
	});

	it('takes a keyframe value whose var() is invalid for the property as unset', () => {
		const { doc, el, frame } = setup(
			'@keyframes w { from, to { color: var(--m); font: var(--m) } } html { color: rgb(1, 2, 3); font-size: 40px } .a { --m: 10px; animation: w 100ms linear }',
		);
		frame(0);
		frame(10);
		const style = doc.computedStyle(el);
		expect(style.getPropertyValue('color')).toBe('rgb(1, 2, 3)');
		expect(style.getPropertyValue('font-size')).toBe('40px');
	});

	it('resolves var() in a keyframe against custom properties of the style attribute', () => {
		const { doc, el, frame } = setup(
			'@keyframes w { from, to { width: var(--y); margin-left: var(--z, 9px) } } .a { animation: w 100ms linear }',
		);
		doc.tree.setAttribute(el, attr('style', '--y: 70px; --z: 5px'));
		frame(0);
		frame(10);
		const style = doc.computedStyle(el);
		expect(style.getPropertyValue('width')).toBe('70px');
		expect(style.getPropertyValue('margin-left')).toBe('5px');
	});

	it.each([
		['the same animation', '@keyframes w { from, to { --x: 20px; width: var(--x) } }', 'w 100ms'],
		[
			'another animation',
			'@keyframes w { from, to { width: var(--x) } } @keyframes x { from, to { --x: 20px } }',
			'w 100ms, x 100ms',
		],
		[
			'a chain of them',
			'@keyframes w { from, to { width: var(--x); --x: var(--y) } } @keyframes y { from, to { --y: 20px } }',
			'w 100ms, y 100ms',
		],
	])('reads a custom property animated by %s through var()', (_, keyframes, animation) => {
		const { frame, px } = setup(
			`${keyframes} .a { --x: 300px; --y: 5px; width: 100px; animation: ${animation} }`,
		);
		frame(0);
		frame(10);
		expect(px('width')).toBe(20);
	});

	it.each([
		['animation-delay: 900ms', 50],
		['animation-duration: 5000ms', 20],
	])('resumes a finished animation when %s puts its end ahead', (longer, width) => {
		const { doc, el, frame, px } = setup(
			`@keyframes w { from { width: 0px } } .a { width: 100px; animation: w 200ms linear backwards } .a.b { ${longer} }`,
		);
		frame(0);
		frame(10);
		frame(1010);
		expect(px('width')).toBe(100);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(1010);
		expect(px('width')).toBeCloseTo(width);
		frame(1030);
		expect(px('width')).toBeGreaterThan(width);
	});

	it('starts afresh on every id reused, however many are released at once', () => {
		const { doc, html, frame } = setup(
			'@keyframes w { from { width: 0px } } .a { width: 100px; animation: w 200ms linear backwards } .t { height: 10px } .u { height: 90px; transition: height 100ms linear }',
		);
		const add = (name: string) =>
			Array.from({ length: 200 }, () => {
				const node = doc.tree.createElement('div', HTML, [attr('class', name)]);
				doc.tree.insert(html, node, null);
				return node;
			});
		const old = add('a t');
		frame(0);
		frame(10);
		frame(1000);
		for (const node of old) doc.tree.release(node);
		const next = add('a u');
		expect(next.toSorted()).toEqual(old.toSorted());
		frame(1016);
		frame(1032);
		frame(1132);
		const values = (p: string) => [
			...new Set(next.map((n) => doc.computedStyle(n).getPropertyValue(p))),
		];
		expect(values('width')).toEqual(['50px']);
		expect(values('height')).toEqual(['90px']);
	});

	it("starts the animations of an element that takes a released one's id", () => {
		const { doc, html, el, frame } = setup(
			'@keyframes w { from { width: 0px } } .a { width: 100px; animation: w 200ms linear backwards }',
		);
		frame(0);
		frame(10);
		frame(1000);
		doc.tree.release(el);
		const next = doc.tree.createElement('div', HTML, [attr('class', 'a')]);
		expect(next).toBe(el);
		doc.tree.insert(html, next, null);
		frame(1016);
		frame(1032);
		frame(1132);
		expect(doc.computedStyle(next).getPropertyValue('width')).toBe('50px');
	});

	it('runs a CSS animation from the time the host gives it', () => {
		const { doc, el, frame, px } = setup(
			'@keyframes w { from { width: 0px } to { width: 100px } } .a { animation: w 1000ms linear }',
		);
		frame(0); // created here; its play commits at the next frame, which is its start time
		frame(100);
		expect(doc.time).toBe(100);
		expect(doc.animating).toBe(true);
		expect(px('width')).toBe(0);
		frame(600);
		expect(px('width')).toBe(50);
		frame(1100);
		expect(doc.animating).toBe(false);
		expect(doc.computedStyle(el).getPropertyValue('width')).toBe('auto'); // no fill: back to the base value
	});

	it('holds style still between two setTime calls', () => {
		const { frame, px } = setup(
			'@keyframes w { from { width: 0px } to { width: 100px } } .a { animation: w 1s linear }',
		);
		frame(0);
		frame(0);
		frame(250);
		expect(px('width')).toBe(25);
		expect(px('width')).toBe(25);
	});

	it('starts a transition when a restyle changes the property, and rebuilds only what changed', () => {
		const { doc, el, frame, px } = setup(
			'.a { margin-left: 0px; transition: margin-left 400ms linear } .a.b { margin-left: 40px }',
		);
		frame(0);
		expect(frame(50)).toEqual([]);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(100); // the transition starts here
		frame(200); // and its play commits here
		frame(300);
		expect(px('margin-left')).toBe(10);
		frame(700);
		expect(px('margin-left')).toBe(40);
		expect(doc.animating).toBe(false);
	});
});

describe('a style read while the host rebuilds', () => {
	it('leaves what it restyled for the next update', () => {
		const { doc, html, el, frame } = setup('.a { transition: top 1s } .w { width: 1px }');
		const child = doc.tree.createElement('div', HTML, []);
		doc.tree.insert(el, child, null);
		frame(0);
		doc.tree.setAttribute(el, attr('style', 'width: 2px'));
		for (const n of doc.update()) {
			if (n === html) doc.tree.setAttribute(child, attr('class', 'w'));
			doc.packedStyle(n);
			doc.tree.clearDirty(n, Dirty.Build);
		}
		expect(doc.update()).toEqual([html, el, child]);
	});

	it('reports what was restyled after the host read it', () => {
		const { doc, html, el, frame } = setup('.a { transition: top 1s } .w { width: 1px }');
		const next = doc.tree.createElement('div', HTML, []);
		doc.tree.insert(html, next, null);
		frame(0);
		for (const n of [el, next]) doc.tree.setAttribute(n, attr('style', 'width: 2px'));
		const changed = doc.update();
		expect(changed).toEqual([html, el, next]);
		for (const n of changed) {
			if (n === next) doc.tree.setAttribute(el, attr('class', 'a w'));
			if (n === next) doc.tree.setAttribute(el, attr('style', ''));
			doc.packedStyle(n);
		}
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		expect(doc.update()).toEqual([html, el]);
	});

	it('reports what was restyled and then out of the document for an update', () => {
		const { doc, html, el, frame } = setup('.a { transition: top 1s } .w { width: 1px }');
		frame(0);
		doc.tree.setAttribute(el, attr('class', 'w'));
		doc.computedStyle(html);
		doc.tree.remove(el);
		frame(0);
		doc.tree.insert(html, el, null);
		expect(frame(0)).toEqual([html, el]);
		expect(frame(0)).toEqual([]);
	});
});

describe('animations inside display: none', () => {
	/** setup()'s element with a child and a grandchild of class c. */
	function nested(css: string) {
		const page = setup(css);
		const { doc, el } = page;
		const [child, inner] = [0, 1].map(() => doc.tree.createElement('div', HTML, []));
		doc.tree.insert(el, child!, null);
		doc.tree.insert(child!, inner!, null);
		const classes = (n: number, value: string) => doc.tree.setAttribute(n, attr('class', value));
		classes(inner!, 'c');
		const value = (n: number, p: string) => doc.computedStyle(n).getPropertyValue(p);
		return { ...page, child: child!, inner: inner!, classes, value };
	}
	const ANIMATED =
		'@keyframes w { from { width: 0px } to { width: 100px } } .c { animation: w 1s linear forwards } .h { display: none }';

	it('cancels a descendant animation, and starts it over when shown', () => {
		const { doc, el, inner, frame, classes, value } = nested(ANIMATED);
		frame(0);
		frame(0);
		frame(500);
		expect(value(inner, 'width')).toBe('50px');
		classes(el, 'h');
		frame(600);
		expect(value(inner, 'width')).toBe('auto');
		frame(700);
		expect(doc.animating).toBe(false);
		classes(el, '');
		frame(800);
		frame(800);
		expect(doc.animating).toBe(true);
		frame(900);
		expect(value(inner, 'width')).toBe('10px');
	});

	it('keeps it canceled while another ancestor is hidden', () => {
		const { doc, el, child, frame, classes } = nested(ANIMATED);
		classes(el, 'h');
		classes(child, 'h');
		frame(0);
		frame(0);
		expect(doc.animating).toBe(false);
		classes(el, '');
		frame(100);
		frame(100);
		expect(doc.animating).toBe(false);
		classes(child, '');
		frame(200);
		frame(200);
		expect(doc.animating).toBe(true);
	});

	it('follows an element moved into and out of a hidden one', () => {
		const { doc, html, el, inner, frame, classes, value } = nested(ANIMATED);
		classes(el, 'h');
		frame(0);
		doc.tree.insert(html, inner, null);
		frame(0);
		frame(0);
		frame(500);
		expect(value(inner, 'width')).toBe('50px');
		doc.tree.insert(el, inner, null);
		frame(600);
		frame(700);
		expect(doc.animating).toBe(false);
	});

	it('cancels when one style is read before the update', () => {
		const { doc, el, child, inner, frame, classes, value } = nested(ANIMATED);
		frame(0);
		frame(0);
		frame(500);
		classes(el, 'h');
		value(child, 'width');
		frame(600);
		frame(700);
		expect(doc.animating).toBe(false);
		classes(el, '');
		value(child, 'width');
		frame(800);
		frame(800);
		frame(900);
		expect(value(inner, 'width')).toBe('10px');
	});

	it('cancels a descendant transition, and starts none when shown', () => {
		const { doc, el, inner, frame, classes, value } = nested(
			'.c { width: 0px; transition: width 1s linear } .d { width: 100px } .h { display: none }',
		);
		frame(0);
		classes(inner, 'c d');
		frame(0);
		frame(0);
		frame(500);
		expect(value(inner, 'width')).toBe('50px');
		classes(el, 'h');
		frame(600);
		expect(value(inner, 'width')).toBe('100px');
		frame(700);
		expect(doc.animating).toBe(false);
		classes(inner, 'c');
		frame(800);
		expect(value(inner, 'width')).toBe('0px');
		classes(inner, 'c d');
		classes(el, '');
		frame(900);
		frame(1000);
		expect(doc.animating).toBe(false);
		expect(value(inner, 'width')).toBe('100px');
	});

	it('keeps animating while display transitions to none', () => {
		const { doc, el, inner, frame, classes, value } = nested(
			`${ANIMATED} .x { display: block; transition: display 200ms allow-discrete } .x.h { display: none }`,
		);
		classes(el, 'x');
		frame(0);
		frame(0);
		classes(el, 'x h');
		frame(100);
		frame(100);
		frame(200);
		expect(value(el, 'display')).toBe('block');
		expect(value(inner, 'width')).toBe('20px');
		frame(400);
		expect(value(el, 'display')).toBe('none');
		expect(value(inner, 'width')).toBe('auto');
		frame(500);
		expect(doc.animating).toBe(false);
	});

	describe.each(['the hidden element', 'an unrelated element', 'another descendant'])(
		'with a style of %s read between two changes',
		(which) => {
			/** nested(), with a second child, and a read of `which` element's style. */
			function readable(css: string) {
				const page = nested(css);
				const { doc, html, el } = page;
				const [other, sibling] = [el, html].map((parent) => {
					const n = doc.tree.createElement('div', HTML, []);
					doc.tree.insert(parent, n, null);
					return n;
				});
				const target =
					{ 'the hidden element': el, 'an unrelated element': sibling }[which] ?? other!;
				return { ...page, read: () => page.value(target, 'display') };
			}

			it('starts the transitions of what was shown before the read', () => {
				const { el, inner, frame, classes, value, read } = readable(
					'.m { display: none } .m.o { display: block } .c { top: -50px } .m.s .c { top: 0px; transition: top 1s linear }',
				);
				classes(el, 'm');
				frame(0);
				classes(el, 'm o');
				read();
				classes(el, 'm o s');
				frame(0);
				frame(0);
				frame(500);
				expect(value(inner, 'top')).toBe('-25px');
			});

			it('cancels what was hidden at the read, though shown again since', () => {
				const { doc, el, inner, frame, classes, value, read } = readable(
					`${ANIMATED} .t { top: 0px; transition: top 1s linear } .u { top: 100px }`,
				);
				classes(inner, 'c t');
				frame(0);
				classes(inner, 'c t u');
				frame(0);
				frame(0);
				frame(500);
				expect(value(inner, 'top')).toBe('50px');
				classes(el, 'h');
				read();
				classes(el, '');
				frame(500);
				frame(500);
				frame(600);
				expect(value(inner, 'width')).toBe('10px');
				expect(value(inner, 'top')).toBe('100px');
				expect(doc.animating).toBe(true);
			});
		},
	);

	it('ignores a read of an element outside the document', () => {
		const { doc, el, inner, frame, classes, value } = nested(ANIMATED);
		const outside = doc.tree.createElement('div', HTML, []);
		frame(0);
		frame(0);
		frame(500);
		classes(el, 'h');
		value(outside, 'width');
		classes(el, '');
		frame(600);
		expect(value(inner, 'width')).toBe('60px');
	});

	it('starts a transition first declared after a read', () => {
		const { doc, html, el, inner, frame, classes, value } = nested('.h { display: none }');
		classes(el, 'h');
		doc.tree.setAttribute(inner, attr('style', 'top: 0px'));
		frame(0);
		classes(el, '');
		value(html, 'display');
		doc.tree.setAttribute(inner, attr('style', 'top: 100px; transition: top 1s linear'));
		frame(0);
		frame(0);
		frame(500);
		expect(value(inner, 'top')).toBe('50px');
	});

	it('animates exactly the rendered elements over random changes', () => {
		const { doc, html, frame, classes, value } = nested(
			'@keyframes k { from { left: 5px } } .c { animation: k 1s paused } .h { display: none }',
		);
		// A small linear congruential generator, so that a failure repeats.
		let state = 1;
		const below = (n: number) => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return Math.floor((state / 2 ** 32) * n);
		};
		const parents = new Map<number, number>();
		const hidden = new Set<number>();
		const within = (n: number, outer: number): boolean =>
			n === outer || (parents.has(n) && within(parents.get(n)!, outer));
		const isHidden = (n: number): boolean =>
			hidden.has(n) || (parents.has(n) && isHidden(parents.get(n)!));
		const all = Array.from({ length: 12 }, () => doc.tree.createElement('div', HTML, []));
		for (const [i, n] of all.entries()) {
			const parent = i === 0 ? html : all[below(i)]!;
			if (i % 2 === 0) classes(n, 'c');
			doc.tree.insert(parent, n, null);
			parents.set(n, parent);
		}
		for (let step = 0; step < 1000; step++) {
			const n = all[below(all.length)]!;
			const parent = all[below(all.length)]!;
			if (below(4) === 0 && !within(parent, n)) {
				doc.tree.insert(parent, n, null);
				parents.set(n, parent);
			} else {
				if (!hidden.delete(n)) hidden.add(n);
				classes(n, `${all.indexOf(n) % 2 === 0 ? 'c' : ''} ${hidden.has(n) ? 'h' : ''}`);
			}
			if (below(3) === 0) value(all[below(all.length)]!, 'left');
			if (below(3) === 0) continue;
			frame(step);
			expect(
				all.map((el) => value(el, 'left')),
				`step ${step}`,
			).toEqual(all.map((el, i) => (i % 2 === 0 && !isHidden(el) ? '5px' : 'auto')));
		}
	});
});
