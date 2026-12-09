/* oxlint-disable bombshell-dev/max-params -- the group helpers follow WPT's test-box-properties.js. */
// CSS Logical Properties 1 and the writing mode properties of CSS Writing Modes 4: flow-relative and physical
// longhands share one computed value, mapped by the element's computed writing mode. The box tests port WPT's
// css-logical/resources/test-box-properties.js, whose module scripts the WPT runner can't load.
import { describe, expect, it } from 'vitest';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';
import { createHTMLDocument, Window } from './wpt-run/dom.ts';

type El = ReturnType<ReturnType<typeof createHTMLDocument>['createElement']>;

interface Page {
	win: Window;
	sheet: El;
	parent: El;
	target: El;
}

function page(): Page {
	const doc = createHTMLDocument();
	const win = Window.init(Object.create(Window.prototype) as Window, doc);
	const sheet = doc.createElement('style');
	doc.head!.appendChild(sheet);
	const parent = doc.body!.appendChild(doc.createElement('div'));
	const target = parent.appendChild(doc.createElement('div'));
	target.id = target.className = 'test';
	return { win, sheet, parent, target };
}

function computed(
	p: Page,
	css: string,
	properties: string[],
	el = p.target,
): Record<string, string> {
	p.sheet.textContent = css;
	const cs = p.win.getComputedStyle(el);
	return Object.fromEntries(properties.map((name) => [name, cs.getPropertyValue(name)]));
}

// WPT's test-shared.js: the eight writing modes, by what each flow-relative side maps to.
const WRITING_MODES = [
	{ styles: ['horizontal-tb ltr'], bs: 'top', be: 'bottom', is: 'left', ie: 'right', inline: 'h' },
	{ styles: ['horizontal-tb rtl'], bs: 'top', be: 'bottom', is: 'right', ie: 'left', inline: 'h' },
	{
		styles: ['vertical-rl rtl', 'sideways-rl rtl'],
		bs: 'right',
		be: 'left',
		is: 'bottom',
		ie: 'top',
		inline: 'v',
	},
	{
		styles: ['vertical-rl ltr', 'sideways-rl ltr'],
		bs: 'right',
		be: 'left',
		is: 'top',
		ie: 'bottom',
		inline: 'v',
	},
	{ styles: ['vertical-lr rtl'], bs: 'left', be: 'right', is: 'bottom', ie: 'top', inline: 'v' },
	{ styles: ['sideways-lr ltr'], bs: 'left', be: 'right', is: 'bottom', ie: 'top', inline: 'v' },
	{ styles: ['vertical-lr ltr'], bs: 'left', be: 'right', is: 'top', ie: 'bottom', inline: 'v' },
	{ styles: ['sideways-lr rtl'], bs: 'left', be: 'right', is: 'top', ie: 'bottom', inline: 'v' },
] as const;

type Mode = (typeof WRITING_MODES)[number];

interface Group {
	name: string;
	/** Flow-relative longhand to the physical one it maps to, per writing mode. */
	map(mode: Mode): Map<string, string>;
	values: string[];
	prerequisites: string;
}

const LENGTHS = ['1px', '2px', '3px', '4px', '5px'];
const COLORS = ['rgb(1, 1, 1)', 'rgb(2, 2, 2)', 'rgb(3, 3, 3)', 'rgb(4, 4, 4)', 'rgb(5, 5, 5)'];
const STYLES = ['solid', 'dashed', 'dotted', 'double', 'groove'];

function sides(pattern: string, values: string[], prerequisites = ''): Group {
	const name = (side: string) =>
		pattern === 'inset-*' && !side.includes('-') ? side : pattern.replace('*', side);
	return {
		name: pattern,
		values,
		prerequisites,
		map: (m) =>
			new Map([
				[name('block-start'), name(m.bs)],
				[name('block-end'), name(m.be)],
				[name('inline-start'), name(m.is)],
				[name('inline-end'), name(m.ie)],
			]),
	};
}

function corners(pattern: string, values: string[], prerequisites = ''): Group {
	return {
		name: pattern,
		values,
		prerequisites,
		map: (m) => {
			const out = new Map<string, string>();
			for (const b of ['start', 'end'] as const) {
				for (const i of ['start', 'end'] as const) {
					const bs = b === 'start' ? m.bs : m.be;
					const is = i === 'start' ? m.is : m.ie;
					const corner = bs === 'top' || bs === 'bottom' ? `${bs}-${is}` : `${is}-${bs}`;
					out.set(pattern.replace('*', `${b}-${i}`), pattern.replace('*', corner));
				}
			}
			return out;
		},
	};
}

