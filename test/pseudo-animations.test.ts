// Animations and transitions of pseudo-elements. What each test expects is what Chrome 159 does.
import { describe, expect, it } from 'vitest';
import { AnimationError, StyleDocument } from '../src/index.ts';
import type { PseudoElement } from '../src/index.ts';
import { attribute } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const KEYFRAMES = `
	@keyframes grow { from { width: 0px } to { width: 100px } }
	@keyframes text { from, to { content: 'kf' } }
	@keyframes lose { from { content: 'x' } to { content: none } }
`;

/** A document of `<html><div>` whose div holds `tag`, an element with `attrs`. */
function setup(
	css: string,
	{ tag = 'p', attrs = {} }: { tag?: string; attrs?: Record<string, string> } = {},
) {
	const doc = new StyleDocument();
	const { tree } = doc;
	const html = tree.createElement('html', HTML, []);
	const div = tree.createElement('div', HTML, []);
	const el = tree.createElement(tag, HTML, []);
	for (const [name, value] of Object.entries(attrs)) tree.setAttribute(el, attribute(name, value));
	const classes = (value: string, node = el) => tree.setAttribute(node, attribute('class', value));
	doc.addStyleSheet(KEYFRAMES + css);
	tree.insert(0, html, null);
	tree.insert(html, div, null);
	tree.insert(div, el, null);
	let now = 0;
	const frame = (ms = 0) => {
		now += ms;
		doc.setTime(now);
		return doc.update();
	};
	/** A change starts its transitions on the frame after it. */
	const settle = () => {
		frame();
		frame();
	};
	const get = (property: string, pseudo: PseudoElement = '::before') =>
		doc.computedStyle(el, { pseudo })?.getPropertyValue(property);
	const num = (property: string, pseudo?: PseudoElement) =>
		Number(Number.parseFloat(get(property, pseudo) ?? '').toFixed(3));
	settle();
	return { doc, tree, div, el, classes, frame, settle, get, num };
}

