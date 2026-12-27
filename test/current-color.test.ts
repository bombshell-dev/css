import { describe, expect, it } from 'vitest';
import { page, type Page } from './page.ts';

const HALF = 'color-mix(in srgb, currentcolor 50%, transparent)';

/** The color `background-color` computes to on `el`, read without inheritance as a renderer does. */
function bg(p: Page, el = 'b'): string {
	return own(p, { el });
}

function own(
	p: Page,
	{ el = 'b', property = 'background-color' }: { el?: string; property?: string },
): string {
	return p.document.computedStyle(p.id(el), { inherit: false }).getPropertyValue(property);
}

/** The ids of the elements `update()` reports, once every earlier change is settled. */
function reported(p: Page, change: () => void): string[] {
	const { document } = p;
	for (const n of document.update()) document.tree.clearDirty(n, 4);
	change();
	const list = document.update();
	return ['a', 'b', 'c', 'd'].filter((id) => {
		try {
			return list.includes(p.id(id));
		} catch {
			return false;
		}
	});
}

describe('currentcolor inside a color function', () => {
	it('resolves to the inherited color when read', () => {
		const p = page(['div', { id: 'a' }, ['p', {}, ['i', { id: 'b' }]]], {
			css: `#a { color: red } #b { background-color: ${HALF}; border-top-color: rgb(from currentcolor g r b) }`,
		});
		for (const inherit of [true, false]) {
			const style = p.document.computedStyle(p.id('b'), { inherit });
			expect(style.getPropertyValue('background-color')).toBe('color(srgb 1 0 0 / 0.5)');
			expect(style.getPropertyValue('border-top-color')).toBe('color(srgb 0 1 0)');
			expect(style.get('background-color')).toMatchObject({ type: 'color', space: 'srgb' });
		}
	});

	it('prefers the element’s own color', () => {
		const p = page(['div', { id: 'a' }, ['i', { id: 'b' }]], {
			css: `#a { color: red } #b { color: lime; background-color: ${HALF} }`,
		});
		expect(bg(p)).toBe('color(srgb 0 1 0 / 0.5)');
	});

	it('leaves a bare currentcolor alone', () => {
		const p = page(['div', { id: 'b' }], {
			css: '#b { color: red; background-color: currentcolor }',
		});
		expect(bg(p)).toBe('currentcolor');
	});

	it('resolves inside a gradient and a shadow', () => {
		const p = page(['div', { id: 'b' }], {
			css: `#b { color: red; text-shadow: 1px 1px ${HALF}; background-image: linear-gradient(${HALF}, blue) }`,
		});
		expect(own(p, { el: 'b', property: 'text-shadow' })).toContain('color(srgb 1 0 0 / 0.5)');
		expect(own(p, { el: 'b', property: 'background-image' })).toContain('color(srgb 1 0 0 / 0.5)');
	});

	it('uses the inheriting element’s color, not its parent’s', () => {
		const p = page(['div', { id: 'a' }, ['i', { id: 'b' }]], {
			css: `#a { color: red; background-color: ${HALF}; text-shadow: 1px 1px ${HALF} }
				#b { color: lime; background-color: inherit }`,
		});
		expect(bg(p, 'a')).toBe('color(srgb 1 0 0 / 0.5)');
		expect(bg(p, 'b')).toBe('color(srgb 0 1 0 / 0.5)');
		expect(p.text('b', 'text-shadow')).toContain('color(srgb 0 1 0 / 0.5)');
	});

	it('is the parent’s color in color itself', () => {
		const p = page(
			['div', { id: 'a' }, ['p', { id: 'b' }, ['i', { id: 'c' }, ['i', { id: 'd' }]]]],
			{
				css: `#a { color: rgb(200 100 0) } #b { color: rgb(from currentcolor g r b) }
				#c { color: rgb(from currentcolor b g r) } #d { background-color: rgb(from currentcolor r g b) }`,
			},
		);
		expect(own(p, { el: 'b', property: 'color' })).toBe('color(srgb 0.392157 0.784314 0)');
		expect(own(p, { el: 'c', property: 'color' })).toBe('color(srgb 0 0.784314 0.392157)');
		expect(bg(p, 'd')).toBe('color(srgb 0 0.784314 0.392157)');
	});

	it('stays a function when the color is not known, until the host sets it', () => {
		const p = page(['div', { id: 'b' }], { css: `#b { background-color: ${HALF} }` });
		expect(bg(p)).toBe('color-mix(in srgb, currentcolor, transparent)');
		const set = () => p.document.setEnvironment({ systemColors: { canvastext: 0xff0000 } });
		expect(reported(p, set)).toEqual(['b']);
		expect(bg(p)).toBe('color(srgb 1 0 0 / 0.5)');
	});

	it('packs for tty', () => {
		const word = (css: string) => {
			const p = page(['div', { id: 'a' }, ['i', { id: 'b' }]], { css });
			return p.document.packedStyle(p.id('b'));
		};
		expect(word(`#a { color: red } #b { background-color: ${HALF} }`)).toEqual(
			word('#b { background-color: rgb(255 0 0 / 50%) }'),
		);
	});
});

