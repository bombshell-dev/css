// Packing (engine/pack.zena) against @bomb.sh/tty's own encoder, vendored in test/tty/: every property group the
// engine writes must be the bytes tty's pack() writes for the same OP_OPEN_ELEMENT directive, from the mask word on.
// Group by group over random directives, then from computed style records through the CSS mapping (ui's
// ttyContainerOptions), where tty resolves the CSS color text itself.
import { describe, expect, it } from 'vitest';
import { CascadeEngine } from './cascade.ts';
import { rng } from './match-fuzz.ts';
import type { Rng } from './match-fuzz.ts';
import { doc, el } from './match.ts';
import type { RefElement } from './reference-match.ts';
import { pack } from './tty/ops.ts';
import type { AttachPoint, BorderSide, Color, OpenElement, SizingAxis } from './tty/ops.ts';
import { POINTER_SHAPES } from './tty/pointer-shape.ts';

const OPEN = 0x02 as OpenElement['directive'];
const SYMBOLIC = 0x80000000;

/** tty's bytes for directive op, from its property mask on (after the opcode and the id, which is empty). */
function ttyGroups(op: Omit<OpenElement, 'directive' | 'id'>): Uint8Array {
	const mem = new ArrayBuffer(1024);
	const words = pack([{ directive: OPEN, id: '', ...op } as OpenElement], mem, 0);
	return new Uint8Array(mem, 8, words * 4 - 8).slice();
}

// ---- Group by group ----

// A color as tty takes it and the word the engine is given: [color, word, symbolic].
const SYMBOLIC_COLORS: [string, number][] = [
	['canvas', SYMBOLIC | 0x400],
	['canvastext', SYMBOLIC | 0x200],
	['currentcolor', SYMBOLIC | 0x800],
	['-ansi-red', SYMBOLIC | 0x101],
	['-ansi-bright-white', SYMBOLIC | 0x10f],
];

function color(r: Rng): [Color, number, boolean] {
	if (r.chance(0.4)) {
		const [c, w] = r.pick(SYMBOLIC_COLORS);
		return [c, w, true];
	}
	const w = r.chance(0.5) ? (0xff000000 | r.int(0x1000000)) >>> 0 : r.int(0x100000000);
	return [w, w | 0, false];
}

function axis(r: Rng): [SizingAxis, number, number, number] {
	const a = r.int(64);
	const b = r.int(64) / 4;
	switch (r.int(4)) {
		case 0:
			return [{ type: 'fit', min: a, max: b }, 0, a, b];
		case 1:
			return [{ type: 'grow', min: a, max: b }, 1, a, b];
		case 2:
			return [{ type: 'percent', value: b / 16 }, 2, b / 16, 0];
		default:
			return [{ type: 'fixed', value: a + 0.1 }, 3, a + 0.1, 0];
	}
}

const ATTACH: AttachPoint[] = [
	'left-top',
	'left-center',
	'left-bottom',
	'center-top',
	'center-center',
	'center-bottom',
	'right-top',
	'right-center',
	'right-bottom',
];

