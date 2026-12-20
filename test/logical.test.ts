// Flow-relative properties (CSS Logical 1), which the engine maps as horizontal left-to-right text: each shares its
// computed value with the physical longhand it maps to, and the two cascade as one property.
import { describe, expect, it } from 'vitest';
import { computes, small } from './page.ts';

const LENGTHS = ['1px', '2px', '3px', '4px'];
const COLORS = ['red', 'lime', 'blue', 'gray'];
const STYLES = ['solid', 'dashed', 'dotted', 'double'];

const SIDES = {
	'block-start': 'top',
	'block-end': 'bottom',
	'inline-start': 'left',
	'inline-end': 'right',
};
const CORNERS = {
	'start-start': 'top-left',
	'start-end': 'top-right',
	'end-start': 'bottom-left',
	'end-end': 'bottom-right',
};

const named = (pattern: string, map: Record<string, string>): [string, string][] =>
	Object.entries(map).map(([l, p]) => [pattern.replace('*', l), pattern.replace('*', p)]);

// [flow-relative longhand, physical longhand] pairs, a distinct value for each, and what the values need to show.
const GROUPS: [pairs: [string, string][], values: string[], needs?: string][] = [
	[named('margin-*', SIDES), LENGTHS],
	[named('padding-*', SIDES), LENGTHS],
	[Object.entries(SIDES).map(([l, p]) => [`inset-${l}`, p]), LENGTHS],
	[named('border-*-width', SIDES), LENGTHS, 'border-style: solid;'],
	[named('border-*-style', SIDES), STYLES],
	[named('border-*-color', SIDES), COLORS],
	[named('border-*-radius', CORNERS), LENGTHS],
	...['', 'min-', 'max-'].map((m): [[string, string][], string[]] => [
		[
			[`${m}inline-size`, `${m}width`],
			[`${m}block-size`, `${m}height`],
		],
		LENGTHS,
	]),
	[
		[
			['overflow-inline', 'overflow-x'],
			['overflow-block', 'overflow-y'],
		],
		['hidden', 'scroll'],
	],
];

describe.each(
	GROUPS.map(([pairs, values, needs = '']) => ({ name: pairs[0]![0], pairs, values, needs })),
)('$name and its group', ({ pairs, values, needs }) => {
	it('share computed values', () => {
		for (const side of [0, 1]) {
			const p = computes(needs + pairs.map((pair, i) => `${pair[side]}: ${values[i]}`).join(';'));
			pairs.forEach(([logical, physical], i) => {
				expect(p(logical), logical).toBe(values[i]);
				expect(p(physical), physical).toBe(values[i]);
			});
		}
	});

	it('cascade as one property', () => {
		const [low, high] = values;
		for (const [logical, physical] of pairs) {
			for (const [a, b] of [
				[logical, physical],
				[physical, logical],
			]) {
				// By order of appearance, then by specificity against it.
				expect(computes(`${needs} ${a}: ${low}; ${b}: ${high}`)(physical), `${b} last`).toBe(high);
				const { text } = small(`#p { ${needs} ${b}: ${high} } p { ${a}: ${low} }`);
				expect(text('p', physical), `${b} above`).toBe(high);
			}
		}
	});
});

it('inherits a flow-relative longhand from its physical one', () => {
	const p = computes(
		'margin-inline-start: inherit; margin-top: inherit',
		'margin: 1px 2px 3px 4px',
	);
	expect(p('margin-left')).toBe('4px');
	expect(p('margin-block-start')).toBe('1px');
	expect(p('margin-right')).toBe('0px');
});

it.each([
	['float', 'inline-start'],
	['clear', 'inline-end'],
	['resize', 'block'],
	['caption-side', 'bottom'],
	['text-align-all', 'end'],
])('keeps %s: %s as specified', (property, value) => {
	expect(computes(`${property}: ${value}`)(property)).toBe(value);
});
