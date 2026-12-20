// The public API end to end: compile sheets, build and mutate a tree, update() to StyleClean, then read computed
// values and packed tty bytes. Packed bytes are checked against @bomb.sh/tty's own encoder (vendored in test/tty/).
import { describe, expect, it } from 'vitest';
import {
	Dirty,
	loadTree,
	NodeType,
	PropertyError,
	SelectorError,
	State,
	StoreError,
	StyleDocument,
	StyleSheetError,
	type Attribute,
	type TreeSource,
} from '../src/index.ts';
import { pack, type OpenElement } from './tty/ops.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** Builds `<name attrs>` under parent through TreeSink calls; returns its id. */
function add(
	d: StyleDocument,
	at: { parent: number; name: string; attrs?: Record<string, string> },
) {
	const attrs: Attribute[] = Object.entries(at.attrs ?? {}).map(([name, value]) => ({
		name,
		namespace: null,
		prefix: null,
		localName: name,
		value,
	}));
	const id = d.tree.createElement(at.name, HTML, attrs);
	d.tree.insert(at.parent, id, null);
	return id;
}

/** tty's bytes for an OP_OPEN_ELEMENT directive, from its property mask on. */
function ttyGroups(op: Omit<OpenElement, 'directive' | 'id'>): string {
	const mem = new ArrayBuffer(1024);
	const words = pack([{ directive: 0x02, id: '', ...op } as OpenElement], mem, 0);
	return Buffer.from(new Uint8Array(mem, 8, words * 4 - 8)).toString('hex');
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** html > body > div.card > (p, span) with a user-agent and an author sheet. */
function page() {
	const d = new StyleDocument();
	d.addStyleSheet('div, p { display: block } p { color: canvastext; margin-top: 1em }', {
		origin: 'user-agent',
	});
	const author = d.addStyleSheet(`
		.card { color: red; padding: 1px 2px; border: 1px solid -ansi-cyan; flex-direction: column; gap: 1px }
		.card > p { color: blue }
		.hot { background-color: #00ff00 }
		:focus { cursor: pointer }
	`);
	const html = add(d, { parent: 0, name: 'html' });
	const body = add(d, { parent: html, name: 'body' });
	const card = add(d, { parent: body, name: 'div', attrs: { class: 'card' } });
	const p = add(d, { parent: card, name: 'p' });
	const span = add(d, { parent: card, name: 'span' });
	const text = d.tree.createText('hello');
	d.tree.insert(span, text, null);
	return { d, author, html, body, card, p, span, text };
}

describe('StyleDocument', () => {
	it('cascades sheets by origin and reads computed values', () => {
		const { d, card, p, span } = page();
		d.update();
		const c = d.computedStyle(card);
		expect(c.getPropertyValue('color')).toBe('red');
		expect(c.getPropertyValue('display')).toBe('block');
		expect(c.getPropertyValue('padding-left')).toBe('2px');
		expect(c.getPropertyValue('border-top-color')).toBe('-ansi-cyan');
		expect(c.get('flex-direction')).toEqual({ type: 'keyword', value: 'column' });
		// The author sheet beats the user-agent sheet; a span inherits color from its parent.
		expect(d.computedStyle(p).getPropertyValue('color')).toBe('blue');
		expect(d.computedStyle(span).getPropertyValue('color')).toBe('red');
		expect(d.computedStyle(span).getPropertyValue('display')).toBe('inline');
		// Shorthands and unknown names have no value.
		expect(c.get('padding')).toBeUndefined();
		expect(c.getPropertyValue('no-such-property')).toBe('');
	});

	it('packs computed styles as tty encodes them', () => {
		const { d, card, span } = page();
		d.update();
		const border = { width: 1, color: '-ansi-cyan' };
		expect(hex(d.packedStyle(card))).toBe(
			ttyGroups({
				color: 'red',
				layout: { padding: { top: 1, right: 2, bottom: 1, left: 2 }, gap: 1, direction: 'ttb' },
				border: { top: border, right: border, bottom: border, left: border },
			}),
		);
		// color is inherited, so the span's record leaves it to tty.
		expect(hex(d.packedStyle(span))).toBe(ttyGroups({}));
	});

	it('reports Build for changed elements and their ancestors, then nothing once cleared', () => {
		const { d, html, body, card, p, span, text } = page();
		expect(d.update()).toEqual([html, body, card, p, span]);
		for (const n of d.update()) d.tree.clearDirty(n, Dirty.Build);
		expect(d.update()).toEqual([]);

		d.tree.setAttribute(span, { localName: 'class', value: 'hot' });
		expect(d.update()).toEqual([html, body, card, span]);
		for (const n of [html, body, card, span]) d.tree.clearDirty(n, Dirty.Build);

		// Text no selector reads restyles nothing.
		d.tree.setData(text, 'goodbye');
		expect(d.update()).toEqual([]);

		d.tree.setState(p, State.Focus);
		expect(d.update()).toEqual([html, body, card, p]);
		expect(d.computedStyle(p).getPropertyValue('cursor')).toBe('pointer');
	});

	it('computes one element synchronously, as getComputedStyle, without hiding it from update()', () => {
		const { d, html, body, card, span } = page();
		for (const n of d.update()) d.tree.clearDirty(n, Dirty.Build);
		d.tree.setAttribute(span, { localName: 'class', value: 'hot' });
		expect(d.computedStyle(span).getPropertyValue('background-color')).toBe('rgb(0, 255, 0)');
		expect(d.update()).toEqual([html, body, card, span]);
	});

	it('applies the style attribute as the last author declarations', () => {
		const { d, card } = page();
		d.tree.setAttribute(card, { localName: 'style', value: 'color: green; padding-left: 3px' });
		const c = d.computedStyle(card);
		expect(c.getPropertyValue('color')).toBe('green');
		expect(c.getPropertyValue('padding-left')).toBe('3px');
		d.tree.removeAttribute(card, { localName: 'style' });
		expect(d.computedStyle(card).getPropertyValue('color')).toBe('red');
	});

	it('replaces and removes sheets, keeping their place in the cascade', () => {
		const { d, author, card } = page();
		const late = d.addStyleSheet('.card { color: purple }');
		expect(d.computedStyle(card).getPropertyValue('color')).toBe('purple');
		// A replaced sheet keeps its place, so the later sheet still wins.
		d.replaceStyleSheet(author, '.card { color: orange; padding: 0 }');
		expect(d.computedStyle(card).getPropertyValue('color')).toBe('purple');
		d.removeStyleSheet(late);
		expect(d.computedStyle(card).getPropertyValue('color')).toBe('orange');
		expect(() => d.removeStyleSheet(late)).toThrow(StyleSheetError);
		expect(() => d.replaceStyleSheet(late, '')).toThrow(StyleSheetError);
		expect(() => new StyleDocument().removeStyleSheet(author)).toThrow(StyleSheetError);
	});

	it('restyles on an environment change only when a media query flips', () => {
		const d = new StyleDocument({ environment: { width: 80, height: 24 } });
		const html = add(d, { parent: 0, name: 'html' });
		d.addStyleSheet('html { color: red } @media (min-width: 100px) { html { color: blue } }');
		expect(d.viewportDependent).toBe(false);
		for (const n of d.update()) d.tree.clearDirty(n, Dirty.Build);
		// Known as of the last update.
		expect(d.viewportDependent).toBe(true);
		expect(d.computedStyle(html).getPropertyValue('color')).toBe('red');

		d.setEnvironment({ width: 90 });
		expect(d.update()).toEqual([]);
		d.setEnvironment({ width: 120 });
		expect(d.update()).toEqual([html]);
		expect(d.computedStyle(html).getPropertyValue('color')).toBe('blue');
		expect(d.environment).toMatchObject({ width: 120, height: 24, colorScheme: 'light' });
		// A field given as undefined is left as it was.
		d.setEnvironment({ width: undefined, height: 30 });
		expect(d.environment).toMatchObject({ width: 120, height: 30 });

		d.addStyleSheet('@media (prefers-color-scheme: dark) { html { color: white } }');
		d.setEnvironment({ colorScheme: 'dark' });
		expect(d.computedStyle(html).getPropertyValue('color')).toBe('white');
		d.addStyleSheet('@media print { html { color: black } }');
		d.setEnvironment({ media: 'print' });
		expect(d.computedStyle(html).getPropertyValue('color')).toBe('black');
	});

	it('reads the user preference media features from the environment', () => {
		const d = new StyleDocument();
		const html = add(d, { parent: 0, name: 'html' });
		d.addStyleSheet(
			'@media (prefers-contrast: more) { html { color: blue } } @media (forced-colors) { html { width: 1px } }',
		);
		expect(d.computedStyle(html).getPropertyValue('color')).not.toBe('blue');
		d.setEnvironment({ contrast: 'more', forcedColors: 'active' });
		expect(d.computedStyle(html).getPropertyValue('color')).toBe('blue');
		expect(d.computedStyle(html).getPropertyValue('width')).toBe('1px');
	});

	it('evaluates size container queries against the sizes the host reports', () => {
		const d = new StyleDocument();
		const html = add(d, { parent: 0, name: 'html' });
		const card = add(d, { parent: html, name: 'div', attrs: { class: 'card' } });
		const text = add(d, { parent: card, name: 'p' });
		d.addStyleSheet(`
			.card { container-type: size }
			p { width: 50cqw }
			@container (width > 40px) { p { color: blue } }
		`);
		for (const n of d.update()) d.tree.clearDirty(n, Dirty.Build);
		expect(d.containers).toEqual([card]);
		expect(d.computedStyle(text).getPropertyValue('color')).not.toBe('blue');
		d.setContainerSize(card, { width: 80, height: 10 });
		expect(d.update()).toContain(text);
		expect(d.computedStyle(text).getPropertyValue('color')).toBe('blue');
		expect(d.computedStyle(text).getPropertyValue('width')).toBe('40px');
		expect(() => d.setContainerSize(9999, { width: 1, height: 1 })).toThrow(StoreError);
	});

	it('spreads inherited properties into records only for the set the environment names', () => {
		const { d, span } = page();
		for (const n of d.update()) d.tree.clearDirty(n, Dirty.Build);
		// tty inherits color itself: a parent's change leaves the child's record, and its Build bit, alone.
		d.addStyleSheet('.card { color: yellow }');
		expect(d.update()).not.toContain(span);
		expect(d.computedStyle(span).getPropertyValue('color')).toBe('yellow');
		expect(hex(d.packedStyle(span))).toBe(ttyGroups({}));

		d.setEnvironment({ inherited: ['color'] });
		d.update();
		expect(hex(d.packedStyle(span))).toBe(ttyGroups({ color: 'yellow' }));
		expect(d.environment.inherited).toEqual(['color']);
		expect(() => d.setEnvironment({ inherited: ['display'] })).toThrow(PropertyError);
		expect(() => d.setEnvironment({ inherited: ['colour'] })).toThrow(PropertyError);
	});

	it('keeps custom properties, inherited ones included, in each record', () => {
		const d = new StyleDocument();
		d.addStyleSheet(':root { --gap: 2px } p { --gap: initial } span { --tone: var(--gap) }');
		const html = add(d, { parent: 0, name: 'html' });
		const span = add(d, { parent: html, name: 'span' });
		const p = add(d, { parent: html, name: 'p' });
		expect(d.computedStyle(span).get('--gap')).toEqual({ type: 'unparsed', value: '2px' });
		expect(d.computedStyle(span).getPropertyValue('--tone')).toBe('2px');
		expect(d.computedStyle(p).get('--gap')).toBeUndefined();
	});

	it('reads the tree back as a TreeSource and loads one in', () => {
		interface Plain {
			type: NodeType;
			name: string;
			attrs: Record<string, string>;
			children: Plain[];
		}
		const plainSource: TreeSource<Plain> = {
			type: (n) => n.type,
			children: (n) => n.children,
			name: (n) => n.name,
			namespace: (n) => (n.type === NodeType.Element ? HTML : null),
			attributes: (n) =>
				Object.entries(n.attrs).map(([localName, value]) => ({
					namespace: null,
					prefix: null,
					localName,
					value,
				})),
			data: () => '',
		};
		const d = new StyleDocument();
		d.addStyleSheet('.x { color: red }');
		const bold: Plain = { type: NodeType.Element, name: 'b', attrs: {}, children: [] };
		const section: Plain = {
			type: NodeType.Element,
			name: 'section',
			attrs: { class: 'x' },
			children: [bold],
		};
		const root: Plain = { type: NodeType.Document, name: '', attrs: {}, children: [section] };
		const nodes = loadTree(d.tree, { source: plainSource, root });
		const id = nodes.indexOf(section);
		const { source } = d.tree;
		expect(source.name(id)).toBe('section');
		expect(source.attributes(id)).toEqual([
			{ namespace: null, prefix: null, localName: 'class', value: 'x' },
		]);
		expect(d.computedStyle(id + 1).getPropertyValue('color')).toBe('red');
	});

	it('ignores unsupported CSS features cleanly and reports them via @supports', () => {
		const d = new StyleDocument();
		d.addStyleSheet(`
			.a { width: 1px; width: env(a, 2px); color: red; color: color(srgb 0 0 1) }
			@supports (color: color(srgb 1 0 0)) or (width: env(a)) or (speak: auto) { .a { width: 9px } }
			@supports (color: lab(50 1 2)) and (top: anchor(top)) and (display: grid) { .a { height: 3px } }
		`);
		const html = add(d, { parent: 0, name: 'html' });
		const el = add(d, { parent: html, name: 'div', attrs: { class: 'a' } });
		const style = d.computedStyle(el);
		expect(style.getPropertyValue('width')).toBe('1px');
		expect(style.getPropertyValue('color')).toBe('red');
		expect(style.getPropertyValue('height')).toBe('3px');
		expect(() => d.querySelector(0, ':lang(en)')).toThrow(SelectorError);
	});

	it('throws typed errors', () => {
		const { d, text } = page();
		expect(() => d.computedStyle(text)).toThrow(StoreError);
		expect(() => d.packedStyle(999)).toThrow(StoreError);
		expect(() => d.tree.insert(text, 999, null)).toThrow(StoreError);
	});

	it('keeps each document apart', () => {
		const a = page();
		const b = new StyleDocument();
		const html = add(b, { parent: 0, name: 'html' });
		expect(b.computedStyle(html).getPropertyValue('color')).toBe('canvastext');
		expect(a.d.computedStyle(a.card).getPropertyValue('color')).toBe('red');
	});
});