function axes(
	physical: [string, string],
	logical: [string, string],
	values: string[],
	prerequisites = '',
): Group {
	return {
		name: logical.join('/'),
		values,
		prerequisites,
		map: (m) =>
			new Map([
				[logical[0], m.inline === 'h' ? physical[0] : physical[1]],
				[logical[1], m.inline === 'h' ? physical[1] : physical[0]],
			]),
	};
}

const SIDE_STYLE =
	'border-top-style: solid; border-right-style: solid; border-bottom-style: solid; border-left-style: solid;';

const GROUPS: Group[] = [
	sides('margin-*', LENGTHS),
	sides('padding-*', LENGTHS),
	sides('inset-*', LENGTHS),
	sides('border-*-width', LENGTHS, SIDE_STYLE),
	sides('border-*-style', STYLES),
	sides('border-*-color', COLORS),
	sides('scroll-margin-*', LENGTHS),
	sides('scroll-padding-*', LENGTHS),
	sides('overflow-clip-margin-*', LENGTHS),
	corners('border-*-radius', LENGTHS, 'border-style: solid;'),
	corners('corner-*-shape', ['round', 'scoop', 'bevel', 'notch', 'square']),
	axes(['width', 'height'], ['inline-size', 'block-size'], LENGTHS, 'display: block;'),
	axes(
		['min-width', 'min-height'],
		['min-inline-size', 'min-block-size'],
		LENGTHS,
		'display: block;',
	),
	axes(
		['max-width', 'max-height'],
		['max-inline-size', 'max-block-size'],
		LENGTHS,
		'display: block;',
	),
	axes(
		['overflow-x', 'overflow-y'],
		['overflow-inline', 'overflow-block'],
		['hidden', 'scroll', 'auto', 'clip'],
	),
	axes(
		['overscroll-behavior-x', 'overscroll-behavior-y'],
		['overscroll-behavior-inline', 'overscroll-behavior-block'],
		['contain', 'none', 'auto'],
	),
	axes(
		['contain-intrinsic-width', 'contain-intrinsic-height'],
		['contain-intrinsic-inline-size', 'contain-intrinsic-block-size'],
		LENGTHS,
	),
];

const modeDecl = (style: string) => {
	const [wm, dir] = style.split(' ');
	return `writing-mode: ${wm}; direction: ${dir};`;
};

describe('logical property groups', () => {
	for (const group of GROUPS) {
		describe(group.name, () => {
			for (const mode of WRITING_MODES) {
				for (const style of mode.styles) {
					const map = group.map(mode);
					const logicals = [...map.keys()];
					const physicals = [...new Set(map.values())];
					const associated = new Map([
						...map,
						...[...map].map(([l, p]) => [p, l] as [string, string]),
					]);
					const all = [...logicals, ...physicals];

					it(`shares computed values, ${style}`, () => {
						const p = page();
						const decl = logicals
							.map((l, i) => `${l}: ${group.values[i % group.values.length]};`)
							.join(' ');
						const got = computed(
							p,
							`.test { ${modeDecl(style)} } .test { ${group.prerequisites} ${decl} }`,
							all,
						);
						for (const [i, l] of logicals.entries()) {
							const v = group.values[i % group.values.length];
							expect(got[l], l).toBe(v);
							expect(got[map.get(l)!], map.get(l)).toBe(v);
						}
					});

					it(`honors order of appearance, ${style}`, () => {
						const p = page();
						for (const lastIsLogical of [true, false]) {
							const lasts = lastIsLogical ? logicals : physicals;
							const others = lastIsLogical ? physicals : logicals;
							const last = group.values[others.length % group.values.length]!;
							for (const lastProp of lasts) {
								let decl = modeDecl(style) + group.prerequisites;
								for (const [i, prop] of others.entries()) decl += `${prop}: ${group.values[i]}; `;
								decl += `${lastProp}: ${last};`;
								const got = computed(p, `.test { ${decl} }`, all);
								for (const [i, prop] of others.entries()) {
									const v = associated.get(prop) === lastProp ? last : group.values[i];
									expect(got[prop], `${lastProp} last: ${prop}`).toBe(v);
									expect(
										got[associated.get(prop)!],
										`${lastProp} last: ${associated.get(prop)}`,
									).toBe(v);
								}
							}
						}
					});

					it(`honors specificity, ${style}`, () => {
						const p = page();
						for (const highIsLogical of [true, false]) {
							const high = highIsLogical ? logicals : physicals;
							const others = highIsLogical ? physicals : logicals;
							const top = group.values[others.length % group.values.length]!;
							let low = modeDecl(style) + group.prerequisites;
							for (const [i, prop] of others.entries()) low += `${prop}: ${group.values[i]}; `;
							for (const highProp of high) {
								const got = computed(p, `#test { ${highProp}: ${top}; } .test { ${low} }`, all);
								for (const [i, prop] of others.entries()) {
									const v = associated.get(prop) === highProp ? top : group.values[i];
									expect(got[prop], `${highProp} high: ${prop}`).toBe(v);
								}
							}
						}
					});
				}
			}
		});
	}
});

