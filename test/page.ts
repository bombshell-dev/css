// Pages for the tests that check the engine against the specs through the public API: a tree written as nested
// arrays, with the sheets and environment that style it.
import { StyleDocument } from '../src/index.ts';
import type { Attribute, Environment, Origin, StyleSheet } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';

/** An element, `['p', { id: 'a' }, ...children]`; a string child is a text node. */
export type Spec = [name: string, attrs?: Record<string, string>, ...children: (Spec | string)[]];

export interface SheetSource {
	origin: Origin;
	css: string;
}

export interface PageOptions {
	/** An author sheet, or sheets with their origins. */
	css?: string | SheetSource[];
	/** Added to an 800x600 viewport. */
	environment?: Partial<Environment>;
}

export interface Page {
	document: StyleDocument;
	sheets: StyleSheet[];
	/** The node with an `id` attribute. */
	id(name: string): number;
	/** The computed value of the element with an `id`, as CSS text. */
	text(id: string, property: string): string;
	/** The `id`s a selector finds in the document. */
	query(selector: string): string[];
	setAttribute(id: string, name: string, value: string): void;
}

export class PageError extends Error {}

export function attribute(name: string, value: string): Attribute {
	return { name, namespace: null, prefix: null, localName: name, value };
}

/** Every element that a test reads needs an `id`. */
export function page(root: Spec, { css = '', environment = {} }: PageOptions = {}): Page {
	const document = new StyleDocument({ environment: { width: 800, height: 600, ...environment } });
	const sources: SheetSource[] = typeof css === 'string' ? [{ origin: 'author', css }] : css;
	const sheets = sources.map(({ origin, css: text }) => document.addStyleSheet(text, { origin }));
	const { tree } = document;
	const ids = new Map<string, number>();
	const names = new Map<number, string>();
	const insert = ([name, attrs = {}, ...children]: Spec, parent: number) => {
		const list = Object.entries(attrs).map(([k, v]) => attribute(k, v));
		const el = tree.createElement(name, HTML, list);
		tree.insert(parent, el, null);
		if (attrs.id !== undefined) ids.set(attrs.id, el);
		names.set(el, attrs.id ?? name);
		for (const child of children) {
			if (typeof child === 'string') tree.insert(el, tree.createText(child), null);
			else insert(child, el);
		}
	};
	insert(root, 0);
	const id = (name: string) => {
		const node = ids.get(name);
		if (node === undefined) throw new PageError(`no element #${name}`);
		return node;
	};
	return {
		document,
		sheets,
		id,
		text: (name, property) => document.computedStyle(id(name)).getPropertyValue(property),
		query: (selector) => document.querySelectorAll(0, selector).map((node) => names.get(node)!),
		setAttribute: (name, key, value) => tree.setAttribute(id(name), attribute(key, value)),
	};
}

/** `body > div#d > p#p + span#s`. `attrs` go on the p. */
export function small(css: string | SheetSource[], attrs: Record<string, string> = {}): Page {
	return page(
		[
			'body',
			{ id: 'body' },
			['div', { id: 'd' }, ['p', { id: 'p', ...attrs }], ['span', { id: 's' }]],
		],
		{ css },
	);
}

/** Reads p's computed values from `declarations` on it and `parent` on its parent. */
export function computes(declarations: string, parent = ''): (property: string) => string {
	const { text } = small(`div { ${parent} } p { ${declarations} }`);
	return (property) => text('p', property);
}
