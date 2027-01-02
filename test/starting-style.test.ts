import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';
import { attribute } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** A document of `<html><div id=p><div id=a><div id=b>`, with class attributes from `classes`. */
function setup(css: string, classes: { p?: string; a?: string; b?: string } = {}) {
	const doc = new StyleDocument();
	const { tree } = doc;
	const set = (node: number, value: string) => tree.setAttribute(node, attribute('class', value));
	const make = (parent: number, value = '') => {
		const node = tree.createElement('div', HTML, []);
		set(node, value);
		tree.insert(parent, node, null);
		return node;
	};
	doc.addStyleSheet(`div { display: block } .none { display: none } ${css}`);
	const html = tree.createElement('html', HTML, []);
	tree.insert(0, html, null);
	const p = make(html, classes.p);
	const a = make(p, classes.a);
	const b = make(p, classes.b);
	let now = 0;
	const frame = (ms = 0) => {
		now += ms;
		doc.setTime(now);
		doc.update();
	};
	/** A change starts its transitions on the frame after it. */
	const settle = () => {
		frame();
		frame();
	};
	const get = (node: number, property: string) =>
		doc.computedStyle(node).getPropertyValue(property);
	const opacity = (node: number) => Number(Number(get(node, 'opacity')).toFixed(3));
	return { doc, tree, html, p, a, b, set, make, frame, settle, get, opacity };
}

const FADE = '.t { opacity: 1; transition: opacity 100ms linear }';
const ENTER = `${FADE} @starting-style { .t { opacity: 0 } }`;