describe('logical shorthands', () => {
	it('set both logical and physical longhands', () => {
		const p = page();
		const got = computed(
			p,
			'.test { writing-mode: vertical-rl; direction: rtl; margin-block: 1px 2px; padding-inline: 3px 4px; inset-block: 5px; border-block: 2px solid rgb(1, 2, 3); }',
			[
				'margin-right',
				'margin-left',
				'padding-bottom',
				'padding-top',
				'right',
				'left',
				'border-right-width',
				'border-left-style',
				'border-right-color',
				'margin-block',
				'padding-inline',
				'inset-block',
				'border-block',
				'border-block-start',
			],
		);
		expect(got).toEqual({
			'margin-right': '1px',
			'margin-left': '2px',
			'padding-bottom': '3px',
			'padding-top': '4px',
			right: '5px',
			left: '5px',
			'border-right-width': '2px',
			'border-left-style': 'solid',
			'border-right-color': 'rgb(1, 2, 3)',
			'margin-block': '1px 2px',
			'padding-inline': '3px 4px',
			'inset-block': '5px',
			'border-block': '2px solid rgb(1, 2, 3)',
			'border-block-start': '2px solid rgb(1, 2, 3)',
		});
	});

	it('reach logical longhands from physical shorthands', () => {
		const p = page();
		const got = computed(p, '.test { border-style: solid; margin: 1px 2px 3px 4px; }', [
			'border-block-end-style',
			'border-inline-start-style',
			'margin-block-start',
			'margin-inline-start',
			'margin-block-end',
			'margin-inline-end',
		]);
		expect(got).toEqual({
			'border-block-end-style': 'solid',
			'border-inline-start-style': 'solid',
			'margin-block-start': '1px',
			'margin-inline-start': '4px',
			'margin-block-end': '3px',
			'margin-inline-end': '2px',
		});
	});

	it('serialize in specified style', () => {
		const d = new CSSStyleDeclaration();
		d.setProperty('margin-block', '1px 2px');
		expect(d.getPropertyValue('margin-block-start')).toBe('1px');
		expect(d.getPropertyValue('margin-block')).toBe('1px 2px');
		d.setProperty('margin-block-end', '1px');
		expect(d.getPropertyValue('margin-block')).toBe('1px');
		d.setProperty('border-inline', '1px solid red');
		expect(d.getPropertyValue('border-inline-end-color')).toBe('red');
		expect(d.getPropertyValue('border-inline')).toBe('1px solid red');
	});

	it('read and write through camelCase accessors', () => {
		const p = page();
		const style = p.target.style as unknown as Record<string, string>;
		style.marginInlineStart = '7px';
		style.insetBlockEnd = '3px';
		expect(p.target.getAttribute('style')).toBe('margin-inline-start: 7px; inset-block-end: 3px;');
		const cs = p.win.getComputedStyle(p.target) as unknown as Record<string, string>;
		expect(cs.marginInlineStart).toBe('7px');
		expect(cs.marginLeft).toBe('7px');
		expect(cs.bottom).toBe('3px');
		expect(cs.insetBlockEnd).toBe('3px');
	});
});

