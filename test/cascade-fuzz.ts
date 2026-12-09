// Random stylesheets, style attributes and environments for the cascade's differential and invalidation fuzzes.
// Trees come from test/match-fuzz.ts.
import type { Env } from './conditions.ts';
import { tree } from './match-fuzz.ts';
import type { Rng } from './match-fuzz.ts';
import type { CascadeSheet, Origin } from './reference-cascade.ts';
import type { RefElement, RefNode, RefParent } from './reference-match.ts';

const WIDE = ['inherit', 'initial', 'unset', 'revert', 'revert-layer'];
const COLORS = [
	'red',
	'blue',
	'#0f08',
	'rgb(1 2 3)',
	'currentcolor',
	'transparent',
	'-ansi-red',
	'-ansi-bright-cyan',
	'canvas',
	'canvastext',
	'var(--c, green)',
	'oklch(0.5 0.1 20)',
];
const LENGTHS = [
	'0',
	'1px',
	'2px',
	'10%',
	'1em',
	'0.5rem',
	'1lh',
	'2vw',
	'calc(1px + 2px)',
	'calc(1em + 10%)',
	'var(--a)',
	'var(--a, 3px)',
];

/** Longhands and shorthands with values for them; WIDE and var()-only values are mixed in by decl(). */
export const PROPERTIES: Record<string, readonly string[]> = {
	color: COLORS,
	'background-color': COLORS,
	display: ['block', 'inline', 'flex', 'none', 'var(--d, block)'],
	width: [...LENGTHS, 'auto'],
	'margin-left': LENGTHS,
	margin: ['1px', '1px 2px', '1px 2px 3px', 'auto 0', 'var(--a) 1px'],
	padding: ['1px', '1px 2px 3px 4px', '0 3px', 'var(--a)'],
	'padding-top': LENGTHS,
	border: ['1px solid red', 'none', '2px dashed', 'solid', 'thin solid var(--c, blue)'],
	'border-top-color': COLORS,
	'border-left-style': ['solid', 'none', 'dotted'],
	'border-width': ['0', '1px', '1px 0'],
	'font-size': ['12px', 'larger', 'smaller', 'small', '1em', '2rem', '150%', 'calc(1em + 2px)'],
	visibility: ['hidden', 'visible', 'collapse'],
	cursor: ['pointer', 'text', 'default', 'grab', 'auto'],
	'flex-direction': ['column', 'row', 'row-reverse'],
	gap: ['1px', '1px 2px', 'normal', 'var(--a)'],
	'line-height': ['1', '1.5', 'normal', '2px', '150%', '1.5em'],
	all: ['initial', 'inherit', 'unset', 'revert', 'revert-layer'],
	'writing-mode': [
		'horizontal-tb',
		'vertical-rl',
		'vertical-lr',
		'sideways-lr',
		'var(--d, sideways-rl)',
	],
	direction: ['ltr', 'rtl'],
	'text-orientation': ['mixed', 'upright', 'sideways'],
	'margin-inline-start': LENGTHS,
	'margin-block': ['1px', '1px 2px', 'auto var(--a)'],
	'padding-inline-end': LENGTHS,
	'border-block-start-style': ['solid', 'none', 'dotted'],
	'border-inline-width': ['1px', '2px 3px', 'thick'],
	'inline-size': [...LENGTHS, 'auto'],
};
const PROPERTY_NAMES = Object.keys(PROPERTIES);
const CUSTOM_NAMES = ['--a', '--b', '--c', '--d'];
const CUSTOM_VALUES = [
	'1px',
	'2px',
	'red',
	' blue ',
	'var(--b)',
	'var(--a)',
	'var(--c, 4px)',
	'var(--b, var(--c))',
	'var(--missing, 5px)',
	'var(--missing)',
	'calc(var(--a) + 1px)',
	'foo bar',
	'initial',
	'inherit',
	'unset',
	'revert',
	'revert-layer',
	'{a}',
	'',
	'block',
];
const SELECTORS = [
	'*',
	'p',
	'div',
	'span',
	'.a',
	'.b',
	'#one',
	'div p',
	'.a > *',
	':root',
	'div, .b',
	'[title]',
	':first-child',
	'*:hover',
];
const LAYERS = ['x', 'y', 'x.z', 'z'];
const MEDIA = [
	'(min-width: 600px)',
	'print',
	'screen and (max-width: 500px)',
	'(prefers-color-scheme: dark)',
];

