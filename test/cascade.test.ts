// The cascade (CSS Cascade 5): which declaration wins, what the CSS-wide keywords and var() give, and which rules
// apply under conditions. Every case reads computed values through StyleDocument.
import { describe, expect, it } from 'vitest';
import { page, small } from './page.ts';

/** p's color under the given sheets, with every declaration that loses giving another color. */
const color = (...args: Parameters<typeof small>) => small(...args).text('p', 'color');

describe('cascade order', () => {
	it('orders origins, and reverses them for important declarations', () => {
		const { text } = small(
			[
				{
					origin: 'user-agent',
					css: 'p { color: red; width: 1px !important; height: 1px !important; top: 1px }',
				},
				{
					origin: 'user',
					css: 'p { color: green; width: 2px !important; height: 2px !important; top: 2px }',
				},
				{ origin: 'author', css: '#p { color: blue; width: 3px !important; height: 3px }' },
			],
			{ style: 'color: yellow; height: 4px' },
		);
		expect(text('p', 'color')).toBe('yellow');
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('1px');
		expect(text('p', 'top')).toBe('2px');
	});

	it('puts important above normal, whatever the specificity or the style attribute', () => {
		expect(color('p { color: red !important } #p { color: blue }')).toBe('red');
		expect(color('p { color: red !important }', { style: 'color: blue' })).toBe('red');
		expect(color('#p { color: red !important }', { style: 'color: blue !important' })).toBe('blue');
	});

	it.each([
		['an id above any number of classes', '#p { color: red } .a.b.c.d { color: blue }'],
		['a class above any number of types', '.a { color: red } body div p { color: blue }'],
		[
			'an attribute and a pseudo-class as a class',
			'p[id]:first-child { color: red } .a { color: blue }',
		],
		['a type above the universal selector', 'p { color: red } * { color: blue }'],
		[':is() as its most specific argument', ':is(#p, i) { color: red } .a.b { color: blue }'],
		[':not() as its argument', ':not(#z) { color: red } .a { color: blue }'],
		[':has() as its argument', 'div:has(#p) p { color: red } div .a { color: blue }'],
		[':where() as nothing', 'p { color: red } :where(#p) { color: blue }'],
		[
			':nth-child() as a class plus its list',
			':nth-child(1 of #p) { color: red } #p { color: blue }',
		],
	])('counts %s', (_, css) => {
		// Both orders, so that only specificity can decide.
		const rules = css.split(/(?<=\}) /);
		const attrs = { class: 'a b c d' };
		expect(color(css, attrs)).toBe('red');
		expect(color(rules.toReversed().join(' '), attrs)).toBe('red');
	});

	it('takes the last of equally specific declarations', () => {
		expect(
			color('p.a { color: red } .a { color: blue } p.a { color: green }', { class: 'a' }),
		).toBe('green');
		expect(color('p { color: red; color: green }')).toBe('green');
		expect(color('p { color: green; color: nonsense }')).toBe('green');
	});

	it('orders layers by first appearance, sublayers first, unlayered last, and reverses them for important', () => {
		const { text } = small(`
			@layer b { p { color: red; width: 1px !important } }
			@layer a { p { color: green; width: 2px !important } }
			p { width: 3px !important; margin-top: 3px }
			@layer a.x { p { height: 2px; margin-top: 1px } }
			@layer a { p { height: 3px } }
		`);
		expect(text('p', 'color')).toBe('green');
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('3px');
		expect(text('p', 'margin-top')).toBe('3px');
	});

	it('orders a layer by a block only where its conditions hold', () => {
		expect(
			color(
				'@media print { @layer b {} } @layer a { p { color: red } } @layer b { p { color: green } }',
			),
		).toBe('green');
	});

	it('puts layers above specificity, and orders them by a @layer statement', () => {
		expect(
			color('@layer a, b; @layer b { p { color: green } } @layer a { #p { color: red } }'),
		).toBe('green');
		expect(color('@layer a { #p { color: red } } p { color: green }')).toBe('green');
	});
});

