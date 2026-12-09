// The serialization of text, text decoration and font values that the grammar doesn't give alone
// (src/cssom/text-values.ts), and the grammar order of `||` and `&&` components (engine/values-grammar.zena).
import { describe, expect, it } from 'vitest';
import { createHTMLDocument, Window } from './wpt-run/dom.ts';

function page() {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	const target = doc.body!.appendChild(doc.createElement('div'));
	return {
		/** The specified and the computed serialization of `value` for property. */
		read(property: string, value: string): [string, string] {
			target.style.cssText = '';
			target.style.setProperty(property, value);
			return [
				target.style.getPropertyValue(property),
				win.getComputedStyle(target).getPropertyValue(property),
			];
		},
	};
}

const specified = (property: string, value: string) => page().read(property, value)[0];
const computed = (property: string, value: string) => page().read(property, value)[1];

describe('component order', () => {
	it.each([
		[
			'text-decoration-line',
			'blink line-through overline underline',
			'underline overline line-through blink',
		],
		[
			'text-autospace',
			'replace punctuation ideograph-alpha',
			'ideograph-alpha punctuation replace',
		],
		['text-underline-position', 'right under', 'under right'],
		['text-indent', 'hanging 20% each-line', '20% hanging each-line'],
		['text-transform', 'full-width lowercase', 'lowercase full-width'],
	])('%s: %s', (property, value, expected) => {
		expect(specified(property, value)).toBe(expected);
	});

	it.each([
		['hanging-punctuation', 'last first'],
		['position-try-fallbacks', 'flip-start flip-inline'],
		['image-resolution', 'snap from-image'],
	])('%s keeps %s as written', (property, value) => {
		expect(specified(property, value)).toBe(value);
	});
});

describe('font values', () => {
	it.each([
		['font-family', 'Serif', 'serif'],
		['font-family', '"New Century Schoolbook", serif', 'New Century Schoolbook, serif'],
		['font-family', "'21st Century', fantasy", '"21st Century", fantasy'],
		['font-family', '"inherit", "serif"', '"inherit", "serif"'],
		['font-family', 'cursive serif', ''],
		['font-family', 'FirstName, LastName, revert-rule', ''],
		['font-feature-settings', '"dlig" 1, "smcp" on, "dlig" 0', '"dlig", "smcp", "dlig" 0'],
		['font-feature-settings', '"liga" off', '"liga" 0'],
		['font-language-override', '" en "', '" en"'],
		['font-size-adjust', 'ex-height 0.5', '0.5'],
		['font-palette', 'palette-mix(in oklab, 30% light, dark)', 'palette-mix(light 30%, dark 70%)'],
		['font-palette', 'palette-mix(in srgb, light 50%, dark)', 'palette-mix(in srgb, light, dark)'],
		[
			'font-palette',
			'palette-mix(in srgb, dark 50%, light, --foo)',
			'palette-mix(in srgb, dark 50%, light 25%, --foo 25%)',
		],
		['font-palette', 'palette-mix(in hsl shorter hue, dark)', 'palette-mix(in hsl, dark)'],
	])('%s: %s', (property, value, expected) => {
		expect(specified(property, value)).toBe(expected);
	});

	it.each([
		['font-feature-settings', '"dlig", "smcp", "dlig" 0', '"dlig" 0, "smcp"'],
		['font-variation-settings', '"wght" 100, "wdth" 200, "wght" 300', '"wdth" 200, "wght" 300'],
		['font-width', 'condensed', '75%'],
		['font-stretch', 'ultra-expanded', '200%'],
		['text-justify', 'distribute', 'inter-character'],
		['text-fit', 'grow consistent 300%', 'grow 300%'],
	])('%s computes %s as %s', (property, value, expected) => {
		expect(computed(property, value)).toBe(expected);
	});
});

describe('computed font and text-align', () => {
	it('serializes font with a resolved font-width', () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const el = doc.body!.appendChild(doc.createElement('div'));
		el.style.cssText = 'font: condensed 12px serif';
		expect(win.getComputedStyle(el).getPropertyValue('font')).toBe('condensed 12px serif');
		el.style.cssText = 'font: 12px serif';
		el.style.setProperty('font-width', '100%');
		expect(el.style.getPropertyValue('font')).toBe('normal 12px serif');
	});

	it('computes match-parent from the parent', () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const parent = doc.body!.appendChild(doc.createElement('div'));
		const child = parent.appendChild(doc.createElement('div'));
		child.style.setProperty('text-align', 'match-parent');
		parent.style.cssText = 'text-align: center';
		expect(win.getComputedStyle(child).getPropertyValue('text-align-all')).toBe('center');
		parent.style.cssText = 'text-align: start; direction: rtl';
		expect(win.getComputedStyle(child).getPropertyValue('text-align-all')).toBe('right');
	});
});

describe('lists', () => {
	it.each([
		['counter-reset', 'chapter reversed(chapter) a\\ 8', 'chapter 0 reversed(chapter) a\\ 8 0'],
		['counter-increment', 'first -1 second third 99', 'first -1 second 1 third 99'],
		['counter-set', 'section calc(1)', 'section calc(1)'],
		['list-style-type', 'symbols(symbolic "a")', 'symbols("a")'],
		['list-style-type', 'symbols(cyclic "a")', 'symbols(cyclic "a")'],
	])('%s: %s', (property, value, expected) => {
		expect(specified(property, value)).toBe(expected);
	});
});

describe('text decoration', () => {
	it.each([
		['text-emphasis-position', 'right under', 'under'],
		['text-emphasis-position', 'over left', 'over left'],
		['text-decoration-inset', '0px 0px', '0px'],
		['text-decoration', 'double overline underline', 'underline overline double'],
		['text-spacing', 'normal normal', 'normal'],
		['text-spacing', 'no-autospace trim-start', 'trim-start no-autospace'],
	])('%s: %s', (property, value, expected) => {
		expect(specified(property, value)).toBe(expected);
	});

	it('resolves text-emphasis-style by writing mode', () => {
		const p = page();
		expect(p.read('text-emphasis-style', 'filled')[1]).toBe('circle');
		expect(p.read('text-emphasis-style', 'open')[1]).toBe('open circle');
	});

	it('serializes a resolved text-emphasis with its color', () => {
		expect(computed('text-emphasis', 'dot red')).toBe('dot rgb(255, 0, 0)');
	});
});
