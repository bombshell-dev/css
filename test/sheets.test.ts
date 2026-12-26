// Adding, replacing and removing style sheets: a document that has had many must style its elements as a new one with
// the sheets that are left, and at the same cost.
import { expect, it } from 'vitest';
import { StyleDocument } from '../src/index.ts';
import type { Origin, StyleSheet } from '../src/index.ts';
import { attribute } from './page.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const PROPERTIES = ['width', 'height', 'color', 'margin-left', 'opacity'];
const SHEETS = [
	'.a { width: 1px; height: 2px }',
	'.a { width: 3px !important } .b { color: red }',
	'@layer one { .a { width: 4px } } @layer two { .b { height: 5px } }',
	'@layer two, one; @layer one { .b { height: 6px; color: blue } }',
	'@media (prefers-color-scheme: dark) { .a, .b { margin-left: 7px; color: lime } }',
	'@custom-media --d (prefers-color-scheme: dark); @media (--d) { .a { opacity: 0.5 } }',
	'.a { --v: 8px } .a > .b { width: var(--v); margin: 9px }',
	'@keyframes k { from, to { height: 10px } } .b { animation: k 1s infinite }',
	'@keyframes k { from, to { height: 11px } }',
	'',
];

function open() {
	const document = new StyleDocument({ environment: { width: 400, height: 300 } });
	const { tree } = document;
	const a = tree.createElement('div', HTML, [attribute('class', 'a')]);
	const b = tree.createElement('div', HTML, [
		attribute('class', 'a b'),
		attribute('style', 'opacity: 0.25'),
	]);
	tree.insert(0, a, null);
	tree.insert(a, b, null);
	const read = () =>
		[a, b].map((el) => {
			const style = document.computedStyle(el);
			return PROPERTIES.map((name) => style.getPropertyValue(name)).join(' ');
		});
	return { document, read };
}

it('styles as a new document does after any adds, replacements and removals', () => {
	for (let seed = 1; seed <= 60; seed++) {
		let state = seed * 7919;
		const below = (n: number) => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return Math.floor((state / 2 ** 32) * n);
		};
		const { document, read } = open();
		let live: { sheet: StyleSheet; css: string; origin: Origin }[] = [];
		const log: string[] = [];
		for (let step = 0; step < 30; step++) {
			const css = SHEETS[below(SHEETS.length)]!;
			const at = below(live.length);
			const kind = live.length === 0 ? 0 : below(5);
			if (kind <= 1) {
				const origin = below(4) === 0 ? 'user' : 'author';
				live.push({ sheet: document.addStyleSheet(css, { origin }), css, origin });
			} else if (kind === 2) {
				document.replaceStyleSheet(live[at]!.sheet, css);
				live[at]!.css = css;
			} else {
				document.removeStyleSheet(live[at]!.sheet);
				live = live.filter((_, i) => i !== at);
			}
			log.push(`${kind} at ${at}: ${css}`);
			// Several changes may come between two reads.
			if (below(3) === 0) continue;
			const fresh = open();
			for (const { css, origin } of live) fresh.document.addStyleSheet(css, { origin });
			for (const d of [document, fresh.document]) {
				d.setEnvironment({ colorScheme: step % 2 === 0 ? 'dark' : 'light' });
			}
			expect(read(), `seed ${seed}\n${log.join('\n')}`).toEqual(fresh.read());
		}
	}
});

it.each([
	['removed', false],
	['swapped for the next', true],
])('costs the same however many sheets were %s', (_, overlap) => {
	const { document, read } = open();
	let old = document.addStyleSheet('');
	const cycles = (n: number) => {
		for (let i = 0; i < n; i++) {
			if (!overlap) document.removeStyleSheet(old);
			const next = document.addStyleSheet('@media (min-width: 1px) { .a { order: 1 } }');
			if (overlap) document.removeStyleSheet(old);
			old = next;
			read();
		}
	};
	const best = () => {
		let min = Infinity;
		for (let i = 0; i < 5; i++) {
			const start = performance.now();
			cycles(100);
			min = Math.min(min, performance.now() - start);
		}
		return min;
	};
	cycles(500);
	const early = best();
	cycles(16_000);
	expect(best()).toBeLessThan(early * 2.5);
});