describe('update() with currentcolor inside a color function', () => {
	const TREE = [
		'div',
		{ id: 'a' },
		['p', {}, ['i', { id: 'b' }], ['i', { id: 'c' }]],
		['i', { id: 'd' }],
	] as const;
	const tree = (css: string) => page(TREE as never, { css });

	it('reports the elements using it when the color they inherit changes', () => {
		const p = tree(`#a { color: red } #b { background-color: ${HALF} }
			#d { color: blue; background-color: ${HALF} }`);
		expect(reported(p, () => p.setAttribute('a', 'style', 'color: lime'))).toEqual(['a', 'b']);
		expect(bg(p)).toBe('color(srgb 0 1 0 / 0.5)');
	});

	it('reports no one when another property changes', () => {
		const p = tree(`#a { color: red } #b { background-color: ${HALF} }`);
		expect(reported(p, () => p.setAttribute('a', 'style', 'width: 1px'))).toEqual(['a']);
	});

	it('follows color through elements whose color reads it', () => {
		const p = tree(`#a { color: rgb(200 100 0) } p { color: rgb(from currentcolor g r b) }
			#b { background-color: rgb(from currentcolor r g b) }`);
		expect(bg(p)).toBe('color(srgb 0.392157 0.784314 0)');
		expect(reported(p, () => p.setAttribute('a', 'style', 'color: rgb(0 100 0)'))).toEqual([
			'a',
			'b',
		]);
		expect(bg(p)).toBe('color(srgb 0.392157 0 0)');
	});

	it('reports them after a synchronous read took the change in first', () => {
		const p = tree(
			`#a { color: red } #c { color: rgb(from currentcolor g r b) } #b { background-color: ${HALF} }`,
		);
		const change = () => {
			p.setAttribute('a', 'style', 'color: lime');
			expect(p.text('a', 'color')).toBe('lime');
			expect(p.text('c', 'color')).toBe('color(srgb 1 0 0)');
			expect(bg(p)).toBe('color(srgb 0 1 0 / 0.5)');
		};
		expect(reported(p, change)).toEqual(['a', 'b', 'c']);
	});

	it('reports them when their subtree moves under another color', () => {
		for (const read of [false, true]) {
			const p = page(
				['div', {}, ['p', { id: 'a' }, ['i', { id: 'c' }, ['i', { id: 'b' }]]], ['p', { id: 'd' }]],
				{ css: `#a { color: red } #d { color: lime } #b { background-color: ${HALF} }` },
			);
			const { tree: t } = p.document;
			const change = () => {
				t.insert(p.id('d'), p.id('c'), null);
				if (read) p.text('c', 'width');
			};
			expect(reported(p, change)).toContain('b');
			expect(bg(p)).toBe('color(srgb 0 1 0 / 0.5)');
		}
	});

	it('shares styles between matching siblings', () => {
		const p = page(['div', { id: 'a' }, ['i', { id: 'b' }], ['i', { id: 'c' }]], {
			css: `#a { color: red } i { background-color: ${HALF} }`,
		});
		expect(reported(p, () => p.setAttribute('a', 'style', 'color: lime'))).toEqual(['a', 'b', 'c']);
		expect(bg(p, 'c')).toBe('color(srgb 0 1 0 / 0.5)');
	});

	it('reports them on each frame of a color transition', () => {
		const p = tree(
			`#a { color: rgb(0 0 0); transition: color 100ms linear } #b { background-color: ${HALF} }`,
		);
		p.document.setTime(0);
		p.document.update();
		p.setAttribute('a', 'style', 'color: rgb(200 0 0)');
		p.document.update();
		p.document.setTime(1);
		p.document.update();
		expect(reported(p, () => p.document.setTime(51))).toEqual(['a', 'b']);
		expect(bg(p)).toBe('color(srgb 0.392157 0 0 / 0.5)');
	});
});

describe('currentcolor inside a color function of a pseudo-element', () => {
	const css = `#a { color: red } input::placeholder { color: rgb(from currentcolor r g b / 50%) }
		input::checkmark { background-color: color-mix(in srgb, currentcolor, white) }
		input::picker-icon { color: blue; background-color: color-mix(in srgb, currentcolor, white) }`;

	it('reads the pseudo-element’s own color, then its element’s', () => {
		const p = page(
			['div', { id: 'a' }, ['input', { id: 'b' }], ['input', { id: 'c', style: 'color: lime' }]],
			{ css },
		);
		p.document.update();
		const read = (el: string, pseudo: '::placeholder' | '::checkmark' | '::picker-icon') =>
			[false, true].map((inherit) =>
				p.document
					.computedStyle(p.id(el), { pseudo, inherit })
					?.getPropertyValue(pseudo === '::placeholder' ? 'color' : 'background-color'),
			);
		expect(read('b', '::placeholder')).toEqual(Array(2).fill('color(srgb 1 0 0 / 0.5)'));
		expect(read('b', '::checkmark')).toEqual(Array(2).fill('color(srgb 1 0.5 0.5)'));
		expect(read('b', '::picker-icon')).toEqual(Array(2).fill('color(srgb 0.5 0.5 1)'));
		expect(read('c', '::placeholder')).toEqual(Array(2).fill('color(srgb 0 1 0 / 0.5)'));
	});

	it('reports its element when the inherited color changes', () => {
		const p = page(['div', { id: 'a' }, ['input', { id: 'b' }]], { css });
		expect(reported(p, () => p.setAttribute('a', 'style', 'color: lime'))).toEqual(['a', 'b']);
		const style = p.document.computedStyle(p.id('b'), { pseudo: '::placeholder', inherit: false });
		expect(style?.getPropertyValue('color')).toBe('color(srgb 0 1 0 / 0.5)');
	});
});