describe('nesting', () => {
	it('resolves & and implied descendants, with the parent selector as :is()', () => {
		const { text } = small(
			`
			div { p { color: red } & > .a { color: green } }
			#d, body { p { width: 1px } }
			p.a { width: 2px }
		`,
			{ class: 'a' },
		);
		expect(text('p', 'color')).toBe('green');
		expect(text('p', 'width')).toBe('1px');
	});

	it('keeps declarations after a nested rule in their place', () => {
		expect(color('p { color: red; & { color: blue } color: green }')).toBe('green');
	});

	it('nests conditional rules and layers', () => {
		const { text } = small(
			'p { @media (width > 1px) { color: green } @media print { width: 1px } @supports (display: grid) { height: 1px } }',
		);
		expect(text('p', 'color')).toBe('green');
		expect(text('p', 'width')).toBe('auto');
		expect(text('p', 'height')).toBe('1px');
	});
});

describe('defaulting', () => {
	it('resolves initial, inherit and unset', () => {
		const { text } = small(`
			#d { color: red; width: 5px; height: 6px; margin-left: 7px }
			p { width: inherit; height: unset; color: unset; margin-left: initial }
			span { color: initial }
		`);
		expect(text('p', 'width')).toBe('5px');
		expect(text('p', 'height')).toBe('auto');
		expect(text('p', 'margin-left')).toBe('0px');
		expect(text('p', 'color')).toBe('red');
		expect(text('s', 'color')).toBe('canvastext');
	});

	it('treats color: currentcolor as inherit', () => {
		expect(color('#d { color: red } p { color: currentcolor }')).toBe('red');
	});

	it('reverts to the previous origin, and past every author layer', () => {
		const ua = {
			origin: 'user-agent',
			css: 'div { color: blue } p { color: green; width: 1px }',
		} as const;
		const reverts = (css: string) => small([ua, { origin: 'author', css }]).text('p', 'color');
		expect(reverts('p { color: revert }')).toBe('green');
		expect(reverts('@layer a { p { color: red } } @layer b { p { color: revert } }')).toBe('green');
		// unset takes the parent's color instead.
		expect(reverts('p { color: unset }')).toBe('blue');
		expect(
			small([
				ua,
				{ origin: 'user', css: 'p { color: lime }' },
				{ origin: 'author', css: 'p { color: revert }' },
			]).text('p', 'color'),
		).toBe('lime');
	});

	it('reverts as unset when no earlier origin sets the property', () => {
		const { text } = small('#d { color: red } p { color: revert; width: revert }');
		expect(text('p', 'color')).toBe('red');
		expect(text('p', 'width')).toBe('auto');
	});

	it('rolls revert-layer back one layer, and revert-rule one rule', () => {
		const { text } = small(`
			@layer a { p { color: green; width: 1px } }
			@layer b { p { color: red } p { color: revert-layer; width: 2px } }
			p { width: revert-layer }
			p { height: 1px } p { height: revert-rule }
		`);
		expect(text('p', 'color')).toBe('green');
		expect(text('p', 'width')).toBe('2px');
		expect(text('p', 'height')).toBe('1px');
	});

	it('rolls an important revert-layer back below its own layer, past weaker important declarations', () => {
		const layers = `
			@layer a { p { color: green } }
			@layer b { p { color: red; color: revert-layer !important } }
		`;
		expect(color(`${layers} p { color: blue }`)).toBe('green');
		expect(color(`${layers} p { color: blue !important }`)).toBe('green');
	});

	it('applies `all` to every property but custom ones', () => {
		const { text } = small(`
			#d { color: red; width: 1px }
			p { --a: 1; color: blue; width: 2px; all: initial; height: 3px }
			span { all: inherit }
		`);
		expect(text('p', 'color')).toBe('canvastext');
		expect(text('p', 'width')).toBe('auto');
		expect(text('p', 'height')).toBe('3px');
		expect(text('p', '--a')).toBe('1');
		expect(text('s', 'width')).toBe('1px');
	});
});