describe('@starting-style', () => {
	it('transitions a new element from it', () => {
		const { a, frame, settle, opacity } = setup(ENTER, { a: 't' });
		settle();
		expect(opacity(a)).toBe(0);
		frame(25);
		expect(opacity(a)).toBe(0.25);
		frame(75);
		expect(opacity(a)).toBe(1);
	});

	it('styles each of several siblings that share a style', () => {
		const { a, b, frame, settle, opacity } = setup(ENTER, { a: 't', b: 't' });
		settle();
		frame(50);
		expect([opacity(a), opacity(b)]).toEqual([0.5, 0.5]);
	});

	it('does nothing without a transition, or to an element that was there', () => {
		const { a, b, set, frame, settle, opacity } = setup(
			`${ENTER} .u { opacity: 1 } @starting-style { .u { opacity: 0 } }`,
			{ a: 'u' },
		);
		settle();
		expect(opacity(a)).toBe(1);
		set(b, 't');
		settle();
		frame(10);
		expect(opacity(b)).toBe(1);
	});

	it.each([
		[
			'nested in the rule',
			`.t { opacity: 1; transition: opacity 100ms linear; @starting-style { opacity: 0 } }`,
		],
		[
			'nested with &',
			`.t { opacity: 1; transition: opacity 100ms linear; @starting-style { & { opacity: 0 } } }`,
		],
		['in @media', `${FADE} @media all { @starting-style { .t { opacity: 0 } } }`],
		['around @media', `${FADE} @starting-style { @media all { .t { opacity: 0 } } }`],
		['in @supports', `${FADE} @supports (color: red) { @starting-style { .t { opacity: 0 } } }`],
		['!important', `@starting-style { .t { opacity: 0 !important } } ${FADE}`],
	])('applies %s', (_, css) => {
		const { a, frame, settle, opacity } = setup(css, { a: 't' });
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it.each([
		['before a rule that overrides it', `@starting-style { .t { opacity: 0 } } ${FADE}`],
		['in a layer', `${FADE} @layer l { @starting-style { .t { opacity: 0 } } }`],
		['with a prelude', `${FADE} @starting-style foo { .t { opacity: 0 } }`],
		[
			'in @media that does not match',
			`${FADE} @media print { @starting-style { .t { opacity: 0 } } }`,
		],
	])('does not apply %s', (_, css) => {
		const { a, frame, settle, opacity } = setup(css, { a: 't' });
		settle();
		frame(50);
		expect(opacity(a)).toBe(1);
	});

	it('reads the initial value of a property only it sets', () => {
		const { a, frame, settle, opacity } = setup(
			'.t { transition: opacity 100ms linear } @starting-style { .t { opacity: 0.5 } }',
			{ a: 't' },
		);
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.75);
	});

	it('resolves var() and em with its own values, and leaves the element its own', () => {
		const { a, frame, settle, get } = setup(
			`.t { --w: 100px; font-size: 10px; width: var(--w); height: 1em; transition: width 100ms linear, height 100ms linear }
			@starting-style { .t { --w: 300px; font-size: 20px } }`,
			{ a: 't' },
		);
		settle();
		frame(50);
		expect([get(a, 'width'), get(a, 'height'), get(a, 'font-size')]).toEqual([
			'200px',
			'15px',
			'10px',
		]);
	});

	it('runs again when the element comes back from display: none', () => {
		const { a, set, frame, settle, opacity, get } = setup(ENTER, { a: 't' });
		settle();
		frame(100);
		set(a, 't none');
		settle();
		expect(get(a, 'display')).toBe('none');
		set(a, 't');
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it('runs when an ancestor comes back from display: none', () => {
		const { p, a, set, frame, settle, opacity, make } = setup(ENTER, { p: 'none', a: '' });
		const deep = make(a, 't');
		settle();
		frame(50);
		for (const _ of [1, 2]) {
			set(p, '');
			settle();
			frame(50);
			expect(opacity(deep)).toBe(0.5);
			frame(100);
			expect(opacity(deep)).toBe(1);
			set(p, 'none');
			settle();
		}
	});

	it.each([
		['inserted again', false],
		['removed and inserted', true],
	])('runs again for an element %s within one update, and for what is inside it', (_, remove) => {
		const { tree, p, a, b, make, frame, settle, opacity } = setup(ENTER, { a: 't', b: 't' });
		const inner = make(b, 't');
		settle();
		for (const ms of [50, 200]) {
			frame(ms);
			if (remove) tree.remove(b);
			tree.insert(p, b, a);
			settle();
			expect([opacity(b), opacity(inner)]).toEqual([0, 0]);
			frame(25);
			expect([opacity(b), opacity(inner)]).toEqual([0.25, 0.25]);
		}
		expect(opacity(a)).toBe(1);
	});

	it('does not run again for an element moved with tree.move', () => {
		const { doc, tree, p, a, b, make, frame, settle, opacity } = setup(ENTER, { a: 't', b: 't' });
		const inner = make(b, 't');
		settle();
		frame(50);
		tree.move(p, b, a);
		frame(25);
		expect([opacity(a), opacity(b), opacity(inner)]).toEqual([0.75, 0.75, 0.75]);
		frame(200);
		tree.move(p, a, b);
		settle();
		expect([opacity(a), opacity(b), doc.animating]).toEqual([1, 1, false]);
	});

	it('runs when the element is removed and inserted again later', () => {
		const { tree, p, a, frame, settle, opacity } = setup(ENTER, { a: 't' });
		settle();
		frame(50);
		tree.remove(a);
		frame();
		frame(200);
		tree.insert(p, a, null);
		settle();
		expect(opacity(a)).toBe(0);
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it.each(['opacity 100ms linear', 'all 100ms linear'])(
		'hides at once without allow-discrete, and runs again when shown, with transition: %s',
		(transition) => {
			const { doc, a, set, frame, settle, opacity, get } = setup(
				`.t { opacity: 1; transition: ${transition} } @starting-style { .t { opacity: 0 } }`,
				{ a: 't' },
			);
			for (const ms of [30, 100, 30]) {
				settle();
				frame(ms);
				expect(opacity(a)).toBe(ms / 100);
				set(a, 't none');
				frame();
				expect([get(a, 'display'), doc.animating]).toEqual(['none', false]);
				set(a, 't');
			}
		},
	);

	it('enters and exits with a discrete display, and turns back from where it is', () => {
		const { a, set, frame, settle, opacity, get } = setup(
			`.t { opacity: 1; transition: opacity 100ms linear, display 100ms allow-discrete }
			.t.none { opacity: 0; display: none }
			@starting-style { .t { opacity: 0 } }`,
			{ a: 't none' },
		);
		settle();
		expect(get(a, 'display')).toBe('none');
		set(a, 't');
		settle();
		frame(100);
		expect([opacity(a), get(a, 'display')]).toEqual([1, 'block']);
		set(a, 't none');
		settle();
		frame(50);
		expect([opacity(a), get(a, 'display')]).toEqual([0.5, 'block']);
		set(a, 't');
		settle();
		expect([opacity(a), get(a, 'display')]).toEqual([0.5, 'block']);
		frame(50);
		expect(opacity(a)).toBe(1);
		set(a, 't none');
		settle();
		frame(100);
		expect(get(a, 'display')).toBe('none');
	});

	// As Chromium paints it: hidden for the frame, then on from where the exit ended.
	it('does not enter when an exit turns back on the frame it ends', () => {
		const { a, set, frame, settle, opacity, get } = setup(
			`.t { opacity: 1; transition: opacity 100ms linear, display 100ms allow-discrete }
			.t.none { opacity: 0; display: none }
			@starting-style { .t { opacity: 0.5 } }`,
			{ a: 't' },
		);
		settle();
		frame(100);
		set(a, 't none');
		settle();
		frame(90);
		set(a, 't');
		frame(20);
		frame();
		expect(get(a, 'display')).toBe('none');
		frame(20);
		expect([opacity(a), get(a, 'display')]).toEqual([0.2, 'block']);
		frame(80);
		expect(opacity(a)).toBe(1);
	});

	it('starts from it when the style is read before the update', () => {
		const { doc, a, frame, settle, opacity } = setup(ENTER, { a: 't' });
		doc.setTime(0);
		expect(opacity(a)).toBe(0);
		settle();
		frame(50);
		expect(opacity(a)).toBe(0.5);
	});

	it('shows the element as it is when the host never sets a time', () => {
		const { doc, p, a, make, opacity } = setup(ENTER, { a: 't' });
		for (const el of [a, make(p, 't')]) {
			doc.update();
			expect(opacity(el)).toBe(1);
		}
		expect(doc.animating).toBe(false);
	});

	describe('in a container that enters with it', () => {
		const css = `.c { container-type: inline-size } .t { width: 200px; transition: width 100ms linear }`;

		it.each([
			[
				'@container',
				'@container (width > 300px) { @starting-style { .t { width: 100px } } }',
				'150px',
			],
			['cqw', '@starting-style { .t { width: 25cqw } }', '160px'],
			['cqw outside it', '.t { width: 50cqw } @starting-style { .t { width: 0px } }', '120px'],
			['no starting style', '.t { width: 50cqw }', '240px'],
		])('takes the size reported in the same frame: %s', (_, rule, half) => {
			for (const shown of [false, true]) {
				const { doc, p, a, set, frame, settle, get } = setup(`${css} ${rule}`, {
					p: shown ? 'c none' : 'c',
					a: 't',
				});
				if (shown) {
					frame();
					set(p, 'c');
				}
				frame();
				doc.setContainerSize(p, { width: 480, height: 10 });
				doc.update();
				settle();
				frame(50);
				expect(get(a, 'width')).toBe(half);
			}
		});

		// What Chromium gives 50ms in, for a child that reads the size only through its parent.
		it.each([
			[
				'an em width',
				'.t { font-size: 5cqw } .k { width: 4em } @starting-style { .k { width: 1em } }',
				'width',
				'50px',
			],
			[
				'a color',
				'.t { color: red } @container (width > 300px) { .t { color: rgb(0, 0, 255) } }',
				'color',
				'rgb(0, 0, 255)',
			],
			[
				'a starting color',
				`.t { color: red } @container (width > 300px) { .t { color: rgb(0, 0, 200) } }
				.k { color: rgb(200, 0, 0) } @starting-style { .k { color: inherit } }`,
				'color',
				'rgb(100, 0, 100)',
			],
		])('restyles what inherits from it: %s', (_, rule, property, half) => {
			for (const shown of [false, true]) {
				const { doc, p, a, make, set, frame, settle, get } = setup(
					`.c { container-type: inline-size } .k { transition: ${property} 100ms linear } ${rule}`,
					{ p: shown ? 'c none' : 'c', a: 't' },
				);
				const k = make(a, 'k');
				if (shown) {
					frame();
					set(p, 'c');
				}
				frame();
				doc.setContainerSize(p, { width: 400, height: 10 });
				doc.update();
				settle();
				frame(50);
				expect(get(k, property)).toBe(half);
			}
		});

		it('keeps reading the size when only the transitioned property does', () => {
			const { doc, p, a, frame, get } = setup(
				`.c { container-type: inline-size } .t { width: 50cqw; transition: width 100ms -50ms linear }
				@starting-style { .t { width: 0px } }`,
				{ p: 'c', a: 't' },
			);
			frame();
			doc.setContainerSize(p, { width: 400, height: 10 });
			doc.update();
			expect(get(a, 'width')).toBe('100px');
		});

		it('leaves alone what entered outside the container that got its size', () => {
			const { doc, a, b, set, frame, settle, get } = setup(
				`.c { container-type: inline-size } .t { opacity: 1; transition: opacity 100ms linear } .z { opacity: 0 }`,
				{ a: 'c', b: 't' },
			);
			frame();
			doc.setContainerSize(a, { width: 400, height: 10 });
			set(b, 't z');
			settle();
			frame(50);
			expect(get(b, 'opacity')).toBe('0.5');
		});

		it('does not enter again when the size changes in a later frame', () => {
			const { doc, p, a, frame, settle, get } = setup(
				`${css} .t { width: 50cqw } @starting-style { .t { width: 0px } }`,
				{ p: 'c', a: 't' },
			);
			frame();
			doc.setContainerSize(p, { width: 400, height: 10 });
			doc.update();
			settle();
			frame(100);
			doc.setContainerSize(p, { width: 800, height: 10 });
			settle();
			frame(50);
			expect(get(a, 'width')).toBe('300px');
		});

		it('transitions a class change after the size arrived', () => {
			const { doc, p, a, set, frame, settle, get } = setup(
				`${css} .t { width: 50cqw } .t.z { width: 0px }`,
				{ p: 'c', a: 't' },
			);
			frame();
			doc.setContainerSize(p, { width: 400, height: 10 });
			doc.update();
			set(a, 't z');
			settle();
			frame(50);
			expect(get(a, 'width')).toBe('100px');
		});

		it('transitions a class change after the restyle for the size', () => {
			for (const again of [false, true]) {
				const { doc, p, a, set, frame, settle, opacity } = setup(
					`.c { container-type: inline-size } .t.z { opacity: 0 } ${ENTER}`,
					{ p: 'c', a: 't' },
				);
				frame();
				doc.setContainerSize(p, { width: 400, height: 10 });
				doc.update();
				set(a, 't z');
				doc.update();
				if (again) {
					doc.setContainerSize(p, { width: 200, height: 10 });
					doc.update();
				}
				set(a, 't');
				settle();
				frame(50);
				expect(opacity(a), `${again}`).toBe(0.5);
			}
		});

		it('enters again for each of several nested containers that get a size', () => {
			const { doc, p, a, make, frame, settle, get } = setup(
				`${css} .k { width: 50cqw } @starting-style { .k { width: 0px } }
				.k { transition: width 100ms linear }`,
				{ p: 'c', a: 'c' },
			);
			const k = make(a, 'k');
			frame();
			for (const [node, width] of [
				[p, 400],
				[a, 300],
				[a, 200],
			] as const) {
				doc.setContainerSize(node, { width, height: 10 });
				doc.update();
			}
			settle();
			frame(50);
			expect(get(k, 'width')).toBe('50px');
		});

		it('starts from its own color under a parent that enters too', () => {
			const { doc, p, a, make, frame, settle, get } = setup(
				`.c { container-type: inline-size } .t, .k { transition: color 100ms linear }
				.t { color: rgb(0, 0, 200) }
				@starting-style { .t { color: rgb(0, 0, 0) } .k { color: rgb(0, 120, 0) } }`,
				{ p: 'c', a: 't' },
			);
			const k = make(a, 'k');
			frame();
			doc.setContainerSize(p, { width: 400, height: 10 });
			doc.update();
			settle();
			frame(20);
			expect(get(k, 'color')).toBe('rgb(0, 96, 40)');
			frame(30);
			expect(get(k, 'color')).toBe('rgb(0, 60, 100)');
		});

		it('starts at the next frame when a size changes where a new transition goes', () => {
			const { doc, p, a, set, frame, get } = setup(
				`.c { container-type: inline-size } .t { width: 0px; transition: width 100ms linear } .t.z { width: 50cqw }`,
				{ p: 'c', a: 't' },
			);
			frame();
			doc.setContainerSize(p, { width: 400, height: 10 });
			frame(100);
			set(a, 't z');
			frame(10);
			doc.takeAnimationEvents();
			doc.setContainerSize(p, { width: 600, height: 10 });
			doc.update();
			expect(doc.takeAnimationEvents()).toEqual([]);
			frame(10);
			expect(get(a, 'width')).toBe('0px');
			frame(50);
			expect(get(a, 'width')).toBe('150px');
			expect(doc.takeAnimationEvents().map(({ type }) => type)).toEqual([
				'transitionrun',
				'transitionstart',
			]);
		});

		it('fires the events of one entrance', () => {
			const { doc, p, a, frame } = setup(`.c { container-type: inline-size } ${ENTER}`, {
				p: 'c',
				a: 't',
			});
			const events: string[] = [];
			const take = () => {
				for (const { type, element } of doc.takeAnimationEvents()) {
					expect(element).toBe(a);
					events.push(type);
				}
			};
			take();
			frame();
			take();
			for (const width of [400, 300]) {
				doc.setContainerSize(p, { width, height: 10 });
				doc.update();
				take();
			}
			for (let i = 0; i < 4; i++) {
				frame(40);
				take();
			}
			expect(events).toEqual(['transitionrun', 'transitionstart', 'transitionend']);
		});
	});

	it('stops animating when the transition ends', () => {
		const { doc, frame, settle } = setup(ENTER, { a: 't' });
		settle();
		expect(doc.animating).toBe(true);
		frame(100);
		frame();
		expect(doc.animating).toBe(false);
	});

	it('runs next to a CSS animation', () => {
		const { a, frame, settle, get, opacity } = setup(
			`${ENTER} @keyframes k { from { left: 0px } to { left: 10px } } .k { animation: k 100ms linear }`,
			{ a: 't k' },
		);
		settle();
		frame(50);
		expect([opacity(a), get(a, 'left')]).toEqual([0.5, '5px']);
	});

	it('gives children the element as it is shown, not its starting style', () => {
		const { a, make, frame, settle, get } = setup(
			`.t { font-size: 10px; width: 2em; transition: width 100ms linear } .k { width: 1em }
			@starting-style { .t { font-size: 40px; width: 4em } }`,
			{ a: 't' },
		);
		const child = make(a, 'k');
		settle();
		frame(50);
		expect([get(a, 'width'), get(child, 'width')]).toEqual(['90px', '10px']);
	});
});

// From web-platform-tests css/css-transitions/starting-style-*.html, without what the engine leaves out.
describe('@starting-style in web-platform-tests', () => {
	const HALF = 'transition: all 100s steps(2, start)';

	it('starts nothing when the starting display is none', () => {
		const { doc, a, settle, get } = setup(
			`.t { ${HALF}; width: 200px } @starting-style { .t { display: none; width: 100px } }`,
			{ a: 't' },
		);
		settle();
		expect(get(a, 'width')).toBe('200px');
		expect(doc.animating).toBe(false);
	});

	it('does not inherit from the starting style of the parent', () => {
		const { p, make, set, settle, get } = setup(
			`.p { color: rgb(0, 128, 0) } @starting-style { .p { color: red } }
			.p > .t { color: rgb(0, 128, 0); ${HALF} }`,
			{ p: 'p none' },
		);
		const child = make(p, 't');
		settle();
		set(p, 'p');
		settle();
		expect(get(child, 'color')).toBe('rgb(0, 128, 0)');
	});

	it('inherits from the parent as it is once shown', () => {
		const { p, make, set, settle, get } = setup(
			`.p { color: rgb(0, 128, 0) } .p.none { color: red }
			.p > .t { color: lime; ${HALF} } @starting-style { .p > .t { color: inherit } }`,
			{ p: 'p none' },
		);
		const child = make(p, 't');
		settle();
		set(p, 'p');
		settle();
		expect(get(child, 'color')).toBe('rgb(0, 192, 0)');
	});

	it('inherits from a transitioning parent or ancestor as it will end', () => {
		for (const between of [false, true]) {
			const { p, make, set, settle, get } = setup(
				`.p { color: rgb(0, 128, 0); ${HALF} } @starting-style { .p { color: black } }
				.p .t { color: lime; ${HALF} } @starting-style { .p .t { color: inherit } }`,
				{ p: 'p none' },
			);
			const child = make(between ? make(p) : p, 't');
			settle();
			set(p, 'p');
			settle();
			expect([get(p, 'color'), get(child, 'color')]).toEqual(['rgb(0, 64, 0)', 'rgb(0, 192, 0)']);
		}
	});

	// Chromium's values, read while the parent's transition was running.
	it('follows a parent mid-transition only where the parent animates the property itself', () => {
		const enter = (css: string, start: string) => {
			const t = setup(
				`.p { font-size: 10px; transition: font-size 100ms linear } .p.z { font-size: 20px }
				.t { ${css} } @starting-style { .t { ${start} } }`,
				{ p: 'p' },
			);
			t.settle();
			t.set(t.p, 'p z');
			t.settle();
			t.frame(25);
			const child = t.make(t.p, 't');
			t.frame(25);
			return [t.get(child, 'width'), t.get(child, 'font-size')];
		};
		const width = 'width 100ms linear';
		const size = 'font-size 100ms linear';
		expect(enter(`width: 1em; transition: ${width}`, 'width: 5em')).toEqual(['75px', '15px']);
		const own = 'font-size: 40px; width: 1em';
		const from = 'font-size: inherit; width: 5em';
		expect(enter(`${own}; transition: ${size}, ${width}`, from)).toEqual(['100px', '20px']);
		expect(enter(`${own}; transition: ${width}, ${size}`, from)).toEqual(['75px', '20px']);
		expect(enter(`${own}; transition: all 100ms linear`, from)).toEqual(['100px', '20px']);
	});

	it('rolls back to a lower layer with revert-layer', () => {
		const { a, settle, get } = setup(
			`@layer low, mid, top;
			@layer low { @starting-style { .t { color: rgb(0, 0, 255) } } }
			@layer mid { @starting-style { .t { color: revert-layer } } }
			@layer top { .t { color: rgb(0, 128, 0) } @starting-style { .t { color: revert-layer } } }
			.t { ${HALF} }`,
			{ a: 't' },
		);
		settle();
		expect(get(a, 'color')).toBe('rgb(0, 64, 128)');
	});

	it('defines @keyframes and the order of layers inside it', () => {
		const { a, set, frame, settle, get } = setup(
			`@starting-style { @keyframes k { from { left: 1px } to { left: 2px } } @layer first; }
			@layer second { .n { width: 2px } } @layer first { .n { width: 1px } }
			.n { animation: k 60s step-end }`,
		);
		frame();
		set(a, 'n');
		settle();
		expect([get(a, 'left'), get(a, 'width')]).toEqual(['1px', '2px']);
	});

	it('follows an @container it is in, at its size in the same update', () => {
		const { doc, p, a, set, frame, settle, get } = setup(
			`.c { container-type: inline-size } .t { width: 200px; ${HALF} }
			@container (width > 300px) { @starting-style { .t { width: 100px } } }
			@container (width < 200px) { @starting-style { .t { width: 0px } } }`,
			{ p: 'c', a: 't none' },
		);
		frame();
		for (const [width, half] of [
			[400, '150px'],
			[250, '200px'],
			[100, '100px'],
		] as const) {
			doc.setContainerSize(p, { width, height: 10 });
			set(a, 't');
			settle();
			expect(get(a, 'width'), `${width}px`).toBe(half);
			set(a, 't none');
			settle();
		}
	});
});
