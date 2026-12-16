// ComputedStyle.usedLength: a computed <length-percentage> resolved to px against a percentage basis, as a layout
// host does once it knows the containing block.
import { describe, expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';
import { full } from './full.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** The computed style of a div styled by `css`, in a 80x24 viewport. */
function styleOf(css: string, Document = StyleDocument) {
	const d = new Document({ environment: { width: 80, height: 24 } });
	d.addStyleSheet(`div { display: block; font-size: 20px; ${css} }`);
	const html = d.tree.createElement('html', HTML, []);
	d.tree.insert(0, html, null);
	const div = d.tree.createElement('div', HTML, []);
	d.tree.insert(html, div, null);
	return d.computedStyle(div);
}

/** The used value of a declaration such as `width: 50%`. */
const used = (decl: string, basis?: number) => styleOf(decl).usedLength(decl.split(':')[0]!, basis);

describe('usedLength', () => {
	it('resolves a calc() mixing a percentage and px', () => {
		expect(used('height: calc(100% - 1px)', 200)).toBe(199);
		expect(used('width: calc(50% + 2em)', 100)).toBe(90);
	});

	it('resolves nested min(), max() and clamp()', () => {
		expect(used('width: min(50%, max(100px, 10% + 20px), clamp(10px, 30%, 80px))', 200)).toBe(60);
		expect(used('width: clamp(10px, 30%, 80px)', 1000)).toBe(80);
		expect(used('width: max(10%, 5px)', 20)).toBe(5);
	});

	it('resolves a percentage alone', () => {
		expect(used('width: 25%', 80)).toBe(20);
	});

	it('returns an absolute length as px without a basis', () => {
		expect(used('width: 2in')).toBe(192);
		expect(used('margin-top: 1em')).toBe(20);
		expect(used('width: 50vw')).toBe(40);
		expect(used('width: 0')).toBe(0);
	});

	it('is NaN when the value needs more than the basis', () => {
		expect(used('width: auto', 100)).toBeNaN();
		expect(used('width: 50%')).toBeNaN();
		expect(used('width: calc(100% - 1px)')).toBeNaN();
		expect(used('width: calc-size(fit-content, size + 1px)', 100)).toBeNaN();
		expect(used('rotate: 30deg', 100)).toBeNaN();
		expect(styleOf('width: 10px').usedLength('not-a-property', 100)).toBeNaN();
	});

	it('clamps to the property range', () => {
		expect(used('padding-left: calc(10px - 50%)', 100)).toBe(0);
		expect(used('margin-left: calc(10px - 50%)', 100)).toBe(-40);
	});

	it('resolves the CSS Values 5 functions computed values keep', () => {
		const used = (decl: string, basis: number) =>
			styleOf(decl, full.StyleDocument).usedLength('width', basis);
		expect(used('width: calc(progress(50px, 0px, 100%) * 100px)', 200)).toBe(25);
		expect(used('width: calc-mix(100% 25%, 20px)', 200)).toBe(65);
		expect(used('width: random(fixed 0.5, 0%, 100%)', 200)).toBe(100);
		expect(used('width: calc-size(50%, size - 10px)', 200)).toBe(90);
		expect(used('width: calc-size(any, 50%)', 200)).toBe(100);
	});

	it("reads a longhand's initial value", () => {
		const s = styleOf('color: red');
		expect(s.usedLength('padding-top', 100)).toBe(0);
		expect(s.usedLength('width', 100)).toBeNaN();
	});
});
