// Hand cases for the CSSOM adapter (src/cssom/) and the test DOM it runs WPT under (test/wpt-run/dom.ts). The WPT
// run (pnpm test:wpt) covers the same interfaces from the specs' own tests; these pin each one without the harness.
import { describe, expect, it } from 'vitest';
import { CSS } from '../src/cssom/css.ts';
import { CSSStyleDeclaration, CSSStyleProperties } from '../src/cssom/declaration.ts';
import {
	createSheet,
	CSSContainerRule,
	CSSMediaRule,
	CSSNestedDeclarations,
	CSSStyleSheet,
	setSheetHost,
	sheetText,
} from '../src/cssom/rules.ts';
import type {
	CSSImportRule,
	CSSLayerBlockRule,
	CSSLayerStatementRule,
	CSSStyleRule,
	CSSSupportsRule,
} from '../src/cssom/rules.ts';
import { createHTMLDocument, loadSheet, Window } from './wpt-run/dom.ts';

function sheet(text: string): CSSStyleSheet {
	const s = new CSSStyleSheet();
	s.replaceSync(text);
	return s;
}

function texts(s: { cssRules: ArrayLike<{ cssText: string }> }): string[] {
	return Array.from(s.cssRules, (r) => r.cssText);
}

describe('CSSStyleSheet', () => {
	it('serializes rules from the engine records', () => {
		const s = sheet(
			'a > .b:not(.c,#d) ~ [x="y" i]::before { COLOR: #ff0 } p{margin:1px 2px!important}',
		);
		expect(texts(s)).toEqual([
			'a > .b:not(.c, #d) ~ [x="y" i]::before { color: rgb(255, 255, 0); }',
			'p { margin: 1px 2px !important; }',
		]);
	});

	it('inserts and deletes rules', () => {
		const s = sheet('a {}');
		expect(s.insertRule('b { color: red }', 1)).toBe(1);
		expect(s.insertRule('@media print { c {} }')).toBe(0);
		expect(texts(s)).toEqual(['@media print {\n  c { }\n}', 'a { }', 'b { color: red; }']);
		s.deleteRule(0);
		expect(s.cssRules.length).toBe(2);
		expect(() => s.insertRule('a {} b {}')).toThrow(
			expect.objectContaining({ name: 'SyntaxError' }),
		);
		expect(() => s.insertRule('a {}', 9)).toThrow(
			expect.objectContaining({ name: 'IndexSizeError' }),
		);
	});

	it('keeps @import before other rules', () => {
		const s = sheet('a {}');
		expect(() => s.insertRule('@import url(x.css);', 1)).toThrow();
	});

	it('drops invalid rules and keeps the rest', () => {
		expect(texts(sheet('a{} ::nope {} b{}'))).toEqual(['a { }', 'b { }']);
	});
});

describe('CSSStyleRule', () => {
	it('sets selectorText only to a valid selector', () => {
		const r = sheet('a { color: red }').cssRules[0] as CSSStyleRule;
		r.selectorText = 'b  >  c';
		expect(r.selectorText).toBe('b > c');
		r.selectorText = '::nope';
		expect(r.selectorText).toBe('b > c');
	});

	it('nests rules and declarations', () => {
		const r = sheet('.a { color: red; > .b { color: blue } top: 1px }').cssRules[0] as CSSStyleRule;
		expect(r.cssRules.length).toBe(2);
		expect((r.cssRules[0] as CSSStyleRule).selectorText).toBe('& > .b');
		expect(r.cssRules[1]).toBeInstanceOf(CSSNestedDeclarations);
		expect(r.cssText).toBe('.a {\n  color: red;\n  & > .b { color: blue; }\n  top: 1px;\n}');
	});
});

