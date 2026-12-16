// Colors a terminal host can render: color-mix() and relative colors compute to the color they resolve to when no
// input waits on the element (CSS Color 5 §10.1, §10.2), and a host sets the system colors it knows (Canvas,
// CanvasText from OSC 10/11), which mixes, relative colors and transitions then read.
import { describe, expect, it } from 'vitest';
import { Dirty, StyleDocument, SystemColorError } from '../src/index.ts';
import { full } from './full.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

function setup(css: string, Document = StyleDocument) {
	const doc = new Document();
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const el = doc.tree.createElement('div', HTML, [attr('class', 'a')]);
	doc.tree.insert(html, el, null);
	const frame = (t: number) => {
		doc.setTime(t);
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const text = (p: string) => doc.computedStyle(el).getPropertyValue(p);
	/** The packed words after the mask: [mask, ...group words]. */
	const words = () => {
		const b = doc.packedStyle(el);
		return Array.from(new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4));
	};
	return { doc, el, frame, text, words };
}

const PROP_COLOR = 0x200;
const PROP_BG = 0x02;

describe('computed color-mix() and relative colors', () => {
	it('computes a mix of absolute colors to the mixed color', () => {
		const { frame, text, words } = setup(
			'.a { --accent: rgb(90 160 255); background-color: color-mix(in srgb, var(--accent) 20%, transparent) }',
		);
		frame(0);
		expect(text('background-color')).toBe('color(srgb 0.352941 0.627451 1 / 0.2)');
		expect(words()).toEqual([PROP_BG, 0x335aa0ff]);
	});

	it('computes a relative color from an absolute origin', () => {
		const { frame, text, words } = setup(
			'.a { color: rgb(from rgb(255 0 0) r g 128 / 50%) }',
			full.StyleDocument,
		);
		frame(0);
		expect(text('color')).toBe('color(srgb 1 0 0.501961 / 0.5)');
		expect(words()).toEqual([PROP_COLOR, 0x80ff0080]);
	});

	it('computes mixes nested in a relative color, and inside lists', () => {
		const { frame, text } = setup(
			'.a { color: hsl(from color-mix(in srgb, red, blue) h s l); box-shadow: 1px 1px color-mix(in srgb, red 50%, blue) }',
			full.StyleDocument,
		);
		frame(0);
		expect(text('color')).toBe('color(srgb 0.5 0 0.5)');
		expect(text('box-shadow')).toBe('color(srgb 0.5 0 0.5) 1px 1px');
	});

	it('keeps a mix that reads currentcolor, light-dark() or a system color the host has not set', () => {
		const { frame, text, words } = setup(`
			.a {
				color: color-mix(in srgb, currentcolor 50%, red);
				background-color: color-mix(in srgb, canvastext 20%, transparent);
				border-top-color: color-mix(in srgb, light-dark(red, blue), white);
			}
		`);
		frame(0);
		expect(text('color')).toBe('color-mix(in srgb, currentcolor, red)');
		expect(text('background-color')).toBe('color-mix(in srgb, canvastext 20%, transparent 80%)');
		expect(text('border-top-color')).toMatch(/^color-mix\(/);
		expect(words()).toEqual([0]);
	});
});

describe('host-set system colors', () => {
	it('resolves a mix of a set system color, and restyles what read it when the color changes', () => {
		const { doc, el, frame, text, words } = setup(
			'.a { background-color: color-mix(in srgb, canvastext 20%, transparent) }',
		);
		frame(0);
		doc.setEnvironment({ systemColors: { canvastext: 0xc0c0c0 } });
		expect(frame(16)).toContain(el);
		expect(text('background-color')).toBe('color(srgb 0.752941 0.752941 0.752941 / 0.2)');
		expect(words()).toEqual([PROP_BG, 0x33c0c0c0]);
		doc.setEnvironment({ systemColors: { canvastext: 0x102030 } });
		expect(frame(32)).toContain(el);
		expect(words()).toEqual([PROP_BG, 0x33102030]);
		// Cleared, the mix waits on the element's color scheme again.
		doc.setEnvironment({ systemColors: {} });
		expect(frame(48)).toContain(el);
		expect(text('background-color')).toBe('color-mix(in srgb, canvastext 20%, transparent 80%)');
		expect(doc.environment.systemColors).toEqual({});
	});

	it('restyles nothing when no style reads a system color', () => {
		const { doc, frame } = setup('.a { background-color: color-mix(in srgb, red, blue) }');
		frame(0);
		doc.setEnvironment({ systemColors: { canvas: 0x000000 } });
		expect(frame(16)).toEqual([]);
	});

	it('keeps a bare system color symbolic for tty', () => {
		const { doc, frame, words } = setup('.a { color: canvastext; background-color: canvas }');
		doc.setEnvironment({ systemColors: { canvas: 0x101010, canvastext: 0xe0e0e0 } });
		frame(0);
		expect(words()).toEqual([PROP_COLOR | PROP_BG | 0x400 | 0x100, 0x80000200, 0x80000400]);
	});

	it('transitions from the host color for CanvasText, in either color scheme', () => {
		for (const colorScheme of ['light', 'dark'] as const) {
			const { doc, el, frame, text } = setup(
				'.a { color: canvastext; transition: color 400ms linear } .a.b { color: rgb(8 12 24) }',
			);
			doc.setEnvironment({ colorScheme, systemColors: { canvastext: 0x808080 } });
			frame(0);
			doc.tree.setAttribute(el, attr('class', 'a b'));
			frame(100); // the transition starts here
			frame(200); // and its play commits here
			frame(400);
			expect(text('color'), colorScheme).toBe('rgb(68, 70, 76)');
		}
	});

	it('rejects a system color the engine does not know, and a value out of range', () => {
		const doc = new StyleDocument();
		expect(() => doc.setEnvironment({ systemColors: { buttonface: 0x1000000 } as never })).toThrow(
			SystemColorError,
		);
		expect(() => doc.setEnvironment({ systemColors: { windowtext: 0 } as never })).toThrow(
			SystemColorError,
		);
	});
});
