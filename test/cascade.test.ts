// Hand cases for the cascade, computed style records and invalidation (engine/cascade*.zena). The differential,
// invalidation and WPT tests cover the same ground at random and from the specs' own tests; these pin each rule.
import { describe, expect, it } from 'vitest';
import { Dirty } from '../src/tree-source.ts';
import { CascadeEngine } from './cascade.ts';
import { doc, el, sourceAttr } from './match.ts';
import type { CascadeSheet } from './reference-cascade.ts';
import type { RefElement } from './reference-match.ts';

/** `<body><div id=d><p ...attrs/><span/></div></body>`, cascaded with sheets. */
function setup(sheets: CascadeSheet[] | string, attrs: Record<string, string> = {}) {
	const e = new CascadeEngine();
	e.env({});
	const list = typeof sheets === 'string' ? [{ origin: 'author' as const, css: sheets }] : sheets;
	const sheetIds = list.map((s) => e.sheet(s.origin, s.css));
	const p = el('p', attrs);
	const span = el('span');
	const d = el('div', { id: 'd' }, p, span);
	const body = el('body', {}, d);
	const { id } = e.load(doc(body));
	e.full();
	const rec = (n: RefElement) => e.record(id.get(n)!);
	const text = (n: RefElement, prop: string) => e.text(rec(n), prop);
	const build = (n: RefElement) => (e.tree.dirty(id.get(n)!) & Dirty.Build) !== 0;
	const clear = () => {
		for (const n of [0, ...id.values()]) e.tree.clearDirty(n, 7);
	};
	clear();
	return { e, p, span, d, body, id, rec, text, build, clear, sheetIds };
}

describe('cascade order', () => {
	it('sorts by origin and importance, with the style attribute last among normal author declarations', () => {
		const { p, text } = setup(
			[
				{ origin: 'user-agent', css: 'p { color: red; width: 1px !important; height: 1px }' },
				{
					origin: 'user',
					css: 'p { color: green; width: 2px !important; height: 2px !important }',
				},
				{ origin: 'author', css: '#x { color: blue; width: 3px !important; height: 3px }' },
			],
			{ id: 'x', style: 'color: yellow; height: 4px' },
		);
		expect(text(p, 'color')).toBe('yellow');
		expect(text(p, 'width')).toBe('1px');
		expect(text(p, 'height')).toBe('2px');
	});

	it('orders by specificity, then by order of appearance', () => {
		const { p, text } = setup(
			'p.a { color: red } .a { color: blue } p.a { color: green } p { color: black }',
			{
				class: 'a',
			},
		);
		expect(text(p, 'color')).toBe('green');
	});

	it('orders layers by first appearance, sublayers first, unlayered last, and reverses them for important', () => {
		const { p, text } = setup(`
			@layer b { p { color: red; width: 1px !important } }
			@layer a { p { color: green; width: 2px !important } }
			p { width: 3px !important; margin-top: 3px }
			@layer a.x { p { height: 2px; margin-top: 1px } }
			@layer a { p { height: 3px } }
		`);
		expect(text(p, 'color')).toBe('green');
		expect(text(p, 'width')).toBe('1px');
		expect(text(p, 'height')).toBe('3px');
		expect(text(p, 'margin-top')).toBe('3px');
	});

	it('applies media conditions against the environment and never applies container queries', () => {
		const { e, p, text, build } = setup(`
			@media (min-width: 600px) { p { color: red } }
			@media (max-width: 599px) { p { width: 1px } }
			@container (min-width: 0) { p { height: 1px } }
		`);
		expect(text(p, 'color')).toBe('red');
		expect(text(p, 'width')).toBe(null);
		expect(text(p, 'height')).toBe(null);
		expect(e.x.cascadeViewportProbe()).toBe(1);
		e.env({ width: 400 });
		e.update();
		expect(text(p, 'width')).toBe('1px');
		expect(build(p)).toBe(true);
		expect(setup('p { color: red }').e.x.cascadeViewportProbe()).toBe(0);
	});
});