/** A random directive, and the same groups set on the engine. */
function directive(r: Rng, e: CascadeEngine): Omit<OpenElement, 'directive' | 'id'> {
	const x = e.x;
	x.packBeginProbe();
	const op: Omit<OpenElement, 'directive' | 'id'> = {};
	if (r.chance(0.5)) {
		const [c, w, s] = color(r);
		op.color = c;
		x.packColorProbe(w, s ? 1 : 0);
	}
	if (r.chance(0.5)) {
		const [wa, wt, w1, w2] = axis(r);
		const [ha, ht, h1, h2] = axis(r);
		const pad = [r.int(256), r.int(256), r.int(256), r.int(256)] as const;
		const gap = r.int(0x10000);
		const ttb = r.chance(0.5);
		const ax = r.int(3);
		const ay = r.int(3);
		op.layout = {
			width: wa,
			height: ha,
			padding: { left: pad[0], right: pad[1], top: pad[2], bottom: pad[3] },
			gap,
			direction: ttb ? 'ttb' : 'ltr',
			alignX: (['left', 'right', 'center'] as const)[ax],
			alignY: (['top', 'bottom', 'center'] as const)[ay],
		};
		x.packSizingProbe(wt, w1, w2, ht, h1, h2);
		x.packLayoutProbe(pad[0], pad[1], pad[2], pad[3], gap, ttb ? 1 : 0, ax, ay);
	}
	if (r.chance(0.5)) {
		const [c, w, s] = color(r);
		op.bg = c;
		x.packBgProbe(w, s ? 1 : 0);
	}
	if (r.chance(0.3)) {
		const cr = { tl: r.int(256), tr: r.int(256), bl: r.int(256), br: r.int(256) };
		op.cornerRadius = cr;
		x.packRadiusProbe(cr.tl, cr.tr, cr.bl, cr.br);
	}
	if (r.chance(0.5)) {
		const sides: BorderSide[] = [];
		const widths: number[] = [];
		for (let s = 0; s < 4; s++) {
			const width = r.int(4);
			const [fc, fw, fs] = color(r);
			const bgSet = r.chance(0.5);
			const [bc, bw, bs] = color(r);
			sides.push({ width, color: fc, ...(bgSet ? { bg: bc } : {}) });
			widths.push(width);
			const attr = (w: number, sym: boolean) => (sym ? w : w & 0xffffff);
			x.packBorderSideProbe(s, attr(fw, fs), bgSet ? attr(bw, bs) : 0x40000000);
		}
		op.border = { top: sides[0], right: sides[1], bottom: sides[2], left: sides[3] };
		x.packBorderProbe(widths[3]!, widths[1]!, widths[0]!, widths[2]!);
	}
	if (r.chance(0.3)) {
		const h = r.chance(0.5);
		const v = r.chance(0.5);
		op.clip = { horizontal: h, vertical: v };
		x.packClipProbe(h ? 1 : 0, v ? 1 : 0);
	}
	if (r.chance(0.3)) {
		const to = r.int(4);
		const pe = r.int(9);
		const pp = r.int(9);
		const mode = r.int(2);
		const clip = r.int(2);
		const z = r.int(0x20000) - 0x10000;
		const f = {
			x: r.int(100) - 50.5,
			y: r.int(100) / 3,
			w: r.int(10),
			h: r.int(10) / 7,
			parent: r.int(1000),
		};
		op.floating = {
			x: f.x,
			y: f.y,
			expand: { width: f.w, height: f.h },
			parent: f.parent,
			attachTo: (['none', 'parent', 'element', 'root'] as const)[to],
			attachPoints: { element: ATTACH[pe], parent: ATTACH[pp] },
			pointerCaptureMode: (['capture', 'passthrough'] as const)[mode],
			clipTo: (['none', 'attached-parent'] as const)[clip],
			zIndex: z,
		};
		x.packFloatingProbe(
			f.x,
			f.y,
			f.w,
			f.h,
			f.parent,
			to | (pe << 8) | (pp << 16) | (mode << 24),
			clip | ((z & 0xffff) << 8),
		);
	}
	if (r.chance(0.3)) {
		const names = [
			'x',
			'y',
			'position',
			'width',
			'height',
			'size',
			'bg',
			'overlay',
			'borderColor',
			'borderWidth',
			'all',
		] as const;
		const bits = [1, 2, 3, 4, 8, 12, 16, 32, 128, 256, 1 | 2 | 4 | 8 | 16 | 32 | 128 | 256];
		const pick = names.map((_, i) => i).filter(() => r.chance(0.3));
		const easing = r.int(4);
		const interactive = r.chance(0.5);
		const duration = r.int(1000) / 3;
		op.transition = {
			duration,
			properties: pick.map((i) => names[i]!),
			easing: (['linear', 'easeIn', 'easeOut', 'easeInOut'] as const)[easing],
			interactive,
		};
		x.packTransitionProbe(
			duration,
			pick.reduce((m, i) => m | bits[i]!, 0),
			easing,
			interactive ? 1 : 0,
		);
	}
	if (r.chance(0.3)) {
		const i = r.int(POINTER_SHAPES.length);
		op.cursor = POINTER_SHAPES[i];
		x.packCursorProbe(i);
	}
	return op;
}

