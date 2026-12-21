// Spike: which manifest features a set of stylesheets uses. Deliberately coarse: a feature counts as used when any
// text that could reach it appears, so a false positive keeps code and never removes a feature the CSS needs. Only
// sound when every stylesheet, style attribute and setProperty() call the app makes is in the scanned text.
// A feature missing here is always kept: SVG presentation attributes, for one, come from markup, so no stylesheet can
// prove they're unused; an app would have to say so itself.
import { REQUIRES } from '../cuts.mjs';

const USES = {
	'@custom-media': /@custom-media|\(\s*--/i,
	'@supports functions': /@supports[^{]*\b(?:selector|font-tech|font-format|at-rule)\(/i,
	'writing modes and direction': /(?<![\w-])(?:writing-mode|direction|text-orientation)\s*:/i,
	'shorthands whose longhands are all gone':
		/(?<![\w-])(?:stroke|corner|contain-intrinsic-size|border-(?:top|right|bottom|left)-radius|mask|scroll-timeline|view-timeline|animation-range|animation-trigger|timeline-trigger|environment|rule-inset|column-rule-inset|row-rule-inset|font-variant|font-synthesis|text-box|text-decoration-skip|text-spacing|vertical-align)\s*:/i,
	'interpolation of shapes, shadows, filters, images and grid tracks':
		/\b(?:animation|transition)[\w-]*\s*:|@keyframes/i,
	animations: /\b(?:animation|transition)[\w-]*\s*:|@keyframes/i,
	'min(), max() and clamp()': /(?<![\w-])(?:min|max|clamp)\(/i,
	'round(), mod() and rem()': /(?<![\w-])(?:round|mod|rem)\(/i,
	'pow(), sqrt(), hypot(), log() and exp()': /(?<![\w-])(?:pow|sqrt|hypot|log|exp)\(/i,
	'rgb() and rgba()': /(?<![\w-])rgba?\(/i,
	'hsl() and hwb()': /(?<![\w-])(?:hsla?|hwb)\(|\bin\s+(?:hsl|hwb)\b/i,
	'lab() and lch()': /(?<![\w-])(?:lab|lch)\(|\bin\s+(?:lab|lch)\b/i,
	'oklab() and oklch()':
		/(?<![\w-])(?:oklab|oklch)\(|\bin\s+(?:oklab|oklch)\b|color-mix\(|@keyframes|\b(?:animation|transition)[\w-]*\s*:/i,
	'color-mix()': /color-mix\(/i,
	'system colors':
		/:[^;{}]*(?<![\w-])(?:canvas|canvastext|linktext|visitedtext|activetext|buttonface|buttontext|buttonborder|field|fieldtext|highlight|highlighttext|selecteditem|selecteditemtext|mark|marktext|graytext|accentcolor|accentcolortext|activeborder|activecaption|appworkspace|background|buttonhighlight|buttonshadow|captiontext|inactiveborder|inactivecaption|inactivecaptiontext|infobackground|infotext|menu|menutext|scrollbar|threeddarkshadow|threedface|threedhighlight|threedlightshadow|threedshadow|window|windowframe|windowtext)(?![\w-])/i,
	'light-dark()': /light-dark\(/i,
	'@media': /@media|@import[^;]*\)\s*[\w(]|@custom-media/i,
	'user preference media features': /\b(?:prefers-[\w-]+|forced-colors|inverted-colors)\b/i,
	'pointer and hover media features': /\b(?:any-)?(?:pointer|hover)\s*[:)]/i,
	'display media features':
		/\b(?:(?:min-|max-)?(?:resolution|color|color-index|monochrome)|grid|scan|update|overflow-block|overflow-inline|color-gamut|dynamic-range|video-dynamic-range|display-mode|environment-blending)\s*[:)<>=]/i,
	'device and window media features':
		/\b(?:scripting|navigation-controls|device-posture|horizontal-viewport-segments|vertical-viewport-segments|display-state|resizable)\b/i,
	'range syntax in queries': /@(?:media|container|import|custom-media)[^{;]*[<>=]/i,
	'@supports': /@supports|@import[^;]*supports\(/i,
	'@container': /@container/i,
	'container query units': /\dcq(?:w|h|i|b|min|max)\b/i,
	gradients: /gradient\(/i,
	'linear gradients': /linear-gradient\(/i,
	'radial gradients': /radial-gradient\(/i,
	'conic gradients': /conic-gradient\(/i,
	'repeating gradients': /repeating-[\w-]*gradient\(/i,
	'gradient interpolation methods': /gradient\([^;]*\bin\s+[\w-]/i,
	'grid track and placement longhands': /(?<![\w-])grid-(?:template-columns|template-rows|auto-columns|auto-rows|auto-flow|row-start|row-end|column-start|column-end)\s*:/i,
	'grid template areas': /(?<![\w-])grid-template-areas\s*:/i,
	'grid and grid-template shorthands': /(?<![\w-])grid(?:-template)?\s*:/i,
	'grid-area, grid-row and grid-column shorthands': /(?<![\w-])grid-(?:area|row|column)\s*:/i,
	'margin and padding shorthands': /(?<![\w-])(?:margin|padding)(?:-block|-inline)?\s*:/i,
	'inset shorthands': /(?<![\w-])inset(?:-block|-inline)?\s*:/i,
	'border shorthands':
		/(?<![\w-])border(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?(?:-(?:width|style|color))?\s*:/i,
	'border-radius shorthand': /(?<![\w-])border-radius\s*:/i,
	'border-image shorthand': /(?<![\w-])border-image\s*:/i,
	'outline shorthand': /(?<![\w-])outline\s*:/i,
	'gap shorthand': /(?<![\w-])gap\s*:/i,
	'overflow shorthand': /(?<![\w-])overflow\s*:/i,
	'flex and flex-flow shorthands': /(?<![\w-])flex(?:-flow)?\s*:/i,
	'place-content, place-items and place-self shorthands': /(?<![\w-])place-(?:content|items|self)\s*:/i,
	'columns shorthand': /(?<![\w-])columns\s*:/i,
	'container shorthand': /(?<![\w-])container\s*:/i,
	'background shorthand': /(?<![\w-])background\s*:/i,
	'background-position shorthand': /(?<![\w-])background-position\s*:/i,
	'animation shorthand': /(?<![\w-])animation\s*:/i,
	'transition shorthand': /(?<![\w-])transition\s*:/i,
	'font shorthand': /(?<![\w-])font\s*:/i,
	'white-space shorthand': /(?<![\w-])white-space\s*:/i,
	'text-align shorthand': /(?<![\w-])text-align\s*:/i,
	'text-decoration shorthand': /(?<![\w-])text-decoration\s*:/i,
	'list-style shorthand': /(?<![\w-])list-style\s*:/i,
	'line-clamp shorthands': /(?<![\w-])(?:-webkit-)?line-clamp\s*:/i,
	'caret shorthand': /(?<![\w-])caret\s*:/i,
	transforms:
		/(?<![\w-])(?:transform(?:-origin|-box|-style)?|translate|rotate|scale|perspective(?:-origin)?|backface-visibility)\s*:/i,
	filters: /(?<![\w-])(?:backdrop-)?filter\s*:/i,
	'anchor positioning': /(?<![\w-])(?:anchor-name|anchor-scope|position-anchor|position-area|position-try[\w-]*|position-visibility)\s*:/i,
	'clip-path and shape-outside': /(?<![\w-])(?:clip-path|shape-outside|shape-margin)\s*:/i,
	'generated content': /(?<![\w-])(?:content|quotes|counter-(?:increment|reset|set))\s*:/i,
	// Kept, too, whenever a group that needs it is. Animations interpolate colors in Oklab.
	'color space conversion':
		/(?<![\w-])(?:hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|contrast-color)\(|@keyframes|\b(?:animation|transition)[\w-]*\s*:/i,
	'custom property declarations': /--[\w-]/,
	'var()': /(?<![\w-])var\(/i,
	'var() fallbacks': /(?<![\w-])(?:var|inherit)\([^)]*,/i,
	// A `[` anywhere (a grid line name too) keeps them.
	'attribute selectors': /\[/,
	'attribute selector operators other than =': /[~|^$*]=/,
	// A `+` or `~` that a `{` follows before any `;` or `}`: in a selector, or a false positive.
	'sibling combinators': /[+~][^{};]*\{/,
	'An+B pseudo-classes': /:nth-/i,
	':first-of-type, :last-of-type and :only-of-type': /:(?:first|last|only)-of-type/i,
	':is(), :where() and :not()': /:(?:is|where|not)\(/i,
	':has()': /:has\(/i,
	'form state pseudo-classes':
		/:(?:enabled|disabled|read-only|read-write|placeholder-shown|autofill|default|checked|indeterminate|blank|valid|invalid|in-range|out-of-range|required|optional|user-valid|user-invalid)(?![\w-])/i,
	'class prefix selectors': /\.-?[A-Za-z_][\w-]*-\*/,
	'math functions':
		/(?<![\w-])(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan2?|pow|sqrt|hypot|log|exp|progress|calc-mix|random|sibling-index|sibling-count|calc-size)\(/i,
};

/** The features `texts` might use, plus every feature this scanner can't judge, and every one those need. */
export function scan(texts, features) {
	const text = texts.join('\n');
	const used = new Set(features.filter((f) => !(f in USES) || USES[f].test(text)));
	for (let grew = true; grew; ) {
		grew = false;
		for (const f of used) {
			for (const n of REQUIRES[f] ?? []) {
				if (!used.has(n)) {
					used.add(n);
					grew = true;
				}
			}
		}
	}
	return used;
}
