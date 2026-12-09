// CSS Logical 1 §2: the flow-relative values of float, clear, resize, caption-side and text-align compute as the
// specified keyword (the writing mode of the containing block maps them at used-value time). CSS Text 4 §7.1:
// text-align-all's match-parent computes to the parent's computed value, with start and end read against the parent's
// direction as left or right, and to start on the root; text-align-last keeps it as specified.
import { describe, expect, it } from 'vitest';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';
import { createHTMLDocument, type Element, Window } from './wpt-run/dom.ts';

function page() {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	const sheet = doc.createElement('style');
	doc.head!.appendChild(sheet);
	const outer = doc.body!.appendChild(doc.createElement('div'));
	const parent = outer.appendChild(doc.createElement('div'));
	const target = parent.appendChild(doc.createElement('div'));
	outer.id = 'outer';
	parent.id = 'parent';
	target.id = 'target';
	const get = (el: Element, name: string) => win.getComputedStyle(el).getPropertyValue(name);
	return { doc, sheet, outer, parent, target, get };
}

describe('flow-relative values of other properties', () => {
	const cases: [string, string][] = [
		['float', 'inline-start'],
		['float', 'inline-end'],
		['clear', 'inline-start'],
		['clear', 'inline-end'],
		['resize', 'block'],
		['resize', 'inline'],
		['caption-side', 'inline-start'],
		['caption-side', 'inline-end'],
		['text-align', 'start'],
		['text-align', 'end'],
	];
	for (const [name, value] of cases) {
		it(`${name}: ${value} computes as specified in every writing mode`, () => {
			for (const wm of ['horizontal-tb', 'vertical-rl', 'sideways-lr']) {
				for (const dir of ['ltr', 'rtl']) {
					const p = page();
					p.sheet.textContent = `#target { ${name}: ${value}; writing-mode: ${wm}; direction: ${dir}; }`;
					expect(p.get(p.target, name)).toBe(value);
				}
			}
		});
	}

	it('blockifies display for a flow-relative float', () => {
		const p = page();
		p.sheet.textContent = '#target { display: inline; float: inline-start; }';
		expect(p.get(p.target, 'display')).toBe('block');
		expect(p.get(p.target, 'float')).toBe('inline-start');
	});

	it('rejects the block-flow caption-side values', () => {
		for (const value of ['block-start', 'block-end']) {
			const d = new CSSStyleDeclaration();
			d.setProperty('caption-side', value);
			expect(d.getPropertyValue('caption-side')).toBe('');
		}
	});
});

describe('text-align: match-parent', () => {
	const run = (css: string, name = 'text-align-all') => {
		const p = page();
		p.sheet.textContent = css;
		return p.get(p.target, name);
	};

	it('reads start and end against the parent direction', () => {
		const m = '#target { text-align: match-parent; }';
		expect(run(`#parent { text-align: start; } ${m}`)).toBe('left');
		expect(run(`#parent { text-align: end; } ${m}`)).toBe('right');
		expect(run(`#parent { text-align: start; direction: rtl; } ${m}`)).toBe('right');
		expect(run(`#parent { text-align: end; direction: rtl; } ${m}`)).toBe('left');
	});

	it('ignores its own direction', () => {
		const m = '#target { text-align: match-parent; direction: rtl; }';
		expect(run(`#parent { text-align: start; } ${m}`)).toBe('left');
	});

	it('copies other parent values', () => {
		const m = '#target { text-align: match-parent; }';
		expect(run(`#parent { text-align: center; } ${m}`)).toBe('center');
		expect(run(`#parent { text-align: justify; } ${m}`)).toBe('justify');
		expect(run(`#parent { text-align: right; } ${m}`)).toBe('right');
	});

	it('reads the value the parent inherits', () => {
		const m = '#target { text-align: match-parent; }';
		expect(run(`#outer { text-align: end; } ${m}`)).toBe('right');
		expect(run(`#outer { text-align: end; } #parent { direction: rtl; } ${m}`)).toBe('left');
	});

	it('takes the initial value of start when no ancestor sets it', () => {
		const m = '#target { text-align: match-parent; }';
		expect(run(m)).toBe('left');
		expect(run(`#parent { direction: rtl; } ${m}`)).toBe('right');
	});

	it('computes to start on the root', () => {
		const p = page();
		p.sheet.textContent = ':root { text-align: match-parent; direction: rtl; }';
		expect(p.get(p.doc.documentElement!, 'text-align-all')).toBe('start');
	});

	it('is inherited as the computed value', () => {
		const p = page();
		p.sheet.textContent = '#parent { text-align: end; } #outer { text-align: match-parent; }';
		expect(p.get(p.outer, 'text-align-all')).toBe('left');
		expect(p.get(p.target, 'text-align-all')).toBe('end');
		p.sheet.textContent =
			'#outer { text-align: end; direction: rtl; } #parent { text-align: match-parent; direction: ltr; }';
		expect(p.get(p.target, 'text-align-all')).toBe('left');
		expect(p.get(p.target, 'text-align-last')).toBe('match-parent');
	});

	// text-align-last's computed value is the keyword as specified (CSS Text 4), so match-parent stays.
	it('leaves text-align-last as specified', () => {
		const m = '#target { text-align-last: match-parent; }';
		expect(run(`#parent { text-align-last: end; } ${m}`, 'text-align-last')).toBe('match-parent');
		expect(run(m, 'text-align-last')).toBe('match-parent');
	});

	it('sets both longhands from the shorthand', () => {
		const css =
			'#parent { text-align: end; text-align-last: start; } #target { text-align: match-parent; }';
		expect(run(css, 'text-align-all')).toBe('right');
		expect(run(css, 'text-align-last')).toBe('match-parent');
	});

	it('follows its parent and its ancestors when they change', () => {
		const p = page();
		p.sheet.textContent = '#target { text-align: match-parent; }';
		expect(p.get(p.target, 'text-align-all')).toBe('left');
		p.outer.setAttribute('style', 'text-align: end');
		expect(p.get(p.target, 'text-align-all')).toBe('right');
		p.parent.setAttribute('style', 'direction: rtl');
		expect(p.get(p.target, 'text-align-all')).toBe('left');
		p.outer.setAttribute('style', 'text-align: center');
		expect(p.get(p.target, 'text-align-all')).toBe('center');
	});
});
