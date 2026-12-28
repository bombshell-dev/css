// AccentColor and AccentColorText take their value from accent-color (CSS Color 4 §6.2), and from the host's system
// colors where it is `auto` or colors are forced.
import { describe, expect, it } from 'vitest';
import { Dirty, StyleDocument, type Environment } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

/** `html > #a > #b > #c`, each with its id as its class too. */
function setup(css: string, environment: Partial<Environment> = {}) {
	const doc = new StyleDocument({ environment });
	doc.addStyleSheet(css);
	const html = doc.tree.createElement('html', HTML, []);
	doc.tree.insert(0, html, null);
	const nodes: Record<string, number> = { html };
	let parent = html;
	for (const id of ['a', 'b', 'c']) {
		nodes[id] = doc.tree.createElement('p', HTML, [attr('class', id)]);
		doc.tree.insert(parent, nodes[id], null);
		parent = nodes[id];
	}
	let t = 0;
	const frame = (at = (t += 16)) => {
		t = at;
		doc.setTime(at);
		const changed = doc.update();
		for (const n of changed) doc.tree.clearDirty(n, Dirty.Build);
		return changed;
	};
	const get = (id: string, p: string) => doc.computedStyle(nodes[id]!).getPropertyValue(p);
	const set = (id: string, cls: string) => doc.tree.setAttribute(nodes[id]!, attr('class', cls));
	return { doc, nodes, frame, get, set };
}

