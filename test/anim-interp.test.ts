// Combining values (engine/anim-interp.zena, docs/contracts.md#combining-values): interpolation, addition and
// accumulation of the core value types, through the probe's animCombineProbe.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generate } from '../scripts/gen/anim-types.mjs';
import { atomText, input } from './probe.ts';
import { css, decode, ProbeError, valueProbe } from './values.ts';
import type { ValueProbe } from './values.ts';

interface AnimProbe extends ValueProbe {
	animCombineProbe(prop: number, op: number, a: number, b: number): number;
}

const OP = { interp: 0, add: 1, accum: 2 } as const;

interface Pair {
	prop: string;
	op: keyof typeof OP;
	a: string;
	b: string;
	t: number;
}

function setup() {
	const x = valueProbe() as AnimProbe;
	const ids = new Map<string, number>();
	// The regions are placed by the first inbuf.
	input(x, ' ');
	for (let p = 0; p < x.probePropCount(); p++) ids.set(atomText(x, x.probePropName(p)), p);
	const value = (prop: string, text: string) => {
		const r = x.probeValue(input(x, `${prop}: ${text}`));
		if (r < 0) throw new ProbeError(`probeValue(${prop}: ${text})`, r);
		return r;
	};
	/** text as the engine compiles and serializes it, for comparing with results. */
	const norm = (prop: string, text: string) => css(decode(x, value(prop, text)));
	/** Combines a and b of prop at t, as CSS text, or null when they don't combine. */
	const combine = ({ prop, op, a, b, t }: Pair): string | null => {
		const ra = value(prop, a);
		const rb = value(prop, b);
		new DataView(x.memory.buffer, x.inbuf(8), 8).setFloat64(0, t, true);
		const r = x.animCombineProbe(ids.get(prop)!, OP[op], ra, rb);
		if (r < -1) throw new ProbeError('animCombineProbe', r);
		return r < 0 ? null : css(decode(x, r));
	};
	return { combine, norm };
}

describe('combine', () => {
	const { combine, norm } = setup();
	const at = (prop: string, [a, b, t]: [string, string, number]) =>
		combine({ prop, op: 'interp', a, b, t });

	it('interpolates numbers and lengths, and extrapolates', () => {
		expect(at('opacity', ['0', '1', 0.25])).toBe('0.25');
		expect(at('margin-left', ['10px', '20px', 0.5])).toBe('15px');
		expect(at('margin-left', ['10px', '20px', 1.5])).toBe('25px');
		expect(at('margin-left', ['10px', '20px', -0.5])).toBe('5px');
	});

	it('adds and accumulates', () => {
		expect(combine({ prop: 'margin-left', op: 'add', a: '10px', b: '20px', t: 1 })).toBe('30px');
		expect(combine({ prop: 'margin-left', op: 'accum', a: '10px', b: '20px', t: 3 })).toBe('70px');
	});

	it('clamps to the range and rounds integers', () => {
		expect(at('padding-left', ['0px', '10px', -1])).toBe('0px');
		expect(at('opacity', ['0', '1', 2])).toBe('1');
		expect(at('z-index', ['1', '2', 0.5])).toBe('2');
		expect(at('z-index', ['1', '2', 0.4])).toBe('1');
		expect(at('z-index', ['-2', '-1', 0.5])).toBe('-1');
	});

	it('mixes lengths and percentages as calc()', () => {
		expect(at('margin-left', ['10px', '20%', 0.5])).toBe(norm('margin-left', 'calc(10% + 5px)'));
		expect(at('margin-left', ['10px', '20%', 0])).toBe(norm('margin-left', 'calc(0% + 10px)'));
		expect(combine({ prop: 'margin-left', op: 'add', a: '10px', b: '20%', t: 1 })).toBe(
			norm('margin-left', 'calc(20% + 10px)'),
		);
		expect(at('margin-left', ['10%', '20%', 0.5])).toBe('15%');
	});

	it('interpolates legacy colors in sRGB and others in Oklab', () => {
		expect(at('color', ['rgb(255, 255, 0)', 'rgb(0, 128, 0)', 0.3])).toBe('rgb(179, 217, 0)');
		expect(at('color', ['oklab(0 0 0)', 'oklab(1 0 0)', 0.5])).toBe('oklab(0.5 0 0)');
		expect(at('color', ['black', 'orange', 0.3])).toBe('rgb(77, 50, 0)');
		expect(at('color', ['oklab(0 0 0)', 'oklab(1 0 0)', -0.3])).toBe('oklab(0 0 0)');
		expect(at('color', ['oklab(0 0 0)', 'oklab(1 0 0)', 1.5])).toBe('oklab(1 0 0)');
		// Extrapolated alpha is clamped before un-premultiplying; at 0 the color is transparent black.
		expect(at('color', ['transparent', 'rgb(0, 128, 0)', 1.5])).toBe('rgb(0, 192, 0)');
		expect(at('color', ['transparent', 'rgb(0, 128, 0)', -1])).toBe('rgba(0, 0, 0, 0)');
		expect(
			combine({ prop: 'color', op: 'add', a: 'rgb(10, 20, 30)', b: 'rgb(10, 20, 30)', t: 1 }),
		).toBe('rgb(20, 40, 60)');
	});

	it('flips discrete values and keywords that differ', () => {
		expect(at('display', ['block', 'inline', 0.5])).toBeNull();
		expect(at('margin-left', ['auto', '10px', 0.5])).toBeNull();
		expect(at('margin-left', ['auto', 'auto', 0.5])).toBe('auto');
		expect(at('transition-duration', ['1s', '2s', 0.5])).toBeNull();
	});

	it('repeats lists to their least common multiple length', () => {
		expect(at('background-position-x', ['0px, 10px', '10px', 0.5])).toBe('5px, 10px');
	});
});

describe('animation types', () => {
	it('engine/anim-types-data.zena is what scripts/gen/anim-types.mjs writes', () => {
		expect(readFileSync(new URL('../engine/anim-types-data.zena', import.meta.url), 'utf8')).toBe(
			generate(),
		);
	});
});