describe('pack groups', () => {
	it('writes every group as tty does, over 2000 random directives', () => {
		const e = new CascadeEngine();
		const r = rng(42);
		for (let i = 0; i < 2000; i++) {
			const op = directive(r, e);
			const mine = e.packed();
			expect(Buffer.from(mine).toString('hex'), JSON.stringify(op)).toBe(
				Buffer.from(ttyGroups(op)).toString('hex'),
			);
		}
	});
});

// ---- From records ----

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Whole px from 0 to 255 as a number, else 0. */
function px(text: string | null): number {
	const m = text === null ? null : /^(\d+)(px)?$/.exec(text);
	if (!m || (m[2] === undefined && m[1] !== '0')) return 0;
	const n = Number(m[1]);
	return n <= 255 ? n : 0;
}

/** The directive ui's ttyContainerOptions mapping gives, read from the record as CSS text. */
function expected(e: CascadeEngine, rec: number): Omit<OpenElement, 'directive' | 'id'> {
	const t = (p: string) => e.text(rec, p);
	const op: Omit<OpenElement, 'directive' | 'id'> = {};
	const c = t('color');
	if (c !== null) op.color = c;
	const ttb = t('flex-direction') === 'column';
	const gap = px(ttb ? t('row-gap') : t('column-gap'));
	const pad = SIDES.map((s) => px(t(`padding-${s}`)));
	if (ttb || gap || pad.some((p) => p)) {
		op.layout = {
			padding: { top: pad[0], right: pad[1], bottom: pad[2], left: pad[3] },
			gap,
			direction: ttb ? 'ttb' : 'ltr',
		};
	}
	const bg = t('background-color');
	if (bg !== null && bg !== 'transparent' && !bg.endsWith(' / 0)')) op.bg = bg;
	const border: NonNullable<OpenElement['border']> = {};
	for (const s of SIDES) {
		if (t(`border-${s}-style`) !== 'solid') continue;
		const w = t(`border-${s}-width`);
		const cells = w === null ? 1 : /^0(px)?$/.test(w) ? 0 : px(w) || 1;
		if (cells) border[s] = { width: cells, color: t(`border-${s}-color`) ?? 'currentcolor' };
	}
	if (Object.keys(border).length) op.border = border;
	const cursor = t('cursor');
	if (cursor !== null && (POINTER_SHAPES as readonly string[]).includes(cursor))
		op.cursor = cursor as OpenElement['cursor'];
	return op;
}

const COLORS = [
	'red',
	'rebeccapurple',
	'#0f08',
	'#12345678',
	'rgb(1 2 3)',
	'rgb(10% 20% 30% / 0.5)',
	'rgba(255, 0, 0, 0.25)',
	'hsl(120 100% 25%)',
	'hsl(200deg 50% 60% / 40%)',
	'hwb(30 10% 20%)',
	'transparent',
	'currentcolor',
	'canvas',
	'canvastext',
	'-ansi-black',
	'-ansi-yellow',
	'-ansi-bright-magenta',
];
const DECLS: Record<string, readonly string[]> = {
	color: COLORS,
	'background-color': COLORS,
	'flex-direction': ['row', 'column', 'row-reverse'],
	gap: ['0', '3px', '1px 2px', 'normal', '1.5px', '2em', '300px'],
	padding: ['0', '1px', '1px 2px 3px 4px', '2em', '255px', '256px'],
	border: [
		'1px solid red',
		'solid',
		'0 solid',
		'dashed',
		'3px solid -ansi-cyan',
		'thick solid canvas',
	],
	'border-left': ['2px solid currentcolor', 'none'],
	'border-top-color': COLORS,
	'padding-inline': ['1px 2px', '3px'],
	'padding-block-start': ['4px', '0'],
	'border-inline-end': ['1px solid red', 'none'],
	'writing-mode': ['vertical-rl', 'horizontal-tb'],
	direction: ['rtl', 'ltr'],
	cursor: ['pointer', 'text', 'zoom-out', 'auto', 'not-allowed', 'default'],
};

