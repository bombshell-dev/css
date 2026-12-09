// Hand cases for the CSSOM's at-rule interfaces (src/cssom/rules-at.ts), their descriptor grammars
// (src/cssom/descriptors.ts), and namespaced selectors in style rules.
import { describe, expect, it } from 'vitest';
import {
	CSSFontFaceDescriptors,
	CSSFontFaceRule,
	CSSPropertyRule,
	CSSStartingStyleRule,
} from '../src/cssom/rules-at.ts';
import type {
	CSSCounterStyleRule,
	CSSFontFeatureValuesRule,
	CSSKeyframeRule,
	CSSKeyframesRule,
	CSSMarginRule,
	CSSPageRule,
	CSSPositionTryRule,
	CSSViewTransitionRule,
} from '../src/cssom/rules-at.ts';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';
import { createSheet, CSSStyleSheet } from '../src/cssom/rules.ts';
import type { CSSImportRule, CSSStyleRule } from '../src/cssom/rules.ts';
import { createHTMLDocument, MutationObserver } from './wpt-run/dom.ts';

function sheet(text: string): CSSStyleSheet {
	const s = new CSSStyleSheet();
	s.replaceSync(text);
	return s;
}

function first<T>(text: string): T {
	return sheet(text).cssRules[0] as T;
}

describe('@font-face', () => {
	it('parses and serializes its descriptors', () => {
		const r = first<CSSFontFaceRule>(
			'@font-face { font-family: "A B"; src: url(x.woff) format("woff"), local(Foo  Bar), bogus; unicode-range: u+0-7F, U+4??; font-weight: 100 900; font-style: oblique 10deg 10deg; color: red }',
		);
		expect(r).toBeInstanceOf(CSSFontFaceRule);
		expect(r.type).toBe(5);
		expect(r.style).toBeInstanceOf(CSSFontFaceDescriptors);
		expect(r.style).toBeInstanceOf(CSSStyleDeclaration);
		expect('fontFamily' in r.style).toBe(true);
		expect('color' in r.style).toBe(false);
		expect(r.cssText).toBe(
			'@font-face { font-family: "A B"; src: url("x.woff") format("woff"), local("Foo Bar"); unicode-range: U+0-7F, U+400-4FF; font-weight: 100 900; font-style: oblique 10deg; }',
		);
	});

	it('sets descriptors through its style, rejecting invalid values', () => {
		const r = first<CSSFontFaceRule>('@font-face {}');
		r.style.setProperty('font-display', 'swap');
		r.style.setProperty('font-display', 'bogus');
		expect(r.style.getPropertyValue('font-display')).toBe('swap');
		expect(r.style.length).toBe(1);
		expect(r.cssText).toBe('@font-face { font-display: swap; }');
	});

	it('is not allowed in a style rule', () => {
		const s = sheet('a {}');
		expect(() => (s.cssRules[0] as CSSStyleRule).insertRule('@font-face {}')).toThrow();
	});
});

describe('@font-feature-values', () => {
	it('keeps each block in a map', () => {
		const r = first<CSSFontFeatureValuesRule>(
			'@font-feature-values bongo { @styleset { a: 1 2 3; b: 4 } @swash { c: 1 2; d: 3 } }',
		);
		expect(r.type).toBe(14);
		expect(r.fontFamily).toBe('bongo');
		expect(r.styleset.get('a')).toEqual([1, 2, 3]);
		expect(r.swash.has('c')).toBe(false);
		r.styleset.set('a', 43);
		expect(r.styleset.get('a')).toEqual([43]);
		expect(r.cssText).toBe(
			'@font-feature-values bongo { @swash { d: 3; } @styleset { a: 43; b: 4; } }',
		);
	});

	it('rejects generic family names', () => {
		expect(sheet('@font-feature-values bongo, serif { }').cssRules.length).toBe(0);
	});
});

describe('@counter-style', () => {
	it('serializes descriptors in a fixed order', () => {
		const r = first<CSSCounterStyleRule>(
			'@counter-style foo { pad: "X" 10; system: fixed; symbols: "X" Y; range: infinite 0, 5 10 }',
		);
		expect(r.type).toBe(11);
		expect(r.cssText).toBe(
			'@counter-style foo { system: fixed; symbols: "X" Y; range: infinite 0, 5 10; pad: 10 "X"; }',
		);
		r.speakAs = 'bullets numbers';
		expect(r.speakAs).toBe('');
		r.speakAs = 'bullets';
		expect(r.speakAs).toBe('bullets');
	});

	it('rejects names a rule may not define', () => {
		expect(sheet('@counter-style decimal { system: cyclic }').cssRules.length).toBe(0);
		expect(sheet('@counter-style none { system: cyclic }').cssRules.length).toBe(0);
	});
});

describe('@property', () => {
	it('drops descriptors that are invalid, and writes syntax and inherits', () => {
		const s = sheet(
			'@property --x { syntax: "<length>"; inherits: false; initial-value: 0px } @property --y { syntax: "<color>"; initial-value: 1em }',
		);
		const [x, y] = Array.from(s.cssRules) as CSSPropertyRule[];
		expect(x).toBeInstanceOf(CSSPropertyRule);
		expect(x!.cssText).toBe(
			'@property --x { syntax: "<length>"; inherits: false; initial-value: 0px; }',
		);
		expect(y!.initialValue).toBe(null);
		expect(y!.cssText).toBe('@property --y { syntax: "<color>"; inherits: true; }');
	});
});

