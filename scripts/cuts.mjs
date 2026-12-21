// What css.wasm leaves out of the engine, which scripts/trim.mjs removes from a copy of engine/ before it is compiled.
// probe.wasm keeps everything. Each feature here must fail the way a browser without it fails: its syntax is invalid
// where it is parsed, so an earlier declaration still applies, or its rule or selector is dropped. docs/subset.md
// lists them for users.
//
// A feature has any of:
//   stub   file: names of functions whose body becomes the type's "nothing" (-1, false, 0.0, or an empty body), or
//          `name=value` to return value
//   body   file: { function: its new body }
//   off    file: { function: conditions replaced by `false` throughout it }
//   edit   file: [text that occurs once, its replacement]
//   words  word list of engine/values-data.zena: words that no longer match (their positions stay, since lists are
//          indexed)
//   rules  grammar rules of the property table, removed as an alternative wherever a grammar names them
//   names  pseudo-class keywords that selectors.zena no longer knows

// The status src/tree-source.ts reports as a call this engine doesn't support.
const UNSUPPORTED = 5;

export const FEATURES = {
	// Values
	'custom functions': {
		stub: {
			flatten: 'customFunction',
			'cascade-var': 'dashedCall frameValue outerValue',
			'cascade-function':
				'functionsOffer functionsBegin functionsAny functionsCount=0 functionLookup functionContainersBegin',
			'cascade-container': 'functionContainers',
			values: 'customFunctionCall dashedOk=true',
		},
	},
	'substitution functions other than var()': {
		words: {
			SUBSTITUTIONS: 'env attr inherit if random-item ident',
			NAMED_SUBSTITUTIONS: 'inherit',
		},
		rules: 'attr()',
		stub: {
			'cascade-var':
				'ifFunction identFunction randomItem attrFunction envFunction taint tainted taintCopy taintTruncate taintedUrl otherSubstitution=0',
			values: 'otherNamesOk=true',
		},
	},
	'trigonometric functions': {
		words: { FNS: 'sin cos tan asin acos atan atan2' },
		stub: { 'cascade-compute-math': 'fasin facos ftan', 'values-math-simplify': 'trig' },
	},
	'progress(), calc-mix(), random() and the sibling functions': {
		stub: {
			'values-math': 'mixingOp random calcMix randomKey randomsIn=0 elementDependent',
			'values-math-simplify': 'random calcMix sibling progress',
			'values-color-compute': 'fiveLength calcMix',
		},
	},
	'calc-size()': {
		rules: 'calc-size()',
		stub: {
			'values-math': 'parseCalcSize calcSize',
			'values-grammar': 'calcSize',
			'values-color-compute': 'calcSize',
			// Sizes without calc-size() still interpolate; a keyword and a length don't.
			'anim-type-calc-size': 'combineAsCalcSize',
		},
	},

	// Colors and images
	'relative colors, color(), alpha(), contrast-color() and color-layers()': {
		stub: { 'values-color': 'idents=0 colorFn alphaFn contrastColor layersFn relativeOrigin' },
	},
	'color spaces other than srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch and xyz': {
		stub: {
			'values-color': 'wideGamutSpace',
			'values-image': 'wideGamut',
			'values-color-space': 'wideToXyz wideFromXyz',
		},
	},
	'images other than url() and gradients': {
		stub: { 'values-image': 'imageFn imageSet crossFade webkitCrossFade element lightDark' },
	},

	// Rules and queries
	'@property': {
		stub: {
			flatten: 'property',
			'cascade-property':
				'propertiesOffer propertiesBegin propertiesEnd propertiesDirty regOf regInherits=true regUniversal=true regSortedCount=0 propertyGuard computeRegistered computeInitial propertiesAny animParse',
			'cascade-var': 'registered',
			'anim-interp': 'combineCustom customComputed=v',
		},
	},
	'@scope': {
		stub: {
			flatten: 'scopeRecord=DROPPED scopeSelectors',
			'cascade-scope': 'scopeProximity scopeBegin',
		},
	},
	'@custom-media': {
		stub: {
			flatten: 'customMedia',
			conditions: 'compileCustomMedia customMediaSet customMediaValue=K3_UNKNOWN',
		},
	},
	'@namespace': {
		stub: {
			flatten: 'namespaceRule enterNamespaces',
			selectors: 'selNamespaceRule defaultNs=0',
		},
	},
	'style() and scroll-state() container queries': {
		stub: {
			conditions:
				'styleQuery scrollQuery scrollFeature evalScroll=K3_UNKNOWN containerStyleFirst containerStyleNext',
			'cascade-var': 'styleQueryOn=2',
		},
	},
	'@supports functions': { stub: { conditions: 'supFunction supSelector supAtRule supFontWord' } },

	// Selectors
	'language, direction and heading pseudo-classes': {
		stub: { selectors: 'languageName', match: 'langPseudo dirPseudo headingPseudo' },
	},
	// Their selectors stay valid and match nothing, as in a document with no shadow trees.
	'shadow trees and custom states': {
		stub: {
			match:
				'slottedMatches partMatches partOf hasSlotted flSimple=0 flCompound=0 flComplex=0 flList=0 onlyHost',
			'match-dom': 'assignedSlot inPartMap firstAssigned',
			main: `storeAttachShadow=-${UNSUPPORTED} storeSlotAssignment=-${UNSUPPORTED} storeManualSlot=-${UNSUPPORTED} storeCustomStates=-${UNSUPPORTED}`,
		},
	},
	// StyleDocument computes no pseudo-element's style. Their selectors stay valid, so a list naming one still applies
	// to the elements it matches.
	'pseudo-elements': { stub: { match: 'matchesPseudo subjectPseudo afterMatches' } },

	// Cascade
	'SVG presentation attributes': { stub: { 'cascade-order': 'presentationDecls' } },
	// Logical properties still map, always as in horizontal left-to-right text.
	'writing modes and direction': {
		stub: {
			'cascade-logical': 'writingModeOf=0 directionOf=0 orientationOf=0',
			'cascade-compute': 'writingMode',
			cascade: 'writingMode wmPart=0',
		},
	},
	'shorthands whose longhands are all gone': {
		stub: {
			'cascade-expand': 'expandStroke expandCorner expandIntrinsic expandRadius2',
			'cascade-expand-layers':
				'expandMask expandTimeline expandRange expandTriggerRange expandTrigger expandEnvironment',
			'cascade-expand-gaps': 'expandRuleInset',
			'cascade-expand-text':
				'expandFontVariant expandSynthesis expandTextBox expandDecoSkip expandTextSpacing expandVerticalAlign',
		},
	},

	// Animation: these types change at the midpoint, as discrete ones do.
	'interpolation of shapes, shadows, filters, images and grid tracks': {
		stub: {
			'anim-type-shape': 'combineShape',
			'anim-type-shape-path': 'pathToShape shapeToPath',
			'anim-type-dasharray': 'combineDasharray',
			'anim-type-corner-shape': 'combineCornerShape',
			'anim-type-dynamic-range': 'combineDynamicRange',
			'anim-type-visual-box': 'combineVisualBox',
			'anim-type-image': 'combineImage',
			'anim-type-grid': 'combineGrid',
			'anim-type-filter': 'combineFilter',
			'anim-type-shadow': 'combineShadow combineShadowItem',
		},
	},
	'interpolation of transforms that need a matrix decomposed': {
		stub: {
			'anim-type-matrix': 'decompose3 decompose2 slerp quatMul',
			'anim-type-transform': 'rotateBetweenAxes',
		},
	},
};

