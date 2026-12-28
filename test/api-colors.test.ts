// Colors a terminal host can render: color-mix() computes to the color it resolves to when no input waits on the
// element (CSS Color 5 §10.1), and a host sets the system colors it knows (Canvas, CanvasText from OSC 10/11), which
// mixes and transitions then read. The terminal's palette (`-ansi-*`, from OSC 4) is set the same way.
import { describe, expect, it } from 'vitest';
import { Dirty, StyleDocument, SystemColorError } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

function setup(css: string) {
	const doc = new StyleDocument();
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

describe('computed color-mix()', () => {
	it('computes a mix of absolute colors to the mixed color', () => {
		const { frame, text, words } = setup(
			'.a { --accent: rgb(90 160 255); background-color: color-mix(in srgb, var(--accent) 20%, transparent) }',
		);
		frame(0);
		expect(text('background-color')).toBe('color(srgb 0.352941 0.627451 1 / 0.2)');
		expect(words()).toEqual([PROP_BG, 0x335aa0ff]);
	});

	it('computes mixes inside lists', () => {
		const { frame, text } = setup('.a { box-shadow: 1px 1px color-mix(in srgb, red 50%, blue) }');
		frame(0);
		expect(text('box-shadow')).toBe('color(srgb 0.5 0 0.5) 1px 1px');
	});

	it('keeps a mix that reads an unknown currentcolor or a system color the host has not set', () => {
		const { frame, text, words } = setup(`
			.a {
				color: color-mix(in srgb, currentcolor 50%, red);
				background-color: color-mix(in srgb, canvastext 20%, transparent);
			}
		`);
		frame(0);
		expect(text('color')).toBe('color-mix(in srgb, currentcolor, red)');
		expect(text('background-color')).toBe('color-mix(in srgb, canvastext 20%, transparent 80%)');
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

	it('keeps bare canvas and canvastext symbolic for tty until the host sets them', () => {
		const { doc, el, frame, text, words } = setup(
			'.a { color: canvastext; background-color: canvas }',
		);
		const symbolic = [PROP_COLOR | PROP_BG | 0x400 | 0x100, 0x80000200, 0x80000400];
		frame(0);
		expect(words()).toEqual(symbolic);
		doc.setEnvironment({ systemColors: { canvas: 0x101010, canvastext: 0xe0e0e0 } });
		expect(frame(16)).toContain(el);
		expect(text('color')).toBe('rgb(224, 224, 224)');
		expect(words()).toEqual([PROP_COLOR | PROP_BG, 0xffe0e0e0, 0xff101010]);
		doc.setEnvironment({ systemColors: {} });
		expect(frame(32)).toContain(el);
		expect(words()).toEqual(symbolic);
	});

	it('follows CanvasText in the initial color, which no style sets', () => {
		const { doc, el, frame, text } = setup('.b { color: red }');
		frame(0);
		expect(text('color')).toBe('canvastext');
		for (const [rgb, want] of [
			[0x010203, 'rgb(1, 2, 3)'],
			[0x040506, 'rgb(4, 5, 6)'],
		] as const) {
			doc.setEnvironment({ systemColors: { canvastext: rgb } });
			frame(16);
			expect(text('color')).toBe(want);
			// Nothing is packed: tty draws its own default.
			expect(doc.packedStyle(el)).toEqual(new Uint8Array(4));
		}
		doc.setEnvironment({ systemColors: {} });
		expect(text('color')).toBe('canvastext');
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

	it('computes a bare system color to the color the host set, and follows a change', () => {
		const { doc, el, frame, text, words } = setup(
			'.a { color: AccentColor; background-color: threedface }',
		);
		frame(0);
		expect(text('color')).toBe('accentcolor');
		doc.setEnvironment({ systemColors: { accentcolor: 0x102030 } });
		expect(frame(16)).toContain(el);
		expect(text('color')).toBe('rgb(16, 32, 48)');
		expect(words()).toEqual([PROP_COLOR, 0xff102030]);
		// The same value again changes nothing.
		doc.setEnvironment({ systemColors: { accentcolor: 0x102030 } });
		expect(frame(32)).toEqual([]);
		// ThreeDFace is ButtonFace.
		doc.setEnvironment({ systemColors: { buttonface: 0x405060 } });
		expect(frame(48)).toContain(el);
		expect(text('color')).toBe('accentcolor');
		expect(text('background-color')).toBe('rgb(64, 80, 96)');
	});

	it('leaves names that only look like colors alone', () => {
		const { doc, frame, text } = setup(`
			@keyframes mark { from { opacity: 0 } }
			.a { animation-name: mark; container-name: highlight; font-family: field }
		`);
		doc.setEnvironment({ systemColors: { mark: 1, highlight: 2, field: 3 } });
		frame(0);
		expect(text('animation-name')).toBe('mark');
		expect(text('container-name')).toBe('highlight');
		expect(text('font-family')).toBe('field');
	});

	it('resolves them in gradients, shadows, custom properties and keyframes', () => {
		const { doc, el, frame, text } = setup(`
			@keyframes k { from, to { outline-color: -ansi-red } }
			.a {
				--c: -ansi-red;
				color: var(--c);
				background-image: linear-gradient(-ansi-red, blue);
				box-shadow: 1px 1px -ansi-red;
				animation: k 1s infinite;
			}
		`);
		frame(0);
		for (const [rgb, want] of [
			[0x010203, 'rgb(1, 2, 3)'],
			[0x040506, 'rgb(4, 5, 6)'],
		] as const) {
			doc.setEnvironment({ systemColors: { '-ansi-red': rgb } });
			expect(frame(100)).toContain(el);
			for (const p of ['color', 'background-image', 'box-shadow', 'outline-color'])
				expect(text(p), p).toContain(want);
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
		for (const systemColors of [
			{ '-ansi-red': '-ansi-blue' },
			{ '-ansi-red': -1 },
			{ '-ansi-orange': 0 },
			{ accentcolor: 'canvas' },
			{ accentcolor: '-ansi-orange' },
		])
			expect(() => doc.setEnvironment({ systemColors } as never)).toThrow(SystemColorError);
		expect(doc.environment.systemColors).toEqual({});
	});
});

describe('the terminal palette', () => {
	it('keeps a bare color symbolic until the host sets it, then computes to the host color', () => {
		const { doc, el, frame, text, words } = setup(
			'.a { color: -ANSI-cyan; background-color: -ansi-bright-white }',
		);
		frame(0);
		expect(text('color')).toBe('-ansi-cyan');
		expect(words()).toEqual([PROP_COLOR | PROP_BG | 0x400 | 0x100, 0x80000106, 0x8000010f]);
		doc.setEnvironment({
			systemColors: { '-ansi-cyan': 0x12b5cb, '-ansi-bright-white': 0xfefefe },
		});
		expect(frame(16)).toContain(el);
		expect(text('color')).toBe('rgb(18, 181, 203)');
		expect(words()).toEqual([PROP_COLOR | PROP_BG, 0xff12b5cb, 0xfffefefe]);
		doc.setEnvironment({ systemColors: {} });
		expect(frame(32)).toContain(el);
		expect(text('color')).toBe('-ansi-cyan');
	});

	it("mixes with xterm's defaults until the host sets the color", () => {
		const { doc, el, frame, text } = setup(
			'.a { color: color-mix(in srgb, -ansi-bright-red 50%, black) }',
		);
		frame(0);
		expect(text('color')).toBe('color(srgb 0.5 0 0)');
		doc.setEnvironment({ systemColors: { '-ansi-bright-red': 0x0000ff } });
		expect(frame(16)).toContain(el);
		expect(text('color')).toBe('color(srgb 0 0 0.5)');
	});

	it('lets a system color name a palette color', () => {
		const { doc, el, frame, text, words } = setup(`
			.a { color: AccentColor; background-color: color-mix(in srgb, AccentColor, black) }
		`);
		doc.setEnvironment({ systemColors: { accentcolor: '-ansi-bright-blue' } });
		frame(0);
		// The palette is unknown: the terminal's own color, and the default in the mix.
		expect(text('color')).toBe('-ansi-bright-blue');
		expect(words()[1]).toBe(0x8000010c);
		expect(text('background-color')).toBe('color(srgb 0.180392 0.180392 0.5)');
		doc.setEnvironment({
			systemColors: { accentcolor: '-ansi-bright-blue', '-ansi-bright-blue': 0xff },
		});
		expect(frame(16)).toContain(el);
		expect(text('color')).toBe('rgb(0, 0, 255)');
		expect(text('background-color')).toBe('color(srgb 0 0 0.5)');
		expect(doc.environment.systemColors.accentcolor).toBe('-ansi-bright-blue');
		doc.setEnvironment({ systemColors: { accentcolor: '-ansi-red', '-ansi-bright-blue': 0xff } });
		expect(frame(32)).toContain(el);
		expect(text('color')).toBe('-ansi-red');
	});

	it('transitions from a palette color', () => {
		const { doc, el, frame, text } = setup(
			'.a { color: -ansi-red; transition: color 400ms linear } .a.b { color: rgb(0 0 0) }',
		);
		doc.setEnvironment({ systemColors: { '-ansi-red': 0x808080 } });
		frame(0);
		doc.tree.setAttribute(el, attr('class', 'a b'));
		frame(100);
		frame(200);
		frame(400);
		expect(text('color')).toBe('rgb(64, 64, 64)');
	});
});
