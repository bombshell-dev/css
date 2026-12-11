import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { atomText, probe } from './probe.ts';

describe('keyword table', () => {
	it('is what scripts/gen/keywords.mjs writes', async () => {
		const { generate, OUTPUT } = await import('../scripts/gen/keywords.mjs');
		expect(readFileSync(OUTPUT, 'utf8')).toBe(generate());
	});

	it('interns word i as atom i at instantiation', async () => {
		const { words } = await import('../scripts/gen/keywords.mjs');
		const list = words() as string[];
		const x = probe();
		expect(list.length).toBeGreaterThan(0);
		list.forEach((w, i) => expect(atomText(x, i)).toBe(w));
	});
});