describe('AccentColor', () => {
	it("is the element's own accent-color, wherever it is declared", () => {
		const { frame, get } = setup(
			'.a { color: AccentColor; accent-color: rgb(1 2 3); background-color: ACCENTCOLOR }',
			{ systemColors: { accentcolor: 0xff0000 } },
		);
		frame();
		expect(get('a', 'color')).toBe('rgb(1, 2, 3)');
		expect(get('a', 'background-color')).toBe('rgb(1, 2, 3)');
	});

	it('is the inherited accent-color, and follows a change', () => {
		const { doc, nodes, frame, get, set } = setup(`
			.a { accent-color: rgb(1 2 3) }
			.a.x { accent-color: rgb(4 5 6) }
			.c {
				color: AccentColor;
				background-color: color-mix(in srgb, AccentColor, black);
				background-image: linear-gradient(AccentColor, red);
				border-top-color: rgb(from AccentColor r g 0);
			}
			.c::before { content: 'x'; color: AccentColor }
		`);
		frame();
		expect(get('c', 'color')).toBe('rgb(1, 2, 3)');
		set('a', 'a x');
		expect(frame()).toContain(nodes.c);
		expect(get('c', 'color')).toBe('rgb(4, 5, 6)');
		expect(get('c', 'background-color')).toBe('color(srgb 0.007843 0.009804 0.011765)');
		expect(get('c', 'background-image')).toContain('rgb(4, 5, 6)');
		expect(get('c', 'border-top-color')).toBe('color(srgb 0.015686 0.019608 0)');
		expect(doc.computedStyle(nodes['c']!, { pseudo: '::before' })?.getPropertyValue('color')).toBe(
			'rgb(4, 5, 6)',
		);
		set('a', '');
		expect(frame()).toContain(nodes.c);
		expect(get('c', 'color')).toBe('accentcolor');
	});

	it("is the host's color where accent-color is auto", () => {
		const { doc, frame, get } = setup(
			`.a { accent-color: red; color: AccentColor }
			.b { accent-color: auto; color: AccentColor }
			.c { background-color: AccentColor }`,
			{ systemColors: { accentcolor: 0x102030 } },
		);
		frame();
		expect(get('a', 'color')).toBe('red');
		expect(get('b', 'color')).toBe('rgb(16, 32, 48)');
		expect(get('c', 'background-color')).toBe('rgb(16, 32, 48)');
		doc.setEnvironment({ systemColors: { accentcolor: '-ansi-cyan' } });
		frame();
		expect(get('b', 'color')).toBe('-ansi-cyan');
	});

	it("is the parent's accent-color inside accent-color itself, or the host's color with none", () => {
		const { frame, get } = setup(
			`.a { accent-color: AccentColor; color: AccentColor }
			.b { accent-color: color-mix(in srgb, AccentColor, black); color: AccentColor }
			.c { accent-color: color-mix(in srgb, AccentColor, currentcolor); background-color: AccentColor }`,
			{ systemColors: { accentcolor: 0xff0000 } },
		);
		frame();
		expect(get('a', 'color')).toBe('rgb(255, 0, 0)');
		expect(get('b', 'accent-color')).toBe('color(srgb 0.5 0 0)');
		expect(get('b', 'color')).toBe('color(srgb 0.5 0 0)');
		expect(get('c', 'background-color')).toBe('color(srgb 0.5 0 0)');
	});

	it("restyles an accent-color that uses the parent's", () => {
		const { nodes, frame, get, set } = setup(
			`.a { accent-color: rgb(1 2 3) }
			.a.x { accent-color: rgb(4 5 6) }
			.b { accent-color: AccentColor }
			.c { accent-color: rgb(from AccentColor b g r); color: AccentColor }`,
		);
		frame();
		expect(get('b', 'accent-color')).toBe('rgb(1, 2, 3)');
		expect(get('c', 'color')).toBe('color(srgb 0.011765 0.007843 0.003922)');
		set('a', 'a x');
		expect(frame()).toContain(nodes.c);
		expect(get('b', 'accent-color')).toBe('rgb(4, 5, 6)');
		expect(get('c', 'color')).toBe('color(srgb 0.023529 0.019608 0.015686)');
	});

	it('leaves a color that waits for the host as it is', () => {
		const { doc, frame, get } = setup(`
			.a { accent-color: -ansi-cyan }
			.b { color: AccentColor; background-color: color-mix(in srgb, AccentColor, black) }
			.c { accent-color: color-mix(in srgb, AccentColor, currentcolor); color: AccentColor }
		`);
		frame();
		expect(get('b', 'color')).toBe('-ansi-cyan');
		expect(get('b', 'background-color')).toBe('color(srgb 0 0.401961 0.401961)');
		expect(get('c', 'color')).toMatch(/^color/);
		doc.setEnvironment({ systemColors: { '-ansi-cyan': 0xffff } });
		frame();
		expect(get('b', 'color')).toBe('rgb(0, 255, 255)');
	});

	it('takes a currentcolor accent-color against the element that uses it', () => {
		const { nodes, frame, get, set } = setup(`
			.a { accent-color: currentcolor; color: red }
			.b { color: blue; background-color: AccentColor;
				border-top-color: color-mix(in srgb, AccentColor, black) }
			.b.x { color: lime }
			.c { color: AccentColor; accent-color: color-mix(in srgb, currentcolor, black); outline-color: AccentColor }
		`);
		frame();
		expect(get('b', 'background-color')).toBe('currentcolor');
		expect(get('b', 'border-top-color')).toBe('color(srgb 0 0 0.5)');
		expect(get('c', 'color')).toBe('color(srgb 0 0 0.5)');
		expect(get('c', 'outline-color')).toBe('color(srgb 0 0 0.25)');
		set('b', 'b x');
		expect(frame()).toEqual(expect.arrayContaining([nodes.b, nodes.c]));
		expect(get('b', 'border-top-color')).toBe('color(srgb 0 0.5 0)');
		expect(get('c', 'outline-color')).toBe('color(srgb 0 0.25 0)');
	});

	it('mixes with currentcolor', () => {
		const { frame, get } = setup(
			'.a { accent-color: red; color: blue; background-color: color-mix(in srgb, AccentColor, currentcolor) }',
		);
		frame();
		expect(get('a', 'background-color')).toBe('color(srgb 0.5 0 0.5)');
	});

	it("is the element's accent-color in keyframes, and follows its transition", () => {
		const { frame, get, set } = setup(`
			@keyframes k { from, to { outline-color: AccentColor } }
			.a { accent-color: rgb(0 0 0); transition: accent-color 400ms linear }
			.a.x { accent-color: rgb(200 200 200) }
			.b { animation: k 1s infinite }
			.c { color: AccentColor }
		`);
		frame(0);
		frame(100);
		expect(get('b', 'outline-color')).toBe('rgb(0, 0, 0)');
		set('a', 'a x');
		frame(200);
		frame(300);
		frame(500);
		expect(get('a', 'accent-color')).toBe('rgb(100, 100, 100)');
		expect(get('b', 'outline-color')).toBe('rgb(100, 100, 100)');
		expect(get('c', 'color')).toBe('rgb(100, 100, 100)');
	});

	it('transitions when accent-color changes', () => {
		const { frame, get, set } = setup(`
			.a { accent-color: rgb(0 0 0) }
			.a.x { accent-color: rgb(200 200 200) }
			.b { color: AccentColor; transition: color 400ms linear }
		`);
		frame(0);
		set('a', 'a x');
		frame(100);
		frame(200);
		frame(400);
		expect(get('b', 'color')).toBe('rgb(100, 100, 100)');
	});

	it("is the host's while colors are forced", () => {
		const { doc, nodes, frame, get } = setup(
			'.a { accent-color: red } .b { color: AccentColor; accent-color: blue } .c { color: AccentColorText }',
			{ systemColors: { accentcolor: 0x102030, accentcolortext: 0x405060 } },
		);
		frame();
		expect(get('b', 'color')).toBe('blue');
		doc.setEnvironment({ forcedColors: 'active' });
		expect(frame()).toContain(nodes.b);
		expect(get('b', 'color')).toBe('rgb(16, 32, 48)');
		expect(get('c', 'color')).toBe('rgb(64, 80, 96)');
		expect(get('b', 'accent-color')).toBe('blue');
		doc.setEnvironment({ forcedColors: 'none' });
		expect(frame()).toContain(nodes.b);
		expect(get('b', 'color')).toBe('blue');
	});
});