describe('animations of pseudo-elements', () => {
	it.each(['::before', '::after'] as const)('run on %s and report its element', (pseudo) => {
		const p = setup(`p${pseudo} { content: 'x'; animation: grow 100ms linear }`);
		expect(p.doc.animating).toBe(true);
		expect(p.frame(25)).toContain(p.el);
		expect(p.num('width', pseudo)).toBe(25);
		expect(p.doc.computedStyle(p.el).getPropertyValue('width')).toBe('auto');
		p.frame(75);
		expect(p.get('width', pseudo)).toBe('auto');
		expect(p.doc.animating).toBe(false);
	});

	it('run apart from those of their element and its other pseudo-elements', () => {
		const p = setup(`
			p, p::before, p::after { content: 'x'; animation: grow 100ms linear }
			p::before { animation-duration: 200ms }
			p::after { animation-delay: 50ms }
		`);
		p.frame(75);
		expect(p.doc.computedStyle(p.el).getPropertyValue('width')).toBe('75px');
		expect([p.num('width'), p.num('width', '::after')]).toEqual([37.5, 25]);
	});

	it('resolve keyframe values against the pseudo-element', () => {
		const p = setup(`
			@keyframes k { from { width: inherit; border-left-color: currentcolor } to { width: 2em; border-left-color: rgb(0 0 0) } }
			p { width: 50px; font-size: 20px; color: rgb(1 1 1) }
			p::before { content: 'x'; font-size: 10px; color: rgb(200 200 200); animation: k 100ms linear }
		`);
		p.frame(50);
		expect(p.num('width')).toBe(35);
		expect(p.get('border-left-color')).toBe('rgb(100, 100, 100)');
	});

	it('run on the parts of form controls, but not on ::-webkit-resizer', () => {
		const css = `
			::placeholder, ::checkmark, ::picker-icon, ::-webkit-resizer { animation: grow 100ms linear }
		`;
		const select = setup(css, { tag: 'select' });
		select.frame(50);
		expect([select.num('width', '::checkmark'), select.num('width', '::picker-icon')]).toEqual([
			50, 50,
		]);
		const area = setup(css, { tag: 'textarea', attrs: { placeholder: 'hi' } });
		area.frame(50);
		expect(area.num('width', '::placeholder')).toBe(50);
		expect(area.get('width', '::-webkit-resizer')).toBe('auto');
	});

	it('run on ::placeholder while it shows, and start over when it shows again', () => {
		const p = setup(`::placeholder { animation: grow 100ms linear infinite }`, {
			tag: 'input',
			attrs: { placeholder: 'hi' },
		});
		p.frame(30);
		expect(p.num('width', '::placeholder')).toBe(30);
		p.tree.setValue(p.el, 'a');
		p.frame();
		expect(p.get('width', '::placeholder')).toBe('auto');
		expect(p.doc.animating).toBe(false);
		p.tree.setValue(p.el, '');
		p.settle();
		p.frame(10);
		expect(p.num('width', '::placeholder')).toBe(10);
	});

	it.each([
		['its rule stops matching', (p: ReturnType<typeof setup>) => p.classes('')],
		['its content goes', (p: ReturnType<typeof setup>) => p.classes('a none')],
		['it is hidden', (p: ReturnType<typeof setup>) => p.classes('a hide')],
		['its element is hidden', (p: ReturnType<typeof setup>) => p.classes('a gone')],
		['an ancestor is hidden', (p: ReturnType<typeof setup>) => p.classes('gone', p.div)],
		['its element is removed', (p: ReturnType<typeof setup>) => p.tree.remove(p.el)],
	])('end when %s, and start over after', (_, change) => {
		const p = setup(
			`
			.a::before { content: 'x'; animation: grow 100ms linear infinite }
			.a.none::before { content: none }
			.a.hide::before, .gone { display: none }
			`,
			{ attrs: { class: 'a' } },
		);
		p.frame(30);
		expect(p.num('width')).toBe(30);
		change(p);
		p.frame();
		expect(p.doc.animating).toBe(false);
		p.classes('', p.div);
		p.classes('a');
		p.tree.insert(p.div, p.el, null);
		p.settle();
		p.frame(10);
		expect(p.num('width')).toBe(10);
	});

	it('generate a ::before that a rule gives content only through keyframes', () => {
		const css = (content: string) =>
			`p::before { ${content} animation: grow 100ms linear, text 100ms }`;
		for (const content of ['content: none;', 'content: normal;']) {
			const p = setup(css(content));
			p.frame(50);
			expect([p.num('width'), p.get('content')]).toEqual([50, '"kf"']);
		}
		expect(setup(css('')).get('width')).toBeUndefined();
	});

	it('end when a keyframe takes the content away', () => {
		const p = setup(`p::before { content: 'x'; animation: grow 100ms linear, lose 100ms linear }`);
		p.frame(40);
		expect(p.num('width')).toBe(40);
		p.frame(20);
		expect([p.get('width'), p.get('content')]).toEqual(['auto', '"x"']);
	});

	it('leave nothing for the next element to get the id', () => {
		const p = setup(`p::before { content: 'x'; animation: grow 100ms linear infinite }`);
		p.frame(10);
		p.tree.release(p.el);
		p.frame();
		expect(p.doc.animating).toBe(false);
		expect(p.tree.createElement('b', HTML, [])).toBe(p.el);
		p.tree.insert(p.div, p.el, null);
		p.settle();
		expect(p.doc.animating).toBe(false);
	});

	it('survive a move', () => {
		const p = setup(`p::before { content: 'x'; animation: grow 100ms linear }`);
		p.frame(25);
		p.tree.move(p.div, p.el, null);
		p.frame(25);
		expect(p.num('width')).toBe(50);
	});
});