describe('grouping and condition rules', () => {
	it('serializes conditions', () => {
		const s = sheet(
			'@media (min-width:10em) AND (color), foo bar baz, SCREEN { a {} }' +
				'@supports (color: red) or (not (foo: bar)) { b {} }' +
				'@container card (width > 10px) { c {} }' +
				'@layer x { d {} } @layer y, z;',
		);
		const [media, supports, container, layer, statement] = Array.from(s.cssRules);
		expect(media).toBeInstanceOf(CSSMediaRule);
		expect((media as CSSMediaRule).conditionText).toBe(
			'(min-width: 10em) and (color), not all, screen',
		);
		expect((supports as CSSSupportsRule).conditionText).toBe('(color: red) or (not (foo: bar))');
		expect(container).toBeInstanceOf(CSSContainerRule);
		expect((container as CSSContainerRule).containerName).toBe('card');
		expect((layer as CSSLayerBlockRule).name).toBe('x');
		expect((statement as CSSLayerStatementRule).nameList).toEqual(['y', 'z']);
	});

	it('edits a media list', () => {
		const m = sheet('@media screen { a {} }').cssRules[0] as CSSMediaRule;
		m.media.appendMedium('print');
		expect(m.media.mediaText).toBe('screen, print');
		m.media.deleteMedium('screen');
		expect(m.conditionText).toBe('print');
	});
});

describe('EOF in a declaration', () => {
	const custom = (css: string) =>
		(sheet(css).cssRules[0] as CSSStyleRule).style.getPropertyValue('--foo');

	it('serializes an escape at EOF as U+FFFD and closes a string or url', () => {
		expect(custom('a { --foo: foo\\')).toBe('foo�');
		expect(custom('a { --foo: 1foo\\')).toBe('1foo�');
		expect(custom('a { --foo: url(foo\\')).toBe('url(foo�)');
		expect(custom('a { --foo: url(foo')).toBe('url(foo)');
		expect(custom('a { --foo: "foo\\')).toBe('"foo"');
		expect(custom('a { --foo: "foo')).toBe('"foo"');
		expect(custom('a { --foo: foo\\\\')).toBe('foo\\\\');
		expect(custom('a { --foo: "foo" ')).toBe('"foo"');
	});

	it('closes an unclosed url in a style attribute', () => {
		const d = new CSSStyleDeclaration();
		d.cssText = 'background-image:url(foo';
		expect(d.getPropertyValue('background-image')).toBe('url("foo")');
		d.cssText = 'background-image:url(';
		expect(d.getPropertyValue('background-image')).toBe('url("")');
		d.cssText = 'color: attr(';
		expect(d.cssText).toBe('');
	});

	it('drops a stray } and what follows it up to the next semicolon', () => {
		const d = new CSSStyleDeclaration();
		for (const [text, expected] of [
			['}color: red', ''],
			['} color: red; z-index: 1', 'z-index: 1;'],
			['z-index: 1; }color: red', 'z-index: 1;'],
			['z-index: 1; }', 'z-index: 1;'],
		] as const) {
			d.cssText = text;
			expect(d.cssText).toBe(expected);
		}
	});
});

