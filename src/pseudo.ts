/** The pseudo-elements the engine computes styles for, in the order of engine/cascade-order.zena's PSEUDOS. */
export const PSEUDO_ELEMENTS = [
	'::before',
	'::after',
	'::placeholder',
	'::checkmark',
	'::picker-icon',
	'::-webkit-resizer',
] as const;
export type PseudoElement = (typeof PSEUDO_ELEMENTS)[number];

/** What the engine calls a pseudo-element of element (engine/source.zena's pseudoId). */
export const pseudoId = (element: number, k: number) => ~(element * 8 + k);

/** The element and pseudo-element an engine id is of: -1, which is of none, has neither. */
export function subjectOf(id: number): {
	element: number | null;
	pseudoElement: PseudoElement | null;
} {
	if (id === -1) return { element: null, pseudoElement: null };
	if (id >= 0) return { element: id, pseudoElement: null };
	return { element: ~id >> 3, pseudoElement: PSEUDO_ELEMENTS[~id & 7]! };
}
