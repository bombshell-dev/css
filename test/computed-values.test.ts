// Computed values (CSS Values 4 and each property's "Computed value" line): units, math functions, font metrics and
// the keywords that compute to something else.
import { describe, expect, it } from 'vitest';
import { computes, page, small } from './page.ts';

/** The computed width of p, in an 800x600 viewport with 20px text on p and 16px on the root. */
const width = (value: string) => computes(`font-size: 20px; width: ${value}`)('width');
/** The computed value of a longhand that takes negative lengths. */
const top = (value: string) => computes(`font-size: 20px; top: ${value}`)('top');

describe('lengths', () => {
	it.each([
		['1in', '96px'],
		['2.54cm', '96px'],
		['25.4mm', '96px'],
		['101.6q', '96px'],
		['72pt', '96px'],
		['6pc', '96px'],
		['2em', '40px'],
		['2rem', '32px'],
		// No font metrics in a terminal: ex and ch are half an em, cap and ic a whole one.
		['1ex', '10px'],
		['1ch', '10px'],
		['1cap', '20px'],
		['1ic', '20px'],
		['10vw', '80px'],
		['10vh', '60px'],
		['10vi', '80px'],
		['10vb', '60px'],
		['10vmin', '60px'],
		['10vmax', '80px'],
		['10svw', '80px'],
		['10lvh', '60px'],
		['10dvmax', '80px'],
		['0', '0px'],
		['10%', '10%'],
	])('computes %s to %s', (value, want) => {
		expect(width(value)).toBe(want);
	});

	it('resolves lh against the line height, and rlh against the root', () => {
		const { text } = page(['html', { id: 'h' }, ['p', { id: 'p' }]], {
			css: 'html { font-size: 10px; line-height: 2 } p { line-height: 30px; width: 1lh; height: 1rlh }',
		});
		expect(text('p', 'width')).toBe('30px');
		expect(text('p', 'height')).toBe('20px');
	});

	it('resolves em against the element, and against the parent in font-size', () => {
		const p = computes('font-size: 2em; width: 1em', 'font-size: 10px');
		expect(p('font-size')).toBe('20px');
		expect(p('width')).toBe('20px');
	});
});

describe('math functions', () => {
	it.each([
		['calc(1px + 2px * 3)', '7px'],
		['calc((1px + 2px) * 3)', '9px'],
		['calc(10px - 2px - 3px)', '5px'],
		['calc(10px / 4)', '2.5px'],
		['calc(1em + 2px)', '22px'],
		['calc(1in - 1px)', '95px'],
		['min(3px, 2px, 9px)', '2px'],
		['max(3px, 2px, 9px)', '9px'],
		['clamp(1px, 20px, 9px)', '9px'],
		['clamp(5px, 2px, 9px)', '5px'],
		// The minimum wins over the maximum.
		['clamp(5px, 2px, 1px)', '5px'],
		['clamp(none, 20px, 9px)', '9px'],
		['round(7px, 5px)', '5px'],
		['round(7.5px, 5px)', '10px'],
		['round(up, 6px, 5px)', '10px'],
		['round(down, 9px, 5px)', '5px'],
		['round(to-zero, 9px, 5px)', '5px'],
		['mod(7px, 5px)', '2px'],
		['rem(7px, 5px)', '2px'],
		['abs(-3px)', '3px'],
		['calc(5px * sign(2px))', '5px'],
		['hypot(3px, 4px)', '5px'],
		['calc(1px * pow(2, 3))', '8px'],
		['calc(1px * sqrt(16))', '4px'],
		['calc(1px * log(8, 2))', '3px'],
		['calc(1px * log(e))', '1px'],
		['calc(1px * exp(0))', '1px'],
		['calc(1px * pi)', '3.141593px'],
		['calc(1px * (3 - 1))', '2px'],
	])('computes %s to %s', (value, want) => {
		expect(width(value)).toBe(want);
	});

	it.each([
		// mod() takes the sign of its second argument, rem() of its first.
		['mod(-7px, 5px)', '3px'],
		['rem(-7px, 5px)', '-2px'],
		['mod(7px, -5px)', '-3px'],
		['rem(7px, -5px)', '2px'],
		['round(-7px, 5px)', '-5px'],
		['round(up, -9px, 5px)', '-5px'],
		['round(down, -6px, 5px)', '-10px'],
		['round(to-zero, -9px, 5px)', '-5px'],
		// A tie rounds up, toward positive infinity.
		['round(-7.5px, 5px)', '-5px'],
		['calc(5px * sign(-2px))', '-5px'],
		['calc(-1 * 5px)', '-5px'],
	])('computes %s to %s', (value, want) => {
		expect(top(value)).toBe(want);
	});

	it.each([
		['calc(10% + 1em - 2px)', 'calc(10% + 18px)'],
		['min(10%, 1em)', 'min(10%, 20px)'],
		['calc(2 * (10% + 1px))', 'calc(20% + 2px)'],
		// Percentages may resolve against a negative basis, so they stay uncompared (§10.10.1).
		['min(20%, max(10%, 15%))', 'min(20%, max(10%, 15%))'],
	])('keeps percentages: %s computes to %s', (value, want) => {
		expect(width(value)).toBe(want);
	});

	it.each([
		'calc(1px + 1)',
		'calc(1px * 1px)',
		'calc(1 / 1px)',
		'calc(1px+ 1px)',
		'calc(1px +1px)',
		'min()',
		'clamp(1px, 2px)',
		'mod(1px, 1)',
		'pow(1px, 2)',
		'calc(1deg)',
	])('rejects %s', (value) => {
		expect(computes(`width: 7px; width: ${value}`)('width')).toBe('7px');
	});

	it('closes a function left open at the end of the sheet', () => {
		expect(small('p { width: calc(1px + 2px').text('p', 'width')).toBe('3px');
	});

	it('rounds integers and clamps to the property range', () => {
		const p = computes(
			'z-index: calc(1.5); order: calc(-2.5); flex-grow: calc(-1); opacity: calc(2); padding-left: calc(1px - 5px)',
		);
		expect(p('z-index')).toBe('2');
		expect(p('order')).toBe('-2');
		expect(p('flex-grow')).toBe('0');
		expect(p('opacity')).toBe('1');
		expect(p('padding-left')).toBe('0px');
	});

	it('censors NaN and infinity', () => {
		const p = computes('opacity: calc(NaN); z-index: calc(infinity); order: calc(-infinity)');
		expect(p('opacity')).toBe('0');
		expect(p('z-index')).toBe('2147483647');
		expect(p('order')).toBe('-2147483648');
	});

	it('rejects a negative literal where a property takes none', () => {
		const p = computes('width: 1px; width: -1px; padding-left: 1px; padding-left: -1px; top: -1px');
		expect(p('width')).toBe('1px');
		expect(p('padding-left')).toBe('1px');
		expect(p('top')).toBe('-1px');
	});
});

