import { describe, expect, it } from 'vitest';
import { PROPERTY_NAMES, parseStyleAttribute } from '../src/index.ts';
import { sharedProperties } from '../src/style-attribute.ts';

describe('PROPERTY_NAMES', () => {
	it("matches the engine's property table", () => {
		// When the engine gains or drops a property, update src/property-names.ts to this list.
		const names = sharedProperties()
			.names.filter((name) => name !== '--' && !name.startsWith('-internal-'))
			.sort();
		expect([...PROPERTY_NAMES]).toEqual(names);
	});

	it('is sorted by code point', () => {
		expect([...PROPERTY_NAMES]).toEqual([...PROPERTY_NAMES].sort());
	});

	it('names properties a style attribute accepts', () => {
		for (const name of PROPERTY_NAMES) {
			expect(parseStyleAttribute(`${name}: initial`).length, name).toBeGreaterThan(0);
		}
	});
});
