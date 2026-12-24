// Every property the engine ships: each shorthand sets each of its longhands and resets the ones it leaves out, and
// each longhand takes a value that isn't its initial one. A property without a case fails the first test.
import { describe, expect, it } from 'vitest';
import { Properties } from '../src/computed.ts';
import { instantiate } from '../src/engine.ts';
import { computes } from './page.ts';

const properties = new Properties(instantiate());
const SHORTHANDS: string[] = [];
const LONGHANDS: string[] = [];
const INITIAL = computes('');
for (const [p, name] of properties.names.entries()) {
	if (name === '--') continue;
	if (properties.initial(p) === null) SHORTHANDS.push(name);
	else LONGHANDS.push(name);
}

const EDGES = ['top', 'right', 'bottom', 'left'];
const FLOW = ['block-start', 'block-end', 'inline-start', 'inline-end'];

type Longhands = Record<string, string>;
type Case = [shorthand: string, value: string, longhands: Longhands];

const line = (prefix: string, [width, style, color]: string[]): Longhands => ({
	[`${prefix}-width`]: width!,
	[`${prefix}-style`]: style!,
	[`${prefix}-color`]: color!,
});
const lines = (prefixes: string[], values: string[]): Longhands =>
	Object.assign({}, ...prefixes.map((p) => line(p, values)));

/** Longhand names from a pattern, paired with values in order. */
const zip = (names: string[], values: string): Longhands => {
	const list = values.split(' ');
	return Object.fromEntries(names.map((name, i) => [name, list[i]!]));
};
const edges = (pattern: string, values: string) =>
	zip(
		EDGES.map((e) => pattern.replace('*', e)),
		values,
	);
const flow = (pattern: string, values: string) =>
	zip(
		['start', 'end'].map((e) => pattern.replace('*', e)),
		values,
	);

const NO_IMAGE = {
	'border-image-source': 'none',
	'border-image-slice': '100%',
	'border-image-width': '1',
	'border-image-outset': '0',
	'border-image-repeat': 'stretch',
};