describe('transitions of pseudo-elements', () => {
	it('run when a class or state changes their style, and turn back', () => {
		const p = setup(`
			p::before { content: 'x'; opacity: 1; transition: opacity 100ms linear }
			p.on::before { opacity: 0 }
		`);
		p.classes('on');
		p.settle();
		p.frame(25);
		expect(p.num('opacity')).toBe(0.75);
		p.classes('');
		p.settle();
		p.frame(12.5);
		expect(p.num('opacity')).toBe(0.875);
		p.frame(12.5);
		expect(p.num('opacity')).toBe(1);
		p.frame();
		expect(p.doc.animating).toBe(false);
	});

	it('run when what they inherit changes', () => {
		const p = setup(`
			div { color: rgb(0 0 0) }
			div.on { color: rgb(200 0 0) }
			p::before { content: 'x'; transition: color 100ms linear }
		`);
		p.classes('on', p.div);
		p.settle();
		p.frame(25);
		expect(p.get('color')).toBe('rgb(50, 0, 0)');
		expect(p.doc.computedStyle(p.el).getPropertyValue('color')).toBe('rgb(200, 0, 0)');
	});

	it('keep in step with a transition of their element', () => {
		const p = setup(`
			p { color: rgb(0 0 0) }
			p.on { color: rgb(200 0 0) }
			p, p::before { content: 'x'; transition: color 100ms linear }
		`);
		p.classes('on');
		p.settle();
		for (const red of [50, 100, 150]) {
			p.frame(25);
			expect(p.get('color')).toBe(`rgb(${red}, 0, 0)`);
			expect(p.doc.computedStyle(p.el).getPropertyValue('color')).toBe(`rgb(${red}, 0, 0)`);
		}
	});

	it('start with their element, as those of a child restyled with it do', () => {
		const p = setup(`
			p { color: rgb(0 0 0); transition: color 100ms linear }
			p.on { color: rgb(200 0 0) }
			p::before { content: 'x' }
			p::before, b { transition: color 100ms linear }
			b.on { opacity: 0.5 }
		`);
		const child = p.tree.createElement('b', HTML, []);
		p.tree.insert(p.el, child, null);
		p.settle();
		p.doc.takeAnimationEvents();
		p.classes('on');
		p.classes('on', child);
		p.settle();
		expect(
			p.doc
				.takeAnimationEvents()
				.filter(({ type }) => type === 'transitionrun')
				.map(({ element, pseudoElement }) => [element, pseudoElement]),
		).toEqual([
			[p.el, undefined],
			[p.el, '::before'],
			[child, undefined],
		]);
		p.frame(25);
		expect(p.get('color')).toBe('rgb(50, 0, 0)');
		expect(p.doc.computedStyle(child).getPropertyValue('color')).toBe('rgb(50, 0, 0)');
	});

	it('start none for a pseudo-element that is new, or going', () => {
		const p = setup(`
			p.on::before { content: 'x'; opacity: 1 }
			p::before { opacity: 0; transition: opacity 100ms linear }
			p.none::before { content: none; opacity: 0.5 }
		`);
		for (const [name, opacity] of [
			['on', '1'],
			['on none', '0.5'],
			['on', '1'],
			['', undefined],
			['on', '1'],
		] as const) {
			p.classes(name);
			p.settle();
			p.frame(10);
			expect(p.get('opacity')).toBe(opacity);
			expect(p.doc.animating).toBe(false);
		}
	});

	it('start from @starting-style', () => {
		const p = setup(`
			p.on::before { content: 'x'; opacity: 1; transition: opacity 100ms linear; @starting-style { opacity: 0 } }
			.gone { display: none }
		`);
		p.classes('on');
		p.settle();
		p.frame(25);
		expect(p.num('opacity')).toBe(0.25);
		p.frame(100);
		p.classes('gone', p.div);
		p.settle();
		p.classes('', p.div);
		p.settle();
		p.frame(50);
		expect(p.num('opacity')).toBe(0.5);
	});

	it('start from @starting-style in a container whose size comes in the same frame', () => {
		const p = setup(`
			p { container-type: inline-size }
			p.on::before { content: 'x'; opacity: 1; transition: opacity 100ms linear }
			@container (width > 50px) { @starting-style { p.on::before { opacity: 0 } } }
		`);
		p.classes('on');
		p.frame();
		p.doc.setContainerSize(p.el, { width: 100, height: 10 });
		p.doc.update();
		p.frame();
		p.frame(25);
		expect(p.num('opacity')).toBe(0.25);
	});

	it('leave the transitions of an element alone when a container they read gets its size', () => {
		const p = setup(`
			div { container-type: inline-size }
			p { opacity: 0; transition: opacity 100ms linear }
			p.on { opacity: 1 }
			p::before { content: 'x' }
			@container (width > 50px) { p::before { width: 5px } }
		`);
		p.classes('on');
		p.doc.update();
		p.doc.setContainerSize(p.div, { width: 100, height: 10 });
		p.doc.update();
		expect(p.get('width')).toBe('5px');
		p.frame();
		p.frame(25);
		expect(p.doc.computedStyle(p.el).getPropertyValue('opacity')).toBe('0.25');
	});

	it('keep one on its way to display: none until display is done', () => {
		const p = setup(`
			p::before { content: 'x'; display: block; opacity: 1; transition: display 50ms allow-discrete, opacity 100ms linear }
			p.on::before { display: none; opacity: 0 }
		`);
		p.classes('on');
		p.settle();
		p.frame(25);
		expect([p.get('display'), p.num('opacity')]).toEqual(['block', 0.75]);
		p.frame(25);
		expect([p.get('display'), p.num('opacity')]).toEqual(['none', 0]);
		p.frame();
		expect(p.doc.animating).toBe(false);
	});

	it.each(['none', 'normal'])(
		'keep one on its way to content: %s until content flips',
		(content) => {
			const p = setup(`
				p::before { content: 'x'; opacity: 1; transition: content 100ms linear allow-discrete, opacity 200ms linear }
				p.on::before { content: ${content}; opacity: 0 }
			`);
			p.classes('on');
			p.settle();
			p.frame(40);
			expect([p.get('content'), p.num('opacity')]).toEqual(['"x"', 0.8]);
			p.frame(20);
			expect(p.get('opacity')).toBe('0');
			p.frame();
			expect(p.doc.animating).toBe(false);
		},
	);
});