describe('custom properties', () => {
	it('substitutes var() with fallbacks, through inheritance', () => {
		const { text } = small(`
			#d { --a: 2px }
			p { --b: var(--a) 3px; margin: var(--b); width: var(--missing, 4px); height: calc(var(--a) * 2) }
		`);
		expect(text('p', 'margin-left')).toBe('3px');
		expect(text('p', 'margin-top')).toBe('2px');
		expect(text('p', 'width')).toBe('4px');
		expect(text('p', 'height')).toBe('4px');
		expect(text('p', '--a')).toBe('2px');
		expect(text('p', '--b')).toBe('2px 3px');
	});

	it('makes every property in a cycle invalid, so that a fallback applies', () => {
		const { text } = small(`
			#d { --c: var(--d); --d: var(--c); --e: var(--e) }
			p { height: var(--c, 5px); width: var(--e); top: var(--d, 6px) }
		`);
		expect(text('d', '--c')).toBe('');
		expect(text('d', '--e')).toBe('');
		expect(text('p', 'height')).toBe('5px');
		expect(text('p', 'width')).toBe('auto');
		expect(text('p', 'top')).toBe('6px');
	});

	it('tells an empty value from a missing one', () => {
		const { text } = small(
			'p { --a:; width: var(--a, 1px) 5px; height: var(--a, 1px); top: var(--b,) 2px }',
		);
		expect(text('p', 'width')).toBe('5px');
		expect(text('p', 'height')).toBe('auto');
		expect(text('p', 'top')).toBe('2px');
	});

	it('lets a CSS-wide keyword from a fallback act as itself', () => {
		const { text } = small(`
			#d { width: 7px; height: 8px; --k: inherit }
			p { width: var(--none, inherit); height: var(--none, inherit) 1px; margin-left: var(--k, 1px) }
		`);
		expect(text('p', 'width')).toBe('7px');
		expect(text('p', 'height')).toBe('auto');
		// `--k: inherit` inherits --k itself, from nothing.
		expect(text('p', 'margin-left')).toBe('1px');
	});

	it('makes an invalid substitution unset, not the declaration it beat', () => {
		const { text } = small(
			'#d { color: red } p { width: 5px; width: var(--no); color: blue; color: var(--no) }',
		);
		expect(text('p', 'width')).toBe('auto');
		expect(text('p', 'color')).toBe('red');
	});

	it('keeps names case-sensitive and joins tokens without merging them', () => {
		const { text } = small('p { --A: 1px; --a: 2px; width: var(--A); --n: 1; height: var(--n)px }');
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('auto');
	});
});