describe('CSSStyleDeclaration', () => {
	it('sets, reads and removes properties', () => {
		const d = new CSSStyleDeclaration();
		d.setProperty('color', 'RED');
		d.setProperty('margin-top', '1px', 'important');
		d.setProperty('--x', ' a  b ');
		d.setProperty('width', 'nonsense');
		expect(d.length).toBe(3);
		expect(d.getPropertyValue('color')).toBe('red');
		expect(d.getPropertyPriority('margin-top')).toBe('important');
		expect(d.getPropertyValue('--x')).toBe('a  b');
		expect(d.cssText).toBe('color: red; margin-top: 1px !important; --x: a  b;');
		expect(d.removeProperty('color')).toBe('red');
		expect(d.item(0)).toBe('margin-top');
	});

	it('expands shorthands into longhands and serializes them back', () => {
		const d = new CSSStyleDeclaration();
		const cases: [string, string, string][] = [
			['margin', '1px 2px 1px 2px', '1px 2px'],
			['border', 'red 1px solid', '1px solid red'],
			[
				'background',
				'url(a) center / cover, red border-area',
				'url("a") center center / cover, border-area red',
			],
			['font', 'bold 12px/1.5 serif', 'bold 12px / 1.5 serif'],
			['flex', '1', '1 1 0%'],
			['list-style', 'none inside', 'inside none'],
			['grid-template', '[a] "x" [b] [c] "y" 1fr / auto', '[a] "x" [b c] "y" 1fr / auto'],
			['grid-area', 'a / 2', 'a / 2'],
			['animation', '1s -3s, a', '1s -3s, a'],
			['transition', 'opacity 1s, color 2s 3s ease-in', 'opacity 1s, color 2s ease-in 3s'],
			['white-space', 'preserve nowrap', 'pre'],
			['text-box', 'trim-both cap alphabetic', 'cap alphabetic'],
			['place-content', 'baseline', 'baseline start'],
			['column-rule', 'repeat(2, thin, red)', 'repeat(2, thin, red)'],
			['rule-inset', '1px / 2px', '1px 1px / 2px 2px'],
		];
		for (const [name, value, text] of cases) {
			d.cssText = '';
			d.setProperty(name, value);
			expect([name, d.getPropertyValue(name)]).toEqual([name, text]);
			expect(d.cssText).toBe(`${name}: ${text};`);
		}
		d.cssText = 'border: 1px solid; border-image-slice: 2';
		expect(d.getPropertyValue('border')).toBe('');
		expect(d.getPropertyValue('border-width')).toBe('1px');
		expect(d.getPropertyValue('border-image-source')).toBe('none');
		d.cssText = 'margin: var(--a)';
		expect(d.getPropertyValue('margin')).toBe('var(--a)');
		expect(d.getPropertyValue('margin-top')).toBe('');
		d.cssText = 'font: caption';
		expect(d.getPropertyValue('font')).toBe('caption');
		expect(d.removeProperty('font')).toBe('caption');
		expect(d.length).toBe(0);
	});

	it('leaves the property accessors to CSSStyleProperties', () => {
		const d = new CSSStyleProperties();
		expect(d).toBeInstanceOf(CSSStyleDeclaration);
		(d as unknown as Record<string, string>).backgroundColor = '#000';
		expect((d as unknown as Record<string, string>)['background-color']).toBe('rgb(0, 0, 0)');
		d.cssFloat = 'left';
		expect(d.getPropertyValue('float')).toBe('left');
		expect(Object.hasOwn(d, 'color')).toBe(false);
		const base = new CSSStyleDeclaration();
		expect('color' in base).toBe(false);
		expect('cssFloat' in base).toBe(false);
	});
});

describe('CSS', () => {
	it('answers supports() from the engine', () => {
		expect(CSS.supports('color', 'red')).toBe(true);
		expect(CSS.supports('color', 'nonsense')).toBe(false);
		expect(CSS.supports('(display: grid) and (not (foo: bar))')).toBe(true);
		expect(CSS.supports('display: grid')).toBe(true);
		expect(CSS.supports('selector(:has(a))')).toBe(true);
	});

	it('escapes identifiers', () => {
		expect(CSS.escape('1a b')).toBe('\\31 a\\ b');
	});
});

