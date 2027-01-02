import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

function page(css: string) {
	const doc = new StyleDocument();
	doc.addStyleSheet(css);
	const make = (parent: number, cls: string) => {
		const el = doc.tree.createElement('div', HTML, []);
		doc.tree.insert(parent, el, null);
		set(el, cls);
		return el;
	};
	const set = (el: number, cls: string) =>
		doc.tree.setAttribute(el, {
			namespace: null,
			prefix: null,
			localName: 'class',
			value: cls,
		});
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	/** A frame at t. What starts in it starts at t, rather than at the next frame's time. */
	const at = (t: number) => {
		doc.setTime(t);
		doc.update();
		doc.setTime(t);
		doc.update();
	};
	const get = (el: number, p: string) => doc.computedStyle(el).getPropertyValue(p);
	const px = (el: number, p: string) => Number.parseFloat(get(el, p));
	return { doc, html, make, set, at, get, px };
}

describe('currentcolor in animations', () => {
	it('interpolates from and to currentcolor in a transition', () => {
		const { html, make, set, at, get } = page(
			'.a { color: rgb(0 0 200); transition: border-top-color 100ms linear } .b { border-top-color: rgb(200 0 0) }',
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		expect(get(el, 'border-top-color')).toBe('rgb(0, 0, 200)');
		at(50);
		expect(get(el, 'border-top-color')).toBe('rgb(100, 0, 100)');
		at(100);
		expect(get(el, 'border-top-color')).toBe('rgb(200, 0, 0)');
		set(el, 'a');
		at(100);
		at(125);
		expect(get(el, 'border-top-color')).toBe('rgb(150, 0, 50)');
	});

	it('interpolates currentcolor in keyframes, and follows the inherited color', () => {
		const { html, make, set, at, get } = page(
			`@keyframes k { from { background-color: rgb(0 0 0) } to { background-color: currentcolor } }
			.p { color: rgb(200 0 0) } .q { color: rgb(0 200 0) }
			.a { animation: k 100ms linear paused; animation-delay: -50ms }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		expect(get(el, 'background-color')).toBe('rgb(100, 0, 0)');
		set(p, 'q');
		at(10);
		expect(get(el, 'background-color')).toBe('rgb(0, 100, 0)');
	});

	it('reads the color as the same animation leaves it', () => {
		const { html, make, at, get } = page(
			`@keyframes k {
				from { background-color: rgb(0 0 0); color: rgb(0 0 0) }
				to { background-color: currentcolor; color: rgb(200 0 0) }
			}
			.a { animation: k 100ms linear }`,
		);
		const el = make(html, 'a');
		at(0);
		at(50);
		expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		expect(get(el, 'background-color')).toBe('rgb(50, 0, 0)');
	});

	it('reads the color as it transitions', () => {
		const { html, make, set, at, get } = page(
			`@keyframes k { from { background-color: rgb(0 0 0) } to { background-color: currentcolor } }
			.a { color: rgb(0 0 0); animation: k 1s linear -500ms paused; transition: color 100ms linear }
			.b { color: rgb(200 0 0) }`,
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		expect(get(el, 'background-color')).toBe('rgb(50, 0, 0)');
		at(100);
		expect(get(el, 'background-color')).toBe('rgb(100, 0, 0)');
	});

	it('starts no transition when only the color behind currentcolor changes', () => {
		const { doc, html, make, set, at, get } = page(
			'.a { color: rgb(0 0 200); transition: border-top-color 100ms } .b { color: rgb(200 0 0) }',
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		expect(doc.animating).toBe(false);
		expect(get(el, 'border-top-color')).toBe('currentcolor');
	});
});

describe('what starts a transition', () => {
	it('is not an animation ending', () => {
		const { doc, html, make, at, px } = page(
			'@keyframes k { to { width: 200px } } .a { width: 100px; animation: k 100ms linear; transition: width 100ms linear }',
		);
		const el = make(html, 'a');
		at(0);
		at(90);
		expect(px(el, 'width')).toBe(190);
		at(110);
		expect(px(el, 'width')).toBe(100);
		expect(doc.animating).toBe(false);
	});

	it('is not a style change that also starts an animation of the property', () => {
		const { html, make, set, at, px } = page(
			`@keyframes k { from, to { width: 500px } } .a { width: 100px; transition: width 100ms linear }
			.b { width: 200px; animation: k 1s linear }`,
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(px(el, 'width')).toBe(500);
	});

	it('is not an animation being removed', () => {
		const { doc, html, make, set, at, px } = page(
			'@keyframes k { to { width: 200px } } .a { width: 100px; transition: width 100ms linear } .b { animation: k 100ms linear }',
		);
		const el = make(html, 'a b');
		at(0);
		at(50);
		set(el, 'a');
		at(60);
		expect(px(el, 'width')).toBe(100);
		expect(doc.animating).toBe(false);
	});

	// Chromium ends the child's transition at the style without the parent's animation.
	it("is an animation of the parent's that the child inherits", () => {
		const { doc, html, make, at, get } = page(
			`@keyframes k { from { color: rgb(0 0 0) } to { color: rgb(200 0 0) } }
			.p { color: rgb(0 0 200); animation: k 100ms linear } .a { transition: color 1s linear }`,
		);
		const el = make(make(html, 'p'), 'a');
		at(0);
		at(50);
		expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
		at(60);
		expect(get(el, 'color')).toBe('rgb(0, 0, 2)');
		at(110);
		expect(get(el, 'color')).toBe('rgb(0, 0, 12)');
		at(1050);
		expect(get(el, 'color')).toBe('rgb(0, 0, 200)');
		expect(doc.animating).toBe(false);
	});

	it('is a change of an ancestor in the update another ancestor starts its transition in', () => {
		const { html, make, set, at, get } = page(
			`.p { color: rgb(0 0 0); transition: color 1s linear } .p.b { color: rgb(0 200 0) }
			.r { color: rgb(200 0 0) } .a { transition: color 100ms linear }`,
		);
		const p = make(html, 'p');
		const mid = make(p, 'r');
		const el = make(mid, 'a');
		at(0);
		set(p, 'p b');
		set(mid, '');
		at(0);
		expect(get(el, 'color')).toBe('rgb(200, 0, 0)');
		at(50);
		expect(get(el, 'color')).toBe('rgb(100, 100, 0)');
	});

	it('is a style change after an animation has ended, from the style without it', () => {
		const { html, make, set, at, px } = page(
			`@keyframes k { to { width: 200px } } .a { width: 100px; animation: k 100ms linear; transition: width 100ms linear }
			.b { width: 0 }`,
		);
		const el = make(html, 'a');
		at(0);
		at(110);
		at(120);
		set(el, 'a b');
		at(120);
		expect(px(el, 'width')).toBe(100);
		at(170);
		expect(px(el, 'width')).toBe(50);
	});

	it('is none in the update an animation of the property ends in', () => {
		const { html, make, set, at, px } = page(
			`@keyframes k { to { width: 200px } } .a { width: 100px; animation: k 100ms linear; transition: width 100ms linear }
			.b { width: 0 }`,
		);
		const el = make(html, 'a');
		at(0);
		at(90);
		set(el, 'a b');
		at(110);
		expect(px(el, 'width')).toBe(0);
	});

	it('takes the last item of transition-property that matches', () => {
		const { html, make, set, at, px } = page(
			`.a { margin-left: 0; margin-top: 0; transition: margin 100ms linear, margin-left 200ms linear 100ms }
			.b { margin-left: 100px; margin-top: 100px }`,
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(px(el, 'margin-top')).toBe(50);
		expect(px(el, 'margin-left')).toBe(0);
		set(el, 'a');
		at(50);
		at(75);
		expect(px(el, 'margin-top')).toBe(25);
		expect(px(el, 'margin-left')).toBe(0);
		at(200);
		expect(px(el, 'margin-left')).toBe(0);
	});

	it('continues from the value at the current time when interrupted', () => {
		const { html, make, set, at, px } = page(
			'.a { width: 0; transition: width 100ms linear } .b { width: 100px } .c { width: 400px }',
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(10);
		set(el, 'a c');
		at(50);
		expect(px(el, 'width')).toBe(50);
		at(100);
		expect(px(el, 'width')).toBe(225);
	});
});

describe('a transition under a changing parent', () => {
	it("runs to the parent's end value once, not restarted on each frame", () => {
		const { html, make, set, at, px } = page(
			`.p { font-size: 10px; transition: font-size 100ms linear } .p.b { font-size: 20px }
			.a { width: 1em; transition: font-size 200ms linear, width 200ms linear }`,
		);
		const p = make(html, 'p');
		const el = make(make(p, ''), 'a');
		at(0);
		set(p, 'p b');
		at(0);
		// It starts once what it inherits has moved.
		for (const t of [20, 50, 80, 100]) {
			at(t);
			expect(px(p, 'font-size')).toBeCloseTo(10 + t / 10);
			expect(px(el, 'font-size')).toBeCloseTo(10 + (t - 20) / 20);
			expect(px(el, 'width')).toBeCloseTo(10 + (t - 20) / 20);
		}
		at(220);
		expect(px(el, 'width')).toBe(20);
	});

	it.each(['a', 'a k'])(
		"starts when the parent's transition moves, not in its delay (%s)",
		(cls) => {
			const { html, make, set, at, get } = page(
				`@keyframes k { to { width: 10px } } .k { animation: k 1s infinite }
			.p { color: rgb(0 0 0); transition: color 100ms linear 50ms } .p.b { color: rgb(200 0 0) }
			.a { transition: color 100ms linear }`,
			);
			const p = make(html, 'p');
			const el = make(p, cls);
			at(0);
			set(p, 'p b');
			at(0);
			at(40);
			expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
			at(60);
			expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
			at(110);
			expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		},
	);

	// Browsers only compute the style after the parent's transition for what the parent itself animates.
	it('starts one of an em length anew on each frame', () => {
		const { doc, html, make, set, at, px } = page(
			`.p { font-size: 10px; transition: font-size 100ms linear } .p.b { font-size: 20px }
			.a { width: 1em; transition: width 200ms linear }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		set(p, 'p b');
		at(0);
		at(25);
		expect(px(el, 'width')).toBe(10);
		at(50);
		expect(px(el, 'width')).toBeCloseTo(10.3125, 3);
		at(75);
		expect(px(el, 'width')).toBeCloseTo(10.8984, 3);
		at(100);
		expect(px(el, 'width')).toBeCloseTo(11.7236, 3);
		at(300);
		expect(px(el, 'width')).toBe(20);
		expect(doc.animating).toBe(false);
	});

	it('moves one that starts anew on each frame, with one update a frame', () => {
		const { doc, html, make, set, at, px } = page(
			`.p { font-size: 10px; transition: font-size 100ms linear } .p.b { font-size: 20px }
			.a { width: 1em; transition: width 200ms linear }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		set(p, 'p b');
		for (let t = 0; t <= 100; t += 20) {
			doc.setTime(t);
			doc.update();
		}
		expect(px(el, 'width')).toBeGreaterThan(10.5);
	});

	it('starts again when it ends before the parent does', () => {
		const { html, make, set, at, px, doc } = page(
			`.p { font-size: 10px; transition: font-size 100ms linear } .p.b { font-size: 20px }
			.a { transition: font-size 50ms linear }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		set(p, 'p b');
		at(0);
		at(25);
		expect(px(el, 'font-size')).toBe(10);
		at(50);
		expect(px(el, 'font-size')).toBe(15);
		at(80);
		expect(px(el, 'font-size')).toBe(18);
		at(90);
		expect(px(el, 'font-size')).toBe(18);
		at(130);
		expect(px(el, 'font-size')).toBeCloseTo(19.6, 3);
		at(180);
		expect(px(el, 'font-size')).toBe(20);
		expect(doc.animating).toBe(false);
	});

	it.each([
		['filled forwards', 'animation: k 100ms linear forwards', 200],
		['in its delay', 'animation: k 1s linear 1s both', 0],
		['paused', 'animation: k 200ms linear -100ms paused', 100],
	])('starts none for a change below an animation %s', (_, animation, red) => {
		const { doc, html, make, set, at, get } = page(
			`@keyframes k { from { color: rgb(0 0 0) } to { color: rgb(200 0 0) } }
			.p { color: rgb(0 0 200); ${animation} }
			.a { transition: background-color 100ms linear, color 100ms linear } .h { background-color: rgb(0 200 0) }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		const other = make(p, '');
		for (let t = 0; t <= 300; t += 20) at(t);
		const color = `rgb(${red}, 0, 0)`;
		expect(get(el, 'color')).toBe(color);
		set(el, 'a h');
		for (let t = 320; t <= 480; t += 20) {
			if (t === 380) doc.tree.move(p, el, null);
			if (t === 420) doc.tree.move(p, other, null);
			at(t);
			expect(get(el, 'color')).toBe(color);
		}
		expect(get(el, 'background-color')).toBe('rgb(0, 200, 0)');
	});

	it('turns back once moved away from the parent it follows', () => {
		const { doc, html, make, set, at, get } = page(
			`html { color: rgb(0 0 0) } .p, .a { transition: color 100ms linear }
			.b { color: rgb(200 0 0) } .s { letter-spacing: 1px }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		// Another inherited property changes along, so the child starts with its parent.
		set(p, 'p b s');
		at(0);
		doc.setTime(20);
		doc.tree.move(html, el, null);
		doc.update();
		expect(get(el, 'color')).toBe('rgb(40, 0, 0)');
		at(30);
		expect(get(p, 'color')).toBe('rgb(60, 0, 0)');
		expect(get(el, 'color')).toBe('rgb(20, 0, 0)');
		at(40);
		expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
	});

	it('runs a transition of color when only an ancestor changes its color', () => {
		const { html, make, set, at, get } = page(
			'.p { color: rgb(0 0 0) } .p.b { color: rgb(200 0 0) } .a { transition: color 100ms linear }',
		);
		const p = make(html, 'p');
		const el = make(make(p, ''), 'a');
		const plain = make(p, '');
		at(0);
		set(p, 'p b');
		at(0);
		expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
		expect(get(plain, 'color')).toBe('rgb(200, 0, 0)');
		at(50);
		expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		at(100);
		expect(get(el, 'color')).toBe('rgb(200, 0, 0)');
	});

	it.each([false, true])(
		'runs one that is declared in the same change (ancestor read first: %s)',
		(read) => {
			const { html, make, set, at, get } = page(
				'.p { color: rgb(0 0 0) } .p.b { color: rgb(200 0 0) } .b .a { transition: color 100ms linear }',
			);
			const p = make(html, 'p');
			const el = make(make(p, ''), 'a');
			at(0);
			set(p, 'p b');
			if (read) expect(get(p, 'color')).toBe('rgb(200, 0, 0)');
			at(0);
			at(50);
			expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		},
	);

	it('runs one when the ancestor is read before the update', () => {
		const { html, make, set, at, get } = page(
			'.p { color: rgb(0 0 0) } .p.b { color: rgb(200 0 0) } .a { transition: color 100ms linear }',
		);
		const p = make(html, 'p');
		const el = make(make(p, ''), 'a');
		at(0);
		set(p, 'p b');
		expect(get(p, 'color')).toBe('rgb(200, 0, 0)');
		at(0);
		at(50);
		expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
	});

	it('runs both when parent and child transition the color', () => {
		const { html, make, set, at, get } = page(
			`.p { color: rgb(0 0 0); transition: color 100ms linear } .p.b { color: rgb(200 0 0) }
			.a { transition: all 200ms linear }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'a');
		at(0);
		set(p, 'p b');
		at(0);
		at(50);
		expect(get(p, 'color')).toBe('rgb(100, 0, 0)');
		expect(get(el, 'color')).toBe('rgb(0, 0, 0)');
		at(150);
		expect(get(el, 'color')).toBe('rgb(100, 0, 0)');
		at(200);
		expect(get(el, 'color')).toBe('rgb(150, 0, 0)');
	});
});

describe('keyframes at one offset', () => {
	it('take each property from the last that sets it', () => {
		const { html, make, at, px } = page(
			`@keyframes k {
				from { width: 0; height: 0 }
				50% { width: 10px; height: 40px } 50% { width: 100px }
				to { width: 10px } to { width: 200px }
			}
			.a { animation: k 100ms linear forwards }`,
		);
		const el = make(html, 'a');
		at(0);
		at(25);
		expect(px(el, 'width')).toBe(50);
		expect(px(el, 'height')).toBe(20);
		at(75);
		expect(px(el, 'width')).toBe(150);
		at(100);
		expect(px(el, 'width')).toBe(200);
	});
});

describe('flow-relative names in transition-property', () => {
	it.each([
		['inline-size', 'width'],
		['padding-inline', 'padding-left'],
		['margin-inline-start', 'margin-left'],
	])('%s transitions %s', (name, physical) => {
		const { html, make, set, at, px } = page(
			`.a { ${physical}: 0; transition: ${name} 100ms linear } .b { ${physical}: 100px }`,
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(px(el, physical)).toBe(50);
	});
});

describe('an element leaving the document', () => {
	const css = '.a { width: 0; transition: width 100ms linear } .b { width: 100px }';

	it('comes back without a transition from its old style', () => {
		const { doc, html, make, set, at, px } = page(css);
		const wrap = make(html, '');
		const el = make(wrap, 'a');
		at(0);
		doc.tree.remove(wrap);
		at(10);
		set(el, 'a b');
		doc.tree.insert(html, wrap, null);
		at(20);
		expect(px(el, 'width')).toBe(100);
		expect(doc.animating).toBe(false);
	});

	it('ends its transitions', () => {
		const { doc, html, make, set, at, px } = page(css);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		doc.tree.remove(el);
		at(60);
		expect(doc.animating).toBe(false);
		doc.tree.insert(html, el, null);
		at(70);
		expect(px(el, 'width')).toBe(100);
	});

	/** Two siblings, the second's child (`.a`) halfway through a transition and a `.k` halfway through an animation. */
	function halfway() {
		const p = page(
			`${css} @keyframes k { to { width: 100px } } .k { width: 0; animation: k 100ms linear }`,
		);
		const first = p.make(p.html, '');
		const wrap = p.make(p.html, '');
		const el = p.make(wrap, 'a');
		const k = p.make(wrap, 'k');
		p.at(0);
		p.set(el, 'a b');
		p.at(0);
		p.at(50);
		return { ...p, first, wrap, el, k };
	}

	it('ends them when it is back before the next update', () => {
		const { doc, html, first, wrap, el, k, at, px } = halfway();
		doc.tree.remove(wrap);
		doc.tree.insert(html, wrap, first);
		at(60);
		expect(px(el, 'width')).toBe(100);
		expect(px(k, 'width')).toBe(0);
		at(70);
		expect(px(k, 'width')).toBe(10);
	});

	it('ends them when insert moves it', () => {
		const { doc, html, first, wrap, el, k, px } = halfway();
		doc.tree.insert(html, wrap, first);
		expect(px(el, 'width')).toBe(100);
		expect(px(k, 'width')).toBe(0);
	});

	it('keeps them when move does', () => {
		const { doc, html, first, wrap, el, k, at, px } = halfway();
		doc.tree.move(html, wrap, first);
		expect(doc.querySelectorAll(html, ':first-child').includes(wrap)).toBe(true);
		at(60);
		expect(px(el, 'width')).toBe(60);
		expect(px(k, 'width')).toBe(60);
		doc.tree.move(first, el, null);
		at(70);
		expect(px(el, 'width')).toBe(70);
	});

	it('ends them when it was removed, then moved', () => {
		const { doc, html, first, wrap, el, at, px } = halfway();
		doc.tree.remove(wrap);
		doc.tree.move(html, wrap, null);
		doc.tree.move(html, wrap, first);
		at(60);
		expect(px(el, 'width')).toBe(100);
	});
});

describe('an element becoming display: none', () => {
	it('ends its transitions', () => {
		const { doc, html, make, set, at, px } = page(
			'.a { width: 0; transition: width 100ms linear } .b { width: 100px } .c { display: none }',
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		set(el, 'a b c');
		at(60);
		expect(doc.animating).toBe(false);
		expect(px(el, 'width')).toBe(100);
	});

	it.each(['all', 'display'])(
		'hides at once without allow-discrete, with transition: %s',
		(name) => {
			const { doc, html, make, set, at, get } = page(
				`.a { width: 0; content-visibility: visible; transition: ${name} 100ms linear }
			.b { width: 100px; content-visibility: hidden; display: none }`,
			);
			const el = make(html, 'a');
			at(0);
			set(el, 'a b');
			at(0);
			expect(get(el, 'display')).toBe('none');
			expect(get(el, 'content-visibility')).toBe('hidden');
			expect(doc.animating).toBe(false);
		},
	);

	it('runs them while display itself transitions, then ends them', () => {
		const { doc, html, make, set, at, get, px } = page(
			`.a { opacity: 1; width: 0; transition: opacity 100ms linear, width 1s linear, display 200ms allow-discrete }
			.b { opacity: 0; width: 100px; display: none }`,
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(px(el, 'opacity')).toBe(0.5);
		expect(get(el, 'display')).toBe('inline');
		at(150);
		expect(get(el, 'display')).toBe('inline');
		expect(px(el, 'width')).toBe(15);
		at(210);
		expect(get(el, 'display')).toBe('none');
		expect(px(el, 'width')).toBe(100);
		expect(doc.animating).toBe(false);
	});
});

describe('what browsers keep and drop', () => {
	it('keeps an animation until the discrete exit of its element ends', () => {
		const { html, make, set, at, get } = page(
			`@keyframes k { from { top: 0 } to { top: 100px } } .a { animation: k 200ms linear; transition: all 100ms linear allow-discrete }
			.b { opacity: 0; display: none }`,
		);
		const el = make(html, 'a');
		at(0);
		at(50);
		set(el, 'a b');
		at(50);
		expect(get(el, 'top')).toBe('25px');
		at(100);
		expect(get(el, 'top')).toBe('50px');
		at(160);
		expect(get(el, 'display')).toBe('none');
		expect(get(el, 'top')).toBe('auto');
	});

	it('ends an animation that runs again after it finished', () => {
		const { doc, html, make, set, get } = page(
			`@keyframes k { from { width: 0 } to { width: 100px } } .a { animation: k 50ms linear }
			.a.long { animation-duration: 100ms }`,
		);
		const el = make(html, 'a');
		for (const t of [0, 0, 60]) {
			doc.setTime(t);
			doc.update();
		}
		expect(get(el, 'width')).toBe('auto');
		set(el, 'a long');
		doc.update();
		expect(get(el, 'width')).toBe('60px');
		doc.setTime(110);
		doc.update();
		expect(get(el, 'width')).toBe('auto');
	});

	it('keeps a finished animation that fills forwards up with what it inherits', () => {
		const { html, make, set, at, get } = page(
			`@keyframes p { from { color: rgb(0 0 0) } to { color: rgb(200 0 0) } } .p { width: 10px; animation: p 200ms linear }
			@keyframes b { from { color: lime } } .b { animation: b 50ms linear forwards }
			@keyframes w { to { width: inherit } } .w { animation: w 50ms linear forwards } .q { width: 30px }`,
		);
		const p = make(html, 'p');
		const el = make(p, 'b');
		const wide = make(p, 'w');
		at(0);
		at(60);
		at(150);
		expect(get(el, 'color')).toBe('rgb(150, 0, 0)');
		expect(get(wide, 'width')).toBe('10px');
		set(p, 'p q');
		at(160);
		expect(get(wide, 'width')).toBe('30px');
	});

	it.each([false, true])(
		'renders an element anew when its discrete exit is reversed as it ends (read: %s)',
		(read) => {
			const { doc, html, make, set, get, px } = page(
				`@keyframes k { to { width: 1000px } } .a { width: 0; animation: k 1s linear }
				.p { opacity: 1; transition: opacity 100ms linear, display 100ms allow-discrete }
				.n { opacity: 0; display: none } div { display: block }`,
			);
			const p = make(html, 'p');
			const el = make(p, 'a');
			const frame = (t: number) => {
				doc.setTime(t);
				doc.update();
			};
			frame(0);
			set(p, 'p n');
			for (const t of [0, 0, 40, 80]) frame(t);
			expect(get(p, 'display')).toBe('block');
			expect(px(el, 'width')).toBe(80);
			doc.setTime(120);
			set(p, 'p');
			const built = doc.update();
			expect(built).toContain(p);
			expect(doc.animating).toBe(true);
			if (read) {
				expect(get(p, 'display')).toBe('block');
				expect(get(p, 'opacity')).toBe('1');
			}
			frame(140);
			expect(get(p, 'display')).toBe('block');
			expect(get(p, 'opacity')).toBe('1');
			frame(140);
			frame(160);
			expect(get(p, 'opacity')).toBe('1');
			expect(px(el, 'width')).toBe(20);
		},
	);

	it('shows an element again at once when its discrete exit is reversed', () => {
		const { html, make, set, at, get } = page(
			'.a { display: block; opacity: 1; transition: all 100ms linear allow-discrete } .b { opacity: 0; display: none }',
		);
		const el = make(html, 'a');
		at(0);
		set(el, 'a b');
		at(0);
		at(50);
		expect(get(el, 'display')).toBe('block');
		set(el, 'a');
		at(50);
		expect(get(el, 'display')).toBe('block');
		expect(get(el, 'opacity')).toBe('0.5');
		at(75);
		expect(get(el, 'display')).toBe('block');
		expect(get(el, 'opacity')).toBe('0.75');
	});

	it('takes an !important color for currentcolor in keyframes', () => {
		const { html, make, at, get } = page(
			`@keyframes k { from { background-color: rgb(0 0 0); color: rgb(0 0 0) } to { background-color: currentcolor; color: rgb(0 0 0) } }
			.a { color: rgb(200 0 0) !important; animation: k 100ms linear }`,
		);
		const el = make(html, 'a');
		at(0);
		at(50);
		expect(get(el, 'background-color')).toBe('rgb(100, 0, 0)');
	});

	it('lets logical and physical names in keyframes override each other', () => {
		const { html, make, at, px } = page(
			`@keyframes k { from { width: 100px } from { inline-size: 0 } to { inline-size: 50px; width: 200px } }
			.a { animation: k 100ms linear }`,
		);
		const el = make(html, 'a');
		at(0);
		at(50);
		expect(px(el, 'width')).toBe(100);
	});

	it('removes a tree deeper than calls can nest', () => {
		const { doc, html, make } = page('.a { color: red }');
		const top = make(html, '');
		let last = top;
		for (let i = 0; i < 20_000; i++) {
			const el = doc.tree.createElement('div', HTML, []);
			doc.tree.insert(last, el, null);
			last = el;
		}
		doc.update();
		doc.tree.remove(top);
		expect(() => doc.update()).not.toThrow();
	});
});