describe('AccentColorText', () => {
	it('contrasts with accent-color', () => {
		for (const [accent, want] of [
			['blue', 'rgb(255, 255, 255)'],
			['yellow', 'rgb(0, 0, 0)'],
			['rgb(117 117 117)', 'rgb(255, 255, 255)'],
			['rgb(118 118 118)', 'rgb(0, 0, 0)'],
			['oklch(0.9 0.1 90)', 'rgb(0, 0, 0)'],
		]) {
			const { frame, get } = setup(`.a { accent-color: ${accent} } .b { color: AccentColorText }`);
			frame();
			expect(get('b', 'color'), accent).toBe(want);
		}
	});

	it("is the host's where accent-color is auto", () => {
		const { frame, get } = setup('.a { color: AccentColorText }', {
			systemColors: { accentcolortext: 0x102030 },
		});
		frame();
		expect(get('a', 'color')).toBe('rgb(16, 32, 48)');
	});

	it("contrasts with the host's accentcolor when the host sets only that", () => {
		const { doc, nodes, frame, get } = setup(
			`.a { color: AccentColorText; background-color: color-mix(in srgb, AccentColorText, red) }
			.b { accent-color: yellow }
			.c { accent-color: auto; color: AccentColorText }`,
			{ systemColors: { accentcolor: 0x000080 } },
		);
		const host = (systemColors: Environment['systemColors']) => {
			doc.setEnvironment({ systemColors });
			expect(frame()).toContain(nodes.a);
			return get('a', 'color');
		};
		frame();
		expect(get('a', 'color')).toBe('rgb(255, 255, 255)');
		expect(get('a', 'background-color')).toBe('color(srgb 1 0.5 0.5)');
		expect(get('c', 'color')).toBe('rgb(255, 255, 255)');
		expect(host({ accentcolor: 0xffff00 })).toBe('rgb(0, 0, 0)');
		expect(host({ accentcolor: 0xffff00, accentcolortext: 0x102030 })).toBe('rgb(16, 32, 48)');
		expect(host({})).toBe('accentcolortext');
	});

	it('contrasts with the palette color accentcolor names', () => {
		const { doc, nodes, frame, get } = setup('.a { color: AccentColorText }', {
			systemColors: { accentcolor: '-ansi-cyan' },
		});
		frame();
		expect(get('a', 'color')).toBe('rgb(0, 0, 0)');
		doc.setEnvironment({ systemColors: { accentcolor: '-ansi-cyan', '-ansi-cyan': 0x003040 } });
		expect(frame()).toContain(nodes.a);
		expect(get('a', 'color')).toBe('rgb(255, 255, 255)');
	});

	it("doesn't follow the host's accentcolor while colors are forced", () => {
		const { doc, nodes, frame, get } = setup('.a { color: AccentColorText }', {
			systemColors: { accentcolor: 0xffff00 },
			forcedColors: 'active',
		});
		frame();
		expect(get('a', 'color')).toBe('accentcolortext');
		doc.setEnvironment({ forcedColors: 'none' });
		expect(frame()).toContain(nodes.a);
		expect(get('a', 'color')).toBe('rgb(0, 0, 0)');
	});
});

describe('records', () => {
	it('hold an inherited accent-color, and nothing when no element sets one', () => {
		const { doc, nodes, frame } = setup('.b { accent-color: red }');
		frame();
		const own = (id: string) =>
			doc.computedStyle(nodes[id]!, { inherit: false }).getPropertyValue('accent-color');
		expect(own('a')).toBe('');
		expect(own('c')).toBe('red');
	});
});
