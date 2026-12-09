// The shortest serializations of layout-family properties (src/cssom/canonical.ts) and the grammar order of `||` and
// `&&` components (engine/values-grammar.zena), as read back from a declaration block.
import { describe, expect, it } from 'vitest';
import { CSSStyleDeclaration } from '../src/cssom/declaration.ts';

const CASES: [property: string, input: string, expected: string][] = [
	['display', 'block flex', 'flex'],
	['display', 'flow', 'block'],
	['display', 'inline flow-root', 'inline-block'],
	['display', 'ruby inline', 'ruby'],
	['display', 'block ruby', 'block ruby'],
	['display', 'list-item block flow', 'list-item'],
	['display', 'inline flow-root list-item', 'inline flow-root list-item'],
	['display', 'flex run-in', 'run-in flex'],
	['grid-auto-flow', 'dense row', 'dense'],
	['grid-auto-flow', 'dense column', 'column dense'],
	['margin-trim', 'block-end block-start', 'block'],
	['overflow-clip-margin', '10px border-box', 'border-box 10px'],
	['overflow-clip-margin', 'padding-box', '0px'],
	['overflow-clip-margin', '0px content-box', 'content-box'],
	['align-items', 'first baseline', 'baseline'],
	['align-items', 'safe normal', 'safe normal'],
	['place-items', 'normal safe normal', 'normal safe normal'],
	['justify-items', 'left legacy', 'legacy left'],
	['scrollbar-gutter', 'both-edges stable', 'stable both-edges'],
	['box-shadow', 'inset 1px 2px red', 'red 1px 2px inset'],
	['background-clip', 'text border-area', 'border-area text'],
	['border-image-slice', 'fill 1 2% 3 4%', '1 2% 3 4% fill'],
	['border-image-repeat', 'space space', 'space'],
	['border-image-outset', '0', '0'],
	['background-size', '1px', '1px auto'],
	['background-size', 'auto auto', 'auto'],
	['background-repeat', 'repeat no-repeat', 'repeat-x'],
	['background-repeat', 'round round', 'round'],
	['grid-column', 'i 2 span', 'span 2 i'],
	['grid-column', 'span 1 i', 'span i'],
	['grid-column-start', '\\31st', '\\31 st'],
	['grid-template-areas', '"  a \t b  " "c ..."', '"a b" "c ."'],
	['grid-template-columns', '[] 150px [] 1fr []', '150px 1fr'],
	['grid-template-columns', 'repeat(1, [] 10px [])', 'repeat(1, 10px)'],
];

const INVALID: [property: string, input: string][] = [
	['grid-template-areas', '""'],
	['grid-template-areas', '"." " "'],
	['grid-template-areas', '"$"'],
	['grid-template-areas', 'none "a"'],
	['grid-template-columns', '[auto] 1px'],
	['grid-template-columns', '[span] 1px'],
];

function set(property: string, value: string): string {
	const d = new CSSStyleDeclaration();
	d.setProperty(property, value);
	return d.getPropertyValue(property);
}

describe('canonical serialization', () => {
	it.each(CASES)('%s: %s', (property, input, expected) => {
		expect(set(property, input)).toBe(expected);
	});

	it.each(INVALID)('%s: %s is invalid', (property, input) => {
		expect(set(property, input)).toBe('');
	});
});