describe('@page', () => {
	it('keeps its selectors, descriptors and margin rules', () => {
		const r = first<CSSPageRule>(
			'@page :first, named:LEFT { margin: 1px; size: a4 portrait; transform: none; @top-left { content: "x" } }',
		);
		expect(r.type).toBe(6);
		expect(r.selectorText).toBe(':first, named:left');
		expect(r.style.getPropertyValue('size')).toBe('a4');
		expect((r.cssRules[0] as CSSMarginRule).name).toBe('top-left');
		expect(r.cssText).toBe(
			'@page :first, named:left { margin: 1px; size: a4; @top-left { content: "x"; } }',
		);
	});

	it('rejects invalid selectors and margin rules elsewhere', () => {
		const r = first<CSSPageRule>('@page {}');
		r.selectorText = 'named :first';
		expect(r.selectorText).toBe('');
		expect(() => sheet('').insertRule('@top-left {}')).toThrow();
		r.insertRule('@bottom-center {}');
		expect(r.cssText).toBe('@page { @bottom-center { } }');
	});
});

describe('@keyframes', () => {
	it('appends, finds and deletes keyframes', () => {
		const r = first<CSSKeyframesRule>(
			'@keyframes foo { from { top: 0px; color: red !important; animation-name: x } to { top: 1px } }',
		);
		expect(r.type).toBe(7);
		expect(r.length).toBe(2);
		expect((r[0] as CSSKeyframeRule).cssText).toBe('0% { top: 0px; }');
		r.appendRule('50% { top: 2px }');
		r.appendRule('60% { top: 3px } garbage');
		expect(r.length).toBe(3);
		expect(r.findRule('50%')?.cssText).toBe('50% { top: 2px; }');
		r.deleteRule('to');
		expect(r.cssText).toBe('@keyframes foo {\n  0% { top: 0px; }\n  50% { top: 2px; }\n}');
		const k = r.findRule('0%')!;
		expect(() => {
			k.keyText = 'bogus';
		}).toThrow();
		r.name = 'none';
		expect(r.cssText.startsWith('@keyframes "none" {')).toBe(true);
	});

	it('rejects an empty string name', () => {
		expect(sheet('@keyframes "" { }').cssRules.length).toBe(0);
	});
});

describe('other at-rules', () => {
	it('@starting-style groups rules, nested in style rules too', () => {
		const s = sheet('@starting-style { a { color: red } } b { @starting-style { color: blue } }');
		expect(s.cssRules[0]).toBeInstanceOf(CSSStartingStyleRule);
		expect(s.cssRules[0]!.cssText).toBe('@starting-style {\n  a { color: red; }\n}');
		const b = s.cssRules[1] as CSSStyleRule;
		expect(b.cssRules[0]).toBeInstanceOf(CSSStartingStyleRule);
	});

	it('@view-transition keeps navigation and types', () => {
		const r = first<CSSViewTransitionRule>('@view-transition { navigation: auto; types: a b }');
		expect(r.navigation).toBe('auto');
		expect(r.types).toEqual(['a', 'b']);
		expect(sheet('@view-transition foo {}').cssRules.length).toBe(0);
	});

	it('@position-try keeps the properties it allows', () => {
		const r = first<CSSPositionTryRule>(
			'@position-try --\\{ { top: anchor(top); color: red; margin: 1px }',
		);
		expect(r.name).toBe('--\\{');
		expect(r.style.length).toBe(5);
		expect(r.cssText).toBe('@position-try --\\{ { top: anchor(top); margin: 1px; }');
	});
});

describe('@import and @namespace', () => {
	it('falls back to the media query list for an invalid layer()', () => {
		// A sheet that isn't constructed keeps @import rules.
		const r = sheetFromText('@import "x.css" layer() screen, print;').cssRules[0] as CSSImportRule;
		expect(r.layerName).toBe(null);
		expect(r.cssText).toBe('@import url("x.css") not all, print;');
		expect(r.styleSheet?.ownerRule).toBe(r);
		expect(r.styleSheet?.media).toBe(r.media);
	});

	it('serializes selectors with the sheet’s namespaces', () => {
		const s = sheet(
			'@namespace url(d); @namespace nsd url(d); @namespace ns url(n); *|e, nsd|e, ns|e, |e, .c {}',
		);
		expect((s.cssRules[3] as CSSStyleRule).selectorText).toBe('*|e, e, ns|e, |e, .c');
		const t = sheet('@namespace ns url(n); *|e, *|*, ns|* {}');
		expect((t.cssRules[1] as CSSStyleRule).selectorText).toBe('e, *, ns|*');
		const bad = sheet('@namespace ns url(n); x|e {}');
		expect(bad.cssRules.length).toBe(1);
	});

	it('only deletes a @namespace rule when the sheet has nothing else', () => {
		const s = sheet('@namespace url(d); a {}');
		expect(() => s.deleteRule(0)).toThrow(/namespace/);
	});
});

function sheetFromText(text: string): CSSStyleSheet {
	return createSheet(text, { node: null, changed: () => {} });
}

describe('test DOM', () => {
	it('queues attribute mutation records, and none for a style change that changes nothing', async () => {
		const doc = createHTMLDocument();
		const div = doc.createElement('div');
		doc.body!.appendChild(div);
		div.style.setProperty('top', '0px');
		const seen: string[] = [];
		const m = new MutationObserver((records) => {
			for (const r of records) seen.push(`${r.attributeName}:${r.oldValue}`);
		});
		m.observe(div, { attributes: true, attributeOldValue: true });
		div.style.setProperty('width', '-100px');
		div.style.removeProperty('height');
		div.style.setProperty('top', '1px');
		await Promise.resolve();
		expect(seen).toEqual(['style:top: 0px;']);
		m.disconnect();
	});

	it('decodes data: URL imports', () => {
		const r = sheetFromText('@import "data:text/css,a%7Bcolor:red%7D";')
			.cssRules[0] as CSSImportRule;
		expect(r.styleSheet?.cssRules[0]?.cssText).toBe('a { color: red; }');
	});
});
