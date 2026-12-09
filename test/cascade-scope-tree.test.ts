// @scope in shadow trees and on pseudo-elements (CSS Cascade 6 §2.5): a scoped rule matches in its sheet's tree, the
// shadow host is the featureless root of an implicit scope there, and a constructed stylesheet's implicit scope in the
// document is rooted at the document, which no element matches as :scope.
import { describe, expect, it } from 'vitest';
import { CSSStyleSheet } from '../src/cssom/rules.ts';
import { createHTMLDocument, type Element, Window } from './wpt-run/dom.ts';

function page() {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	doc.body!.innerHTML = `<div id="outer" class="b"><div id="inner" class="a"></div><div class="limit"><div id="limited" class="a"></div></div></div>`;
	const q = (s: string) => doc.querySelector(s)!;
	const z = (el: Element, pe?: string) => win.getComputedStyle(el, pe).getPropertyValue('z-index');
	const adopt = (css: string, target: { adoptedStyleSheets: unknown[] } = doc) => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		target.adoptedStyleSheets = [sheet];
		return sheet;
	};
	const host = () => {
		const h = doc.createElement('div');
		h.id = 'host';
		doc.body!.append(h);
		const root = h.attachShadow({ mode: 'open' });
		root.innerHTML = `<div class="a" id="s1"><p class="a" id="s2"></p></div><div class="limit"><i class="a" id="s3"></i></div>`;
		return { h, root };
	};
	return { doc, win, q, z, adopt, host };
}

describe('@scope in a constructed stylesheet adopted by the document', () => {
	it(':scope matches no element', () => {
		const p = page();
		p.adopt('@scope { :scope { z-index: 1; } }');
		expect(p.z(p.doc.documentElement!)).toBe('auto');
		expect(p.z(p.doc.body!)).toBe('auto');
	});

	it('scoped declarations match no element', () => {
		const p = page();
		p.adopt('@scope { z-index: 1; }');
		expect(p.z(p.doc.documentElement!)).toBe('auto');
		expect(p.z(p.doc.body!)).toBe('auto');
	});

	it('matches the root element and its descendants', () => {
		const p = page();
		p.adopt('@scope { html { z-index: 1; } .a { z-index: 2; } }');
		expect(p.z(p.doc.documentElement!)).toBe('1');
		expect(p.z(p.q('#inner'))).toBe('2');
	});

	it('a child combinator reaches only the root element', () => {
		const p = page();
		p.adopt('@scope { > html { z-index: 1; } > body { z-index: 1; } }');
		expect(p.z(p.doc.documentElement!)).toBe('1');
		expect(p.z(p.doc.body!)).toBe('auto');
	});

	it('explicit :scope and & with a descendant combinator', () => {
		const p = page();
		p.adopt('@scope { :scope .a { z-index: 1; } & .b { z-index: 2; } }');
		expect(p.z(p.q('#inner'))).toBe('1');
		expect(p.z(p.q('#outer'))).toBe('2');
	});

	it('does not match in shadow trees', () => {
		const p = page();
		const { root } = p.host();
		p.adopt('@scope { .a { z-index: 1; } }');
		expect(p.z(p.q('#inner'))).toBe('1');
		expect(p.z(root.querySelector('.a')!)).toBe('auto');
	});
});