describe('angles and times', () => {
	it.each([
		['rotate', '0.05turn', '18deg'],
		['rotate', '200grad', '180deg'],
		['transition-duration', '500ms, 2s', '0.5s, 2s'],
		['animation-delay', '-250ms', '-0.25s'],
	])('computes %s: %s to %s', (property, value, want) => {
		expect(computes(`${property}: ${value}`)(property)).toBe(want);
	});
});

describe('fonts', () => {
	it.each([
		['x-large', '16px', '24px'],
		['larger', '10px', '12px'],
		['smaller', '12px', '10px'],
		['50%', '30px', '15px'],
		['calc(1em + 1px)', '10px', '11px'],
	])('computes font-size: %s in %s text to %s', (value, parent, want) => {
		expect(computes(`font-size: ${value}`, `font-size: ${parent}`)('font-size')).toBe(want);
	});

	it.each([
		['bold', '400', '700'],
		['normal', '700', '400'],
		['bolder', '300', '400'],
		['bolder', '500', '700'],
		['bolder', '700', '900'],
		['lighter', '900', '700'],
		['lighter', '700', '400'],
		['lighter', '500', '100'],
	])('computes font-weight: %s in %s text to %s', (value, parent, want) => {
		expect(computes(`font-weight: ${value}`, `font-weight: ${parent}`)('font-weight')).toBe(want);
	});

	it('inherits the computed size, not the specified one', () => {
		expect(computes('width: 1em', 'font-size: 2em')('width')).toBe('32px');
	});

	it('keeps a line-height number, and computes lengths and percentages to px', () => {
		const lineHeight = (value: string) =>
			computes(`line-height: ${value}; font-size: 10px`)('line-height');
		expect(computes('font-size: 20px; width: 1lh')('width')).toBe('24px');
		expect(lineHeight('1.5')).toBe('1.5');
		expect(lineHeight('normal')).toBe('normal');
		expect(lineHeight('150%')).toBe('15px');
		expect(lineHeight('2em')).toBe('20px');
		// A number inherits as a number, a length as px.
		const p = 'font-size: 20px; width: 1lh';
		expect(computes(p, 'font-size: 10px; line-height: 2')('width')).toBe('40px');
		expect(computes(p, 'font-size: 10px; line-height: 2em')('width')).toBe('20px');
	});
});

