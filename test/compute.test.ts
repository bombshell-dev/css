// Hand cases for computed values (engine/cascade-compute*.zena): CSS Values 4 §6 lengths and §10.10 simplification,
// and the "Computed value" lines of font-size, line-height, font-weight, the border widths and the rest. The
// differential and invalidation fuzzes cover lengths, font sizes and line heights at random.
import { describe, expect, it } from 'vitest';
import { CascadeEngine } from './cascade.ts';
import { doc, el, sourceAttr } from './match.ts';

/** `<html><body><div><p/></div></body></html>` under one author sheet, in a 1000x500 viewport. */
function setup(sheet: string) {
	const e = new CascadeEngine();
	e.env({ width: 1000, height: 500 });
	e.sheet('author', sheet);
	const p = el('p');
	const d = el('div', {}, p);
	const html = el('html', {}, el('body', {}, d));
	const { id } = e.load(doc(html));
	e.full();
	const text = (prop: string, n = p) => e.text(e.record(id.get(n)!), prop);
	return { e, p, d, html, id, text };
}

/** p's computed value of each `property: value`. */
function computes(declarations: string, parent = ''): (prop: string) => string | null {
	return setup(`div { ${parent} } p { ${declarations} }`).text;
}

describe('lengths', () => {
	it('converts absolute units to px', () => {
		const t = computes(
			'width: 1in; height: 2.54cm; margin-left: 12pt; margin-right: 1pc; padding-top: 10mm; padding-left: 4q',
		);
		expect(t('width')).toBe('96px');
		expect(t('height')).toBe('96px');
		expect(t('margin-left')).toBe('16px');
		expect(t('margin-right')).toBe('16px');
		expect(t('padding-top')).toBe('37.795276px');
		expect(t('padding-left')).toBe('3.779528px');
	});

	it('resolves font-relative units against the element and the root', () => {
		const t = setup(
			'html { font-size: 10px; line-height: 2 } div { font-size: 20px } p { line-height: 30px; width: 2em; height: 3rem; margin-left: 1ex; margin-right: 1ch; padding-top: 1ic; padding-left: 1cap; padding-right: 1lh; padding-bottom: 1rlh }',
		).text;
		expect(t('width')).toBe('40px');
		expect(t('height')).toBe('30px');
		expect(t('margin-left')).toBe('10px');
		expect(t('margin-right')).toBe('10px');
		expect(t('padding-top')).toBe('20px');
		expect(t('padding-left')).toBe('20px');
		expect(t('padding-right')).toBe('30px');
		expect(t('padding-bottom')).toBe('20px');
	});

	it('resolves em in font-size against the parent', () => {
		const t = computes('font-size: 2em; width: 1em', 'font-size: 10px');
		expect(t('font-size')).toBe('20px');
		expect(t('width')).toBe('20px');
	});

	it('resolves viewport units, and container units as small viewport units', () => {
		const t = computes(
			'width: 10vw; height: 10vh; margin-left: 10vmin; margin-right: 10dvmax; padding-top: 10cqw; padding-left: 10svi',
		);
		expect(t('width')).toBe('100px');
		expect(t('height')).toBe('50px');
		expect(t('margin-left')).toBe('50px');
		expect(t('margin-right')).toBe('100px');
		expect(t('padding-top')).toBe('100px');
		expect(t('padding-left')).toBe('100px');
	});

	it('restyles viewport units when the viewport changes', () => {
		const { e, text } = setup('p { width: 10vw }');
		e.env({ width: 500, height: 500 });
		e.update();
		expect(text('width')).toBe('50px');
	});

	it('keeps percentages', () => {
		expect(computes('width: 10%')('width')).toBe('10%');
	});
});

describe('math', () => {
	it('folds what resolves and keeps percentages in a sum', () => {
		const t = computes(
			'width: calc(1em + 2px); height: calc(10% + 1em - 2px); margin-left: calc(2 * (1px + 1em) / 2)',
		);
		expect(t('width')).toBe('18px');
		expect(t('height')).toBe('calc((10% + 14px))');
		expect(t('margin-left')).toBe('17px');
	});

	it('computes min(), max(), clamp(), round(), mod(), rem(), abs() and sign()', () => {
		const t = computes(
			'width: min(10px, 1em); height: max(1px, 2px, 3px); margin-left: clamp(1px, 50px, 10px); margin-right: round(17px, 5px); padding-top: round(down, 17px, 5px); padding-left: mod(-7px, 5px); margin-top: rem(-7px, 5px); margin-bottom: calc(abs(-3px) * sign(-1em)); padding-right: rem(-7px, 5px)',
		);
		expect(t('width')).toBe('10px');
		expect(t('height')).toBe('3px');
		expect(t('margin-left')).toBe('10px');
		expect(t('margin-right')).toBe('15px');
		expect(t('padding-top')).toBe('15px');
		expect(t('padding-left')).toBe('3px');
		expect(t('margin-top')).toBe('-2px');
		expect(t('margin-bottom')).toBe('-3px');
		// Clamped to padding's range.
		expect(t('padding-right')).toBe('0px');
	});

	it('keeps a comparison it can not resolve', () => {
		expect(computes('width: min(10%, 1em)')('width')).toBe('min(10%, 16px)');
	});

	it('computes trigonometric, exponential and logarithmic functions', () => {
		const t = computes(
			'width: calc(sin(90deg) * 10px); height: calc(cos(0.5turn) * -1px); margin-left: calc(pow(2, 3) * 1px); margin-right: calc(sqrt(16) * 1px); padding-top: calc(log(e) * 1px); padding-left: hypot(3px, 4px); font-style: oblique atan2(1, 1)',
		);
		expect(t('width')).toBe('10px');
		expect(t('height')).toBe('1px');
		expect(t('margin-left')).toBe('8px');
		expect(t('margin-right')).toBe('4px');
		expect(t('padding-top')).toBe('1px');
		expect(t('padding-left')).toBe('5px');
		expect(t('font-style')).toBe('oblique 45deg');
	});

	it('rounds integers and clamps to the property range', () => {
		const t = computes(
			'z-index: calc(1.5); order: calc(-2.5); flex-grow: calc(-1); opacity: calc(2)',
		);
		expect(t('z-index')).toBe('2');
		expect(t('order')).toBe('-2');
		expect(t('flex-grow')).toBe('0');
		expect(t('opacity')).toBe('1');
	});
});

