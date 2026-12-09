// CSS Images 3 and 4 values (engine/values-image.zena, src/cssom/image.ts): parsing, specified serialization through
// the CSSOM, computed values through getComputedStyle, and the public API's records and serialization.
import { describe, expect, it } from 'vitest';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';
import { StyleDocument, type CssValue } from '../src/index.ts';
import { createHTMLDocument, Window } from './wpt-run/dom.ts';

function specified(property: string, value: string): string | null {
	const d = new CSSStyleDeclaration();
	d.setProperty(property, value);
	return d.getPropertyValue(property) || null;
}

function computed(property: string, value: string): string {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	const p = doc.createElement('p');
	doc.body!.appendChild(p);
	p.setAttribute('style', `font-size: 16px; color: blue; ${property}: ${value}`);
	return win.getComputedStyle(p).getPropertyValue(property);
}

describe('gradients', () => {
	it.each([
		// The interpolation method follows the direction, shape or position, `xyz` is `xyz-d65` and the default
		// method for the stops (srgb for sRGB-interpolating colors, oklab otherwise) and `shorter hue` are dropped.
		['linear-gradient(in lab 30deg, red, blue)', 'linear-gradient(30deg in lab, red, blue)'],
		[
			'linear-gradient(in srgb to right bottom, red, blue)',
			'linear-gradient(to right bottom, red, blue)',
		],
		[
			'linear-gradient(in srgb, color(srgb 1 0 0), blue)',
			'linear-gradient(in srgb, color(srgb 1 0 0), blue)',
		],
		[
			'linear-gradient(in oklab, color(srgb 1 0 0), blue)',
			'linear-gradient(color(srgb 1 0 0), blue)',
		],
		['linear-gradient(in xyz, red, blue)', 'linear-gradient(in xyz-d65, red, blue)'],
		['linear-gradient(in hsl shorter hue, red, blue)', 'linear-gradient(in hsl, red, blue)'],
		[
			'linear-gradient(in oklch longer hue, red, blue)',
			'linear-gradient(in oklch longer hue, red, blue)',
		],
		['linear-gradient(to top left, red, blue)', 'linear-gradient(to left top, red, blue)'],
		['linear-gradient(to bottom, red, blue)', 'linear-gradient(red, blue)'],
		['linear-gradient(0, red, blue)', 'linear-gradient(0deg, red, blue)'],
		// Radial: shape, size, position, method; an implied shape and the defaults are dropped.
		[
			'radial-gradient(50px circle at bottom 10% right 20%, red, blue)',
			'radial-gradient(50px at right 20% bottom 10%, red, blue)',
		],
		['radial-gradient(ellipse 50% 40em, red, blue)', 'radial-gradient(50% 40em, red, blue)'],
		['radial-gradient(circle, red, blue)', 'radial-gradient(circle, red, blue)'],
		[
			'radial-gradient(farthest-side circle, red, blue)',
			'radial-gradient(circle farthest-side, red, blue)',
		],
		['radial-gradient(farthest-corner at center, red, blue)', 'radial-gradient(red, blue)'],
		['radial-gradient(at center left, red, blue)', 'radial-gradient(at left center, red, blue)'],
		['radial-gradient(at top, red, blue)', 'radial-gradient(at center top, red, blue)'],
		[
			'radial-gradient(closest-side farthest-side, red, blue)',
			'radial-gradient(closest-side farthest-side, red, blue)',
		],
		// Conic: from, position, method; <angle-percentage> stops.
		[
			'conic-gradient(in lab from 30deg at left 10px top 5em, red, blue 20% 30%)',
			'conic-gradient(from 30deg at left 10px top 5em in lab, red, blue 20% 30%)',
		],
		[
			'conic-gradient(from 0deg, red 0deg, 50%, blue 1turn)',
			'conic-gradient(red 0deg, 50%, blue 1turn)',
		],
		[
			'repeating-conic-gradient(red 0 10deg, blue 10deg 20deg)',
			'repeating-conic-gradient(red 0deg 10deg, blue 10deg 20deg)',
		],
		[
			'repeating-linear-gradient(red 0 10px, 50%, blue 20px)',
			'repeating-linear-gradient(red 0px 10px, 50%, blue 20px)',
		],
	])('serializes %s', (value, expected) => {
		expect(specified('background-image', value)).toBe(expected);
	});

	it.each([
		'linear-gradient(in, red, blue)',
		'linear-gradient(45deg in hsl longer, red, blue)',
		'linear-gradient(in lab in srgb, red, blue)',
		'linear-gradient(red, 10%, 20%, blue)',
		'linear-gradient(red, blue, 10%)',
		'linear-gradient(red calc(50% + 30deg), blue)',
		'radial-gradient(circle 10px 20px, red, blue)',
		'radial-gradient(ellipse 10px, red, blue)',
		'radial-gradient(10%, red, blue)',
		'radial-gradient(circle -10px, red, blue)',
		'radial-gradient(at top 0px, red, blue)',
		'radial-gradient(at center left 1px, red, blue)',
		'conic-gradient(from 10px, red, blue)',
		'conic-gradient(red 10px, blue)',
	])('rejects %s', (value) => {
		expect(specified('background-image', value)).toBeNull();
	});

	it.each([
		[
			'linear-gradient(in srgb 30deg, red, blue)',
			'linear-gradient(30deg, rgb(255, 0, 0), rgb(0, 0, 255))',
		],
		[
			'linear-gradient(0.5turn, red, currentcolor)',
			'linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))',
		],
		[
			'linear-gradient(in oklab, color(srgb 1 0 0), blue)',
			'linear-gradient(color(srgb 1 0 0), rgb(0, 0, 255))',
		],
		[
			'radial-gradient(at right 30% top 60px, red, blue)',
			'radial-gradient(at 70% 60px, rgb(255, 0, 0), rgb(0, 0, 255))',
		],
		['radial-gradient(at 50%, red, blue)', 'radial-gradient(rgb(255, 0, 0), rgb(0, 0, 255))'],
		[
			'radial-gradient(circle calc(-1em + 10px) at calc(-1em + 10px) 0, red, blue)',
			'radial-gradient(0px at -6px 0px, rgb(255, 0, 0), rgb(0, 0, 255))',
		],
		[
			'radial-gradient(circle at 10px, red, blue)',
			'radial-gradient(circle at 10px 50%, rgb(255, 0, 0), rgb(0, 0, 255))',
		],
		[
			'conic-gradient(from 0.25turn at right 10px bottom 0%, red, blue)',
			'conic-gradient(from 90deg at calc(100% - 10px) 100%, rgb(255, 0, 0), rgb(0, 0, 255))',
		],
	])('computes %s', (value, expected) => {
		expect(computed('background-image', value)).toBe(expected);
	});
});

