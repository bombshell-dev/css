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
			'cascade-var': 'dashedCall',
			'cascade-function':
				'functionsOffer functionsBegin functionsAny functionsCount=0 functionLookup functionContainersBegin',
			'cascade-container': 'functionContainers',
		},
		body: {
			values: {
				substitutionAt: 'return wordIndex(SUBSTITUTIONS, tokValAddr(i), tokValLen(i)) >= 0;',
			},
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
				'ifFunction identFunction randomItem attrFunction envFunction taint tainted taintCopy taintTruncate taintedUrl',
		},
		body: { 'cascade-var': { asf: 'if (spells(reg, a, b, KW_VAR)) return F_VAR;\n  return 0;' } },
	},
	'trigonometric functions': {
		words: { FNS: 'sin cos tan asin acos atan atan2' },
		stub: { 'cascade-compute-math': 'fasin facos ftan', 'values-math-simplify': 'trig' },
	},
	'progress(), calc-mix(), random() and the sibling functions': {
		off: {
			'values-math': {
				mathOp: [
					'tokIs(i, KW_PROGRESS)',
					'tokIs(i, KW_CALC_MIX)',
					'tokIs(i, KW_RANDOM)',
					'tokIs(i, KW_SIBLING_INDEX)',
					'tokIs(i, KW_SIBLING_COUNT)',
				],
			},
		},
		stub: {
			'values-math': 'random calcMix randomKey randomsIn=0 elementDependent',
			'values-math-simplify': 'random calcMix sibling progress',
			'values-color-compute': 'fiveLength calcMix',
		},
	},
	'anchor() and anchor-size()': { rules: 'anchor() anchor-size()' },
	'calc-size()': {
		rules: 'calc-size()',
		stub: {
			'values-math': 'parseCalcSize calcSize',
			'values-grammar': 'calcSize',
			'values-color-compute': 'calcSize',
		},
		// Sizes without calc-size() still interpolate; a keyword and a length don't.
		body: {
			'anim-type-calc-size': {
				combineCalcSize:
					'if (isNumeric(a) != isNumeric(b)) return -1;\n  return combineValue(op, a, b, t);',
			},
		},
	},

	// Colors and images
	'relative colors, color(), lab(), lch(), alpha(), contrast-color() and color-layers()': {
		off: {
			'values-color': {
				color: [
					'tokIs(i, KW_CONTRAST_COLOR)',
					'tokIs(i, KW_COLOR_LAYERS)',
					'tokIs(i, KW_LAB)',
					'tokIs(i, KW_LCH)',
					'tokIs(i, KW_COLOR)',
					'tokIs(i, KW_ALPHA)',
				],
			},
		},
		stub: { 'values-color': 'idents=0 colorFn alphaFn contrastColor layersFn' },
		body: {
			'values-color': {
				readFrom:
					'origin = -1;\n  if (nargs != 0 && tokKind(argTok[0]) == K_IDENT && tokIs(argTok[0], KW_FROM)) return -1;\n  return 0;',
			},
			'values-color-compute': { contrast: 'return failCol();' },
		},
	},
	'color spaces other than srgb, srgb-linear, hsl, hwb, oklab, oklch and xyz': {
		edit: {
			'values-color': [
				[
					"'srgb hsl hwb lab lch oklab oklch srgb-linear display-p3 a98-rgb prophoto-rgb rec2020 xyz-d50 xyz-d65 ' +\n  'display-p3-linear xyz '",
					"'srgb hsl hwb - - oklab oklch srgb-linear - - - - - xyz-d65 - xyz '",
				],
			],
		},
		off: {
			'values-image': {
				rectangular: [
					'tokIs(q, KW_DISPLAY_P3)',
					'tokIs(q, KW_DISPLAY_P3_LINEAR)',
					'tokIs(q, KW_A98_RGB)',
					'tokIs(q, KW_PROPHOTO_RGB)',
					'tokIs(q, KW_REC2020)',
					'tokIs(q, KW_LAB)',
					'tokIs(q, KW_XYZ_D50)',
				],
				polar: ['tokIs(q, KW_LCH)'],
			},
			'values-color-space': {
				toXyz: [
					's == CS_LCH',
					's == CS_LAB',
					's == CS_P3 || s == CS_P3_LINEAR',
					's == CS_A98',
					's == CS_PROPHOTO',
					's == CS_REC2020',
					's == CS_XYZ_D50',
				],
				fromXyz: [
					's == CS_LAB || s == CS_LCH',
					's == CS_P3 || s == CS_P3_LINEAR',
					's == CS_A98',
					's == CS_PROPHOTO',
					's == CS_REC2020',
					's == CS_XYZ_D50',
				],
			},
		},
	},
	'images other than url() and gradients': {
		off: {
			'values-image': {
				image: [
					'tokIs(q, KW_IMAGE)',
					'tokIs(q, KW_IMAGE_SET)',
					'tokIs(q, KW__WEBKIT_IMAGE_SET)',
					'tokIs(q, KW_CROSS_FADE)',
					'tokIs(q, KW__WEBKIT_CROSS_FADE)',
					'tokIs(q, KW_ELEMENT)',
					'tokIs(q, KW_LIGHT_DARK)',
				],
			},
		},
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
		names: 'LANG DIR HEADING',
		stub: { match: 'langPseudo dirPseudo headingPseudo' },
	},
	// Their selectors stay valid and match nothing, as in a document with no shadow trees.
	'shadow trees and custom states': {
		stub: {
			match:
				'slottedMatches partMatches partOf hasSlotted flSimple=0 flCompound=0 flComplex=0 flList=0 onlyHost',
			'match-dom': 'assignedSlot inPartMap firstAssigned',
		},
		body: {
			source: {
				attachShadow: `fail(${UNSUPPORTED});\n  return -1;`,
				setSlotAssignment: `fail(${UNSUPPORTED});`,
				setManualSlot: `fail(${UNSUPPORTED});`,
				setCustomStates: `fail(${UNSUPPORTED});`,
			},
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
		stub: { 'anim-type-matrix': 'decompose3 decompose2 slerp quatMul' },
		edit: {
			'anim-type-transform': [
				['    slerp(q, 0, 4, t, q, 8);', '    no();'],
				['    quatMul(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], q, 8);', '    no();'],
			],
		},
	},
};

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
	slider-orientation position-anchor position-area position-context position-try* position-visibility anchor-*
	image-animation image-orientation image-resolution color-adjust print-color-adjust forced-color-adjust
	link-parameters window-drag zoom nav-* reading-*
	scroll-snap* scroll-margin* scroll-padding* scroll-initial-target scroll-marker* scroll-target* scroll-axis*
	overscroll-* offset* event-* input-security touch-action field-sizing dynamic-range-limit
`;
