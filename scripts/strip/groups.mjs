// The feature groups a consumer's build can strip from the prebuilt engine (scripts/strip/). Each one fails the way a
// browser without it fails: its syntax is invalid where it is parsed, so an earlier declaration still applies, or its
// rule or selector is dropped. A page that never uses a group doesn't pay for it.
//
// A group has any of:
//   stub        file: names of functions whose body becomes the type's "nothing" (-1, false, 0.0, or an empty
//               body), or `name=value` to return value. Each one is a seam: the build keeps it a function of its own.
//   words       word list of engine/values-data.zena: words that no longer match (their positions stay)
//   properties  properties left out: their lines stay, flagged `x`, so no name finds them

export const GROUPS = {
	// No token is a math function, so a declaration with calc(), min() or any other one is invalid. A length and a
	// percentage no longer interpolate (their mix would be a calc()), so they flip at the midpoint.
	'math functions': {
		stub: {
			'values-math': 'mathOp parseMath',
			'values-math-simplify': 'simplifyMath=off',
			'cascade-compute-calc': 'computeMath=off',
			// cfn: no color function waits for computed values, since only a math function in its channels made one.
			'values-color-compute': 'evMath cfn=failCol()',
			'cascade-property-text': 'mathText',
			'anim-values': 'calcOfTerms',
			conditions: 'mathValue',
			'values-color': 'putCfn',
		},
	},
	'min(), max() and clamp()': {
		words: { FNS: 'min max clamp' },
		stub: { 'values-math-simplify': 'minMax clamp', 'values-color-compute': 'evComparison' },
	},
	'round(), mod() and rem()': {
		words: { FNS: 'round mod rem', ROUNDING: 'nearest up down to-zero' },
		stub: { 'values-math': 'roundingOf', 'values-math-simplify': 'roundTo modRem' },
	},
	'pow(), sqrt(), hypot(), log() and exp()': {
		words: { FNS: 'pow sqrt hypot log exp' },
		stub: { 'values-math-simplify': 'foldExponential hypot' },
	},

	// Colors: hex colors, named colors, transparent, currentcolor and tty's -ansi- palette always stay. A color
	// function or keyword left out is invalid, and so is its color space after `in`.
	'rgb() and rgba()': { stub: { 'values-color': 'rgbFn' } },
	// Every color is sRGB, so converting one is a copy. The functions and spaces that make other colors need this.
	'color space conversion': { stub: { 'values-color-space': 'polarPath crossSpace' } },
	'hsl() and hwb()': {
		stub: {
			'values-color': 'hslFn hslSpace',
			'values-color-space': 'hslToSrgb hwbToSrgb srgbToHsl srgbToHwb',
		},
	},
	'lab() and lch()': {
		stub: { 'values-color': 'cieLabFn labSpace', 'values-color-space': 'cieLabToXyz cieLabFromXyz' },
	},
	// Animated colors other than two legacy sRGB ones flip at the midpoint, since they interpolate in Oklab.
	'oklab() and oklch()': {
		stub: {
			'values-color': 'okLabFn okLabSpace',
			'values-color-space': 'okLabToXyz okLabFromXyz',
			'anim-values': 'combineOkLab',
		},
	},
	'color-mix()': { stub: { 'values-color': 'mixFn', 'values-color-compute': 'mix=failCol()' } },
	'system colors': { stub: { 'values-color': 'systemName', 'values-color-compute': 'systemIndex' } },
	'light-dark()': { stub: { 'values-color': 'lightDark' } },

	// Conditions. Without @media, an @media rule and a media list on @import never apply.
	'@media': { stub: { conditions: 'compileMediaQueryList evalMedia=K3_FALSE mediaViewport' } },
	// A media feature of a family left out is an unknown one, so its query is false. The viewport's features
	// (width, height, aspect-ratio, orientation and the device- ones) stay with @media.
	'user preference media features': { stub: { conditions: "preferenceFeature preferenceValues=''" } },
	'pointer and hover media features': { stub: { conditions: "pointerFeature pointerValues=''" } },
	'display media features': { stub: { conditions: "displayFeature displayValues=''" } },
	'device and window media features': { stub: { conditions: "deviceFeature deviceValues=''" } },
	// `(width > 1px)` and `(1px < width < 2px)` in media and container queries; `min-width:` stays.
	'range syntax in queries': { stub: { conditions: 'nameFirstRange valueFirstRange' } },
	// An @supports rule and an @import's supports() never apply.
	'@supports': { stub: { conditions: 'evalSupports=K3_UNKNOWN evalImportSupports=K3_UNKNOWN' } },
	// An @container rule is dropped.
	'@container': { stub: { conditions: 'compileContainer', 'cascade-container': 'listHolds' } },
	// cqw, cqh, cqi, cqb, cqmin and cqmax are unknown units.
	'container query units': {
		words: { UNITS: 'cqw cqh cqi cqb cqmin cqmax' },
		stub: { 'cascade-container': 'containerUnitsBegin' },
	},

	// Images: url() always stays. A gradient form left out is invalid.
	gradients: { stub: { 'values-image': 'gradient' } },
	'linear gradients': { stub: { 'values-image': 'linearGeometry' } },
	'radial gradients': { stub: { 'values-image': 'radialGeometry' } },
	'conic gradients': { stub: { 'values-image': 'conicGeometry' } },
	'repeating gradients': { stub: { 'values-image': 'repeatingForm' } },
	// `in <space>` in a gradient is invalid.
	'gradient interpolation methods': { stub: { 'values-image': 'interpolation' } },

	// Grid: a property left out is an unknown one, so its declaration is ignored. display: grid stays (tty lays the
	// grid out with the initial values).
	'grid track and placement longhands': {
		properties: [
			'grid-template-columns', 'grid-template-rows', 'grid-auto-columns', 'grid-auto-rows', 'grid-auto-flow',
			'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end',
		],
	},
	'grid template areas': { properties: ['grid-template-areas'] },
	'grid and grid-template shorthands': {
		properties: ['grid', 'grid-template'],
		stub: { 'cascade-expand-grid': 'expandGrid expandGridTemplate' },
	},
	'grid-area, grid-row and grid-column shorthands': {
		properties: ['grid-area', 'grid-row', 'grid-column'],
		stub: { 'cascade-expand-grid': 'expandGridLine expandGridArea' },
	},

	// Shorthands: a shorthand left out is an unknown property, so its declaration is ignored, and its longhands stay.
	'margin and padding shorthands': {
		properties: ['margin', 'padding', 'margin-block', 'margin-inline', 'padding-block', 'padding-inline'],
	},
	'inset shorthands': { properties: ['inset', 'inset-block', 'inset-inline'] },
	'border shorthands': {
		properties: [
			'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-block', 'border-block-start',
			'border-block-end', 'border-inline', 'border-inline-start', 'border-inline-end', 'border-width', 'border-style',
			'border-color', 'border-block-width', 'border-block-style', 'border-block-color', 'border-inline-width',
			'border-inline-style', 'border-inline-color',
		],
		stub: { 'cascade-expand': 'expandLine' },
	},
	'border-radius shorthand': { properties: ['border-radius'], stub: { 'cascade-expand': 'expandRadius' } },
	'border-image shorthand': { properties: ['border-image'] },
	'outline shorthand': { properties: ['outline'] },
	'gap shorthand': { properties: ['gap'] },
	'overflow shorthand': { properties: ['overflow'] },
	'flex and flex-flow shorthands': { properties: ['flex', 'flex-flow'], stub: { 'cascade-expand': 'expandFlex' } },
	'place-content, place-items and place-self shorthands': {
		properties: ['place-content', 'place-items', 'place-self'],
		stub: { 'cascade-expand': 'expandPlace' },
	},
	'columns shorthand': { properties: ['columns'] },
	'container shorthand': { properties: ['container'] },
	'background shorthand': { properties: ['background'], stub: { 'cascade-expand-layers': 'expandBackground' } },
	'background-position shorthand': {
		properties: ['background-position'],
		stub: { 'cascade-expand-layers': 'expandBgPosition' },
	},
	'animation shorthand': { properties: ['animation'], stub: { 'cascade-expand-layers': 'expandAnimation' } },
	'transition shorthand': { properties: ['transition'], stub: { 'cascade-expand-layers': 'expandTransition' } },
	'font shorthand': { properties: ['font'], stub: { 'cascade-expand-text': 'expandFont' } },
	'white-space shorthand': { properties: ['white-space'], stub: { 'cascade-expand-text': 'expandWhiteSpace' } },
	'text-align shorthand': { properties: ['text-align'], stub: { 'cascade-expand-text': 'expandTextAlign' } },
	'text-decoration shorthand': { properties: ['text-decoration'] },
	'list-style shorthand': { properties: ['list-style'], stub: { 'cascade-expand-text': 'expandListStyle' } },
	'line-clamp shorthands': {
		properties: ['line-clamp'],
		stub: { 'cascade-expand-text': 'expandLineClamp' },
	},
	'caret shorthand': { properties: ['caret'] },

	// Property families whose grammars are most of the property table that is left. Like grid, a property left out is
	// unknown, and its grammar rules go once nothing else names them.
	transforms: {
		properties: [
			'transform', 'translate', 'rotate', 'scale', 'transform-origin', 'transform-box', 'transform-style', 'perspective',
			'perspective-origin', 'backface-visibility',
		],
	},
	filters: { properties: ['filter', 'backdrop-filter'] },
	'anchor positioning': {
		properties: [
			'anchor-name', 'anchor-scope', 'position-anchor', 'position-area', 'position-try', 'position-try-fallbacks',
			'position-try-order', 'position-visibility',
		],
	},
	'clip-path and shape-outside': { properties: ['clip-path', 'shape-outside', 'shape-margin'] },
	'generated content': { properties: ['content', 'quotes', 'counter-increment', 'counter-reset', 'counter-set'] },

	// Custom properties: a `--x` declaration is unknown, so it is ignored, and no element has a custom property.
	'custom property declarations': { stub: { values: 'customProperty', 'cascade-var': 'customsNext' } },
	// No value is pending substitution, so a declaration that calls var() is invalid. A custom property's value is its
	// text as written.
	'var()': {
		stub: {
			values: 'substitutes namesOk=true',
			'cascade-var': 'asf=0 substituteCustom',
			cascade: 'substituted=R_INVALID',
		},
	},
	// var(--x, fallback) and inherit(--x, fallback) are invalid; var(--x) stays.
	'var() fallbacks': { stub: { values: 'varFallback', 'cascade-var': 'fallback' } },

	// Selectors: type, universal, class and id selectors, the descendant and child combinators, nesting (`&`) and the
	// pseudo-classes not listed here always stay. A selector that uses a part left out is invalid, so a rule whose list
	// holds one is dropped.
	'attribute selectors': { stub: { selectors: 'attribute', match: 'attrMatches ciName' } },
	// `[a~=b]`, `[a|=b]`, `[a^=b]`, `[a$=b]` and `[a*=b]`; `[a]` and `[a=b]` stay.
	'attribute selector operators other than =': { stub: { selectors: 'matcherAt', match: 'valueOp' } },
	// `a + b` and `a ~ b`.
	'sibling combinators': { stub: { selectors: 'siblingComb=COMB_NONE', match: 'siblingMatches siblingAnchor' } },
	// :nth-child(), :nth-last-child(), :nth-of-type() and :nth-last-of-type().
	'An+B pseudo-classes': { stub: { selectors: 'nthPseudo', match: 'nthMatches' } },
	':first-of-type, :last-of-type and :only-of-type': { stub: { selectors: 'ofTypeName', match: 'ofTypeMatches' } },
	':is(), :where() and :not()': { stub: { selectors: 'logicalPseudo forgivingPiece' } },
	':has()': { stub: { selectors: 'hasPseudo', match: 'hasMatches relatedToAnchor' } },
	// :enabled, :disabled, :read-only, :read-write, :placeholder-shown, :autofill, :default, :checked,
	// :indeterminate, :blank, :valid, :invalid, :in-range, :out-of-range, :required, :optional, :user-valid and
	// :user-invalid.
	'form state pseudo-classes': { stub: { selectors: 'formName', match: 'formMatches', ruleindex: 'depForm' } },
	// `.foo-*` (Selectors 5).
	'class prefix selectors': { stub: { selectors: 'classPrefix', match: 'listHasPrefix' } },
};

