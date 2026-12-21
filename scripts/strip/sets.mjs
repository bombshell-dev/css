// Spike: feature sets to strip. Names are scripts/cuts.mjs features.
import { FEATURES } from '../cuts.mjs';

// Features whose every cut is a stubbed function and whose seams all survive the build: a binary rewrite removes
// exactly what the compiler would.
export const CLEAN = [
	'@custom-media',
	'@supports functions',
	'SVG presentation attributes',
	'writing modes and direction',
	'shorthands whose longhands are all gone',
	'interpolation of shapes, shadows, filters, images and grid tracks',
];

export const SETS = {
	none: [],
	clean: CLEAN,
	// Every feature, stubbing only the seams that survive: a size bound, not a correct engine.
	all: Object.keys(FEATURES),
};