describe('defaulting', () => {
	it('resolves initial, inherit and unset, and keeps inherited properties out of records unless asked', () => {
		const { e, p, d, text, rec } = setup(`
			#d { color: red; width: 5px; --v: 1 }
			p { width: inherit; height: unset; color: inherit; margin-left: initial }
		`);
		expect(text(p, 'width')).toBe('5px');
		expect(text(p, 'height')).toBe(null);
		expect(text(p, 'margin-left')).toBe(null);
		// color inherits: left to the host.
		expect(text(p, 'color')).toBe(null);
		expect(e.customs(rec(p)).get('--v')).toBe('1');
		e.resolve('color');
		e.update();
		expect(text(p, 'color')).toBe('red');
		expect(text(d, 'color')).toBe('red');
	});

	it('treats color: currentcolor as inherit, and initial on an inherited property as its initial value', () => {
		const { e, p, span, text } = setup(
			'#d { color: red } p { color: currentcolor } span { color: initial }',
		);
		expect(text(p, 'color')).toBe(null);
		expect(text(span, 'color')).toBe('canvastext');
		e.resolve('color');
		e.update();
		expect(text(p, 'color')).toBe('red');
	});

	it('reverts to the previous origin, and revert-layer to the previous layer', () => {
		const { p, text } = setup([
			{ origin: 'user-agent', css: 'p { width: 1px; height: 1px }' },
			{
				origin: 'author',
				css: `@layer a { p { height: 2px } } @layer b { p { height: revert-layer } } p { width: revert }`,
			},
		]);
		expect(text(p, 'width')).toBe('1px');
		expect(text(p, 'height')).toBe('2px');
	});

	it('expands shorthands and `all`', () => {
		const { p, span, text } = setup(`
			p { margin: 1px 2px; border: 3px solid red; direction: rtl }
			span { color: red; all: initial; direction: rtl }
		`);
		expect(['top', 'right', 'bottom', 'left'].map((s) => text(p, `margin-${s}`))).toEqual([
			'1px',
			'2px',
			'1px',
			'2px',
		]);
		expect(text(p, 'border-left-width')).toBe('3px');
		expect(text(p, 'border-bottom-style')).toBe('solid');
		expect(text(p, 'border-top-color')).toBe('red');
		expect(text(span, 'color')).toBe('canvastext');
		expect(text(span, 'direction')).toBe('rtl');
	});

	it('resets what a shorthand leaves out, layer by layer', () => {
		const {
			e,
			p,
			span,
			text: own,
		} = setup(`
			#d { border-image-width: 2; font-kerning: none }
			p {
				border-image-width: 3; border: 1px solid; font-kerning: none; font: bold 10px serif;
				background: url(a) no-repeat, red; list-style: none; grid-template: "a" 1fr / auto
			}
			span { animation: x 1s, y 2s 3s; place-content: baseline; white-space: pre-line }
		`);
		// A value reset to its initial value may be left out of the record.
		const text = (n: typeof p, prop: string) => own(n, prop) ?? e.initial[e.id(prop)];
		expect(text(p, 'border-image-width')).toBe('1');
		expect(text(p, 'font-kerning')).toBe('auto');
		expect(text(p, 'font-weight')).toBe('700');
		expect(text(p, 'background-repeat')).toBe('no-repeat, repeat');
		expect(text(p, 'background-color')).toBe('red');
		expect(text(p, 'list-style-type')).toBe('none');
		expect(text(p, 'list-style-image')).toBe('none');
		expect(text(p, 'grid-template-areas')).toBe('"a"');
		expect(text(span, 'animation-delay')).toBe('0s, 3s');
		expect(text(span, 'justify-content')).toBe('start');
		expect(text(span, 'white-space-collapse')).toBe('preserve-breaks');
	});
});