describe('events of pseudo-elements', () => {
	const events = (p: ReturnType<typeof setup>) =>
		p.doc
			.takeAnimationEvents()
			.map(({ type, element, pseudoElement }) => [
				type,
				element === p.el ? 'p' : element,
				pseudoElement,
			]);

	it('name the element and the pseudo-element, in tree order', () => {
		const p = setup(`
			p.on, p.on::before, p.on::after { content: 'x'; animation: grow 100ms linear }
		`);
		p.doc.takeAnimationEvents();
		p.classes('on');
		p.settle();
		expect(events(p)).toEqual([
			['animationstart', 'p', undefined],
			['animationstart', 'p', '::before'],
			['animationstart', 'p', '::after'],
		]);
		p.frame(50);
		p.doc.takeAnimationEvents();
		p.classes('');
		p.frame();
		expect(events(p)).toEqual([
			['animationcancel', 'p', undefined],
			['animationcancel', 'p', '::before'],
			['animationcancel', 'p', '::after'],
		]);
	});

	it('fire for transitions', () => {
		const p = setup(`
			p::after { content: 'x'; opacity: 1; transition: opacity 100ms linear }
			p.on::after { opacity: 0 }
		`);
		p.doc.takeAnimationEvents();
		p.classes('on');
		p.settle();
		expect(p.doc.takeAnimationEvents()).toEqual(
			['transitionrun', 'transitionstart'].map((type) => ({
				type,
				element: p.el,
				pseudoElement: '::after',
				propertyName: 'opacity',
				elapsedTime: 0,
			})),
		);
		p.frame(100);
		expect(events(p)).toEqual([['transitionend', 'p', '::after']]);
	});

	it('are canceled when the pseudo-element goes away', () => {
		const p = setup(`
			p::before { content: 'x'; animation: grow 100ms linear }
			p.off::before { content: none }
		`);
		p.doc.takeAnimationEvents();
		p.classes('off');
		p.frame(50);
		expect(events(p)).toEqual([['animationcancel', 'p', '::before']]);
	});

	it('leave out a ::placeholder', () => {
		const p = setup(`input::placeholder { animation: grow 100ms linear }`, {
			tag: 'input',
			attrs: { placeholder: 'x' },
		});
		p.doc.takeAnimationEvents();
		p.frame(50);
		expect(p.num('width', '::placeholder')).toBe(50);
		p.frame(50);
		expect(events(p)).toEqual([]);
	});

	it('are dropped with a released element', () => {
		const p = setup(`p::before { content: 'x'; animation: grow 100ms linear }`);
		p.doc.takeAnimationEvents();
		p.tree.remove(p.el);
		p.frame(50);
		p.tree.release(p.el);
		p.frame();
		expect(events(p)).toEqual([]);
	});
});