function randomStyle(r: Rng): string {
	const names = Object.keys(DECLS);
	return Array.from({ length: r.int(6) + 1 }, () => {
		const n = r.pick(names);
		return `${n}: ${r.pick(DECLS[n]!)}`;
	}).join('; ');
}

function packedOf(style: string): { e: CascadeEngine; rec: number } {
	const e = new CascadeEngine();
	const p: RefElement = el('div', { style });
	const { id } = e.load(doc(el('body', {}, p)));
	e.full();
	return { e, rec: e.record(id.get(p)!) };
}

describe('pack records', () => {
	it('packs computed records as tty packs the CSS text, over 500 random styles', () => {
		const r = rng(7);
		for (let i = 0; i < 500; i++) {
			const style = randomStyle(r);
			const { e, rec } = packedOf(style);
			const op = expected(e, rec);
			expect(Buffer.from(e.pack(rec)).toString('hex'), `${style}\n${JSON.stringify(op)}`).toBe(
				Buffer.from(ttyGroups(op)).toString('hex'),
			);
		}
	});

	it('packs flow-relative sides as the physical sides they map to', () => {
		const pack = (style: string) => {
			const { e, rec } = packedOf(style);
			return Buffer.from(e.pack(rec)).toString('hex');
		};
		expect(
			pack('padding-inline: 1px 2px; padding-block: 3px 4px; border-inline-end: 2px solid red'),
		).toBe(pack('padding: 3px 2px 4px 1px; border-right: 2px solid red'));
		expect(
			pack(
				'writing-mode: vertical-rl; direction: rtl; padding-inline-start: 1px; padding-block-start: 2px',
			),
		).toBe(
			pack('writing-mode: vertical-rl; direction: rtl; padding-bottom: 1px; padding-right: 2px'),
		);
	});

	it('leaves out what tty has no group for', () => {
		const { e, rec } = packedOf(
			'border: 1px dotted red; color: color-mix(in srgb, red, currentcolor)',
		);
		expect(Array.from(e.pack(rec))).toEqual([0, 0, 0, 0]);
		// An empty record packs as the mask alone.
		const empty = packedOf('');
		expect(Array.from(empty.e.pack(empty.rec))).toEqual([0, 0, 0, 0]);
	});

	it('packs colors in any space as sRGB', () => {
		const pack = (style: string) => {
			const { e, rec } = packedOf(style);
			return Array.from(e.pack(rec));
		};
		const red = pack('color: red; background-color: #00ff0080');
		expect(pack('color: hsl(0 100% 50%); background-color: hwb(120 0% 0% / 0.5)')).toEqual(red);
		expect(pack('color: lab(54.29 80.8 69.89); background-color: color(srgb 0 1 0 / 0.5)')).toEqual(
			red,
		);
	});

	it('packs symbolic colors with the symbolic mask bits', () => {
		const { e, rec } = packedOf('color: -ansi-red; background-color: canvas');
		const v = new DataView(e.pack(rec).buffer);
		expect(v.getUint32(0, true)).toBe(0x200 | 0x400 | 0x02 | 0x100);
		expect(v.getUint32(4, true)).toBe((SYMBOLIC | 0x101) >>> 0);
		expect(v.getUint32(8, true)).toBe((SYMBOLIC | 0x400) >>> 0);
	});
});