describe('custom properties', () => {
	it('substitutes var() with fallbacks, inherits customs and detects cycles', () => {
		const { e, p, rec, text } = setup(`
			#d { --a: 2px; --c: var(--d); --d: var(--c) }
			p { --b: var(--a) 3px; margin: var(--b); width: var(--missing, 4px); height: var(--c, 5px); color: var(--c) }
		`);
		expect(text(p, 'margin-left')).toBe('3px');
		expect(text(p, 'margin-top')).toBe('2px');
		expect(text(p, 'width')).toBe('4px');
		expect(text(p, 'height')).toBe('5px');
		const customs = e.customs(rec(p));
		expect(customs.get('--a')).toBe('2px');
		expect(customs.get('--b')).toBe('2px 3px');
		expect(customs.has('--c')).toBe(false);
	});

	it('lets a CSS-wide keyword produced by var() act as itself, and makes an invalid substitution unset', () => {
		const { p, text } = setup(
			'#d { width: 7px; --k: inherit } p { width: var(--none, inherit); height: var(--none, inherit) 1px; margin-left: var(--k, 1px) }',
		);
		expect(text(p, 'width')).toBe('7px');
		expect(text(p, 'height')).toBe(null);
		// `--k: inherit` inherits --k itself (from nothing), so the fallback applies.
		expect(text(p, 'margin-left')).toBe('1px');
	});
});

describe('records', () => {
	it('shares one record between elements that compute the same', () => {
		const e = new CascadeEngine();
		e.sheet('author', 'p { color: red; margin: 1px }');
		const a = el('p');
		const b = el('p');
		const c = el('p', { style: 'color: blue' });
		const { id } = e.load(doc(el('body', {}, a, b, c)));
		e.full();
		const ra = e.record(id.get(a)!);
		expect(e.record(id.get(b)!)).toBe(ra);
		expect(e.record(id.get(c)!)).not.toBe(ra);
		expect(e.x.cascadeRecordsLive()).toBeGreaterThanOrEqual(2);
	});

	it('holds computed values: lengths in px, math simplified, percentages kept', () => {
		const { p, text } = setup('p { width: calc(1em + 2px); color: #ff000080; margin-left: 10% }');
		expect(text(p, 'width')).toBe('18px');
		expect(text(p, 'color')).toBe('rgba(255, 0, 0, 0.501961)');
		expect(text(p, 'margin-left')).toBe('10%');
	});
});

describe('invalidation', () => {
	it('restyles an element whose attribute changed, and marks Build on it and its ancestors', () => {
		const { e, p, d, span, body, id, text, build, clear } = setup('.a { color: red; width: 1px }');
		e.tree.setAttribute(id.get(p)!, sourceAttr({ ns: 'none', name: 'class', value: 'a' }));
		expect(e.update()).toBeGreaterThan(0);
		expect(text(p, 'width')).toBe('1px');
		expect([p, d, body].map(build)).toEqual([true, true, true]);
		expect(build(span)).toBe(false);
		clear();
		// The same change again changes no record.
		e.tree.setAttribute(id.get(p)!, sourceAttr({ ns: 'none', name: 'class', value: 'a' }));
		e.update();
		expect(build(p)).toBe(false);
	});

	it('restyles the whole document when a selector depends on the change', () => {
		const { e, p, span, id, text } = setup('.a + span { width: 2px }');
		e.tree.setAttribute(id.get(p)!, sourceAttr({ ns: 'none', name: 'class', value: 'a' }));
		e.update();
		expect(text(span, 'width')).toBe('2px');
	});

	it('reaches children that inherit a non-inherited property, and children reading a changed custom property', () => {
		const { e, p, d, id, text, rec } = setup(
			'#d { width: 1px; --v: 1 } p { width: inherit; height: var(--v) }',
		);
		e.tree.setAttribute(
			id.get(d)!,
			sourceAttr({ ns: 'none', name: 'style', value: 'width: 9px; --v: 2px' }),
		);
		e.update();
		expect(text(p, 'width')).toBe('9px');
		expect(text(p, 'height')).toBe('2px');
		expect(e.customs(rec(p)).get('--v')).toBe('2px');
	});

	it('restyles everything when a sheet is added, replaced or removed', () => {
		const { e, p, text, sheetIds } = setup('p { width: 1px }');
		const s = e.sheet('author', 'p { width: 2px }');
		e.update();
		expect(text(p, 'width')).toBe('2px');
		e.replace(sheetIds[0]!, 'p { width: 3px !important }');
		e.update();
		expect(text(p, 'width')).toBe('3px');
		e.remove(sheetIds[0]!);
		e.update();
		expect(text(p, 'width')).toBe('2px');
		e.remove(s);
		e.update();
		expect(text(p, 'width')).toBe(null);
	});

	it('computes one element and its ancestors on demand', () => {
		const { e, p, d, id, text } = setup('.a p { width: 1px } .a { height: 2px }');
		e.tree.setAttribute(id.get(d)!, sourceAttr({ ns: 'none', name: 'class', value: 'a' }));
		e.compute(id.get(p)!);
		expect(text(p, 'width')).toBe('1px');
		expect(text(d, 'height')).toBe('2px');
		e.update();
		expect(text(p, 'width')).toBe('1px');
	});
});