describe('keywords that compute to something else', () => {
	// As browsers do, and the published Backgrounds 3; the draft zeroes the used and resolved widths instead.
	it('computes border widths, zero when the style is none or hidden', () => {
		const p = computes(
			'border-top: thick solid; border-left: thin dotted; border-right-width: 9px; border-bottom: 9px hidden',
		);
		expect(p('border-top-width')).toBe('5px');
		expect(p('border-left-width')).toBe('1px');
		expect(p('border-right-width')).toBe('0px');
		expect(p('border-bottom-width')).toBe('0px');
		expect(computes('border: medium solid')('border-bottom-width')).toBe('3px');
		// CSS UI 4: outline-style doesn't zero outline-width.
		expect(computes('outline-width: thin')('outline-width')).toBe('1px');
	});

	it('computes letter-spacing and word-spacing normal to 0', () => {
		const p = computes('letter-spacing: normal; word-spacing: normal');
		expect(p('letter-spacing')).toBe('0px');
		expect(p('word-spacing')).toBe('0px');
	});

	it.each([
		['flow', 'block'],
		['block flow', 'block'],
		['inline flow-root', 'inline-block'],
		['block flex', 'flex'],
		['inline flex', 'inline-flex'],
		['block grid', 'grid'],
		['none', 'none'],
		['contents', 'contents'],
	])('computes display: %s to %s', (value, want) => {
		expect(computes(`display: ${value}`)('display')).toBe(want);
	});
});

// Known gaps. Each test fails once the engine follows the spec, and then belongs with the passing ones.
describe('not computed yet', () => {
	it.fails('closes nested functions left open at the end of the sheet (CSS Syntax 3 §5.5.10)', () => {
		expect(small('p { width: calc(1px + min(2px, 3px').text('p', 'width')).toBe('3px');
	});

	it.fails('background-position keywords compute to percentages (CSS Backgrounds 3 §2.6)', () => {
		expect(computes('background-position: right')('background-position-x')).toBe('100%');
	});

	it.fails('white-space resets white-space-trim (CSS Text 4 §3)', () => {
		const p = computes('white-space-trim: discard-inner; white-space: normal');
		expect(p('white-space-trim')).toBe('none');
	});

	it.fails('overflow: visible beside a scrollable axis computes to auto (CSS Overflow 3 §3.1)', () => {
		expect(computes('overflow: hidden visible')('overflow-y')).toBe('auto');
	});

	it.fails('an absolutely positioned inline computes to block (CSS Display 3 §2.7)', () => {
		expect(computes('position: absolute; display: inline')('display')).toBe('block');
	});

	it.fails('a floated inline-flex computes to flex (CSS Display 3 §2.7)', () => {
		expect(computes('float: left; display: inline-flex')('display')).toBe('flex');
	});
});

describe('vertical-align', () => {
	const longhands = ['baseline-source', 'alignment-baseline', 'baseline-shift'];
	it.each([
		['top', 'auto', 'baseline', 'top'],
		['bottom', 'auto', 'baseline', 'bottom'],
		['middle', 'auto', 'middle', '0px'],
		['baseline', 'auto', 'baseline', '0px'],
		['sub', 'auto', 'baseline', 'sub'],
		['super', 'auto', 'baseline', 'super'],
		['text-top', 'auto', 'text-top', '0px'],
		['2px', 'auto', 'baseline', '2px'],
		['-1em', 'auto', 'baseline', '-20px'],
		['50%', 'auto', 'baseline', '50%'],
		['first', 'first', 'baseline', '0px'],
	])('expands %s', (value, ...want) => {
		const read = computes(`font-size: 20px; vertical-align: ${value}`);
		expect(longhands.map(read)).toEqual(want);
	});

	it('is not inherited', () => {
		const read = computes('', 'vertical-align: middle 2px');
		expect(longhands.map(read)).toEqual(['auto', 'baseline', '0px']);
	});
});

describe('hyphens and fragmentation', () => {
	it('inherits hyphens, orphans and widows, but not the break properties', () => {
		const read = computes('', 'hyphens: none; orphans: 5; widows: 6; break-inside: avoid');
		expect(['hyphens', 'orphans', 'widows', 'break-inside'].map(read)).toEqual([
			'none',
			'5',
			'6',
			'auto',
		]);
	});
});

describe('invalid values of restored properties', () => {
	it.each([
		['vertical-align', 'top bottom', 'baseline-shift', 'top'],
		['vertical-align', '2', 'baseline-shift', 'top'],
		['vertical-align', 'nonsense', 'baseline-shift', 'top'],
		['alignment-baseline', 'top', 'alignment-baseline', 'middle'],
		['baseline-shift', 'middle', 'baseline-shift', 'top'],
		['baseline-source', 'both', 'baseline-source', 'last'],
		['hyphens', 'all', 'hyphens', 'auto'],
		['break-before', 'never', 'break-before', 'page'],
		['break-after', 'none', 'break-after', 'page'],
		['break-inside', 'page', 'break-inside', 'avoid'],
		['orphans', '0', 'orphans', '3'],
		['orphans', '1.5', 'orphans', '3'],
		['widows', '-1', 'widows', '3'],
	])('drops %s: %s', (property, value, longhand, before) => {
		const read = computes(`${longhand}: ${before}; ${property}: ${value}`);
		expect(read(longhand)).toBe(before);
	});
});