describe('image functions', () => {
	it.each([
		['url(a.png)', 'url("a.png")'],
		['src("a.png")', 'url("a.png")'],
		['image("a.png")', 'image("a.png")'],
		['image(rtl url(a.png), red)', 'image(rtl url("a.png"), red)'],
		['image(red)', 'image(red)'],
		['image(ltr red)', 'image(ltr red)'],
		// -webkit-image-set() is image-set(); strings are urls, and an omitted resolution is 1x.
		['-webkit-image-set("a.png", url(b.png) 2x)', 'image-set(url("a.png") 1x, url("b.png") 2x)'],
		['image-set("a.png" type("image/avif") 2x)', 'image-set(url("a.png") 2x type("image/avif"))'],
		['image-set(linear-gradient(red, blue) 1dppx)', 'image-set(linear-gradient(red, blue) 1dppx)'],
		['cross-fade(50% red, url(a.png))', 'cross-fade(red 50%, url("a.png"))'],
		[
			'-webkit-cross-fade(url(a.png), url(b.png), 50%)',
			'-webkit-cross-fade(url("a.png"), url("b.png"), 50%)',
		],
		['element(#target)', 'element(#target)'],
		[
			'light-dark(linear-gradient(red, blue), none)',
			'light-dark(linear-gradient(red, blue), none)',
		],
	])('serializes %s', (value, expected) => {
		expect(specified('background-image', value)).toBe(expected);
	});

	it.each([
		'image()',
		'image(red, blue)',
		'image("a.png",)',
		'image(ltr)',
		'image(ltr, red)',
		'image-set()',
		'-webkit-image-set()',
		'cross-fade()',
		'image-set(image-set("a.png"))',
		'image-set(cross-fade(image-set("a.png"), red))',
		'image-set("a.png" -1x)',
		'image-set("a.png" 1x 2x)',
		'cross-fade(red 101%, blue)',
		'cross-fade(red 1% 2%)',
		'element(foo)',
		'element(#1a)',
	])('rejects %s', (value) => {
		expect(specified('background-image', value)).toBeNull();
	});

	it('takes image-set() of urls only for <url-set>', () => {
		expect(specified('cursor', 'image-set("a.png" 1x) 2 3, auto')).toBe(
			'image-set(url("a.png") 1x) 2 3, auto',
		);
		expect(specified('cursor', 'image-set(linear-gradient(red, blue) 1x), auto')).toBeNull();
	});

	it.each([
		['image-set("a.png" 2x, "b.png" 192dpi)', 'image-set(url("a.png") 2dppx, url("b.png") 2dppx)'],
		['cross-fade(red calc(50% + 60%), green)', 'cross-fade(rgb(255, 0, 0) 100%, rgb(0, 128, 0))'],
		['image(currentcolor)', 'image(rgb(0, 0, 255))'],
	])('computes %s', (value, expected) => {
		expect(computed('background-image', value)).toBe(expected);
	});
});