// A value for each shorthand that gives every longhand a value of its own, so that no two can be swapped unseen.
const CASES: Case[] = [
	[
		'animation',
		'spin 1s linear 2s infinite reverse both paused',
		{
			'animation-name': 'spin',
			'animation-duration': '1s',
			'animation-timing-function': 'linear',
			'animation-delay': '2s',
			'animation-iteration-count': 'infinite',
			'animation-direction': 'reverse',
			'animation-fill-mode': 'both',
			'animation-play-state': 'paused',
		},
	],
	[
		'background',
		'url(a) 1px 2px / 3px 4px no-repeat fixed content-box padding-box red',
		{
			'background-image': 'url("a")',
			'background-position-x': '1px',
			'background-position-y': '2px',
			'background-size': '3px 4px',
			'background-repeat': 'no-repeat',
			'background-attachment': 'fixed',
			'background-origin': 'content-box',
			'background-clip': 'padding-box',
			'background-color': 'red',
			'background-blend-mode': 'normal',
		},
	],
	[
		'background-position',
		'1px 20%',
		{ 'background-position-x': '1px', 'background-position-y': '20%' },
	],
	[
		'border',
		'2px dashed red',
		{
			...lines(
				EDGES.map((e) => `border-${e}`),
				['2px', 'dashed', 'red'],
			),
			...NO_IMAGE,
		},
	],
	...[...EDGES, ...FLOW].map((e): Case => [
		`border-${e}`,
		'red 2px dashed',
		line(`border-${e}`, ['2px', 'dashed', 'red']),
	]),
	...(['block', 'inline'] as const).flatMap((axis): Case[] => [
		[
			`border-${axis}`,
			'2px dashed red',
			lines([`border-${axis}-start`, `border-${axis}-end`], ['2px', 'dashed', 'red']),
		],
		[`border-${axis}-color`, 'red blue', flow(`border-${axis}-*-color`, 'red blue')],
		[`border-${axis}-style`, 'dashed solid', flow(`border-${axis}-*-style`, 'dashed solid')],
		[`margin-${axis}`, '1px 2px', flow(`margin-${axis}-*`, '1px 2px')],
		[`padding-${axis}`, '1px 2px', flow(`padding-${axis}-*`, '1px 2px')],
		[`inset-${axis}`, '1px 2px', flow(`inset-${axis}-*`, '1px 2px')],
	]),
	['border-color', 'red lime blue gray', edges('border-*-color', 'red lime blue gray')],
	[
		'border-style',
		'solid dashed dotted double',
		edges('border-*-style', 'solid dashed dotted double'),
	],
	[
		'border-image',
		'url(a) 1 / 2 / 3 round',
		{
			'border-image-source': 'url("a")',
			'border-image-slice': '1',
			'border-image-width': '2',
			'border-image-outset': '3',
			'border-image-repeat': 'round',
		},
	],
	[
		'border-radius',
		'1px 2px 3px 4px / 5px 6px',
		{
			'border-top-left-radius': '1px 5px',
			'border-top-right-radius': '2px 6px',
			'border-bottom-right-radius': '3px 5px',
			'border-bottom-left-radius': '4px 6px',
		},
	],
	[
		'caret',
		'red manual block',
		{ 'caret-color': 'red', 'caret-animation': 'manual', 'caret-shape': 'block' },
	],
	['column-rule', '2px dashed red', line('column-rule', ['2px', 'dashed', 'red'])],
	[
		'columns',
		'3 10px / 20px',
		{ 'column-count': '3', 'column-width': '10px', 'column-height': '20px' },
	],
	['container', 'a / size', { 'container-name': 'a', 'container-type': 'size' }],
	[
		'corner-shape',
		'scoop bevel notch square',
		{
			'corner-top-left-shape': 'scoop',
			'corner-top-right-shape': 'bevel',
			'corner-bottom-right-shape': 'notch',
			'corner-bottom-left-shape': 'square',
		},
	],
	...[
		['top', 'top-left', 'top-right'],
		['right', 'top-right', 'bottom-right'],
		['bottom', 'bottom-left', 'bottom-right'],
		['left', 'top-left', 'bottom-left'],
	].map(([edge, a, b]): Case => [
		`corner-${edge}-shape`,
		'scoop bevel',
		{ [`corner-${a}-shape`]: 'scoop', [`corner-${b}-shape`]: 'bevel' },
	]),
	['flex', '2 3 4px', { 'flex-grow': '2', 'flex-shrink': '3', 'flex-basis': '4px' }],
	// WPT and browsers give 0% here, where Flexbox 1 says 0.
	['flex', '2', { 'flex-grow': '2', 'flex-shrink': '1', 'flex-basis': '0%' }],
	['flex', '3px', { 'flex-grow': '1', 'flex-shrink': '1', 'flex-basis': '3px' }],
	['flex', 'auto', { 'flex-grow': '1', 'flex-shrink': '1', 'flex-basis': 'auto' }],
	['flex', 'none', { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' }],
	['flex-flow', 'wrap column', { 'flex-direction': 'column', 'flex-wrap': 'wrap' }],
	[
		'font',
		'italic 700 condensed 20px/1.5 a, b',
		{
			'font-style': 'italic',
			'font-weight': '700',
			'font-width': 'condensed',
			'font-size': '20px',
			'line-height': '1.5',
			'font-family': 'a, b',
		},
	],
	['gap', '1px 2px', { 'row-gap': '1px', 'column-gap': '2px' }],
	[
		'grid',
		'1px / auto-flow dense 2px',
		{
			'grid-template-rows': '1px',
			'grid-template-columns': 'none',
			'grid-template-areas': 'none',
			'grid-auto-rows': 'auto',
			'grid-auto-columns': '2px',
			'grid-auto-flow': 'column dense',
		},
	],
	[
		'grid-area',
		'1 / 2 / 3 / 4',
		{
			'grid-row-start': '1',
			'grid-column-start': '2',
			'grid-row-end': '3',
			'grid-column-end': '4',
		},
	],
	[
		'grid-area',
		'a',
		{
			'grid-row-start': 'a',
			'grid-column-start': 'a',
			'grid-row-end': 'a',
			'grid-column-end': 'a',
		},
	],
	[
		'grid-area',
		'1 / b',
		{
			'grid-row-start': '1',
			'grid-column-start': 'b',
			'grid-row-end': 'auto',
			'grid-column-end': 'b',
		},
	],
	['grid-row', '1 / 2', { 'grid-row-start': '1', 'grid-row-end': '2' }],
	['grid-column', '1 / span 2', { 'grid-column-start': '1', 'grid-column-end': 'span 2' }],
	[
		'grid-template',
		'"a b" 1px / 2px 3px',
		{
			'grid-template-areas': '"a b"',
			'grid-template-rows': '1px',
			'grid-template-columns': '2px 3px',
		},
	],
	['inset', '1px 2px 3px 4px', edges('*', '1px 2px 3px 4px')],
	...EDGES.map((e): Case => [`inset-${e}`, '1px', { [e]: '1px' }]),
	['line-clamp', '3 "x"', { 'max-lines': '3', 'block-ellipsis': '"x"', continue: 'collapse' }],
	[
		'list-style',
		'square inside url(a)',
		{
			'list-style-type': 'square',
			'list-style-position': 'inside',
			'list-style-image': 'url("a")',
		},
	],
	...['margin', 'padding'].flatMap((name): Case[] => [
		[name, '1px 2px 3px 4px', edges(`${name}-*`, '1px 2px 3px 4px')],
		[name, '1px 2px 3px', edges(`${name}-*`, '1px 2px 3px 2px')],
		[name, '1px 2px', edges(`${name}-*`, '1px 2px 1px 2px')],
		[name, '1px', edges(`${name}-*`, '1px 1px 1px 1px')],
	]),
	['outline', 'red dashed 2px', line('outline', ['2px', 'dashed', 'red'])],
	['overflow', 'hidden scroll', { 'overflow-x': 'hidden', 'overflow-y': 'scroll' }],
	['place-content', 'center end', { 'align-content': 'center', 'justify-content': 'end' }],
	['place-items', 'center end', { 'align-items': 'center', 'justify-items': 'end' }],
	['place-self', 'center end', { 'align-self': 'center', 'justify-self': 'end' }],
	[
		'position-try',
		'most-width flip-block',
		{ 'position-try-order': 'most-width', 'position-try-fallbacks': 'flip-block' },
	],
	['text-align', 'center', { 'text-align-all': 'center', 'text-align-last': 'auto' }],
	['text-align', 'justify-all', { 'text-align-all': 'justify', 'text-align-last': 'justify' }],
	[
		'text-decoration',
		'underline wavy red 2px',
		{
			'text-decoration-line': 'underline',
			'text-decoration-style': 'wavy',
			'text-decoration-color': 'red',
			'text-decoration-thickness': '2px',
		},
	],
	['text-wrap', 'nowrap balance', { 'text-wrap-mode': 'nowrap', 'text-wrap-style': 'balance' }],
	[
		'transition',
		'width 1s linear 2s allow-discrete',
		{
			'transition-property': 'width',
			'transition-duration': '1s',
			'transition-timing-function': 'linear',
			'transition-delay': '2s',
			'transition-behavior': 'allow-discrete',
		},
	],
	['white-space', 'pre', { 'white-space-collapse': 'preserve', 'text-wrap-mode': 'nowrap' }],
	[
		'vertical-align',
		'last middle 2px',
		{ 'baseline-source': 'last', 'alignment-baseline': 'middle', 'baseline-shift': '2px' },
	],
	[
		'white-space',
		'pre-line',
		{ 'white-space-collapse': 'preserve-breaks', 'text-wrap-mode': 'wrap' },
	],
];

// Widths compute to 0 unless the style shows them.
const SHOWN: Case[] = [
	['border-width', '1px 2px 3px 4px', edges('border-*-width', '1px 2px 3px 4px')],
	['border-block-width', '1px 2px', flow('border-block-*-width', '1px 2px')],
	['border-inline-width', '1px 2px', flow('border-inline-*-width', '1px 2px')],
];

// A value for each longhand that the shorthands above don't cover, with its computed value where that differs.
const VALUES: Record<string, string | [value: string, computed: string]> = {
	'accent-color': 'red',
	'anchor-name': '--a',
	'anchor-scope': 'all',
	'animation-composition': 'add',
	appearance: 'auto',
	'aspect-ratio': '4 / 3',
	'backdrop-filter': 'blur(2px)',
	'backface-visibility': 'hidden',
	'block-size': '1px',
	'border-collapse': 'collapse',
	'border-end-end-radius': '1px',
	'border-end-start-radius': '1px',
	'border-spacing': '1px 2px',
	'border-start-end-radius': '1px',
	'border-start-start-radius': '1px',
	'box-decoration-break': 'clone',
	'box-shadow': 'red 1px 2px 3px 4px',
	'box-sizing': 'border-box',
	'break-after': 'page',
	'break-before': 'column',
	'break-inside': 'avoid',
	'caption-side': 'bottom',
	clear: 'both',
	clip: 'rect(1px, 2px, 3px, 4px)',
	'clip-path': 'circle(50%)',
	color: 'red',
	'color-scheme': 'dark',
	'column-fill': 'auto',
	'column-span': 'all',
	'column-wrap': 'wrap',
	contain: 'layout',
	content: '"x"',
	'content-visibility': 'hidden',
	'counter-increment': 'a 2',
	'counter-reset': 'a 3',
	'counter-set': 'a 4',
	cursor: 'pointer',
	display: 'grid',
	'empty-cells': 'hide',
	filter: 'blur(2px)',
	'fit-tolerance': '1px',
	'flex-line-count': '2',
	float: 'left',
	height: '1px',
	hyphens: 'auto',
	'image-rendering': 'pixelated',
	'inline-size': '1px',
	'inline-sizing': 'stretch',
	isolation: 'isolate',
	'letter-spacing': '1px',
	'line-break': 'anywhere',
	'margin-trim': 'block',
	'max-block-size': '1px',
	'max-height': '1px',
	'max-inline-size': '1px',
	'max-width': '1px',
	'min-block-size': '1px',
	'min-height': '1px',
	'min-inline-size': '1px',
	'min-width': '1px',
	'mix-blend-mode': 'multiply',
	'object-fit': 'cover',
	'object-position': '1px 2px',
	'object-view-box': 'inset(1px)',
	opacity: '0.5',
	order: '2',
	orphans: '3',
	'outline-offset': '1px',
	'overflow-anchor': 'none',
	'overflow-block': 'hidden',
	'overflow-inline': 'hidden',
	'overflow-wrap': 'anywhere',
	perspective: '1px',
	'perspective-origin': '1px 2px',
	'pointer-events': 'none',
	position: 'absolute',
	'position-anchor': '--a',
	'position-area': ['top left', 'left top'],
	'position-visibility': 'always',
	quotes: '"a" "b"',
	resize: 'both',
	rotate: '45deg',
	scale: '2',
	'scroll-behavior': 'smooth',
	'scrollbar-color': 'red blue',
	'scrollbar-gutter': 'stable',
	'scrollbar-width': 'thin',
	'shape-margin': '1px',
	'shape-outside': 'circle(50%)',
	'tab-size': '4',
	'table-layout': 'fixed',
	'text-decoration-inset': '1px',
	'text-indent': '1px',
	'text-overflow': 'ellipsis',
	'text-shadow': 'red 1px 2px 3px',
	'text-transform': 'uppercase',
	'text-underline-offset': '1px',
	transform: 'rotate(45deg)',
	'transform-box': 'border-box',
	'transform-origin': '1px 2px',
	'transform-style': 'preserve-3d',
	translate: '1px 2px',
	'user-select': 'none',
	visibility: 'hidden',
	'white-space-trim': 'discard-before',
	widows: '4',
	width: '1px',
	'will-change': 'transform',
	'word-break': 'break-all',
	'word-spacing': '1px',
	'z-index': '1',
};

// Only the user agent sets overlay (CSS Positioned Layout 4 §3.4).
const SKIPPED = ['overlay'];

describe('every property', () => {
	it('has a case here', () => {
		const shorthands = new Set([...CASES, ...SHOWN].map(([name]) => name));
		const longhands = new Set([
			...SKIPPED,
			...Object.keys(VALUES),
			...[...CASES, ...SHOWN].flatMap(([, , set]) => Object.keys(set)),
		]);
		expect(SHORTHANDS.filter((name) => name !== 'all' && !shorthands.has(name))).toEqual([]);
		expect(LONGHANDS.filter((name) => !longhands.has(name))).toEqual([]);
	});
});

const read = (css: string, names: string[]): Longhands => {
	const p = computes(css);
	return Object.fromEntries(names.map((name) => [name, p(name)]));
};

describe('shorthands', () => {
	it.each(CASES)('%s: %s', (shorthand, value, longhands) => {
		expect(read(`${shorthand}: ${value}`, Object.keys(longhands))).toEqual(longhands);
	});

	it.each(SHOWN)('%s: %s', (shorthand, value, longhands) => {
		const css = `border-style: solid; ${shorthand}: ${value}`;
		expect(read(css, Object.keys(longhands))).toEqual(longhands);
	});

	it.each(CASES)('%s: initial after %s resets every longhand', (shorthand, value, longhands) => {
		const names = Object.keys(longhands);
		const want = Object.fromEntries(names.map((name) => [name, INITIAL(name)]));
		const set = names.map((name) => `${name}: ${longhands[name]}`).join('; ');
		expect(read(`${set}; ${shorthand}: initial`, names)).toEqual(want);
		expect(read(`${set}; all: initial`, names)).toEqual(want);
		expect(read(`${shorthand}: ${value}; ${shorthand}: nonsense !`, names)).toEqual(longhands);
	});

	it.each([
		['border', '1px solid', 'border-image-width: 3', 'border-image-width', '1'],
		['border', 'solid', 'border-top-color: red', 'border-top-color', 'currentcolor'],
		['border', 'solid', '', 'border-top-width', '3px'],
		['font', '10px serif', 'font-style: italic', 'font-style', 'normal'],
		['font', '10px serif', 'line-height: 3', 'line-height', 'normal'],
		['background', 'red', 'background-image: url(a)', 'background-image', 'none'],
		['list-style', 'none', 'list-style-position: inside', 'list-style-position', 'outside'],
		['list-style', 'none', '', 'list-style-type', 'none'],
		['animation', 'x 1s, y 2s 3s', '', 'animation-delay', '0s, 3s'],
		['background', 'url(a) no-repeat, red', '', 'background-repeat', 'no-repeat, repeat'],
		['place-content', 'baseline', '', 'justify-content', 'start'],
		['grid-area', '1 / 2', 'grid-row-end: 5', 'grid-row-end', 'auto'],
		['grid-template', 'none', 'grid-template-areas: "a"', 'grid-template-areas', 'none'],
		['transition', 'all', 'transition-delay: 1s', 'transition-delay', '0s'],
	])('%s: %s after "%s" gives %s: %s', (shorthand, value, before, longhand, want) => {
		expect(computes(`${before}; ${shorthand}: ${value}`)(longhand)).toBe(want);
	});
});

describe('longhands', () => {
	it.each(Object.entries(VALUES))('%s takes a value', (name, value) => {
		const [set, want] = typeof value === 'string' ? [value, value] : value;
		expect(want).not.toBe(INITIAL(name));
		expect(computes(`${name}: ${set}`)(name)).toBe(want);
	});
});