describe('conditional rules', () => {
	const applies = (rule: string, environment = {}) =>
		page(['p', { id: 'p' }], { css: `${rule} { p { width: 1px } }`, environment }).text(
			'p',
			'width',
		) === '1px';

	it.each([
		['(min-width: 800px)', true],
		['(min-width: 801px)', false],
		['(max-width: 800px)', true],
		['(width > 800px)', false],
		['(width >= 800px)', true],
		['(400px < width < 900px)', true],
		['(900px > width > 800px)', false],
		['(min-width: 50em)', true],
		['(min-width: 50.1em)', false],
		['(min-width: calc(400px * 2))', true],
		['(orientation: landscape)', true],
		['(orientation: portrait)', false],
		['(aspect-ratio: 4/3)', true],
		['(min-aspect-ratio: 3/2)', false],
		['screen', true],
		['print', false],
		['not print', true],
		['not screen and (min-width: 1px)', false],
		['only screen and (min-width: 1px)', true],
		['print, (min-width: 1px)', true],
		['(width) and (not (width < 1px))', true],
		['(width < 1px) or (height > 1px)', true],
		// An unknown feature is unknown, and so is its negation.
		['(nonsense: 1)', false],
		['not (nonsense: 1)', false],
		['(nonsense: 1) or (width)', true],
		['(prefers-color-scheme: light)', true],
		['(prefers-color-scheme: dark)', false],
	])('@media %s is %s', (query, want) => {
		expect(applies(`@media ${query}`)).toBe(want);
	});

	it('reads the rest of the environment', () => {
		expect(applies('@media (prefers-color-scheme: dark)', { colorScheme: 'dark' })).toBe(true);
		expect(applies('@media print', { media: 'print' })).toBe(true);
		expect(applies('@media (resolution: 2dppx)', { resolution: 2 })).toBe(true);
		expect(applies('@media (min-resolution: 192dpi)', { resolution: 1 })).toBe(false);
		expect(applies('@media (min-width: 0)', { width: Number.NaN })).toBe(false);
	});

	it.each([
		['(display: grid)', true],
		['(display: nonsense)', false],
		['(nonsense: 1px)', false],
		['(width: var(--a))', true],
		['(--a: anything)', true],
		['not (display: nonsense)', true],
		['(display: grid) and (not (width: red))', true],
		['(display: nonsense) or (width: 1px)', true],
		['(color: color(srgb 1 0 0))', false],
	])('@supports %s is %s', (condition, want) => {
		expect(applies(`@supports ${condition}`)).toBe(want);
	});

	it('answers container queries from the nearest eligible container, by name', () => {
		const { document, id, text } = small(`
			body { container: outer / size }
			#d { container: inner / inline-size }
			@container (width > 100px) { p { color: green } }
			@container (height > 300px) { p { width: 1px } }
			@container outer (width > 300px) { p { height: 1px } }
			@container inner (width > 300px) { p { top: 1px } }
			@container inner (block-size > 10px) { p { left: 1px } }
		`);
		document.update();
		expect(document.containers).toEqual([id('body'), id('d')]);
		document.setContainerSize(id('body'), { width: 400, height: 400 });
		document.setContainerSize(id('d'), { width: 200, height: 50 });
		document.update();
		expect(text('p', 'color')).toBe('green');
		// An inline-size container can't answer a block-axis query, so the query goes up to body.
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('1px');
		expect(text('p', 'top')).toBe('auto');
		expect(text('p', 'left')).toBe('auto');
		document.setContainerSize(id('d'), { width: 50, height: 50 });
		document.update();
		expect(text('p', 'color')).toBe('canvastext');
	});

	it('resolves container units against the reported size, and small viewport units without one', () => {
		const { document, id, text } = small(
			'#d { container-type: size } p { width: 10cqw; height: 50cqh; left: 10cqi; top: 10cqb }',
		);
		expect(text('p', 'width')).toBe('80px');
		expect(text('p', 'height')).toBe('300px');
		document.setContainerSize(id('d'), { width: 200, height: 100 });
		document.update();
		expect(text('p', 'width')).toBe('20px');
		expect(text('p', 'height')).toBe('50px');
		expect(text('p', 'left')).toBe('20px');
		expect(text('p', 'top')).toBe('10px');
	});
});