describe('the writing mode', () => {
	it('is computed before the mapping, from var(), inherit and the cascade', () => {
		const p = page();
		p.sheet.textContent = '';
		p.parent.style.cssText = 'writing-mode: vertical-lr';
		const cases: [string, Record<string, string>][] = [
			[
				'--wm: vertical-rl; writing-mode: var(--wm); margin-block-start: 1px',
				{ 'margin-right': '1px' },
			],
			['writing-mode: inherit; margin-block-start: 1px', { 'margin-left': '1px' }],
			['writing-mode: initial; margin-block-start: 1px', { 'margin-top': '1px' }],
			['margin-block-start: 1px', { 'margin-left': '1px' }],
			[
				'direction: rtl; writing-mode: horizontal-tb; margin-inline-start: 1px',
				{ 'margin-right': '1px' },
			],
			['all: initial; margin-block-start: 1px', { 'margin-top': '1px' }],
		];
		for (const [css, expected] of cases) {
			p.target.style.cssText = css;
			const cs = p.win.getComputedStyle(p.target);
			for (const [name, value] of Object.entries(expected))
				expect(cs.getPropertyValue(name), css).toBe(value);
		}
	});

	it('makes direction ltr for upright vertical text (Writing Modes 4 §5.1)', () => {
		const p = page();
		const base = '.test { writing-mode: vertical-rl; direction: rtl; margin-inline-start: 1px;';
		expect(computed(p, `${base} }`, ['margin-bottom'])).toEqual({ 'margin-bottom': '1px' });
		expect(computed(p, `${base} text-orientation: upright; }`, ['margin-top'])).toEqual({
			'margin-top': '1px',
		});
		expect(
			computed(
				p,
				`.test { writing-mode: sideways-rl; direction: rtl; text-orientation: upright; margin-inline-start: 1px; }`,
				['margin-bottom'],
			),
		).toEqual({ 'margin-bottom': '1px' });
	});

	it('inherits flow-relative longhands from their namesake (CSS Logical 1 §4)', () => {
		const p = page();
		const got = computed(
			p,
			'div { margin-left: 1px; margin-right: 2px; } .test { direction: rtl; margin-inline-start: inherit; margin-left: inherit; }',
			['margin-right', 'margin-inline-start', 'margin-left'],
		);
		// The parent is ltr: its margin-inline-start is its left margin, 1px.
		expect(got).toEqual({
			'margin-right': '1px',
			'margin-inline-start': '1px',
			'margin-left': '1px',
		});
		const all = computed(p, 'div { margin-left: 1px; } .test { direction: rtl; all: inherit; }', [
			'margin-left',
			'margin-inline-end',
		]);
		expect(all).toEqual({ 'margin-left': '1px', 'margin-inline-end': '1px' });
	});

	it('restyles children when it changes', () => {
		const p = page();
		p.sheet.textContent = '.test { margin-inline-start: 5px; }';
		const cs = p.win.getComputedStyle(p.target);
		expect(cs.getPropertyValue('margin-left')).toBe('5px');
		p.parent.style.cssText = 'direction: rtl';
		expect(cs.getPropertyValue('margin-left')).toBe('0px');
		expect(cs.getPropertyValue('margin-right')).toBe('5px');
		p.parent.style.cssText = 'writing-mode: vertical-lr';
		expect(cs.getPropertyValue('margin-top')).toBe('5px');
		expect(cs.getPropertyValue('margin-inline-start')).toBe('5px');
	});
});

describe('writing mode properties', () => {
	const cases: [string, string, string][] = [
		['writing-mode', 'lr', 'horizontal-tb'],
		['writing-mode', 'lr-tb', 'horizontal-tb'],
		['writing-mode', 'rl', 'horizontal-tb'],
		['writing-mode', 'rl-tb', 'horizontal-tb'],
		['writing-mode', 'tb', 'vertical-rl'],
		['writing-mode', 'tb-rl', 'vertical-rl'],
		['writing-mode', 'sideways-lr', 'sideways-lr'],
		['text-orientation', 'sideways-right', 'sideways'],
		['text-orientation', 'upright', 'upright'],
		['text-combine-upright', 'digits', 'digits 2'],
		['text-combine-upright', 'digits 4', 'digits 4'],
		['text-combine-upright', 'digits calc(4 / 2)', 'digits 2'],
		['text-combine-upright', 'all', 'all'],
		['unicode-bidi', 'isolate-override', 'isolate-override'],
		['direction', 'rtl', 'rtl'],
	];
	for (const [name, value, expected] of cases) {
		it(`${name}: ${value} computes to ${expected}`, () => {
			const p = page();
			expect(computed(p, `.test { ${name}: ${value}; }`, [name])[name]).toBe(expected);
		});
	}

	it('keeps SVG 1.1 values as specified', () => {
		const d = new CSSStyleDeclaration();
		d.setProperty('writing-mode', 'tb-rl');
		expect(d.getPropertyValue('writing-mode')).toBe('tb-rl');
	});
});