describe('container queries', () => {
	/** Reports node n's content box to the engine, as a host would. */
	function size(e: CascadeEngine, { n, w, h }: { n: number; w: number; h: number }) {
		const v = new DataView(e.x.memory.buffer, e.x.inbuf(16), 16);
		v.setFloat64(0, w, true);
		v.setFloat64(8, h, true);
		expect(e.x.cascadeContainerSizeProbe(n)).toBe(0);
	}

	it('evaluates size queries against the reported size of the nearest eligible container', () => {
		const { e, p, d, id, text } = setup(`
			#d { container-type: inline-size }
			@container (width > 100px) { p { color: green } }
			@container (height > 0px) { p { width: 1px } }
		`);
		expect(text(p, 'color')).toBe(null);
		expect(e.x.cascadeContainersProbe()).toBe(1);
		size(e, { n: id.get(d)!, w: 200, h: 50 });
		e.update();
		expect(text(p, 'color')).toBe('green');
		// An inline-size container can't answer a block-axis query.
		expect(text(p, 'width')).toBe(null);
		size(e, { n: id.get(d)!, w: 50, h: 50 });
		e.update();
		expect(text(p, 'color')).toBe(null);
	});

	it('resolves container units against the reported size, and small viewport units without one', () => {
		const { e, p, d, id, text } = setup(`
			#d { container-type: size }
			p { width: 10cqw; height: 50cqh }
		`);
		e.env({ width: 800, height: 600 });
		e.update();
		expect(text(p, 'width')).toBe('80px');
		size(e, { n: id.get(d)!, w: 200, h: 100 });
		e.update();
		expect(text(p, 'width')).toBe('20px');
		expect(text(p, 'height')).toBe('50px');
	});

	it('evaluates style() against the nearest ancestor, which needs no container-type', () => {
		const { p, text } = setup(`
			#d { --theme: dark }
			@container style(--theme: dark) { p { color: green } }
			@container style(--theme: light) { p { width: 1px } }
			@container not style(--missing) { p { height: 1px } }
		`);
		expect(text(p, 'color')).toBe('green');
		expect(text(p, 'width')).toBe(null);
		expect(text(p, 'height')).toBe('1px');
	});

	it('treats random() in a style() query as false, written or substituted', () => {
		const { p, text } = setup(`
			#d { --a: 30px; --r: random(--foo, 30px, 10px) }
			@container style(--a: random(--foo, 30px, 10px)) { p { color: red } }
			@container style(--a: var(--r)) { p { width: 1px } }
			@container style(--a: 30px) { p { height: 1px } }
		`);
		expect(text(p, 'color')).toBe(null);
		expect(text(p, 'width')).toBe(null);
		expect(text(p, 'height')).toBe('1px');
	});

	it('selects named containers', () => {
		const { e, p, d, body, id, text } = setup(`
			body { container: outer / size }
			#d { container: inner / size }
			@container outer (width > 300px) { p { color: green } }
		`);
		size(e, { n: id.get(body)!, w: 400, h: 400 });
		size(e, { n: id.get(d)!, w: 100, h: 100 });
		e.update();
		expect(text(p, 'color')).toBe('green');
	});
});