export const RESOLVABLE = ['color', 'font-size', 'visibility', 'cursor', 'line-height'];

/** One declaration, sometimes !important. */
export function decl(r: Rng, important = true): string {
	let name: string;
	let value: string;
	if (r.chance(0.25)) {
		name = r.pick(CUSTOM_NAMES);
		value = r.pick(CUSTOM_VALUES);
	} else {
		name = r.pick(PROPERTY_NAMES);
		const k = r.int(10);
		value = k === 0 ? r.pick(WIDE) : k === 1 ? 'var(--a)' : r.pick(PROPERTIES[name]!);
	}
	return `${name}: ${value}${important && r.chance(0.15) ? ' !important' : ''}`;
}

function block(r: Rng): string {
	const n = r.int(4) + 1;
	return Array.from({ length: n }, () => decl(r)).join('; ');
}

function rule(r: Rng, depth: number): string {
	const k = depth > 1 ? 9 : r.int(12);
	if (k === 9 || k === 10 || k === 11) {
		if (k === 9 || depth > 1) return `${r.pick(SELECTORS)} { ${block(r)} }`;
		const inner = Array.from({ length: r.int(3) + 1 }, () => rule(r, depth + 1)).join(' ');
		if (k === 10) return `@layer ${r.chance(0.2) ? '' : r.pick(LAYERS)} { ${inner} }`;
		return `@media ${r.pick(MEDIA)} { ${inner} }`;
	}
	return `${r.pick(SELECTORS)} { ${block(r)} }`;
}

/** A stylesheet of a few rules, some in layers and media blocks. */
export function sheetText(r: Rng): string {
	return Array.from({ length: r.int(5) + 1 }, () => rule(r, 0)).join('\n');
}

export function sheets(r: Rng): CascadeSheet[] {
	const origins: Origin[] = ['user-agent', 'user', 'author', 'author'];
	return Array.from({ length: r.int(3) + 1 }, () => ({
		origin: r.pick(origins),
		css: sheetText(r),
	}));
}

export function styleText(r: Rng): string {
	return Array.from({ length: r.int(3) + 1 }, () => decl(r)).join('; ');
}

/** Gives some elements a style attribute. */
export function addStyles(r: Rng, root: RefNode): void {
	const walk = (n: RefNode) => {
		if (n.kind === 'text' || n.kind === 'other') return;
		if (n.kind === 'element' && r.chance(0.2)) setStyle(n, styleText(r));
		for (const c of n.children) walk(c);
	};
	walk(root);
}

export function setStyle(e: RefElement, value: string | null): void {
	const i = e.attrs.findIndex((a) => a.ns === 'none' && a.name === 'style');
	if (value === null) {
		if (i >= 0) e.attrs.splice(i, 1);
	} else if (i >= 0) e.attrs[i] = { ns: 'none', name: 'style', value };
	else e.attrs.push({ ns: 'none', name: 'style', value });
}

export function env(r: Rng): Env {
	return {
		width: r.pick([400, 700]),
		media: r.chance(0.2) ? 'print' : 'screen',
		scheme: r.chance(0.3) ? 'dark' : 'light',
	};
}

export function resolvedSet(r: Rng): Set<string> {
	return new Set(RESOLVABLE.filter(() => r.chance(0.3)));
}

export interface Case {
	sheets: CascadeSheet[];
	root: RefParent;
	quirks: boolean;
	env: Env;
	resolved: Set<string>;
}

export function randomCase(r: Rng): Case {
	const { root, quirks } = tree(r);
	addStyles(r, root);
	return { sheets: sheets(r), root, quirks, env: env(r), resolved: resolvedSet(r) };
}