describe('other types', () => {
	it('converts angles and times to canonical units', () => {
		const t = computes('font-style: oblique 0.05turn; transition-duration: 500ms, 2s');
		expect(t('font-style')).toBe('oblique 18deg');
		expect(t('transition-duration')).toBe('0.5s, 2s');
	});
});

describe('font-size', () => {
	it('maps keywords, larger, smaller and percentages', () => {
		expect(computes('font-size: x-large')('font-size')).toBe('24px');
		expect(computes('font-size: larger', 'font-size: 10px')('font-size')).toBe('12px');
		expect(computes('font-size: smaller', 'font-size: 12px')('font-size')).toBe('10px');
		expect(computes('font-size: 50%', 'font-size: 30px')('font-size')).toBe('15px');
	});

	it('inherits the computed size, not the specified one', () => {
		const t = setup('div { font-size: 2em } p { width: 1em }').text;
		expect(t('width')).toBe('32px');
	});

	it('restyles descendants that depend on it when it changes', () => {
		const { e, d, id, text } = setup('p { width: 2em; font-size: 50% }');
		e.tree.setAttribute(
			id.get(d)!,
			sourceAttr({ ns: 'none', name: 'style', value: 'font-size: 40px' }),
		);
		e.update();
		expect(text('font-size')).toBe('20px');
		expect(text('width')).toBe('40px');
	});
});

describe('line-height', () => {
	it('keeps numbers and normal, and turns lengths and percentages into px', () => {
		expect(computes('line-height: 1.5')('line-height')).toBe('1.5');
		expect(computes('line-height: normal')('line-height')).toBe('normal');
		expect(computes('line-height: 150%; font-size: 10px')('line-height')).toBe('15px');
		expect(computes('line-height: 2em; font-size: 10px')('line-height')).toBe('20px');
	});

	it('inherits a number as a number and a length as px', () => {
		expect(
			setup('div { line-height: 2; font-size: 10px } p { font-size: 20px; width: 1lh }').text(
				'width',
			),
		).toBe('40px');
		expect(
			setup('div { line-height: 2em; font-size: 10px } p { font-size: 20px; width: 1lh }').text(
				'width',
			),
		).toBe('20px');
	});
});

describe('font-weight', () => {
	it('maps keywords and bolder and lighter against the parent', () => {
		expect(computes('font-weight: bold')('font-weight')).toBe('700');
		expect(computes('font-weight: bolder', 'font-weight: 300')('font-weight')).toBe('400');
		expect(computes('font-weight: bolder', 'font-weight: 500')('font-weight')).toBe('700');
		expect(computes('font-weight: lighter', 'font-weight: 900')('font-weight')).toBe('700');
		expect(computes('font-weight: lighter', 'font-weight: 500')('font-weight')).toBe('100');
	});
});

describe('keywords that compute to something else', () => {
	it('computes border widths, zero when the style is none or hidden', () => {
		const t = computes(
			'border-top: thick solid; border-left-width: thin; border-left-style: dotted; border-right-width: 9px',
		);
		expect(t('border-top-width')).toBe('5px');
		expect(t('border-left-width')).toBe('1px');
		expect(t('border-right-width')).toBe(null);
		expect(t('border-bottom-width')).toBe(null);
		expect(computes('border: medium solid')('border-bottom-width')).toBe('3px');
		// CSS UI 4: outline-style doesn't zero outline-width.
		expect(computes('outline-width: thin')('outline-width')).toBe('1px');
	});

	it('computes letter-spacing and word-spacing normal to 0', () => {
		const t = computes('letter-spacing: normal; word-spacing: normal');
		expect(t('letter-spacing')).toBe('0px');
		expect(t('word-spacing')).toBe('0px');
	});

	it('computes the display short forms', () => {
		expect(computes('display: flow')('display')).toBe('block');
		expect(computes('display: inline flow-root')('display')).toBe('inline-block');
		expect(computes('display: block flex')('display')).toBe('flex');
	});
});

describe('initial values', () => {
	it('are computed values', () => {
		const e = new CascadeEngine();
		const init = (p: string) => e.initial[e.id(p)];
		expect(init('font-weight')).toBe('400');
		expect(init('font-size')).toBe('16px');
		expect(init('border-top-width')).toBe('0px');
		expect(init('letter-spacing')).toBe('0px');
	});
});