describe('@custom-media', () => {
	it('substitutes custom media queries', () => {
		const { e, p, text } = setup(`
			@custom-media --wide (min-width: 600px);
			@custom-media --never false;
			@custom-media --always true;
			@media (--wide) { p { color: green } }
			@media (--never) { p { width: 1px } }
			@media (--always) and (not (--never)) { p { height: 1px } }
			@media (--undefined) { p { margin-top: 1px } }
		`);
		expect(text(p, 'color')).toBe('green');
		expect(text(p, 'width')).toBe(null);
		expect(text(p, 'height')).toBe('1px');
		expect(text(p, 'margin-top')).toBe(null);
		e.env({ width: 400 });
		e.update();
		expect(text(p, 'color')).toBe(null);
	});
});

describe('attribute namespaces', () => {
	it('matches attributes in a declared namespace, none or any', () => {
		const e = new CascadeEngine();
		e.env({});
		e.sheet(
			'author',
			`@namespace x url(http://www.w3.org/1999/xlink);
			@namespace e "";
			@namespace o url(http://example.org/other);
			[x|href="#x"] { color: green }
			[e|id] { width: 1px }
			[x|id] { height: 1px }
			[o|href] { margin-top: 1px }
			[*|href] { margin-left: 1px }`,
		);
		const a = el('svg:a', [
			{ ns: 'none', name: 'id', value: 'a' },
			{ ns: 'xlink', name: 'href', value: '#x' },
		]);
		const { id } = e.load(doc(el('body', {}, a)));
		e.full();
		const text = (prop: string) => e.text(e.record(id.get(a)!), prop);
		expect(text('color')).toBe('green');
		expect(text('width')).toBe('1px');
		expect(text('height')).toBe(null);
		expect(text('margin-top')).toBe(null);
		expect(text('margin-left')).toBe('1px');
	});
});

describe('presentation attributes and rollback', () => {
	/** An SVG `<rect fill=red>`, cascaded with the author sheet. */
	function rect(css: string) {
		const e = new CascadeEngine();
		e.env({});
		e.sheet('author', css);
		const r = el('svg:rect', { fill: 'red' });
		const { id } = e.load(doc(el('body', {}, r)));
		e.full();
		return (prop: string) => e.text(e.record(id.get(r)!), prop);
	}

	it('keeps the attribute below every author declaration', () => {
		expect(rect('rect { fill: blue }')('fill')).toBe('blue');
		expect(rect('')('fill')).toBe('red');
	});

	// CSS Cascade 5 §6.5: revert counts the hint as author origin, revert-layer as an origin of its own below it.
	it('rolls revert back past the attribute, as part of the author origin', () => {
		expect(rect('rect { fill: revert }')('fill')).toBe(null);
		expect(rect('@layer { rect { fill: revert } }')('fill')).toBe(null);
	});

	it('rolls revert-layer back to the attribute, not past it', () => {
		expect(rect('rect { fill: revert-layer }')('fill')).toBe('red');
		expect(rect('@layer { rect { fill: revert-layer } }')('fill')).toBe('red');
		expect(
			rect('@layer a { rect { fill: blue } } @layer b { rect { fill: revert-layer } }')('fill'),
		).toBe('blue');
		expect(
			rect('@layer a { rect { fill: blue } } @layer b { rect { fill: revert } }')('fill'),
		).toBe(null);
	});

	it('rolls revert-rule back to the attribute', () => {
		expect(rect('rect { fill: blue } rect { fill: revert-rule }')('fill')).toBe('blue');
		expect(rect('rect { fill: revert-rule }')('fill')).toBe('red');
	});
});

