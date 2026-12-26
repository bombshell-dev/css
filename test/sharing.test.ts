// Style sharing: update() gives elements with the same declarations and parent style one computed style. Over random
// pages of near-duplicates, each element's must equal the one computed for it alone, which shares nothing.
import { expect, it } from 'vitest';
import { Dirty, StyleDocument } from '../src/index.ts';
import type { Attribute } from '../src/index.ts';
import { attribute } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const PAGES = 150;

const DECLARATIONS = [
	'width: 2em',
	'width: inherit',
	'width: 10vw',
	'width: 10cqw',
	'width: calc(1px * sibling-index())',
	'width: calc(1px * sibling-count())',
	'width: random(element-scoped, 1px, 1000px)',
	'width: var(--v)',
	'width: attr(title px, 7px)',
	'height: 1lh',
	'height: 1rlh',
	'height: revert-layer',
	'--v: 3px',
	'--v: attr(title px, 9px)',
	'--v: 2em',
	'font-size: 10px',
	'font-size: 150%',
	'font-size: larger',
	'font-weight: bolder',
	'line-height: 2',
	'line-height: 150%',
	'color: red',
	'color: inherit',
	'margin-inline-start: 3px',
	'direction: rtl',
	'text-align: end',
	'text-align: match-parent',
	'all: unset',
	'all: inherit',
	'border: 1em solid',
	'container-type: size',
	'transition: width 1s',
];
const PROPERTIES = [
	'width',
	'height',
	'margin-left',
	'margin-right',
	'border-top-width',
	'color',
	'font-size',
	'font-weight',
	'line-height',
	'text-align',
	'direction',
	'transition-duration',
	'--v',
];

/** A small linear congruential generator, so that a failing page can be made again. */
function random(seed: number) {
	let state = seed;
	return <T>(list: readonly T[]): T => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return list[Math.floor((state / 2 ** 32) * list.length)]!;
	};
}

function open(seed: number): { document: StyleDocument; css: string; elements: number[] } {
	const pick = random(seed * 7919);
	const document = new StyleDocument({ environment: { width: 400, height: 300 } });
	const css = [
		...['*', 'div', 'p', '.a', '.a', '.b', '.b', '.a > p', 'div .b', ':first-child'].map(
			(selector) => `${selector} { ${pick(DECLARATIONS)}; ${pick(DECLARATIONS)} }`,
		),
		`@layer l { .a { ${pick(DECLARATIONS)} } }`,
		`@container (width > 40px) { .b { ${pick(DECLARATIONS)} } }`,
	].join('\n');
	document.addStyleSheet(css);
	const { tree } = document;
	const elements: number[] = [];
	const styles = [pick(DECLARATIONS), pick(DECLARATIONS)];
	const grow = (parent: number, depth: number) => {
		for (let i = 0; i < 4; i++) {
			const attributes: Attribute[] = [attribute('class', pick(['a', 'a', 'b', 'a b']))];
			if (pick([0, 0, 1])) attributes.push(attribute('style', pick(styles)));
			if (pick([0, 0, 1])) attributes.push(attribute('title', pick(['1', '2'])));
			const el = tree.createElement(pick(['div', 'p']), HTML, attributes);
			tree.insert(parent, el, null);
			elements.push(el);
			if (depth < 2) grow(el, depth + 1);
		}
	};
	const root = tree.createElement('div', HTML, []);
	tree.insert(0, root, null);
	elements.push(root);
	grow(root, 0);
	return { document, css, elements };
}

it(`gives every element of ${PAGES} random pages its own style`, () => {
	const read = (document: StyleDocument, el: number) => {
		const style = document.computedStyle(el);
		return PROPERTIES.map((name) => `${name}: ${style.getPropertyValue(name)}`).join('; ');
	};
	for (let seed = 1; seed <= PAGES; seed++) {
		const shared = open(seed);
		const { css, elements } = shared;
		shared.document.update();
		const compare = (alone: StyleDocument, when: string) => {
			for (const el of elements)
				expect(read(shared.document, el), `element ${el} of page ${seed} ${when}\n${css}`).toBe(
					read(alone, el),
				);
		};
		compare(open(seed).document, 'at first');
		// What an element read from its parent and its containers must reach it again after sharing.
		const pick = random(seed * 104729);
		const edits = [0, 1, 2].map(() => ({ el: pick(elements), style: pick(DECLARATIONS) }));
		const sizes = shared.document.containers.map((el) => ({ el, width: pick([20, 60, 90, 200]) }));
		const edit = (document: StyleDocument) => {
			for (const { el, style } of edits) document.tree.setAttribute(el, attribute('style', style));
			for (const { el, width } of sizes) document.setContainerSize(el, { width, height: 50 });
		};
		edit(shared.document);
		shared.document.update();
		const alone = open(seed).document;
		for (const el of elements) alone.computedStyle(el);
		edit(alone);
		for (const el of elements) alone.tree.markDirty(el, Dirty.Style);
		compare(alone, 'after edits');
	}
});

it('shares nothing computed before the first match-parent, which changes what records hold', () => {
	const document = new StyleDocument();
	document.addStyleSheet('div { text-align: end } .m { text-align: match-parent }');
	const { tree } = document;
	const add = (parent: number, spec: { name: string; attributes?: Attribute[] }) => {
		const el = tree.createElement(spec.name, HTML, spec.attributes ?? []);
		tree.insert(parent, el, null);
		return el;
	};
	const div = add(0, { name: 'div' });
	add(div, { name: 'p' });
	add(div, { name: 'p', attributes: [attribute('class', 'm')] });
	const last = add(div, { name: 'p' });
	document.update();
	tree.remove(last);
	document.update();
	expect(document.computedStyle(last).getPropertyValue('text-align-all')).toBe('end');
});