describe('test DOM', () => {
	it('feeds <style> into styleSheets and getComputedStyle', () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const style = doc.createElement('style');
		style.textContent = '.a { color: green; font-size: 2em } .a > p { margin-left: 1em }';
		doc.head!.appendChild(style);
		const div = doc.createElement('div');
		div.className = 'a';
		const p = doc.createElement('p');
		div.appendChild(p);
		doc.body!.appendChild(div);
		expect(doc.styleSheets.length).toBe(1);
		const cs = win.getComputedStyle(p);
		expect(cs.getPropertyValue('color')).toBe('rgb(0, 128, 0)');
		expect(cs.getPropertyValue('margin-left')).toBe('32px');
		p.style.setProperty('color', 'blue');
		expect(p.getAttribute('style')).toBe('color: blue;');
		expect(win.getComputedStyle(p).getPropertyValue('color')).toBe('rgb(0, 0, 255)');
		style.remove();
		expect(win.getComputedStyle(p).getPropertyValue('margin-left')).toBe('0px');
	});

	it('serializes resolved values: line-height in px, letter-spacing 0 as normal, math per CSS Values 4', () => {
		const doc = createHTMLDocument();
		const win = Window.init(Object.create(Window.prototype) as Window, doc);
		const style = doc.createElement('style');
		style.textContent =
			'p { font-size: 10px; line-height: 1.5; width: calc(10% - 1em); height: min(10%, 2em); font-weight: bolder }';
		doc.head!.appendChild(style);
		const p = doc.createElement('p');
		doc.body!.appendChild(p);
		const cs = win.getComputedStyle(p);
		expect(cs.getPropertyValue('line-height')).toBe('15px');
		expect(cs.getPropertyValue('letter-spacing')).toBe('normal');
		expect(cs.getPropertyValue('width')).toBe('calc(10% - 10px)');
		expect(cs.getPropertyValue('height')).toBe('min(10%, 20px)');
		expect(cs.getPropertyValue('font-weight')).toBe('700');
		expect(cs.getPropertyValue('border-top-width')).toBe('0px');
	});
});

describe('attribute namespaces', () => {
	it('serializes a namespaced attribute through its prefix', () => {
		const s = createSheet(
			'@namespace x url(http://www.w3.org/1999/xlink); @namespace url(http://www.w3.org/1999/xlink); [x|HREF="a" i], [*|b], [|c] {}',
			{ node: null, changed() {} },
		);
		expect((s.cssRules[2] as CSSStyleRule).selectorText).toBe('[x|HREF="a" i], [*|b], [c]');
	});
});

describe('@import', () => {
	it('parses layer, scope() and supports() in any order and serializes them as the grammar lists them', () => {
		const s = createSheet(
			[
				'@import "a.css" supports(font-tech(variations)) scope((.a) to (.b)) layer(x) screen;',
				'@import "b.css" scope;',
				'@import "c.css" scope(to (.b));',
				'@import "d.css" scope scope;', // the second is a media query
				'@import "e.css" scope(.a);', // not a <scope-start>: dropped
			].join('\n'),
			{ node: null, changed() {} },
		);
		expect(texts(s)).toEqual([
			'@import url("a.css") layer(x) scope((.a) to (.b)) supports(font-tech(variations)) screen;',
			'@import url("b.css") scope;',
			'@import url("c.css") scope(to (.b));',
			'@import url("d.css") scope scope;',
		]);
		const a = s.cssRules[0] as CSSImportRule;
		expect(a.layerName).toBe('x');
		expect(a.supportsText).toBe('font-tech(variations)');
		expect(a.media.mediaText).toBe('screen');
	});

	it('inlines imported sheets into the cascade text, stopping at cycles and false supports()', () => {
		const files: Record<string, string> = {
			'http://x/a.css': '@import "b.css" layer(l); a { color: red }',
			'http://x/b.css': '@import url(a.css); b { color: blue }',
		};
		setSheetHost({ base: () => 'http://x/', load: (h) => files[h] ?? null });
		try {
			const s = createSheet(
				'@layer z; @import "a.css" supports(display: block) screen; @import "c.css" supports(foo: bar); p { color: green }',
				{ node: null, changed() {} },
			);
			expect((s.cssRules[2] as CSSImportRule).styleSheet).toBe(null);
			expect(sheetText(s)).toBe(
				[
					'@layer z;',
					'@import url("a.css") supports(display: block) screen {',
					'@import url("b.css") layer(l) {',
					'@import url("a.css") {}',
					'b { color: blue; }',
					'}',
					'a { color: red; }',
					'}',
					'@import url("c.css") supports(foo: bar) {}',
					'p { color: green; }',
				].join('\n'),
			);
		} finally {
			setSheetHost({
				base: () => (globalThis as { location?: { href: string } }).location?.href ?? 'about:blank',
				load: loadSheet,
			});
		}
	});
});