describe('inlined @import', () => {
	it('puts an imported sheet where its @import stands, in its layer, after earlier @layer statements', () => {
		const { p, text } = setup(`
			@layer a;
			@import url(x.css) layer(b) { p { color: red; width: 1px } }
			@import "y.css" layer { p { color: blue; height: 1px } }
			@import url("z.css") { p { margin-top: 1px } }
			@layer a { p { color: green; width: 2px; height: 2px } }
			p { margin-top: 2px }
		`);
		expect(text(p, 'color')).toBe('blue');
		expect(text(p, 'width')).toBe('1px');
		expect(text(p, 'height')).toBe('1px');
		expect(text(p, 'margin-top')).toBe('2px');
	});

	it('nests an import inside its parent import, layers and all', () => {
		const { p, text } = setup(`
			@import url(a.css) layer {
				@import url(b.css) { p { color: red } }
				@layer y;
				@layer y { p { width: 1px } }
				p { height: 1px }
			}
			@layer { p { color: green } }
			@layer y { p { width: 2px } }
		`);
		expect(text(p, 'color')).toBe('green');
		expect(text(p, 'width')).toBe('2px');
		expect(text(p, 'height')).toBe('1px');
	});

	it('applies the media query list and supports() condition', () => {
		const { e, p, text } = setup(`
			@import url(x.css) (max-width: 500px) { p { color: green } }
			@import url(x.css) supports(foo: bar) { p { width: 1px } }
			@import url(x.css) supports(display: block) all { p { height: 1px } }
			@import url(x.css) supports((display: grid) and (not (foo: bar))) { p { margin-top: 1px } }
		`);
		expect(text(p, 'color')).toBe(null);
		expect(text(p, 'width')).toBe(null);
		expect(text(p, 'height')).toBe('1px');
		expect(text(p, 'margin-top')).toBe('1px');
		e.env({ width: 400 });
		e.update();
		expect(text(p, 'color')).toBe('green');
	});

	it('declares a layer under its media query list only', () => {
		const { p, text } = setup(`
			@import url(x.css) layer(b) (max-width: 1px) {}
			@import url(x.css) layer(a) {}
			@layer b { p { color: green } }
			@layer a { p { color: red } }
		`);
		expect(text(p, 'color')).toBe('green');
	});

	it('scopes @namespace rules to their sheet', () => {
		const { p, text } = setup(`
			@import url(x.css) {
				@namespace url(http://www.w3.org/2000/svg);
				p { color: red }
			}
			@namespace h url(http://www.w3.org/1999/xhtml);
			h|p { width: 1px }
			p { height: 1px }
		`);
		expect(text(p, 'color')).toBe(null);
		expect(text(p, 'width')).toBe('1px');
		expect(text(p, 'height')).toBe('1px');
	});

	it('drops an @import after other rules, nested in a block or with an invalid prelude', () => {
		const { p, text } = setup(`
			p { color: green }
			@import url(x.css) { p { color: red } }
		`);
		expect(text(p, 'color')).toBe('green');
		const nested = setup(`
			@media all { @import url(x.css) { p { color: red } } }
			@import nonsense { p { width: 1px } }
			@namespace h url(http://www.w3.org/1999/xhtml);
			@import url(x.css) { p { height: 1px } }
		`);
		expect(nested.text(nested.p, 'color')).toBe(null);
		expect(nested.text(nested.p, 'width')).toBe(null);
		expect(nested.text(nested.p, 'height')).toBe(null);
	});
});

describe('@scope', () => {
	it('matches inside the scoping root and stops at the limit', () => {
		const { p, span, d, text } = setup(
			`
			@scope (#d) to (span) {
				p { color: green }
				span { width: 1px }
				:scope { height: 1px }
			}
			@scope (.missing) { p { margin-top: 1px } }
		`,
		);
		expect(text(p, 'color')).toBe('green');
		expect(text(span, 'width')).toBe(null);
		expect(text(d, 'height')).toBe('1px');
		expect(text(p, 'margin-top')).toBe(null);
	});

	it('gives & and the implied :scope no specificity, and :scope a pseudo-class', () => {
		const { p, text } = setup(`
			@scope (#d) { & p { color: green } }
			div p { color: red }
			@scope (#d) { :scope p { width: 2px } }
			div p { width: 1px }
		`);
		expect(text(p, 'color')).toBe('red');
		expect(text(p, 'width')).toBe('2px');
	});

	it('prefers the nearer scoping root at equal specificity', () => {
		const { p, text } = setup(`
			@scope (#d) { p { color: green } }
			@scope (body) { p { color: red } }
		`);
		expect(text(p, 'color')).toBe('green');
	});

	it('scopes nested @scope rules by the outer scope', () => {
		const { p, text } = setup(`
			@scope (body) { @scope (div) { p { color: green } } }
			@scope (p) { @scope (div) { p { width: 1px } } }
		`);
		expect(text(p, 'color')).toBe('green');
		expect(text(p, 'width')).toBe(null);
	});
});