describe('display: none from an animation', () => {
	const CSS = `
		@keyframes hide { from, to { display: none } }
		p::before { content: 'x'; display: block; animation: grow 100ms linear }
		p.on::before { animation: grow 100ms linear, hide 100ms linear }
		p.first::before { animation: hide 100ms linear, grow 100ms linear }
		p.none::before { display: none }
	`;
	const look = (p: ReturnType<typeof setup>) => [p.get('display'), p.get('width')];

	it('leaves a pseudo-element that is there its animations', () => {
		const p = setup(CSS);
		p.frame(20);
		p.classes('on');
		p.settle();
		p.frame(20);
		expect(look(p)).toEqual(['none', '40px']);
		p.classes('none');
		p.frame();
		expect(look(p)).toEqual(['none', 'auto']);
		expect(p.doc.animating).toBe(false);
	});

	it('keeps one that is not from being there', () => {
		const p = setup(CSS, { attrs: { class: 'first' } });
		p.frame(20);
		expect(look(p)).toEqual(['block', 'auto']);
		expect(p.doc.animating).toBe(false);
	});
});

describe('script animations of pseudo-elements', () => {
	const FILL = { duration: 100, fill: 'both' } as const;
	const make = (
		p: ReturnType<typeof setup>,
		{ on = '::before', ...properties }: Record<string, string> & { on?: PseudoElement | '' },
	) => {
		const pseudoElement = on || null;
		const { animations } = p.doc;
		const effect = animations.createEffect(p.el, {
			...FILL,
			pseudoElement,
			keyframes: [{ properties }, { properties }],
		});
		const animation = animations.create(effect);
		animations.play(animation);
		return { effect, animation };
	};

	it('run on the pseudo-element alone', () => {
		const p = setup(`p::before, p::after { content: 'x' }`);
		const { effect, animation } = make(p, { width: '7px' });
		expect(p.frame(10)).toContain(p.el);
		expect([p.get('width'), p.get('width', '::after')]).toEqual(['7px', 'auto']);
		expect(p.doc.computedStyle(p.el).getPropertyValue('width')).toBe('auto');
		expect(p.doc.animations.readEffect(effect)).toMatchObject({
			element: p.el,
			pseudoElement: '::before',
		});
		p.doc.animations.cancel(animation);
		expect(p.get('width')).toBe('auto');
	});

	it('move to another target', () => {
		const p = setup(`p::before, p::after { content: 'x'; transition: width 100ms linear }`);
		const { animations } = p.doc;
		const { effect } = make(p, { width: '7px' });
		const widths = () => [
			p.doc.computedStyle(p.el).getPropertyValue('width'),
			p.get('width'),
			p.get('width', '::after'),
		];
		p.frame(10);
		animations.setPseudoElement(effect, null);
		p.frame(10);
		expect(widths()).toEqual(['7px', 'auto', 'auto']);
		animations.setPseudoElement(effect, '::after');
		p.frame(10);
		expect(widths()).toEqual(['auto', 'auto', '7px']);
		animations.setElement(effect, null);
		p.frame(10);
		expect(widths()).toEqual(['auto', 'auto', 'auto']);
		expect(animations.readEffect(effect)).toMatchObject({
			element: null,
			pseudoElement: '::after',
		});
		animations.setElement(effect, p.el);
		expect(widths()).toEqual(['auto', 'auto', '7px']);
	});

	it('do nothing where there is no pseudo-element', () => {
		const p = setup(`p::before { color: red } ::-webkit-resizer { width: 3px }`, {
			tag: 'textarea',
		});
		const { animation } = make(p, { width: '7px', content: '"q"' });
		make(p, { width: '7px', on: '::-webkit-resizer' });
		p.frame(10);
		expect(p.get('content')).toBeUndefined();
		expect(p.get('width', '::-webkit-resizer')).toBe('3px');
		expect(p.doc.animations.list(p.el, { subtree: true })).toEqual([]);
		// Chromium's document.getAnimations() has them all the same.
		expect(p.doc.animations.list(0, { subtree: true })).toHaveLength(2);
		expect(p.doc.animations.read(animation).playState).toBe('running');
	});

	it.each([
		['display', 'none', '20px', 2],
		['content', 'none', 'auto', 0],
	] as const)('hide it with %s: %s', (...[property, value, width, count]) => {
		const p = setup(`p::before { content: 'x'; display: block; animation: grow 100ms linear }`);
		const { animation } = make(p, { [property]: value });
		p.frame(20);
		expect(p.get('width')).toBe(width);
		expect(p.doc.animations.list(p.el, { subtree: true })).toHaveLength(count);
		p.doc.animations.cancel(animation);
		p.frame();
		expect([p.get('display'), p.get('content')]).toEqual(['block', '"x"']);
		expect(p.doc.animations.list(p.el, { subtree: true })).toHaveLength(1);
	});

	it('are in the list of the subtree, with those of CSS, in composite order', () => {
		const p = setup(`
			p, p::before, p::after { content: 'x'; animation: grow 100ms linear }
			p::after { transition: opacity 100ms linear }
			p.on::after { opacity: 0 }
		`);
		const script = [make(p, { top: '1px', on: '::after' }), make(p, { top: '1px', on: '' })];
		p.classes('on');
		p.settle();
		const { animations } = p.doc;
		const read = (ids: number[]) =>
			ids.map((a) => [
				animations.read(a).name,
				animations.readEffect(animations.getEffect(a)!).pseudoElement,
			]);
		expect(read(animations.list(p.el, { subtree: true }))).toEqual([
			['opacity', '::after'],
			['grow', null],
			['grow', '::before'],
			['grow', '::after'],
			[null, '::after'],
			[null, null],
		]);
		expect(read(animations.list(p.el))).toEqual([
			['grow', null],
			[null, null],
		]);
		expect(animations.list(0, { subtree: true }).slice(-2)).toEqual(script.map((s) => s.animation));
	});

	it("leave a placeholder's out of the list", () => {
		const p = setup(`input::placeholder { color: rgb(1 1 1) }`, {
			tag: 'input',
			attrs: { placeholder: 'x' },
		});
		make(p, { color: 'rgb(2 2 2)', on: '::placeholder' });
		p.frame(10);
		expect(p.get('color', '::placeholder')).toBe('rgb(2, 2, 2)');
		expect(p.doc.animations.list(p.el, { subtree: true })).toEqual([]);
	});

	it('give keyframes as computed on the pseudo-element', () => {
		const p = setup(`
			@keyframes k { to { width: 2em; height: var(--h) } }
			p { font-size: 10px; width: 1px; --h: 1px }
			p::before { content: 'x'; font-size: 20px; width: 3px; height: 4px; --h: 5px; animation: k 100ms linear }
		`);
		const { animations } = p.doc;
		const [a] = animations.list(p.el, { subtree: true });
		const frames = animations.keyframes(animations.getEffect(a!)!);
		expect(frames.map((f) => f.properties)).toEqual([
			{ width: '3px', height: '4px' },
			{ width: '40px', height: '5px' },
		]);
		p.frame(50);
		expect(p.num('width')).toBe(21.5);
	});

	it('are replaced by later ones on the same pseudo-element only', () => {
		const p = setup(`p::before, p::after { content: 'x' }`);
		const { animations } = p.doc;
		const all = (['::before', '::after', '', '::before'] as const).map(
			(pseudo) => make(p, { opacity: '0.5', on: pseudo }).animation,
		);
		p.frame();
		p.frame(200);
		p.frame(10);
		expect(all.map((a) => animations.read(a).replaceState)).toEqual([
			'removed',
			'active',
			'active',
			'active',
		]);
	});

	it('have no styles to commit, and need a pseudo-element the engine has', () => {
		const p = setup(`p::before { content: 'x' }`);
		const { animation } = make(p, { width: '7px' });
		expect(() => p.doc.animations.committedStyles(animation)).toThrow(AnimationError);
		expect(() => make(p, { on: 'before' as PseudoElement })).toThrow(AnimationError);
	});
});