// Systems the shipped engine keeps, which a consumer's build can still strip (scripts/strip/): the same kinds of cut
// as FEATURES, made only when scripts/trim.mjs's CUT names them. A page that never uses one doesn't pay for it.
export const SYSTEMS = {
	// No token is a math function, so a declaration with calc(), min() or any other one is invalid. A length and a
	// percentage no longer interpolate (their mix would be a calc()), so they flip at the midpoint.
	'math functions': {
		stub: {
			'values-math': 'mathOp parseMath',
			'values-math-simplify': 'simplifyMath=off',
			'cascade-compute-calc': 'computeMath=off',
			'values-color-compute': 'evMath',
			'cascade-property-text': 'mathText',
			'anim-values': 'calcOfTerms',
			conditions: 'mathValue',
		},
		// With relative colors gone too, no color function waits for computed values.
		with: { 'relative colors, color(), alpha(), contrast-color() and color-layers()': { 'values-color': 'putCfn', 'values-color-compute': 'cfn=failCol()' } },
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
		properties: ['line-clamp', '-webkit-line-clamp'],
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

// Features that need another: cutting the one it names cuts it too.
export const REQUIRES = {
	'trigonometric functions': ['math functions'],
	'progress(), calc-mix(), random() and the sibling functions': ['math functions'],
	'calc-size()': ['math functions'],
	'min(), max() and clamp()': ['math functions'],
	'round(), mod() and rem()': ['math functions'],
	'pow(), sqrt(), hypot(), log() and exp()': ['math functions'],
	'@custom-media': ['@media'],
	'user preference media features': ['@media'],
	'pointer and hover media features': ['@media'],
	'display media features': ['@media'],
	'device and window media features': ['@media'],
	'@supports functions': ['@supports'],
	'style() and scroll-state() container queries': ['@container', 'custom property declarations'],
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
	'hsl() and hwb()': ['color space conversion'],
	'lab() and lch()': ['color space conversion'],
	'oklab() and oklch()': ['color space conversion'],
	'relative colors, color(), alpha(), contrast-color() and color-layers()': ['color space conversion'],
	'color spaces other than srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch and xyz': ['color space conversion'],
	'var() fallbacks': ['var()'],
	'substitution functions other than var()': ['var()'],
	'custom functions': ['var()'],
	'@property': ['custom property declarations'],
};

// scripts/strip/hill.mjs counts every group named `... properties` as part of the shipped cut, so a system named that
// way would be stripped from the tier-2 engine too.
for (const name of Object.keys(SYSTEMS)) {
	if (/ properties$/.test(name)) throw new Error(`cuts.mjs: rename system ${JSON.stringify(name)}, which hill.mjs would take for a property group`);
}

/** `cut` with every feature that needs one in it. */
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

/** Properties left out, as names where `*` stands for any text. Every pattern must match one. */
export const PROPERTIES = `
	-webkit-*

	voice-* speak* cue* pause* rest*
	bookmark-* footnote-* string-set copy-into page* orphans widows break-after break-before break-inside margin-break
	box-snap block-step* ruby-* math-*

	fill* stroke* marker* stop-* flood-* lighting-color clip-rule color-interpolation* cx cy r rx ry x y d path-length
	paint-order shape-rendering shape-inside shape-padding shape-image-threshold text-anchor text-rendering
	vector-effect dominant-baseline alignment-baseline baseline-* vertical-align glyph-orientation* mask*

	writing-mode direction text-orientation unicode-bidi text-combine*
	flow-into flow-from region-fragment float-* wrap-* line-grid line-snap line-padding line-fit-edge line-height-step
	initial-letter* hyphen* hanging-punctuation word-space-transform
	text-autospace* text-box* text-decoration-skip* text-emphasis* text-fit text-group-align text-size-adjust
	text-spacing* text-underline-position text-justify
	font-variant* font-synthesis* font-palette font-language-override font-optical-sizing font-feature-settings
	font-variation-settings font-size-adjust font-kerning

	column-rule-break column-rule-inset* column-rule-visibility-items rule* row-rule*
	border-*-clip border-clip border-limit border-boundary border-shape border-top-radius border-right-radius
	border-bottom-radius border-left-radius border-block-start-radius border-block-end-radius
	border-inline-start-radius border-inline-end-radius
	box-shadow-* background-tbd background-position-block background-position-inline background-repeat-*
	corner corner-top corner-right corner-bottom corner-left corner-top-left corner-top-right corner-bottom-right
	corner-bottom-left corner-start-* corner-end-* corner-block-* corner-inline-*
	overflow-clip-margin* contain-intrinsic-* size min-size max-size min-intrinsic* interpolate-size

	*-trigger* trigger-scope *timeline* animation-range* animation-delay-* view-transition-*
	environment* portal-* spatial* interest-* interactivity inset-front inset-back front-limit frame-sizing z-align*
	slider-orientation position-context
	image-animation image-orientation image-resolution color-adjust print-color-adjust forced-color-adjust
	link-parameters window-drag zoom nav-* reading-*
	scroll-snap* scroll-margin* scroll-padding* scroll-initial-target scroll-marker* scroll-target* scroll-axis*
	overscroll-* offset* event-* input-security touch-action field-sizing dynamic-range-limit
`;
