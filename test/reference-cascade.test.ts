/* oxlint-disable bombshell-dev/max-params -- the helper takes (sheets, root, resolved). */
import { describe, expect, it } from 'vitest';
import { doc, el } from './match.ts';
import { referenceCascade } from './reference-cascade.ts';
import type { CascadeSheet, Origin, RefValue } from './reference-cascade.ts';
import type { RefElement, RefParent } from './reference-match.ts';

const author = (css: string): CascadeSheet => ({ origin: 'author', css });
const sheet = (origin: Origin, css: string): CascadeSheet => ({ origin, css });

/** Cascades the sheets over root and returns a reader for one element. */
function cascade(
	sheets: CascadeSheet[],
	root: RefParent,
	resolved: (property: string) => boolean = () => true,
) {
	const result = referenceCascade({ sheets, root, quirks: false, env: {}, resolved });
	return (e: RefElement) => {
		const c = result.get(e)!;
		const prop = (name: string): string => {
			const v: RefValue = c.props.get(name)!;
			return v.kind === 'value' ? v.text : v.kind;
		};
		return { prop, custom: c.custom };
	};
}

/** One `<p>` under `<body>`. */
function one(sheets: CascadeSheet[], attrs: Record<string, string> = {}) {
	const p = el('p', attrs);
	const body = el('body', {}, p);
	return { p, body, read: cascade(sheets, doc(body)) };
}

