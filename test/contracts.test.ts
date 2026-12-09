import { describe, expect, it } from 'vitest';
import { atomText, input, probe, R_RULE, R_TOK, words } from './probe.ts';
import type { Probe } from './probe.ts';

const intern = (x: Probe, text: string) => x.atom(0, input(x, text), 0);
const internLower = (x: Probe, text: string) => x.atom(0, input(x, text), 1);

describe('probe engine', () => {
	it('fills the token buffer, EOF last', () => {
		const x = probe();
		const count = x.tokenize(input(x, 'a { b: c }'));
		// a, ws, {, ws, b, :, ws, c, ws, }, EOF
		expect(count).toBe(11);
		const w = words(x, R_TOK);
		expect(w.length).toBe(count * 6);
		expect(w[(count - 1) * 6]! & 0xff).toBe(0);
	});

	it('parses into R_RULE nodes', () => {
		const x = probe();
		const len = input(x, 'a{}');
		expect(x.probeParse(len)).toBe(2);
		// The sheet, then a qualified rule with prelude [0, 1) and block token 1.
		expect(Array.from(words(x, R_RULE))).toEqual([
			0, -1, 1, -1, -1, 0, 3, -1, 1, 0, -1, -1, -1, 0, 1, 1,
		]);
	});
});

describe('atoms', () => {
	it('interns equal text to one atom', () => {
		const x = probe();
		const a = intern(x, 'color');
		expect(intern(x, 'color')).toBe(a);
		expect(intern(x, 'Color')).not.toBe(a);
		expect(internLower(x, 'Color')).toBe(a);
		expect(atomText(x, a)).toBe('color');
		expect(intern(x, '')).toBe(intern(x, ''));
	});

	it('lowercases ASCII only', () => {
		const x = probe();
		expect(atomText(x, internLower(x, 'ÉA'))).toBe('Éa');
	});

	it('keeps atoms across region growth and moves', () => {
		const x = probe();
		const names = Array.from({ length: 5000 }, (_, i) => `name-${i}`);
		const atoms = names.map((n) => intern(x, n));
		expect(new Set(atoms).size).toBe(names.length);
		// A larger input moves every region up, and a long token run grows R_TOK beneath the atoms.
		const big = 'a '.repeat(100_000);
		expect(x.tokenize(input(x, big))).toBe(200_001);
		names.forEach((n, i) => {
			expect(atomText(x, atoms[i]!)).toBe(n);
			expect(intern(x, n)).toBe(atoms[i]);
		});
	});
});