describe('@scope in a shadow tree', () => {
	it("matches the shadow tree's elements, and none outside it", () => {
		const p = page();
		const { root } = p.host();
		p.adopt('@scope { .a { z-index: 1; } }', root);
		expect(p.z(root.querySelector('#s1')!)).toBe('1');
		expect(p.z(root.querySelector('#s2')!)).toBe('1');
		expect(p.z(p.q('#inner'))).toBe('auto');
	});

	it('roots an implicit scope at the host, which :scope matches', () => {
		const p = page();
		const { h, root } = p.host();
		p.adopt('@scope { :scope { z-index: 1; } > .a { z-index: 2; } }', root);
		expect(p.z(h)).toBe('1');
		expect(p.z(root.querySelector('#s1')!)).toBe('2');
		expect(p.z(root.querySelector('#s2')!)).toBe('auto');
	});

	it('also when the same sheet is adopted by the document', () => {
		const p = page();
		const { root } = p.host();
		const sheet = p.adopt('@scope { .a { z-index: 1; } }');
		root.adoptedStyleSheets = [sheet];
		expect(p.z(p.q('#inner'))).toBe('1');
		expect(p.z(root.querySelector('#s1')!)).toBe('1');
	});

	it('takes scoping roots and limits from the shadow tree', () => {
		const p = page();
		const { root } = p.host();
		p.adopt('@scope (#s1) { .a { z-index: 1; } }', root);
		expect(p.z(root.querySelector('#s1')!)).toBe('auto');
		expect(p.z(root.querySelector('#s2')!)).toBe('1');
		expect(p.z(root.querySelector('#s3')!)).toBe('auto');
		p.adopt('@scope (:host) to (.limit) { * { z-index: 1; } }', root);
		expect(p.z(root.querySelector('#s2')!)).toBe('1');
		expect(p.z(root.querySelector('#s3')!)).toBe('auto');
	});

	it('weighs scope proximity within the tree', () => {
		const p = page();
		const { root } = p.host();
		p.adopt('@scope (:host) { .a { z-index: 1; } } @scope (#s1) { .a { z-index: 2; } }', root);
		expect(p.z(root.querySelector('#s2')!)).toBe('2');
		expect(p.z(root.querySelector('#s1')!)).toBe('1');
	});

	it('styles the host through :host in the scope prelude', () => {
		const p = page();
		const { h, root } = p.host();
		p.adopt('@scope (:host) { :scope { z-index: 3; } }', root);
		expect(p.z(h)).toBe('3');
	});
});

describe('@scope on pseudo-elements', () => {
	it('styles a pseudo-element of an element in scope', () => {
		const p = page();
		p.adopt('@scope (#outer) { .a::before { z-index: 1; } :scope::after { z-index: 2; } }');
		expect(p.z(p.q('#inner'), '::before')).toBe('1');
		expect(p.z(p.q('#outer'), '::after')).toBe('2');
		expect(p.z(p.q('#outer'), '::before')).toBe('auto');
		expect(p.z(p.q('#inner'), '::after')).toBe('auto');
	});

	it('leaves out elements past the scoping limit', () => {
		const p = page();
		p.adopt('@scope (#outer) to (.limit) { .a::before { z-index: 1; } }');
		expect(p.z(p.q('#inner'), '::before')).toBe('1');
		expect(p.z(p.q('#limited'), '::before')).toBe('auto');
	});

	it('orders by scope proximity', () => {
		const p = page();
		p.adopt(
			'@scope (#outer) { .a::before { z-index: 1; } } @scope (.limit) { .a::before { z-index: 2; } }',
		);
		expect(p.z(p.q('#limited'), '::before')).toBe('2');
	});

	it('works in a shadow tree', () => {
		const p = page();
		const { root } = p.host();
		p.adopt('@scope { .a::before { z-index: 1; } }', root);
		expect(p.z(root.querySelector('#s1')!, '::before')).toBe('1');
		expect(p.z(p.q('#inner'), '::before')).toBe('auto');
	});
});

describe('implicit @scope in a style element', () => {
	it("is rooted at the style element's parent", () => {
		const p = page();
		const style = p.doc.createElement('style');
		style.textContent = '@scope { :scope { z-index: 1; } .a { z-index: 2; } }';
		p.q('.limit').append(style);
		expect(p.z(p.q('.limit'))).toBe('1');
		expect(p.z(p.q('#limited'))).toBe('2');
		expect(p.z(p.q('#inner'))).toBe('auto');
	});
});