describe('reference cascade', () => {
	it('fills every longhand', () => {
		const { p, read } = one([]);
		expect(read(p).prop('display')).toBe('initial');
		expect(read(p).prop('color')).toBe('initial');
		expect(read(p).custom.size).toBe(0);
	});

	it('orders by specificity, then by appearance', () => {
		const { p, read } = one([author('p { color: red } .a { color: blue } p { color: green }')]);
		expect(read(p).prop('color')).toBe('green');
		const t = one([author('p.a { color: red } p { color: green } .a {color: blue}')], {
			class: 'a',
		});
		expect(t.read(t.p).prop('color')).toBe('red');
	});

	it('orders origins, importance and the style attribute', () => {
		const sheets = [
			sheet('user-agent', 'p { color: red; width: 1px !important; margin-top: 1px }'),
			sheet('user', 'p { color: green; width: 2px !important; margin-top: 2px !important }'),
			author('p { color: blue; width: 3px !important; margin-top: 3px }'),
		];
		const t = one(sheets, { style: 'color: yellow; width: 4px; margin-top: 4px' });
		const r = t.read(t.p);
		expect(r.prop('color')).toBe('yellow');
		expect(r.prop('width')).toBe('1px');
		expect(r.prop('margin-top')).toBe('2px');
	});

	it('lets the style attribute beat author layers and specificity', () => {
		const t = one([author('@layer a { #i { color: red !important } } p { color: blue }')], {
			id: 'i',
			style: 'color: green; height: 1px !important',
		});
		// Important author beats the normal style attribute.
		expect(t.read(t.p).prop('color')).toBe('red');
		const u = one([author('p { height: 2px !important }')], { style: 'height: 1px !important' });
		expect(u.read(u.p).prop('height')).toBe('1px');
	});

	it('orders layers by first appearance, sublayers first, and reverses them when important', () => {
		const css = `
			@layer a { p { color: red; width: 1px !important } }
			@layer b { p { color: green; width: 2px !important } }
			@layer a { p { height: 1px } @layer s { p { height: 2px } } }
			p { margin-top: 1px }
			@layer b { p { margin-top: 2px } }`;
		const { p, read } = one([author(css)]);
		expect(read(p).prop('color')).toBe('green');
		expect(read(p).prop('width')).toBe('1px');
		// a's own declaration follows its sublayer.
		expect(read(p).prop('height')).toBe('1px');
		expect(read(p).prop('margin-top')).toBe('1px');
	});

	it('keeps empty layer blocks in the layer order', () => {
		const css = `@layer a {} @layer b { p { color: red } } @layer a { p { color: green } }`;
		const { p, read } = one([author(css)]);
		expect(read(p).prop('color')).toBe('red');
	});

	it('numbers anonymous layers per sheet', () => {
		const { p, read } = one([
			author('@layer { p { color: red } }'),
			author('@layer { p { color: green } } @layer { p { color: blue } }'),
		]);
		expect(read(p).prop('color')).toBe('blue');
	});

	it('rolls back with revert', () => {
		const sheets = [
			sheet('user-agent', 'p { color: red; display: block }'),
			sheet('user', 'p { color: green }'),
			author('p { color: revert; display: revert }'),
		];
		const { p, read } = one(sheets);
		expect(read(p).prop('color')).toBe('green');
		expect(read(p).prop('display')).toBe('block');
		const u = one([sheet('user-agent', 'p { display: revert }')]);
		expect(u.read(u.p).prop('display')).toBe('initial');
	});

	it('rolls back one layer with revert-layer', () => {
		const css = `
			@layer a { p { color: red; width: 1px } }
			@layer b { p { color: revert-layer; width: 2px } }
			p { height: 1px; margin-top: 3px }
			@layer c { p { height: revert-layer } }`;
		const { p, read } = one([author(css)]);
		expect(read(p).prop('color')).toBe('red');
		expect(read(p).prop('width')).toBe('2px');
		expect(read(p).prop('height')).toBe('1px');
		// Nothing else in the origin: behaves like revert.
		const u = one([sheet('user', 'p { color: green }'), author('p { color: revert-layer }')]);
		expect(u.read(u.p).prop('color')).toBe('green');
		// The style attribute is a group of its own.
		const s = one([author('p { color: red }')], { style: 'color: revert-layer' });
		expect(s.read(s.p).prop('color')).toBe('red');
	});

	it('inherits, with the marker when unresolved', () => {
		const p = el('p');
		const body = el('body', {}, p);
		const css = 'body { color: red; width: 1px; font-size: 2px } p { width: inherit }';
		const read = cascade([author(css)], doc(body), (property) => property !== 'color');
		expect(read(p).prop('color')).toBe('inherit');
		expect(read(body).prop('color')).toBe('red');
		expect(read(p).prop('font-size')).toBe('2px');
		expect(read(p).prop('width')).toBe('1px');
		expect(read(body).prop('width')).toBe('1px');
	});

	it('computes currentcolor in color as inherit', () => {
		const p = el('p');
		const body = el('body', {}, p);
		const read = cascade([author('body { color: red } p { color: CurrentColor }')], doc(body));
		expect(read(p).prop('color')).toBe('red');
	});

	it('applies media conditions and never container queries', () => {
		const css = `
			@media (min-width: 2000px) { p { color: red } }
			@media screen { p { width: 1px } }
			@container (min-width: 1px) { p { height: 1px } }`;
		const { p, read } = one([author(css)]);
		expect(read(p).prop('color')).toBe('initial');
		expect(read(p).prop('width')).toBe('1px');
		expect(read(p).prop('height')).toBe('initial');
	});

	it('expands shorthands', () => {
		const css = `p {
			margin: 1px 2px 3px; border-radius: 1px 2px / 3px; border: 1px solid red;
			flex: 2; gap: 4px; font: italic 12px/1.5 serif, monospace;
			transition: opacity 1s 2s ease-in, color; place-items: first baseline;
			background: red url(x.png) no-repeat, blue; text-decoration: underline wavy;
		}`;
		const { p, read } = one([author(css)]);
		const r = read(p);
		expect([r.prop('margin-top'), r.prop('margin-right'), r.prop('margin-bottom')]).toEqual([
			'1px',
			'2px',
			'3px',
		]);
		expect(r.prop('margin-left')).toBe('2px');
		expect(r.prop('border-top-left-radius')).toBe('1px 3px');
		expect(r.prop('border-top-right-radius')).toBe('2px 3px');
		expect(r.prop('border-left-style')).toBe('solid');
		expect(r.prop('border-bottom-width')).toBe('1px');
		expect([r.prop('flex-grow'), r.prop('flex-shrink'), r.prop('flex-basis')]).toEqual([
			'2',
			'1',
			'0%',
		]);
		expect(r.prop('column-gap')).toBe('4px');
		expect(r.prop('font-style')).toBe('italic');
		expect(r.prop('font-size')).toBe('12px');
		expect(r.prop('line-height')).toBe('1.5');
		expect(r.prop('font-family')).toBe('serif, monospace');
		expect(r.prop('transition-property')).toBe('opacity, color');
		expect(r.prop('transition-duration')).toBe('1s, 0s');
		expect(r.prop('transition-delay')).toBe('2s, 0s');
		expect(r.prop('transition-timing-function')).toBe('ease-in, ease');
		expect(r.prop('align-items')).toBe('first baseline');
		expect(r.prop('justify-items')).toBe('first baseline');
		expect(r.prop('background-color')).toBe('blue');
		expect(r.prop('background-image')).toBe('none');
		expect(r.prop('text-decoration-line')).toBe('underline');
		expect(r.prop('text-decoration-style')).toBe('wavy');
	});

	it('drops the shorthands the engine ignores', () => {
		const { p, read } = one([author('p { outline: 1px solid red; list-style: none; width: 1px }')]);
		expect(read(p).prop('outline-width')).toBe('initial');
		expect(read(p).prop('list-style-type')).toBe('initial');
	});

	it('applies a shorthand keyword and `all`', () => {
		const t = one([
			author('p { margin: 1px; margin-top: 2px } p { all: inherit } p { direction: rtl }'),
		]);
		// `all` comes later than the margins.
		expect(t.read(t.p).prop('margin-top')).toBe('initial');
		const u = one([author('body { margin-top: 5px; direction: rtl } p { all: inherit }')]);
		const r = u.read(u.p);
		expect(r.prop('margin-top')).toBe('5px');
		// `all` leaves direction alone, so it inherits.
		expect(r.prop('direction')).toBe('rtl');
	});

	describe('custom properties', () => {
		it('substitutes, with fallbacks and inheritance', () => {
			const p = el('p');
			const body = el('body', {}, p);
			const css = `
				body { --a: 1px; --b: var(--a) 2px; --c: var(--missing, var(--a)); --d:; }
				p { width: var(--a); height: var(--missing, 3px); margin: var(--b); --e: [var(--d)] }`;
			const read = cascade([author(css)], doc(body));
			const r = read(p);
			expect(r.prop('width')).toBe('1px');
			expect(r.prop('height')).toBe('3px');
			expect(r.prop('margin-top')).toBe('1px');
			expect(r.prop('margin-right')).toBe('2px');
			expect(r.custom.get('--c')).toBe('1px');
			expect(r.custom.get('--b')).toBe('1px 2px');
			expect(r.custom.get('--d')).toBe('');
			expect(r.custom.get('--e')).toBe('[]');
		});

		it('makes cycles guaranteed-invalid, but not their users', () => {
			const css = `p {
				--one: var(--two); --two: var(--three, baz); --three: var(--one);
				--user: var(--one, fallback); --self: var(--self, x); --ok: 1;
			}`;
			const { p, read } = one([author(css)]);
			const c = read(p).custom;
			expect([...c.keys()].sort()).toEqual(['--ok', '--user']);
			expect(c.get('--user')).toBe('fallback');
		});

		it('is invalid at computed-value time: unset for properties', () => {
			const t = one([
				author(
					'body { color: green } p { color: red; color: var(--none) } p { --x: 20px; width: 1px; width: var(--x, 5em) }',
				),
			]);
			// `color` is inherited: unset means the parent's value.
			expect(t.read(t.p).prop('color')).toBe('green');
			const u = one([author('p { --x: 20px; background-color: red; background-color: var(--x) }')]);
			expect(u.read(u.p).prop('background-color')).toBe('initial');
		});

		it('keeps tokens apart when substituting', () => {
			const t = one([
				author('p { --a: 1; width: var(--a)px; height: var(--a) px; --b: var(--a)var(--a) }'),
			]);
			expect(t.read(t.p).prop('width')).toBe('initial');
			expect(t.read(t.p).custom.get('--b')).toBe('1/**/1');
		});

		it('honors a CSS-wide keyword that comes from a fallback', () => {
			const t = one([
				author(
					'body { color: green } p { color: var(--none, initial); width: var(--none, inherit); --x: var(--none, initial) }',
				),
			]);
			expect(t.read(t.p).prop('color')).toBe('initial');
			expect(t.read(t.p).custom.has('--x')).toBe(false);
		});

		it('substitutes into shorthands before expanding them', () => {
			const t = one([author('p { --m: 1px 2px; margin: var(--m); padding: var(--none) }')]);
			expect(t.read(t.p).prop('margin-bottom')).toBe('1px');
			expect(t.read(t.p).prop('margin-left')).toBe('2px');
			expect(t.read(t.p).prop('padding-top')).toBe('initial');
		});

		it('handles env() and attr()', () => {
			const t = one(
				[
					author(
						'p { width: env(safe-area-inset-top, 4px); height: env(x); --a: attr(DATA-X); --b: attr(nope, 1px); --c: attr(data-x type(<number>)) }',
					),
				],
				{ 'data-x': 'a"b' },
			);
			const r = t.read(t.p);
			expect(r.prop('width')).toBe('4px');
			expect(r.prop('height')).toBe('initial');
			expect(r.custom.get('--a')).toBe('"a\\"b"');
			expect(r.custom.get('--b')).toBe('1px');
			expect(r.custom.has('--c')).toBe(false);
		});

		it('lets a style attribute declare custom properties', () => {
			const t = one([author('p { width: var(--w) }')], { style: '--w: 7px' });
			expect(t.read(t.p).prop('width')).toBe('7px');
		});

		it('applies revert to custom properties', () => {
			const t = one([sheet('user', 'p { --a: user }'), author('p { --a: revert; --b: revert }')]);
			expect(t.read(t.p).custom.get('--a')).toBe('user');
			expect(t.read(t.p).custom.has('--b')).toBe(false);
		});
	});
});