describe('<position>', () => {
	it.each([
		['object-position', 'top', 'center top'],
		['object-position', 'center', 'center center'],
		['object-position', '10%', '10% center'],
		['object-position', 'center left', 'left center'],
		['object-position', 'bottom 10% right 20%', 'right 20% bottom 10%'],
		['object-position', 'inline-start block-end', 'block-end inline-start'],
		['object-position', 'end start', 'end start'],
		['background-position', 'center right 7%', 'right 7% center'],
		['background-position', 'top 15px center', 'center top 15px'],
		['background-position', 'bottom 16% left, 1px', 'left bottom 16%, 1px center'],
	])('serializes %s: %s', (property, value, expected) => {
		expect(specified(property, value)).toBe(expected);
	});

	it.each([
		['object-position', 'top 0px'],
		['object-position', 'center right 7%'],
		['object-position', 'left right'],
		['object-position', 'start left'],
		['background-position', 'center center 1px'],
		['object-position', 'left 1px center'],
		['background-position', 'right 3% center 1px'],
	])('rejects %s: %s', (property, value) => {
		expect(specified(property, value)).toBeNull();
	});

	it.each([
		['object-position', 'right 40%', '100% 40%'],
		['object-position', 'right 20px bottom 10px', 'calc(100% - 20px) calc(100% - 10px)'],
		['object-position', 'right calc(10% + 5px) top 3px', 'calc(90% - 5px) 3px'],
		['object-position', 'center', '50% 50%'],
		['object-position', 'inline-start block-end', '0% 100%'],
		['object-position', 'end start', '0% 100%'],
		['background-position', 'right 7% center, 10px', '93% 50%, 10px 50%'],
	])('computes %s: %s', (property, value, expected) => {
		expect(computed(property, value)).toBe(expected);
	});
});

describe('image properties', () => {
	it.each([
		['contain scale-down', 'scale-down'],
		['scale-down contain', 'scale-down'],
		['scale-down cover', 'cover scale-down'],
		['fill', 'fill'],
	])('canonicalizes object-fit: %s', (value, expected) => {
		expect(specified('object-fit', value)).toBe(expected);
		expect(computed('object-fit', value)).toBe(expected);
	});

	it.each([['contain cover'], ['fill scale-down'], ['scale-down scale-down']])(
		'rejects object-fit: %s',
		(value) => {
			expect(specified('object-fit', value)).toBeNull();
		},
	);
});

describe('public API', () => {
	it('marks positions and preludes, and serializes gradients without defaults', () => {
		const d = new StyleDocument();
		d.addStyleSheet(
			'div { background-image: radial-gradient(in srgb ellipse at bottom left, red, blue) }',
		);
		const html = d.tree.createElement('html', 'http://www.w3.org/1999/xhtml', []);
		d.tree.insert(0, html, null);
		const div = d.tree.createElement('div', 'http://www.w3.org/1999/xhtml', []);
		d.tree.insert(html, div, null);
		d.update();
		const c = d.computedStyle(div);
		expect(c.getPropertyValue('background-image')).toBe(
			'radial-gradient(at left bottom, red, blue)',
		);
		const v = c.get('background-image') as Extract<CssValue, { type: 'list' }>;
		const gradient = (v.type === 'list' ? v.items[0] : v) as Extract<
			CssValue,
			{ type: 'function' }
		>;
		const prelude = gradient.args[0] as Extract<CssValue, { type: 'list' }>;
		expect(prelude.role).toBe('prelude');
		expect((prelude.items[2] as Extract<CssValue, { type: 'list' }>).role).toBe('position');
	});
});