describe('inlined @import', () => {
	it('puts an imported sheet where its @import stands, in its layer, after earlier @layer statements', () => {
		const { text } = small(`
			@layer a;
			@import url(x.css) layer(b) { p { color: red; width: 1px } }
			@import "y.css" layer { p { color: blue; height: 1px } }
			@import url("z.css") { p { margin-top: 1px } }
			@layer a { p { color: green; width: 2px; height: 2px } }
			p { margin-top: 2px }
		`);
		expect(text('p', 'color')).toBe('blue');
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('1px');
		expect(text('p', 'margin-top')).toBe('2px');
	});

	it('nests an import inside its parent import, layers and all', () => {
		const { text } = small(`
			@import url(a.css) layer {
				@import url(b.css) { p { color: red } }
				@layer y;
				@layer y { p { width: 1px } }
				p { height: 1px }
			}
			@layer { p { color: green } }
			@layer y { p { width: 2px } }
		`);
		expect(text('p', 'color')).toBe('green');
		expect(text('p', 'width')).toBe('2px');
		expect(text('p', 'height')).toBe('1px');
	});

	it('applies the media query list and supports() condition', () => {
		const { document, text } = small(`
			@import url(x.css) (max-width: 500px) { p { color: green } }
			@import url(x.css) supports(foo: bar) { p { width: 1px } }
			@import url(x.css) supports(display: block) all { p { height: 1px } }
			@import url(x.css) supports((display: grid) and (not (foo: bar))) { p { margin-top: 1px } }
		`);
		expect(text('p', 'color')).toBe('canvastext');
		expect(text('p', 'width')).toBe('auto');
		expect(text('p', 'height')).toBe('1px');
		expect(text('p', 'margin-top')).toBe('1px');
		document.setEnvironment({ width: 400 });
		expect(text('p', 'color')).toBe('green');
	});

	it('declares a layer under its media query list only', () => {
		expect(
			color(`
				@import url(x.css) layer(b) (max-width: 1px) {}
				@import url(x.css) layer(a) {}
				@layer b { p { color: green } }
				@layer a { p { color: red } }
			`),
		).toBe('green');
	});

	it('drops an @import after other rules or with an invalid prelude', () => {
		expect(color('p { color: green } @import url(x.css) { p { color: red } }')).toBe('green');
		expect(color('@import nonsense { p { color: red } }')).toBe('canvastext');
		expect(color('p { @import url(x.css) { color: red } }')).toBe('canvastext');
	});

	it.each([
		'@keyframes k {}',
		'@supports (display: nonsense) {}',
		'@media all {}',
		'@media print {}',
		'@layer a {}',
		'@container (width > 0) {}',
	])('drops an @import after %s', (rule) => {
		expect(color(`${rule} @import url(x.css) { p { color: red } }`)).toBe('canvastext');
	});

	it.each([
		'@charset "utf-8";',
		'@layer a, b;',
		'@import url(y.css) {}',
		'@keyframes none {}',
		'@supports nonsense {}',
		':nonsense {}',
		'@nonsense {}',
	])('keeps an @import after %s', (rule) => {
		expect(color(`${rule} @import url(x.css) { p { color: red } }`)).toBe('red');
	});

	it.each([
		'@media all',
		'@layer a',
		'@supports (display: grid)',
		'@import url(y.css) { @media all',
	])('drops an @import nested in %s', (block) => {
		const close = block.includes('{') ? '}}' : '}';
		expect(color(`${block} { @import url(x.css) { p { color: red } } ${close}`)).toBe('canvastext');
	});
});

describe('error recovery', () => {
	it.each([
		['a bad declaration', 'p { width: 1px; color red; height: 2px }'],
		['a bad value', 'p { width: 1px; color: 1px; height: 2px }'],
		['a block in a declaration', 'p { width: 1px; color: { red }; height: 2px }'],
		[
			'a bad selector in its own rule',
			'p { width: 1px } p:nonsense { width: 9px } p { height: 2px }',
		],
		['an unknown at-rule', 'p { width: 1px } @nonsense { p { width: 9px } } p { height: 2px }'],
		['an unclosed block', 'p { width: 1px; height: 2px'],
		['CDO and CDC', '<!-- p { width: 1px; height: 2px } -->'],
	])('reads past %s', (_, css) => {
		const { text } = small(css);
		expect(text('p', 'width')).toBe('1px');
		expect(text('p', 'height')).toBe('2px');
		expect(text('p', 'color')).toBe('canvastext');
	});
});