// Modules cut at their boundary with the rest of the engine.
// No CSS animation or transition runs: every element keeps its style without animations, and time does nothing.
// Property values of animation-* and transition-* still compute.
GROUPS.animations = {
	stub: {
		cascade: 'animate=base onBase',
		// Zena inlines anim-abi's tiny entry points into the exports, so the seams are the exports themselves.
		main: 'animTime=0 animRunning=0',
		'anim-store': 'ownsAny effectsOn animReset',
		'anim-css': 'cssReset',
		'anim-easing': 'easingReset',
	},
};

// Groups that need another: cutting the one it names cuts it too.
export const REQUIRES = {
	'min(), max() and clamp()': ['math functions'],
	'round(), mod() and rem()': ['math functions'],
	'pow(), sqrt(), hypot(), log() and exp()': ['math functions'],
	'user preference media features': ['@media'],
	'pointer and hover media features': ['@media'],
	'display media features': ['@media'],
	'device and window media features': ['@media'],
	'linear gradients': ['gradients'],
	'radial gradients': ['gradients'],
	'conic gradients': ['gradients'],
	'repeating gradients': ['gradients'],
	'gradient interpolation methods': ['gradients'],
	'grid template areas': ['grid track and placement longhands'],
	'grid and grid-template shorthands': ['grid track and placement longhands', 'grid template areas'],
	'grid-area, grid-row and grid-column shorthands': ['grid track and placement longhands'],
	// color-mix() without `in` mixes in Oklab.
	'color-mix()': ['oklab() and oklch()'],
	'attribute selector operators other than =': ['attribute selectors'],
	'var()': ['custom property declarations'],
	'var() fallbacks': ['var()'],
	'hsl() and hwb()': ['color space conversion'],
	'lab() and lch()': ['color space conversion'],
	'oklab() and oklch()': ['color space conversion'],
};

/** `cut` with every group that needs one in it. */
export function closeCut(cut) {
	const out = new Set(cut);
	for (let grew = true; grew; ) {
		grew = false;
		for (const [f, needs] of Object.entries(REQUIRES)) {
			if (!out.has(f) && needs.some((n) => out.has(n))) {
				out.add(f);
				grew = true;
			}
		}
	}
	return [...out];
}
