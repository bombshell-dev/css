/* oxlint-disable bombshell-dev/max-params -- the generator recurses as selector(rng, depth, relative). */
// Random trees and selectors for the matcher's differential fuzz (test/match-differential.test.ts).
import type { RefAttr, RefElement, RefNode, RefParent } from './reference-match.ts';
import { comment, doc, el, frag, text } from './match.ts';

// mulberry32: small, seeded, good enough for test inputs.
export function rng(seed: number) {
	let s = seed >>> 0;
	const next = () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (n: number) => Math.floor(next() * n);
	const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
	const chance = (p: number) => next() < p;
	return { int, pick, chance };
}
export type Rng = ReturnType<typeof rng>;

const HTML_NAMES = [
	'div',
	'p',
	'span',
	'a',
	'area',
	'input',
	'option',
	'li',
	'Div',
	'my-el',
	'section',
];
const SVG_NAMES = ['svg', 'g', 'rect', 'foreignObject', 'foreignobject', 'Custom', 'a'];
export const CLASSES = ['a', 'b', 'c', 'A', 'x-y', 'é'];
export const IDS = ['one', 'two', 'One', 'x'];
export const VALUES = [
	'',
	'a',
	'A',
	'a b',
	'a-b',
	'A-b',
	'a-',
	'ab',
	'b a',
	'checkbox',
	'Radio',
	'en',
	'en-US',
	'x\ty',
	'aa',
];
export const ATTR_NAMES = [
	'title',
	'lang',
	'type',
	'data-x',
	'TITLE',
	'checked',
	'selected',
	'viewBox',
	'href',
];

export function attrs(r: Rng): RefAttr[] {
	const out: RefAttr[] = [];
	if (r.chance(0.5)) {
		const n = r.int(3) + 1;
		const sep = r.pick([' ', '  ', '\t', '\n', ' \f']);
		out.push({
			ns: 'none',
			name: r.chance(0.9) ? 'class' : 'CLASS',
			value: Array.from({ length: n }, () => r.pick(CLASSES)).join(sep),
		});
	}
	if (r.chance(0.4))
		out.push({ ns: 'none', name: r.chance(0.9) ? 'id' : 'ID', value: r.pick(IDS) });
	const n = r.int(4);
	for (let i = 0; i < n; i++)
		out.push({
			ns: r.chance(0.1) ? 'xlink' : 'none',
			name: r.pick(ATTR_NAMES),
			value: r.pick(VALUES),
		});
	// An element has one attribute per namespace and name (the parser keeps the first).
	return out.filter((a, i) => out.findIndex((b) => b.ns === a.ns && b.name === a.name) === i);
}

/** A random element in a random namespace, with random attributes and state, around children(). */
export function element(r: Rng, children: () => RefNode[] = () => []): RefElement {
	const ns = r.chance(0.8) ? 'html' : r.pick(['svg', 'svg', 'mathml', 'other', 'null'] as const);
	const name =
		ns === 'html'
			? r.pick(HTML_NAMES)
			: ns === 'svg'
				? r.pick(SVG_NAMES)
				: r.pick(['mi', 'Thing', 'div']);
	const e = el(`${ns === 'html' ? '' : `${ns}:`}${name}`, attrs(r), ...children());
	e.state = r.chance(0.2) ? r.int(32) : 0;
	return e;
}

export function tree(r: Rng): { root: RefParent; quirks: boolean } {
	const grow = (depth: number): RefNode[] => {
		const kids: RefNode[] = [];
		const n = depth > 4 ? 0 : r.int(5);
		for (let i = 0; i < n; i++) {
			const k = r.int(10);
			if (k === 0) kids.push(text(r.pick(['', ' ', 'x'])));
			else if (k === 1) kids.push(comment());
			else kids.push(element(r, () => grow(depth + 1)));
		}
		return kids;
	};
	// Quirks mode belongs to documents.
	if (r.chance(0.6)) return { root: doc(...grow(0)), quirks: r.chance(0.3) };
	return { root: frag(...grow(0)), quirks: false };
}

const PSEUDOS = [
	':root',
	':empty',
	':first-child',
	':last-child',
	':only-child',
	':first-of-type',
	':last-of-type',
	':only-of-type',
	':scope',
	':hover',
	':active',
	':focus',
	':focus-visible',
	':focus-within',
	':any-link',
	':link',
	':visited',
	':checked',
	':disabled',
	':target',
	':defined',
];
const NTH = [
	'1',
	'2',
	'odd',
	'even',
	'2n+1',
	'-n+2',
	'n',
	'0n+0',
	'3n-1',
	'-2n+3',
	'n+2',
	'-n-1',
	'2147483647n',
	'-2147483647n+2',
	'2n+2147483647',
];

export function selector(r: Rng, depth = 0, relative = false): string {
	const compound = (): string => {
		let s = '';
		const k = r.int(4);
		if (k === 0) s += r.pick(['*', '*|*', '|*']);
		else if (k === 1)
			s += r.pick([...HTML_NAMES, ...SVG_NAMES, 'mi', 'THING', 'Thing', '*|div', '|p']);
		const n = r.int(3) + (s === '' ? 1 : 0);
		for (let i = 0; i < n; i++) {
			const c = r.int(depth < 2 ? 11 : 8);
			if (c === 0) s += `.${r.pick(CLASSES)}`;
			else if (c === 1) s += `#${r.pick(IDS)}`;
			else if (c === 2 || c === 3) {
				const name = r.pick([...ATTR_NAMES, 'class', 'id', 'CLASS']);
				const ns = r.pick(['', '', '', '*|', '|']);
				const op = r.pick(['', '=', '~=', '|=', '^=', '$=', '*=']);
				const mod = op === '' ? '' : r.pick(['', '', ' i', ' s']);
				s +=
					op === ''
						? `[${ns}${name}]`
						: `[${ns}${name}${op}"${r.pick(VALUES).replace(/\t/, '\\9 ')}"${mod}]`;
			} else if (c === 4 || c === 5) s += r.pick(PSEUDOS);
			else if (c === 6) {
				const fn = r.pick(['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type']);
				const of =
					fn.endsWith('child') && depth < 2 && r.chance(0.3) ? ` of ${selector(r, depth + 1)}` : '';
				s += `:${fn}(${r.pick(NTH)}${of})`;
			} else if (c === 7) s += r.pick(['::before', '::marker', '']);
			else if (c === 8) s += `:${r.pick(['is', 'where', 'not'])}(${selector(r, depth + 1)})`;
			else if (c === 9 && !relative) s += `:has(${selector(r, depth + 1, true)})`;
			else s += r.pick(['&', ':scope', '']);
		}
		return s;
	};
	const complex = () => {
		let s = relative ? r.pick(['', '> ', '+ ', '~ ']) : '';
		s += compound();
		const n = r.int(3);
		for (let i = 0; i < n; i++) s += r.pick([' ', ' > ', ' + ', ' ~ ']) + compound();
		return s;
	};
	const n = r.int(2) + 1;
	return Array.from({ length: n }, complex).join(', ');
}
