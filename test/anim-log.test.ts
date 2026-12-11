import { describe, expect, it } from 'vitest';
import { Dirty, StyleDocument } from '../src/index.ts';

/** A StyleDocument, with the exports of the engine instance it keeps private. */
function documentWithEngine(): { doc: StyleDocument; x: { animLog(): number } } {
	const Instance = WebAssembly.Instance;
	let x: { animLog(): number } | undefined;
	WebAssembly.Instance = class extends Instance {
		constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) {
			super(module, imports);
			x = this.exports as unknown as { animLog(): number };
		}
	};
	try {
		return { doc: new StyleDocument(), x: x! };
	} finally {
		WebAssembly.Instance = Instance;
	}
}

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

describe('the animation event log', () => {
	it('stays empty under StyleDocument, which never reads it', () => {
		const { doc, x } = documentWithEngine();
		doc.addStyleSheet(
			'.a { margin-left: 0px; opacity: 1; transition: margin-left 100ms linear, opacity 100ms }' +
				' .a.b { margin-left: 40px; opacity: 0.5 }',
		);
		const html = doc.tree.createElement('html', HTML, []);
		doc.tree.insert(0, html, null);
		const el = doc.tree.createElement('div', HTML, [attr('class', 'a')]);
		doc.tree.insert(html, el, null);
		for (let i = 0; i < 1800; i++) {
			if (i % 6 === 0) doc.tree.setAttribute(el, attr('class', i % 12 ? 'a' : 'a b'));
			doc.setTime(i * 16);
			for (const n of doc.update()) doc.tree.clearDirty(n, Dirty.Build);
		}
		expect(x.animLog()).toBe(0);
	});
});
