/* oxlint-disable bombshell-dev/max-params -- case builders keep the (file, name, css, tree, ...checks) shape of the transcription. */
// Cases read from Web Platform Tests (wpt/css/css-cascade and wpt/css/css-variables in ../ui's
// @bomb.sh/web-platform-tests checkout). Those tests drive a browser through getComputedStyle or reftests, so they are
// transcribed here as case lists: the sheets (document order, per origin), a tree, and the property values the test
// asserts on given elements. Expectations come from the tests' own assertions, not from the engine. The engine computes
// specified values (CSS-wide keywords, var() and inheritance resolved, no unit or color resolution), so:
// - an assertion on getComputedStyle keeps its text (`rgb(0, 128, 0)`, a custom property exactly as asserted);
// - a reftest case takes the value its reference renders, written as the keyword the test uses (`green`), or as the
//   property's initial value in the table when the reference renders the default (`canvastext`, `transparent`).
// Reftests run in an 800x600 viewport on screen media. Targets get ids that the markup did not always have (the case
// shape addresses elements by id); selectors in the sheets are as the tests wrote them. Only properties in
// scripts/gen/values-props.txt and custom properties are checked. A user-agent sheet is only added where an assertion
// depends on UA defaults, and a comment on that case says so.
//
// Skipped files:
//   META.yml, WEB_FEATURES.yml: not tests.
//   css-cascade (crash tests, no assertions): inline-style-revert-layer-crash.html, layer-namespace-sandwich-crash.html,
//     layer-statement-copy-crash.html, scope-*-crash*.html, tons-of-declarations-crash.html.
//   css-cascade (shadow DOM): layer-slotted-rule.html, revert-layer-004.html, revert-layer-013.html,
//     revert-layer-014.html, revert-rule-shadow.html.
//   css-cascade (@import): layer-import.html, layer-statement-before-import.html, import-*.html.
//   css-cascade (CSSOM mutation, replaceSync, adoptedStyleSheets): layer-cssom-insert-after-style.html,
//     layer-cssom-order-reverse.html, layer-cssom-order-reverse-at-property.html, layer-rules-cssom.html,
//     layer-replaceSync-clears-stale.html, layer-stylesheet-multi-adoption.html, layer-media-toggle.html (also depends on
//     the `@layer foo, bar;` statement), unset-value-storage.html, declaration-context.html (@position-try declarations), idlharness.html.
//   css-cascade (@property): layer-property-override.html.
//   css-cascade (animations, transitions, @keyframes): important-prop.html, important-transition-manual.html,
//     layer-keyframes-override.html, revert-layer-008.html, revert-layer-010.html, revert-layer-011.html,
//     revert-val-003.html, revert-val-006.html .. revert-val-010.html.
//   css-cascade (@font-face, @counter-style): layer-font-face-override.html, layer-counter-style-override.html.
//   css-cascade (:visited): all-prop-initial-visited*.html, all-prop-revert-visited*.html, all-prop-unset-visited*.html.
//   css-cascade (presentational hints): presentational-hints-cascade.html, presentational-hints-rollback.html.
//   css-cascade (@scope): at-scope-*.html, scope-*.html.
//   css-cascade (container queries): scope-container.html.
//   css-cascade (revert-rule): revert-rule-*.html.
//   css-cascade (pseudo-elements, ::placeholder in shadow): revert-layer-015.html.
//   css-cascade (iframes, XML documents): all-prop-initial-xml.html.
//   css-cascade (every HTML element's computed style, needs the full UA sheet): all-prop-revert-noop.html,
//     all-prop-revert-layer-noop.html.
//   css-cascade (all-prop-revert-layer.html): every property is set through layer2Style.cssText by script.
//   css-cascade (root element, which the case shape cannot address): inherit-initial.html.
//   css-cascade (CSSOM rule count, not a cascade test): layer-rule-invalid-name.html.
//   css-variables (crash tests): long-variable-reference-crash.html, missing-closing-nested-fallback-crash.html,
//     url-syntax-crash.html, whitespace-in-fallback-crash.html, variable-exponential-blowup.html.
//   css-variables (animations, transitions, @keyframes): variable-animation-*.html, variable-transitions-*.html,
//     variables-animation-math-functions.html, transition-with-attribute-taint.html.
//   css-variables (@property, registered properties): registered-property-light-dark.html,
//     variable-resolution-during-prioritary-properties.html.
//   css-variables (CSSOM and serialization only): test_variable_legal_values.html, var-parsing.html,
//     variable-cssText.html, variable-reference.html, variable-reference-cssom.html, variable-reference-shorthands.html,
//     variable-reference-shorthands-cssom.html, variable-reference-variable.html, vars-border-shorthand-serialize.html,
//     variable-definition-border-shorthand-serialize.html, url-token-serialization.html, variable-empty-name-reserved.html
//     (CSS.supports), variable-invalidation.html.
//   css-variables (mutation-driven invalidation): css-variable-change-style-001.html, css-variable-change-style-002.html.
//   css-variables (@font-face): variable-font-face-*.html, variable-external-font-face-01.html, vars-font-shorthand-001.html (the
//     external .css files of variable-external-*-01.html are transcribed as plain sheets).
//   css-variables (pseudo-elements): variable-pseudo-element.html, variable-first-letter.html, variable-first-line.html,
//     variable-generated-content-dynamic-001.html (variable-reference-12.html is under Partly transcribed).
//   css-variables (:visited): variable-reference-visited*.html, variable-animation-visited-link*.html.
//   css-variables (SVG presentation attributes, serialization of lengths): variable-presentation-attribute.html.
//   css-variables (revert-rule): revert-rule-in-fallback.html, revert-rule-to-var.html.
//   css-variables (properties not in the table, or computed serialization of colors in shadows): variable-reference-40.html
//     (border-image), variable-reference-perspective-origin.html (perspective-origin and used px),
//     variable-reference-without-whitespace.html (counters and ::before), variable-substitution-shadow-properties.html
//     (box-shadow, text-shadow computed order), missing-closing-nested-fallback.html (box-shadow serialization),
//     variable-substitution-replaced-size.html (calc and used sizes of replaced elements).
//   css-variables (attr(), if(), random-item(), ident()): variable-reference-name-substitution-attr-taint.html,
//     var-ident-function.html, and their cases in variable-reference-name-substitution.html.
//   css-variables (not a cascade test): variable-definition.html's CSSOM half.
//
// Partly transcribed:
//   layer-basic.html: E1..E5 (`@layer A, B, C;` statements) are left out.
//   layer-important.html: D4 (statement).
//   layer-media-query.html: A1, A2, C1 and C2 (each at 300px and at 500px); B1, B2 and C4 use @import, and C3 a statement.
//   layers-basic.html: `@layer foo, bar;` is kept (the declarations do not collide); font-size (rem) is not checked.
//   duplicate-stylesheets.html: the `@layer dup-a, dup-b;` and `@layer imp-a, imp-b;` tests and the two @scope tests are
//     left out. The incremental test is three cases (its three asserted states).
//   revert-val-005.html: only the physical-properties test (the logical test needs logical/physical aliasing).
//   revert-val-011.html, important-vs-inline-001.html .. 003.html: the tests set the inline style by script step by
//     step; each asserted state is a case with the final style attribute.
//   important-vs-inline-002.html: line-height 36px is `2em` at the important `18px`; the checks are font-size and
//     line-height as specified.
//   variable-definition.html: the style attribute of a <div> read on it (Computed Style) and on its child (Cascading);
//     the `style.getPropertyValue` and `setProperty` halves are CSSOM. `-var4` is not a custom property and `--` is
//     reserved, so those two templates are left out.
//   variable-definition-keywords.html: the computed style half only.
//   variable-css-wide-keywords.html: only the unregistered custom property cases. The test's own "`revert` as a `var()`
//     fallback" uses `unset` and is transcribed as written.
//   variable-css-wide-keywords-after-substitution.html: the test compares `--x` of two elements; each expectation is the
//     value both resolve to (empty, or `layer-a-value` for revert-layer).
//   variable-cycles.html: WPT asserts the valid properties are not empty; each is `valid` by substitution.
//   variable-reference-NN.html: -12 (::before content) and -40 (border-image) are left out; -38 checks border-left-style
//     and border-left-color.
//   variable-substitution-shorthands.html: target9 (a `border-left: var(--border2)` set by CSSOM) is left out.
//   variable-substitution-background-properties.html: the url() and gradient cases (serialization) are left out.
//   variable-reference-name-substitution.html: the var()-only cases.
//   revert-layer-in-fallback.html, revert-in-fallback.html: the shorthand `margin` check is left out.
//
// Edits after transcription:
// - Each case that the test makes of several asserted steps (revert-val-011, important-vs-inline-*, duplicate-stylesheets's
//   incremental test) is one case per step.

export type Origin = 'user-agent' | 'user' | 'author';
export interface WptEl {
	name: string;
	attrs?: Record<string, string>;
	children?: WptEl[];
}
export interface WptCheck {
	/** The id of the element. */
	target: string;
	property: string;
	expected: string;
}
export interface CascadeWptCase {
	/** The WPT file, relative to css/. */
	file: string;
	/** The subtest name, or a short description. */
	name: string;
	/** The sheets in document order. */
	sheets: { origin: Origin; css: string }[];
	/** The body element with the relevant descendants. */
	tree: WptEl;
	checks: WptCheck[];
	/** Only when a media query matters. */
	viewport?: { width: number; height: number };
}

type Sheet = CascadeWptCase['sheets'][number];

const author = (css: string): Sheet => ({ origin: 'author', css });
const userAgent = (css: string): Sheet => ({ origin: 'user-agent', css });
const el = (name: string, attrs: Record<string, string> = {}, children: WptEl[] = []): WptEl => ({
	name,
	attrs,
	children,
});
const body = (...children: WptEl[]): WptEl => el('body', {}, children);
const ck = (target: string, property: string, expected: string): WptCheck => ({
	target,
	property,
	expected,
});
const GREEN = 'rgb(0, 128, 0)';
const RED = 'rgb(255, 0, 0)';
const BLUE = 'rgb(0, 0, 255)';

function c(
	file: string,
	name: string,
	sheets: string | readonly Sheet[],
	tree: WptEl,
	...checks: WptCheck[]
): CascadeWptCase {
	return {
		file,
		name,
		sheets: typeof sheets === 'string' ? [author(sheets)] : [...sheets],
		tree,
		checks,
	};
}

// A reftest whose text is "This text must be green." in a <p id="t">: color is the keyword the test writes.
function green(
	file: string,
	name: string,
	css: string,
	tree: WptEl = body(el('p', { id: 't' })),
	target = 't',
) {
	return c(file, name, css, tree, ck(target, 'color', 'green'));
}

function pCase(
	file: string,
	name: string,
	css: string,
	tree: WptEl,
	property: string,
	expected: string,
) {
	return c(file, name, css, tree, ck('t', property, expected));
}

// layer-basic.html and layer-important.html: both <target>s must compute to green.
function targets(file: string, name: string, css: string) {
	return c(
		file,
		name,
		css,
		body(
			el('target', { id: 'first', class: 'first' }),
			el('target', { id: 'second', class: 'second' }),
		),
		ck('first', 'color', GREEN),
		ck('second', 'color', GREEN),
	);
}

// layer-media-query.html: the iframe is 300px wide (target red), then 500px wide (target green).
function mediaQuery(name: string, css: string): CascadeWptCase[] {
	const file = 'css-cascade/layer-media-query.html';
	const tree = body(el('target', { id: 't' }));
	return [
		{
			...c(file, `${name} (300px wide)`, css, tree, ck('t', 'color', RED)),
			viewport: { width: 300, height: 300 },
		},
		{
			...c(file, `${name} (500px wide)`, css, tree, ck('t', 'color', GREEN)),
			viewport: { width: 500, height: 300 },
		},
	];
}

// variable-definition.html: the style attribute is read on the element itself and on a child of it.
function definition(
	name: string,
	style: string,
	property: string,
	expected: string,
): CascadeWptCase[] {
	const file = 'css-variables/variable-definition.html';
	return [
		c(
			file,
			`${name} (Computed Style)`,
			[],
			body(el('div', { id: 't', style })),
			ck('t', property, expected),
		),
		c(
			file,
			`${name} (Cascading)`,
			[],
			body(el('div', { style }, [el('div', { id: 't' })])),
			ck('t', property, expected),
		),
	];
}

// variable-substitution-basic.html: a div with a style attribute in #testArea.
function substitution(name: string, style: string, property: string, expected: string) {
	return c(
		'css-variables/variable-substitution-basic.html',
		name,
		`#testArea {
  color: orange;
}
#testArea  > div {
  width: 50px !important;
}`,
		body(el('div', { id: 'testArea' }, [el('div', { id: 't', style })])),
		ck('t', property, expected),
	);
}

// variable-substitution-shorthands.html: one case per property of each target.
function shorthands(
	css: string,
	divs: [string, string][],
	expectations: [string, [string, string][]][],
): CascadeWptCase[] {
	const file = 'css-variables/variable-substitution-shorthands.html';
	const tree = body(
		...divs.map(([id, style]) => el('div', { id, style })),
		el('div', { id: 'target7parent' }, [el('div', { id: 'target7' })]),
	);
	return expectations.flatMap(([target, props]) =>
		props.map(([property, expected]) =>
			c(file, `${target} ${property}`, css, tree, ck(target, property, expected)),
		),
	);
}

// variable-substitution-variable-declaration.html: one case per target.
function declarationTargets(
	css: string,
	expectations: [string, [string, string][]][],
): CascadeWptCase[] {
	const file = 'css-variables/variable-substitution-variable-declaration.html';
	const tree = body(
		el('div', { id: 'target1' }),
		el('div', { id: 'target2parent' }, [el('div', { id: 'target2' })]),
		...[3, 4, 5, 6, 7, 8, 9].map((n) => el('div', { id: `target${n}` })),
		el('div', { id: 'target10parent' }, [el('div', { id: 'target10' })]),
	);
	return expectations.map(([target, props]) => ({
		...c(file, target, css, tree),
		checks: props.map(([property, expected]) => ck(target, property, expected)),
	}));
}

// variable-substitution-background-properties.html: a .testArea div per property.
function bgProps(css: string, items: [string, string, string, string][]): CascadeWptCase[] {
	return items.map(([name, style, property, expected]) =>
		c(
			'css-variables/variable-substitution-background-properties.html',
			name,
			css,
			body(el('div', { id: 't', class: 'testArea', style })),
			ck('t', property, expected),
		),
	);
}

// variable-substitution-filters.html: a .testArea div per filter function.
function filters(css: string, items: [string, string, string][]): CascadeWptCase[] {
	return items.map(([name, style, expected]) =>
		c(
			'css-variables/variable-substitution-filters.html',
			name,
			css,
			body(el('div', { id: 't', class: 'testArea', style })),
			ck('t', 'filter', expected),
		),
	);
}

const dup = (n: number, css: string): Sheet[] => Array.from({ length: n }, () => author(css));

const KEYWORDS = ['initial', 'inherit', 'unset', 'revert', 'revert-layer'];
const AFTER_SUBSTITUTION_CSS = `#parent > .direct,
#parent > .substituted,
#parent > .use-as-sibling {
  --empty: ;
}

/* initial */
#parent > .direct.initial     { --x: initial; }
#parent > .substituted.initial { --x: var(--empty) initial; }

/* inherit */
#parent > .direct.inherit     { --x: inherit; }
#parent > .substituted.inherit { --x: var(--empty) inherit; }

/* unset */
#parent > .direct.unset       { --x: unset; }
#parent > .substituted.unset   { --x: var(--empty) unset; }

/* revert */
#parent > .direct.revert      { --x: revert; }
#parent > .substituted.revert  { --x: var(--empty) revert; }

/* revert-layer (layered) */
#parent > .direct.revert-layer {
  @layer a { --x: layer-a-value; }
  @layer b { & { --x: revert-layer; } }
}
#parent > .substituted.revert-layer {
  @layer a { --x: layer-a-value; }
  @layer b { & { --x: var(--empty) revert-layer; } }
}

/* Use --x as a sibling of a literal (exercises the bug's failure mode too). */
#parent > .use-as-sibling {
  @layer a { --x: ; }
  @layer b { & { --x: var(--empty) revert-layer; } }
  background: var(--x) green;
}`;
const AFTER_SUBSTITUTION_TREE = body(
	el('div', { id: 'parent' }, [
		...KEYWORDS.flatMap((k) => [
			el('div', { id: `direct-${k}`, class: `direct ${k}` }),
			el('div', { id: `substituted-${k}`, class: `substituted ${k}` }),
		]),
		el('div', { id: 'use-as-sibling', class: 'use-as-sibling' }),
	]),
);

// Cases are grouped by WPT file, css-cascade first.
export const CASES: CascadeWptCase[] = [
	// css-cascade/layer-basic.html, layer-important.html
	targets(
		'css-cascade/layer-basic.html',
		'A1 Anonymous layers',
		`@layer { }
target { color: green; }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A2 Anonymous layers',
		`target { color: green; }
@layer {
    target { color: red; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A3 Anonymous layers',
		`@layer {
    target { color: red; }
}
target { color: green; }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A4 Anonymous layers',
		`@layer {
    target { color: red; }
}
@layer {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A5 Anonymous layers',
		`@layer {
    target { color: green; }
    @layer {
        target { color: red; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A6 Anonymous layers',
		`@layer {
    @layer {
        target { color: red; }
    }
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A7 Anonymous layers',
		`@layer {
    @layer {
        target { color: red; }
    }
    target { color: red; }
}
@layer {
    @layer {
        target { color: red; }
    }
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A8 Anonymous layers',
		`@layer {
    @layer {
        @layer {
            target { color: red; }
        }
    }
    target { color: red; }
}
@layer {
    @layer {
        target { color: red; }
    }
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'A9 Anonymous layers',
		`@layer {
    @layer {
        target { color: red; }
    }
    target { color: red; }
}
@layer {
    @layer {
        @layer {
            target { color: red; }
        }
    }
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B1 Named layers',
		`@layer A {
}
target { color: green; }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B2 Named layers',
		`@layer A {
    target { color: red; }
}
target { color: green; }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B3 Named layers',
		`@layer A {
    target { color: red; }
}
@layer A {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B4 Named layers',
		`@layer A {
    target { color: red; }
}
@layer B {
    target { color: green; }
}
@layer A {
    target { color: red; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B5 Named layers',
		`@layer A {
    target { color: green; }
    @layer A {
        target { color: red; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B6 Named layers',
		`@layer A {
    @layer A {
        target { color: red; }
    }
}
@layer A {
    @layer A {
        target { color: green; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B7 Named layers',
		`@layer A {
    target { color: red; }
    @layer A {
        target { color: red; }
    }
}
@layer B {
    target { color: green; }
}
@layer A {
    @layer A {
        target { color: red; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B8 Named layers',
		`@layer A {
    @layer A {
        target { color: red; }
    }
}
@layer B {
    @layer A {
        target { color: green; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B9 Named layers',
		` @layer A {
     @layer A {
         target { color: red; }
     }
 }
 @layer B {
     @layer A {
         target.first { color: green; }
     }
 }
@layer A {
     @layer A {
         target.first { color: red; }
         target.second { color: green; }
     }
 }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'B10 Named layers',
		` @layer A {
     @layer A {
         target { color: red; }
     }
 }
 @layer B {
     @layer A {
         target.first { color: green; }
     }
 }
@layer A {
     @layer B {
         target.first { color: red; }
         target.second { color: green; }
     }
 }`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'C1 Named layers shorthand',
		`@layer A.A {
    target { color: red; }
}
@layer B.A {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'C2 Named layers shorthand',
		`@layer A.A {
    target { color: red; }
}
@layer B.A {
    target.first { color: green; }
}
@layer A.A {
    target.first { color: red; }
    target.second { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'C3 Named layers shorthand',
		`@layer A.A {
    target { color: red; }
}
@layer B.A {
    target.first { color: green; }
}
@layer A.B {
    target.first { color: red; }
    target.second { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'C4 Named layers shorthand',
		`@layer A {
    @layer A {
        target { color: red; }
    }
}
@layer B.A {
    target { color: green; }
}
@layer A.A
    target { color: red; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'C5 Named layers shorthand',
		`@layer A {
    @layer A {
        target { color: red; }
    }
}
@layer B.A {
    target { color: green; }
}
@layer A.B {
    target { color: red; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'D1 Mixed named and anonymous layers',
		`@layer A {
    target { color: red; }
}
@layer {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'D2 Mixed named and anonymous layers',
		`@layer A {
    @layer {
        target { color: red; }
    }
}
@layer A {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'D3 Mixed named and anonymous layers',
		`@layer A {
    @layer {
        target { color: red; }
    }
}
@layer A {
    @layer {
        target { color: green; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'D4 Mixed named and anonymous layers',
		`@layer A {
    @layer {
        target { color: red; }
    }
}
@layer {
    target { color: green; }
}
@layer A {
    @layer {
        target { color: red; }
    }
}`,
	),
	targets(
		'css-cascade/layer-basic.html',
		'D5 Mixed named and anonymous layers',
		`@layer {
    @layer A {
        target { color: red; }
    }
}
@layer {
    target { color: green; }
}`,
	),
	targets(
		'css-cascade/layer-important.html',
		'A1 Unlayered !important style',
		`target { color: green !important; }
target { color: red; }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'B1 Same specificity, layered !important first',
		`@layer { target { color: green !important; } }
target { color: red; }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'C1 Same specificity, layered !important second',
		`target { color: red; }
@layer { target { color: green !important; } }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'D1 Same specificity, all !important',
		`@layer { target { color: green !important; } }
@layer { target { color: red !important; } }
target { color: red !important; }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'D2 Same specificity, all !important',
		`@layer { target { color: green !important; } }
target { color: red !important; }
@layer { target { color: red !important; } }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'D3 Same specificity, all !important',
		`target { color: red !important; }
@layer { target { color: green !important; } }
@layer { target { color: red !important; } }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'E1 Different specificity, all !important',
		`@layer { target { color: green !important; } }
@layer { target { color: red !important; } }
target.first { color: red !important; }`,
	),
	targets(
		'css-cascade/layer-important.html',
		'E2 Different specificity, all !important',
		`@layer { target { color: green !important; } }
@layer { target.first { color: red !important; } }
target { color: red !important; }`,
	),

	// css-cascade/layer-media-query.html
	...mediaQuery(
		'A1 Basic',
		`@layer { target { color: red } }
@media (min-width: 500px) {
    @layer {
        target { color: green; }
    }
}`,
	),
	...mediaQuery(
		'A2 Basic',
		`@media (min-width: 500px) {
    @layer {
        target { color: green; }
    }
}
@media (max-width: 300px) {
    @layer {
        target { color: red; }
    }
}`,
	),
	...mediaQuery(
		'C1 Reordering',
		`@media (max-width: 300px) {
    @layer B {
        target { color: green; }
    }
    @layer A {
        target { color: red; }
    }
}
@media (min-width: 500px) {
    @layer A {
        target { color: red; }
    }
    @layer B {
        target { color: green; }
    }
}`,
	),
	...mediaQuery(
		'C2 Reordering',
		`@media (max-width: 300px) {
    @layer B { }
    @layer A { target { color: red; } }
}
@media (min-width: 500px) {
    @layer A { target { color: red; } }
    @layer B { }
}
@layer B {
    target { color: green; }
}`,
	),

	// layers-basic.html: `@layer foo, bar;` only orders layers whose declarations do not collide here. font-size (4rem
	// is 64px in the test) is left out, as the engine does not resolve units.
	c(
		'css-cascade/layers-basic.html',
		'@layer foo, bar with layered color and background-color',
		`@layer foo, bar;
@layer foo {
  p {
    color: yellow;
  }
}

@layer bar {
  p {
    background-color: black;
  }
}

p {
  font-size: 4rem;
}`,
		body(el('p', { id: 'testP' })),
		ck('testP', 'color', 'rgb(255, 255, 0)'),
		ck('testP', 'background-color', 'rgb(0, 0, 0)'),
	),

	// layer-vs-inline-style.html: the reference's background is green, which is what #target is compared with.
	...(
		[
			[
				'Normal inline style > normal layered style',
				'@layer { #target { background-color: red; }}',
				'background-color: green',
			],
			[
				'Normal inline style < important layered style',
				'@layer { #target { background-color: green !important; }}',
				'background-color: red',
			],
			[
				'Important inline style > normal layered style',
				'@layer { #target { background-color: red; }}',
				'background-color: green !important',
			],
			[
				'Important inline style > important layered style',
				'@layer { #target { background-color: red !important; }}',
				'background-color: green !important',
			],
		] as const
	).map(([name, layered, inline]) =>
		c(
			'css-cascade/layer-vs-inline-style.html',
			name,
			`#target, #reference {
  width: 100px;
  height: 100px;
}

#reference {
  background-color: green;
}
${layered}`,
			body(el('div', { id: 'target', style: inline }), el('div', { id: 'reference' })),
			ck('target', 'background-color', 'green'),
		),
	),

	// layer-stylesheet-sharing.html and layer-stylesheet-sharing-important.html: the <link> sheets are data: URLs, here
	// plain sheets in document order. The reference is a green 100px square.
	{
		...c(
			'css-cascade/layer-stylesheet-sharing.html',
			'anonymous layers around a named layer',
			[
				author(`target {
  display: block;
  width: 100px;
  height: 100px;
}`),
				author('@layer{target{background-color:green}}'),
				author('@layer A { target { background-color: red } }'),
				author('@layer{target{background-color:green}}'),
			],
			body(el('target', { id: 't' })),
			ck('t', 'background-color', 'green'),
			ck('t', 'width', '100px'),
		),
	},
	c(
		'css-cascade/layer-stylesheet-sharing-important.html',
		'important style in anonymous layers around a named layer',
		[
			author(`target {
  display: block;
  width: 100px;
  height: 100px;
}`),
			author('@layer{target{background-color:green !important}}'),
			author('@layer A { target { background-color: red !important} }'),
			author('@layer{target{background-color:green !important}}'),
		],
		body(el('target', { id: 't' })),
		ck('t', 'background-color', 'green'),
		ck('t', 'width', '100px'),
	),

	// duplicate-stylesheets.html: each case is the sheets the test appends, in order, and a probe element.
	...(
		[
			['A run of 20 identical sheets applies', dup(20, '.probe { color: red }'), RED],
			[
				'A later sheet wins over a run of duplicates',
				[...dup(20, '.probe { color: red }'), author('.probe { color: blue }')],
				BLUE,
			],
			[
				'Duplicates after an intervening sheet still win over it',
				[
					...dup(5, '.probe { color: red }'),
					author('.probe { color: blue }'),
					...dup(5, '.probe { color: red }'),
				],
				RED,
			],
			[
				'!important in a run of duplicates wins over a later normal declaration',
				[...dup(10, '.probe { color: red !important }'), author('.probe { color: blue }')],
				RED,
			],
			[
				'A later !important wins over an !important run of duplicates',
				[
					...dup(10, '.probe { color: red !important }'),
					author('.probe { color: blue !important }'),
				],
				BLUE,
			],
			[
				'An unlayered run of duplicates wins over a layered declaration',
				[author('@layer base { .probe { color: blue } }'), ...dup(10, '.probe { color: red }')],
				RED,
			],
			[
				'A later anonymous layer wins over a run of duplicate anonymous layers',
				[
					...dup(10, '@layer { .probe { color: red } }'),
					author('@layer { .probe { color: blue } }'),
				],
				BLUE,
			],
			[
				'A run of duplicate anonymous layers wins over an earlier anonymous layer',
				[
					author('@layer { .probe { color: blue } }'),
					...dup(10, '@layer { .probe { color: red } }'),
				],
				RED,
			],
			[
				'!important reverses anonymous layer order across a run of duplicates',
				[
					...dup(10, '@layer { .probe { color: red !important } }'),
					author('@layer { .probe { color: blue !important } }'),
				],
				RED,
			],
			[
				'revert-layer past a run of duplicates reverts to the duplicated value',
				[
					author('@layer { .probe { color: blue } }'),
					...dup(10, '@layer { .probe { color: red } }'),
					author('@layer { .probe { color: revert-layer } }'),
				],
				RED,
			],
			[
				'A run of duplicate revert-layer declarations chains back to the same value',
				[
					author('@layer { .probe { color: blue } }'),
					...dup(10, '@layer { .probe { color: revert-layer } }'),
				],
				BLUE,
			],
			[
				'Duplicates added incrementally cascade in order of appearance (initial run)',
				dup(10, '.probe { color: red }'),
				RED,
			],
			[
				'Duplicates added incrementally cascade in order of appearance (sheet added afterwards)',
				[...dup(10, '.probe { color: red }'), author('.probe { color: blue }')],
				BLUE,
			],
			[
				'Duplicates added incrementally cascade in order of appearance (duplicate run added afterwards)',
				[
					...dup(10, '.probe { color: red }'),
					author('.probe { color: blue }'),
					...dup(10, '.probe { color: red }'),
				],
				RED,
			],
		] as const
	).map(([name, sheets, expected]) =>
		c(
			'css-cascade/duplicate-stylesheets.html',
			name,
			sheets,
			body(el('div', { id: 'host' }, [el('div', { id: 't', class: 'probe' })])),
			ck('t', 'color', expected),
		),
	),
	c(
		'css-cascade/duplicate-stylesheets.html',
		'Higher specificity wins over a run of duplicates',
		[...dup(10, '.probe { color: red }'), author('#specific { color: blue }')],
		body(el('div', { id: 'host' }, [el('div', { id: 'specific', class: 'probe' })])),
		ck('specific', 'color', BLUE),
	),

	// revert-layer-001.html .. revert-layer-012.html (reftests: the square is green)
	c(
		'css-cascade/revert-layer-001.html',
		"'revert-layer' from one explicit layer to another",
		`#target {
  width: 100px;
  height: 100px;
}
@layer {
  #target { background-color: green; }
}
@layer {
  #target {
    background-color: red;
    background-color: revert-layer;
  }
}`,
		body(el('div', { id: 'target' })),
		ck('target', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-002.html',
		"'revert-layer' from the implicit outer layer to explicit",
		`#target {
  width: 100px;
  height: 100px;
}
@layer {
  #target { background-color: green; }
}
#target {
  background-color: red;
  background-color: revert-layer;
}`,
		body(el('div', { id: 'target' })),
		ck('target', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-003.html',
		"'all: revert-layer'",
		`@layer {
  #target {
    width: 100px;
    height: 100px;
    background-color: green;
  }
}
@layer {
  #target {
    width: 200px;
    height: 200px;
    background-color: red;
  }
  #target {
    all: revert-layer;
  }
}`,
		body(el('div', { id: 'target' })),
		ck('target', 'width', '100px'),
		ck('target', 'height', '100px'),
		ck('target', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-005.html',
		"important 'revert-layer'",
		`#target {
  width: 100px;
  height: 100px;
}
@layer {
  #target { background-color: green; }
}
@layer {
  #target {
    background-color: red;
    background-color: red !important;
    background-color: revert-layer !important;
  }
}
@layer {
  #target {
    background-color: red;
    background-color: red !important;
  }
}`,
		body(el('div', { id: 'target' })),
		ck('target', 'background-color', 'green'),
	),
	// The user-agent sheet is the one the test relies on: a <div> is `display: block`.
	c(
		'css-cascade/revert-layer-006.html',
		"'revert-layer' reverts origin when no lower priority declarations in the same origin",
		[
			userAgent('div { display: block }'),
			author(`#outer {
  background-color: red;
  width: 100px;
  height: 100px;
  overflow: hidden;
}
#inner {
  color: green;
  background-color: green;
  display: inline;
  display: revert-layer; /* This should behave as 'revert', setting 'display' to 'block' */
}`),
		],
		body(el('div', { id: 'outer' }, [el('div', { id: 'inner' })])),
		ck('inner', 'display', 'block'),
		ck('inner', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-007.html',
		"'revert-layer' chain",
		`#target {
  width: 100px;
  height: 100px;
}
@layer {
  #target { background-color: green; }
}
@layer {
  #target {
    background-color: red;
    background-color: revert-layer;
  }
}
@layer {
  #target {
    background-color: red;
    background-color: revert-layer;
  }
}
@layer {
  #target {
    background-color: red;
    background-color: revert-layer;
  }
}`,
		body(el('div', { id: 'target' })),
		ck('target', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-009.html',
		"'revert-layer' from the style attribute to other style sheets",
		`#target {
  width: 100px;
  height: 100px;
  background-color: green;
}`,
		body(
			el('div', { id: 'target', style: 'background-color: red; background-color: revert-layer' }),
		),
		ck('target', 'background-color', 'green'),
	),
	c(
		'css-cascade/revert-layer-012.html',
		"important 'revert-layer' from the style attribute to other style sheets",
		`#target {
  width: 100px;
  height: 100px;
  background-color: green !important;
}`,
		body(
			el('div', {
				id: 'target',
				style: 'background-color: red !important; background-color: revert-layer !important',
			}),
		),
		ck('target', 'background-color', 'green'),
	),

	// revert-val-001.html .. revert-val-011.html. The user-agent sheets are what `revert` reverts to.
	c(
		'css-cascade/revert-val-001.html',
		"'revert' keyword for 'display' property of div element",
		[
			userAgent('div { display: block }'),
			author(`#outer {
  background-color: red;
  width: 100px;
  height: 100px;
  overflow: hidden;
}
#inner {
  color: green;
  background-color: green;
  display: inline;
  display: revert;/* since #inner is a <div>, this should compute to 'block' */
}`),
		],
		body(el('div', { id: 'outer' }, [el('div', { id: 'inner' })])),
		ck('inner', 'display', 'block'),
	),
	c(
		'css-cascade/revert-val-002.html',
		"'revert' keyword interaction with !important",
		`#outer {
  background-color: red;
  width: 100px;
  height: 100px;
  overflow: hidden;
}
#inner {
  /* This should win over \`revert\` */
  display: block !important;
}
#inner {
  color: green;
  background-color: green;
  display: revert;
}`,
		body(el('div', { id: 'outer' }, [el('span', { id: 'inner' })])),
		ck('inner', 'display', 'block'),
	),
	...(
		[
			['The revert keyword works with the all property (before)', {}, 'inline'],
			[
				'The revert keyword works with the all property (class=revert)',
				{ class: 'revert' },
				'block',
			],
		] as const
	).map(([name, attrs, expected]) =>
		c(
			'css-cascade/revert-val-004.html',
			name,
			[
				userAgent('div { display: block }'),
				author(`div {
  display: inline;
}
.revert {
  all: revert;
}`),
			],
			body(el('div', { id: 'div', ...attrs })),
			ck('div', 'display', expected),
		),
	),
	// The test compares h1_physical's margin-top with the reference <h1>'s and asserts it is not 0px. The user-agent
	// sheet gives <h1> the HTML rendering section's `margin-block: 0.67em`, written with physical longhands because the
	// check is on margin-top. The logical-properties test is left out (it needs logical/physical aliasing).
	c(
		'css-cascade/revert-val-005.html',
		'The revert keyword works with physical properties',
		[
			userAgent('h1 { margin-top: 0.67em; margin-bottom: 0.67em }'),
			author(`#h1_physical {
  margin: 0px;
  margin: revert;
}`),
		],
		body(el('h1', { id: 'h1_physical' }), el('h1', { id: 'ref' })),
		ck('h1_physical', 'margin-top', '0.67em'),
		ck('ref', 'margin-top', '0.67em'),
	),
	// The test sets the inline style by script one step at a time; each step is the state it asserts.
	...(
		[
			['style is set correctly', {}, '1px'],
			['style is modified correctly', { style: 'left: 2px' }, '2px'],
			['style is reverted correctly', { style: 'left: revert' }, 'auto'],
		] as const
	).map(([name, attrs, expected]) =>
		c(
			'css-cascade/revert-val-011.html',
			name,
			`.outer {
  left: 1px;
}`,
			body(el('p', { id: 'el', class: 'outer', ...attrs })),
			ck('el', 'left', expected),
		),
	),

	// important-vs-inline-001.html .. 003.html. The tests change the inline style by script; each step is transcribed
	// as the state it asserts (removing the inline style is the first case).
	...(
		[
			['style is set correctly', {}],
			['!important has higher priority than adding inline style', { style: 'opacity: 0.75' }],
			['!important has higher priority than modifying inline style', { style: 'opacity: 1' }],
		] as const
	).map(([name, attrs]) =>
		c(
			'css-cascade/important-vs-inline-001.html',
			name,
			`.outer {
  opacity: 0.5 !important;
}`,
			body(el('p', { id: 'el', class: 'outer', ...attrs })),
			ck('el', 'opacity', '0.5'),
		),
	),
	// The test asserts line-height 36px, which is `2em` at the important `18px`; the engine does not resolve units, so
	// the check is on its two inputs.
	...(
		[
			['style is set correctly', {}],
			['!important has higher priority than adding inline style', { style: 'font-size: 24px' }],
			['!important has higher priority than modifying inline style', { style: 'font-size: 36px' }],
		] as const
	).map(([name, attrs]) =>
		c(
			'css-cascade/important-vs-inline-002.html',
			name,
			`.outer {
  font-size: 18px !important;
  line-height: 2em;
  border: 1px solid black;
}`,
			body(el('p', { id: 'el', class: 'outer', ...attrs })),
			ck('el', 'font-size', '18px'),
			ck('el', 'line-height', '2em'),
		),
	),
	// The script sets height to 400px after the first style computation; that is the final style attribute.
	c(
		'css-cascade/important-vs-inline-003.html',
		'!important has higher priority than inline style',
		`.cls {
  visibility: inherit !important;
}`,
		body(el('div', { id: 'el', class: 'cls', style: 'visibility: hidden; height: 400px;' })),
		ck('el', 'visibility', 'visible'),
	),

	// all-prop-001.html: the expectations are the initial values of what the test sets, with direction and
	// unicode-bidi kept. The reference only shows the digits in order and no red.
	// text-align is a shorthand (Text 4), so its longhand text-align-all is checked.
	c(
		'css-cascade/all-prop-001.html',
		'"all" shorthand property excludes "direction" and "unicode-bidi"',
		`.test {
  /* these must not be overridden */
  direction: rtl;
  unicode-bidi: bidi-override;
}
.test, bdo {
  /* all of these must be overridden */
  border: solid red;
  background: red;
  color: red;
  text-decoration: line-through;
  font: bold italic small-caps 20px monospace;
  outline: solid red;
  float: left;
  letter-spacing: 1em;
  display: list-item;
  text-align: center;
  width: 0.5em;
  margin: 10em;
  overflow: scroll;
}
.test, bdo {
  all: initial;
  /* if incorrectly implemented, this causes direction: initial; unicode-bidi: initial;
     which is the same as direction:ltr; unicode-bidi: normal */
}`,
		body(
			el('div', { id: 't', class: 'test' }, [el('bdo', { id: 'bdo', dir: 'rtl' }, [el('span')])]),
		),
		ck('t', 'direction', 'rtl'),
		ck('t', 'unicode-bidi', 'bidi-override'),
		ck('t', 'color', 'canvastext'),
		ck('t', 'background-color', 'transparent'),
		ck('t', 'border-top-style', 'none'),
		ck('t', 'text-decoration-line', 'none'),
		ck('t', 'font-weight', 'normal'),
		ck('t', 'font-style', 'normal'),
		ck('t', 'float', 'none'),
		ck('t', 'letter-spacing', 'normal'),
		ck('t', 'display', 'inline'),
		ck('t', 'text-align-all', 'start'),
		ck('t', 'width', 'auto'),
		ck('t', 'margin-top', '0px'),
		ck('t', 'overflow-x', 'visible'),
		ck('bdo', 'color', 'canvastext'),
		ck('bdo', 'background-color', 'transparent'),
	),
	// all-prop-002.html: `.inline` inherits display (and everything else) from the <span>, which is `inline`.
	c(
		'css-cascade/all-prop-002.html',
		'all:inherit includes display:inherit',
		`.inline {
  all: inherit;/* inherit display:inline from span */
}
.half-red-sq {
  /* half of a red square */
  display: inline-block;
  width: 50px;
  height: 100px;
  background-color: red;
}
#positioned {
  position: relative;
}
#green-sq {
  position: absolute;/* put higher on Z axis */
  width: 100px;
  height: 100px;
  background-color: green;
}`,
		body(
			el('div', { id: 'positioned' }, [
				el('div', { id: 'green-sq' }),
				el('span', {}, [
					el('div', { id: 'first', class: 'inline' }, [el('div', { class: 'half-red-sq' })]),
					el('div', { id: 'second', class: 'inline' }, [el('div', { class: 'half-red-sq' })]),
				]),
			]),
		),
		ck('first', 'display', 'inline'),
		ck('first', 'position', 'static'),
		ck('second', 'display', 'inline'),
	),
	...(
		[
			['all-prop-inherit-color.html', 'inherit', 'all: inherit;'],
			['all-prop-initial-color.html', 'initial', 'all: initial;'],
			['all-prop-revert-color.html', 'revert', 'all: revert;'],
			['all-prop-unset-color.html', 'unset', 'all: unset;'],
		] as const
	).map(([file, keyword, decl]) =>
		c(
			`css-cascade/${file}`,
			`"color" property preceded by "${keyword === 'inherit' ? 'all: inherit' : `all: ${keyword}`}"`,
			`.outer {
  color: red;
}
.inner {
  ${decl}
  color: green;
}`,
			body(el('p', { class: 'outer' }, [el('span', { id: 't', class: 'inner' })])),
			ck('t', 'color', 'green'),
		),
	),

	// initial-background-color.html: html's green background shows through, so #outer's is transparent.
	c(
		'css-cascade/initial-background-color.html',
		'The initial keyword is supported on background-color',
		`html, body { margin: 0px; padding: 0px; }
html { background: green; overflow: hidden; }
#outer { position: absolute; top: 0px; left: 0px; width: 100%; height: 100%; }
#outer { background: red; background-color: initial; }`,
		body(el('div', { id: 'outer' })),
		ck('outer', 'background-color', 'transparent'),
	),
	// initial-color-background-001.html: the reference's text is the default color (the initial `canvastext`) on the
	// body's white.
	c(
		'css-cascade/initial-color-background-001.html',
		'the "initial" value',
		`body {
  background-color: white;
}
div {
  font-size: 100px;
}
.outer {
  color: red;
}
.inner {
  background-color: red;
}
.inner {
  color: initial;/* normally black, almost certainly not red */
  background-color: initial;/* transparent, so the body's white will show thru */
}`,
		body(el('div', { class: 'outer' }, [el('div', { id: 't', class: 'inner' })])),
		ck('t', 'color', 'canvastext'),
		ck('t', 'background-color', 'transparent'),
	),
	// unset-val-001.html: color inherits from .outer (green), background-color is transparent so .under shows through.
	c(
		'css-cascade/unset-val-001.html',
		'the "unset" value',
		`.square {
  width: 100px;
  height: 100px;
}
.under {
  background-color: green;
  margin-bottom: -100px;
}
.outer {
  color: green;
  background: red;
}
.inner {
  color: red;
  background-color: red;
  font-size: 40px;
  text-align: center;
}
.inner {
  color: unset;/* inherit from .outer */
  background-color: unset;/* initial, transparent, .under shows thru */
}`,
		body(
			el('div', { class: 'outer square' }, [
				el('div', { class: 'under square' }),
				el('div', { id: 't', class: 'inner square' }),
			]),
		),
		ck('t', 'color', 'green'),
		ck('t', 'background-color', 'transparent'),
	),
	c(
		'css-cascade/unset-val-002.html',
		'the "unset" value on display',
		`.square {
  width: 100px;
  height: 100px;
}
.green {
  background-color: green;
}
.top {
  position: absolute;
}
.fail {
  background-color: red;
  display: inline-block;
  display: unset;/* initial, inline */
}`,
		body(
			el('div', { class: 'top' }, [el('span', { id: 't', class: 'square fail' })]),
			el('div', { class: 'green square' }),
		),
		ck('t', 'display', 'inline'),
	),

	// css-variables/variable-definition.html
	...definition('no variable', '', '--var', ''),
	...definition('variable', '--var:value', '--var', 'value'),
	...definition('single char variable', '--v:value', '--v', 'value'),
	...definition("single char '-' variable", '---:value', '---', 'value'),
	...definition('white space value (single space)', '--var: ', '--var', ' '),
	...definition('white space value (double space)', '--var:  ', '--var', ' '),
	...definition('overwrite', '--var:value1; --var:value2', '--var', 'value2'),
	...definition('can overwrite with no value', '--var:value;--var:;', '--var', ' '),
	...definition('can overwrite with space value', '--var:value;--var: ;', '--var', ' '),
	...definition('case sensetivity', '--var:value1; --Var:value2', '--var', 'value1'),
	...definition('case sensetivity2', '--var:value1; --Var:value2', '--Var', 'value2'),
	...definition('parsing three dashes at start of variable', '---var:value;', '---var', 'value'),
	...definition('leading white space (single space)', '--var: value', '--var', 'value'),
	...definition(
		'middle white space (single space)',
		'--var:value1 value2',
		'--var',
		'value1 value2',
	),
	...definition('trailing white space (single space)', '--var:value ', '--var', 'value'),
	...definition('leading white space (double space) 2', '--var:  value', '--var', 'value'),
	...definition(
		'middle white space (double space) 2',
		'--var:value1  value2',
		'--var',
		'value1  value2',
	),
	...definition('trailing white space (double space) 2', '--var:value  ', '--var', 'value'),
	...definition('!important', '--var:value1 !important;', '--var', 'value1'),
	...definition('!important 2', '--var:value1!important;--var:value2;', '--var', 'value1'),
	...definition(
		'!important (with space)',
		'--var:value1 !important;--var:value2;',
		'--var',
		'value1',
	),

	// css-variables/variable-declaration-NN.html ("This text must be green." unless a font-family check is given)
	green(
		'css-variables/variable-declaration-01.html',
		'Test declaring a variable consisting of a single token preceded by white space.',
		`p {
  color: red;
  --a: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-02.html',
		'Test declaring a variable consisting of a single token with no preceding white space.',
		`p {
  color: red;
  --a:green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-03.html',
		'Test declaring a variable that references another variable.',
		`p {
  color: red;
  --a: var(--b);
  --b: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-04.html',
		'Test declaring a variable consisting of a variable reference followed by white space.',
		`p {
  color: red;
  --a: var(--b) ;
  --b: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-05.html',
		'Test declaring a variable consisting of a variable reference that includes white space around the variable name.',
		`p {
  color: red;
  --a: var( --b ) ;
  --b: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-06.html',
		'Test overriding an existing variable declaration.',
		`p {
  color: red;
  --a: orange;
  --a: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-07.html',
		'Test declaring a variable with valid syntax due to a variable reference having no tokens in its fallback.',
		`p {
  color: red;
  --a: crimson;
  --b: green;
  --a: var(--b,);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-08.html',
		'Test declaring a variable that consists of a variable reference whose fallback is white space.',
		`p {
  color: red;
  --a: orange;
  --b: green;
  --a: var(--b, );
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-09.html',
		'Test declaring a variable with a variable reference having only a comment in its fallback.',
		`p {
  color: red;
  --a: crimson;
  --b: green;
  --a: var(--b,/**/);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-10.html',
		'Test declaring a variable that consists of a variable reference with a fallback that includes a comment and an identifier.',
		`p {
  color: red;
  --a: orange;
  --b: green;
  --a: var(--b,/**/a);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-11.html',
		"Test declaring a variable with invalid syntax due to a variable reference having a '!' token at the top level of its fallback.",
		`p {
  color: red;
  --a: green;
  --b: crimson;
  --a: var(--b,!);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-12.html',
		"Test declaring a variable with invalid syntax due to a variable reference having a ';' token at the top level of its fallback.",
		`p {
  color: red;
  --a: green;
  --b: crimson;
  --a: var(--b,;);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-13.html',
		'Test declaring a variable with invalid syntax due to a variable reference having "!important" the top level of its fallback.',
		`p {
  color: red;
  --a: green;
  --b: crimson;
  --a: var(--b,!important);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-14.html',
		'Test declaring a variable that consists of a variable reference and a following identifier with no intervening white space.',
		`p {
  color: green;
}
span {
  color: red;
  --a:var(--b)red;
  --b:orange;
  color: var(--a);
}`,
		body(el('p', {}, [el('span', { id: 't' })])),
	),
	pCase(
		'css-variables/variable-declaration-15.html',
		'Test declaring a variable that consists of a comma-separated font family list.',
		`body {
  font-family: serif;
}
p {
  font-family: monospace;
  --a: Ahem, sans-serif;
  font-family: var(--a);
}`,
		body(el('p', { id: 't' })),
		'font-family',
		'Ahem, sans-serif',
	),
	pCase(
		'css-variables/variable-declaration-16.html',
		'Test declaring a variable that consists of a comma-separated font family list with the first item being a variable reference.',
		`body {
  font-family: serif;
}
p {
  font-family: monospace;
  --a: var(--b), sans-serif;
  --b: Ahem;
  font-family: var(--a);
}`,
		body(el('p', { id: 't' })),
		'font-family',
		'Ahem, sans-serif',
	),
	pCase(
		'css-variables/variable-declaration-17.html',
		'Test declaring a variable that consists of a comma-separated font family list with the last item being a variable reference.',
		`body {
  font-family: serif;
}
p {
  font-family: monospace;
  --a: SomeUnknownFont, var(--b);
  --b: Ahem;
  font-family: var(--a);
}`,
		body(el('p', { id: 't' })),
		'font-family',
		'SomeUnknownFont, Ahem',
	),
	pCase(
		'css-variables/variable-declaration-18.html',
		'Test declaring a variable that consists of a comma-separated font family list with the comma coming from a variable reference.',
		`body {
  font-family: serif;
}
p {
  font-family: monospace;
  --a: Ahem var(--b) sans-serif;
  --b: ,;
  font-family: var(--a);
}`,
		body(el('p', { id: 't' })),
		'font-family',
		'Ahem, sans-serif',
	),
	green(
		'css-variables/variable-declaration-19.html',
		'Test declaring a variable that consists of a function where one of the arguments is a variable reference.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: rgb(0, var(--b), 0);
  --b: 128;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-20.html',
		'Test declaring a variable with "!important".',
		`p {
  color: red;
}
p {
  color: orange;
  --a: var(--b) !important;
  --b: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-21.html',
		'Test declaring a variable that consists of a function where all of the arguments and commas are made up of variable references.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: rgb(var(--b)var(--c)var(--d));
  --b: 0,;
  --c: 128,;
  --d: 0;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-22.html',
		'Test declaring a variable that consists of a variable reference with a number of levels of variable reference fallbacks.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: var(--b, var(--c, var(--d, green)));
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-23.html',
		'Test declaring a variable with invalid syntax due to having two "!important" priorities.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: green;
  --b: crimson;
  --a: var(--b) !important !important;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-24.html',
		'Test declaring a variable that contains a CDO token.',
		`body {
  color: green;
}
p {
  color: red;
}
p {
  color: orange;
  --a: red;
  --b: crimson;
  --a: var(--b) <!--; /* valid at parse */
  color: var(--a);    /* but IACVT at substitution */
}`,
	),
	green(
		'css-variables/variable-declaration-25.html',
		'Test declaring a variable that contains a CDC token.',
		`body {
  color: green;
}
p {
  color: red;
}
p {
  color: orange;
  --a: red;
  --b: crimson;
  --a: --> var(--b); /* valid at parse */
  color: var(--a);   /* but IACVT at substitution */
}`,
	),
	green(
		'css-variables/variable-declaration-26.html',
		'Test declaring a variable that contains only a white space token.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: ;
  color: var(--a) green;
}`,
	),
	green(
		'css-variables/variable-declaration-29.html',
		'An invalid custom property name "--" as a var() name argument triggers the fallback.',
		`/* "--" is not a valid <custom-property-name>, so "--: red" is dropped and the var() name argument
   substitutes to "--", which fails to parse as a name. The reference is guaranteed-invalid, so the
   fallback is used. https://drafts.csswg.org/css-variables-2/#funcdef-var */
p {
  color: red;
  --: red;
  color: var(--, green);
}`,
	),
	green(
		'css-variables/variable-declaration-30.html',
		'Test declaring a variable that contains a variable reference to itself.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: crimson;
  --a: var(--a);
  color: var(--a,green);
}`,
	),
	green(
		'css-variables/variable-declaration-31.html',
		'Test declaring a variable where the variable name begins with a digit.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --0: green;
  color: var(--\30);
}`,
	),
	green(
		'css-variables/variable-declaration-32.html',
		'Test declaring a variable where the variable name begins with an escaped digit.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --\30: green;
  color: var(--\30);
}`,
	),
	green(
		'css-variables/variable-declaration-33.html',
		'Test declaring a variable where the variable name begins with an escaped letter.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --\61: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-34.html',
		'Test declaring a variable where the variable name begins with a lone surrogate.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --\d800: green;
  color: var(--\fffd);
}`,
	),
	green(
		'css-variables/variable-declaration-35.html',
		'Test declaring a variable where the variable name begins with U+FFFD.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --\fffd: green;
  color: var(--\fffd);
}`,
	),
	green(
		'css-variables/variable-declaration-36.html',
		'Test declaring a variable where the variable name begins with an out-of-range Unicode character escape.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --\ffffff: green;
  color: var(--\fffd);
}`,
	),
	green(
		'css-variables/variable-declaration-37.html',
		'Test declaring a variable consisting of a variable reference where white space surrounds the comma separating the variable name and fallback.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: var(--b , );
  color: var(--a) green;
}`,
	),
	green(
		'css-variables/variable-declaration-38.html',
		'Test declaring two variables in the same declaration block that differ only in case, with lowercase first.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: green;
  --A: crimson;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-39.html',
		'Test declaring two variables in the same declaration block that differ only in case, with uppercase first.',
		`p {
  color: red;
}
p {
  color: orange;
  --A: green;
  --a: crimson;
  color: var(--A);
}`,
	),
	green(
		'css-variables/variable-declaration-40.html',
		'Test declaring a variable with an invalid custom property name due to it beginning with "VAR-".',
		`p {
  color: red;
}
p {
  color: orange;
  --a: green;
  VAR-a: crimson;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-41.html',
		'Test declaring a variable where the second \'-\' in the "--" prefix of the custom property name is escaped.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  -\2d a: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-42.html',
		'Test declaring a variable where the custom property name includes an unescaped Chinese character and an escape that is terminated by a space character.',
		String.raw`p {
  color: red;
}
p {
  color: orange;
  --a-长-name-that-might-be-longer-than-you\27 d-normally-use: green;
  color: var(--a-长-name-that-might-be-longer-than-you\27 d-normally-use);
}`,
	),
	green(
		'css-variables/variable-declaration-43.html',
		'Test declaring a variable whose value is "initial".',
		`p {
  color: red;
}
p {
  color: orange;
  --a: initial;
  color: var(--a,green);
}`,
	),
	green(
		'css-variables/variable-declaration-44.html',
		'Test declaring a variable whose value is "inherit" where there is no variable to inherit from.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: inherit;
  color: var(--a,green);
}`,
	),
	green(
		'css-variables/variable-declaration-45.html',
		'Test declaring a variable whose value is "inherit" where there is a variable to inherit from.',
		`body {
  --a: green;
  color: crimson;
}
p {
  color: red;
}
p {
  color: orange;
  --a: inherit;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-46.html',
		'Test declaring a variable whose value is "initial" where there is a variable to inherit from.',
		`body {
  --a: crimson;
}
p {
  color: red;
}
p {
  color: orange;
  --a: initial;
  color: var(--a,green);
}`,
	),
	green(
		'css-variables/variable-declaration-47.html',
		'Test declaring a variable whose value consists of a reference to a variable whose value is "inherit".',
		`body {
  --b: green;
  color: crimson;
}
p {
  color: red;
}
p {
  color: orange;
  --a: var(--b);
  --b: inherit;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-48.html',
		'Test declaring a number of variables in a cycle.',
		`body {
  color: green;
}
p {
  color: crimson;
  --a: red var(--b);
  --b: var(--c);
  --c: var(--d);
  --d: var(--e);
  --e: var(--a);
  --f: var(--e);
  color: var(--f);
}`,
	),
	green(
		'css-variables/variable-declaration-49.html',
		'Test declaring a variable that is a dependent of a variable involved in a cycle but which itself is not involved in a cycle.',
		`body {
  color: orange;
}
p {
  color: crimson;
  --a: red var(--b) var(--g);
  --b: var(--c);
  --c: var(--d);
  --d: var(--e);
  --e: var(--a);
  --f: var(--e);
  --g: green;
  color: var(--g);
}`,
	),
	green(
		'css-variables/variable-declaration-50.html',
		'Test declaring a number of variables in a chain, where the final element of the chain uses its fallback.',
		`body {
  color: green;
}
p {
  color: crimson;
  --a: var(--b,red);
  --b: var(--c);
  --c: var(--d);
  --d: var(--e);
  --e: var(--a);
  --f: var(--e);
  color: var(--f);
}`,
	),
	green(
		'css-variables/variable-declaration-51.html',
		'Test declaring a variable that consists of a reference to an invalid inherited variable.',
		`body {
  color: orange;
  --c: var(--a);
}
p {
  --a: var(--b);
}
p {
  color: red;
  --b: var(--c,green);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-52.html',
		'Test declaring a variable that consists of a reference to an inherited variable whose value was a variable reference that used its fallback.',
		`body {
  color: orange;
  --c: var(--a,green);
}
p {
  --a: var(--b);
}
p {
  color: red;
  --b: var(--c,crimson);
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-53.html',
		'Test declaring a variable that consists of two variable references without fallback and with no intervening white space.',
		`p {
  color: green;
}
span {
  color: red;
  --a:var(--b)var(--c);
  --b:orange;
  --c:red;
  color: var(--a);
}`,
		body(el('p', {}, [el('span', { id: 't' })])),
	),
	green(
		'css-variables/variable-declaration-54.html',
		'Test declaring a variable that consists of two variable references with the first variable reference using fallback and with no intervening white space.',
		`p {
  color: green;
}
span {
  color: red;
  --a:var(--b,orange)var(--c);
  --c:red;
  color: var(--a);
}`,
		body(el('p', {}, [el('span', { id: 't' })])),
	),
	green(
		'css-variables/variable-declaration-55.html',
		'Test declaring a variable that consists of two variable references with the second variable reference using fallback and with no intervening white space.',
		`p {
  color: green;
}
span {
  color: red;
  --a:var(--b)var(--c,red);
  --b:orange;
  color: var(--a);
}`,
		body(el('p', {}, [el('span', { id: 't' })])),
	),
	green(
		'css-variables/variable-declaration-56.html',
		'Test declaring a variable whose value is "unset" where there is no variable to inherit from.',
		`p {
  color: red;
}
p {
  color: orange;
  --a: unset;
  color: var(--a,green);
}`,
	),
	green(
		'css-variables/variable-declaration-57.html',
		'Test declaring a variable whose value is "unset" where there is a variable to inherit from.',
		`body {
  --a: green;
  color: crimson;
}
p {
  color: red;
}
p {
  color: orange;
  --a: unset;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-58.html',
		'Test declaring a variable whose value consists of a reference to a variable whose value is "unset".',
		`body {
  --b: green;
  color: crimson;
}
p {
  color: red;
}
p {
  color: orange;
  --a: var(--b);
  --b: unset;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-declaration-59.html',
		'Test declaring a variable with a trailing invalid token.',
		`p {
  color: var(--a);
  --a: green;
  --a: red);
}`,
	),
	green(
		'css-variables/variable-declaration-60.html',
		'Test declaring a variable with a value whose name is "initial" but using Turkish dotted/dotless \'i\'s.',
		`div {
  color: orange;
  --a: green;
  color: var(--a);
}
p {
  --b: İnitial;
  --c: ınitial;
  color: var(--b,var(--c,red));
}`,
		body(el('div', {}, [el('p', { id: 't' })])),
	),
	green(
		'css-variables/variable-reference-01.html',
		'Test the use of a variable in a non-custom property where the variable value is inherited.',
		`:root {
  --a: green;
}
p {
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-reference-02.html',
		'Test the use of a variable in a non-custom property where the value is invalid at computed-value time due to referencing a non-existent variable.',
		`:root {
  --a: crimson;
  color: red;
}
body {
  color: green;
}
p {
  color: orange;
  color: var(--a) var(--b);
}`,
	),
	green(
		'css-variables/variable-reference-03.html',
		'Test the use of two variables in a non-custom property where the variable values are inherited and one of the variable values consists only of white space.',
		`:root {
  --a: green;
  --b: ;
  color: red;
}
p {
  color: crimson;
  color: var(--a) var(--b);
}`,
	),
	green(
		'css-variables/variable-reference-04.html',
		'Test the use of two variables in a non-custom property where one variable is inherited and the other references a non-existing variable with fallback that consists only of white space.',
		`:root {
  --a: green;
  color: red;
}
p {
  color: crimson;
  color: var(--a) var(--b, );
}`,
	),
	green(
		'css-variables/variable-reference-05.html',
		'Test the use of a variable in a non-custom property where the values contains no tokens other than the variable reference.',
		`body {
  --a: green;
  color: red;
}
p {
  color: crimson;
  color:var(--a);
}`,
	),
	green(
		'css-variables/variable-reference-06.html',
		'Test declaring a non-custom property with a variable reference whose fallback contains no tokens.',
		`body {
  --a: green;
  color: red;
}
p {
  color: crimson;
  color: var(--a,);
}`,
	),
	green(
		'css-variables/variable-reference-07.html',
		"Test declaring a non-custom property with invalid syntax due to having a variable reference whose fallback contains a top level ';' token.",
		`body {
  --a: crimson;
  color: red;
}
p {
  color: green;
  color: var(--a,;);
}`,
	),
	green(
		'css-variables/variable-reference-08.html',
		"Test declaring a non-custom property with invalid syntax due to having a variable reference whose fallback contains a top level '!' token.",
		`body {
  --a: crimson;
  color: red;
}
p {
  color: green;
  color: var(--a,!);
}`,
	),
	green(
		'css-variables/variable-reference-09.html',
		"Test declaring a non-custom property with a variable reference that has a non-top level ';' token.",
		`body {
  --a: green;
  color: crimson;
}
p {
  color: red;
  color: var(--a,(;));
}`,
	),
	green(
		'css-variables/variable-reference-10.html',
		"Test declaring a non-custom property with a variable reference that has a non-top level '!' token.",
		`body {
  --a: green;
  color: crimson;
}
p {
  color: red;
  color: var(--a,(!));
}`,
	),
	green(
		'css-variables/variable-reference-11.html',
		'Test declaring a non-custom property with a variable reference whose fallback contains nothing but a comment.',
		`body {
  --a: green;
  color: red;
}
p {
  color: crimson;
  color: var(--a,/**/);
}`,
	),
	green(
		'css-variables/variable-reference-13.html',
		'Test that important variable declarations are not overwritten by subsequent non-important variable declarations in the one declaration block.',
		`p {
  color: red;
  --a: green !important;
  --a: crimson;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-reference-14.html',
		'Test that important variable declarations cascade correctly.',
		`#a {
  --a: green !important;
}
p {
  color: red;
  --a: crimson;
  color: var(--a);
}`,
		body(el('p', { id: 'a' })),
		'a',
	),
	green(
		'css-variables/variable-reference-15.html',
		'Test declaring a non-custom property with two variable references with no intervening white space.',
		`body {
  color: green;
}
p {
  color: crimson;
  --a: orange;
  --b: red;
  color: var(--a)var(--b);
}`,
	),
	green(
		'css-variables/variable-reference-16.html',
		'Test declaring a non-custom property that consists of a variable reference with a number of levels of variable reference fallbacks.',
		`body {
  color: red;
}
p {
  color: crimson;
  color: var(--a, var(--b, var(--c, green)));
}`,
	),
	green(
		'css-variables/variable-reference-17.html',
		'Test declaring a non-custom property that consists of a variable reference whose fallback contains a CDO token.',
		`body {
  color: red;
}
p {
  color: crimson;
  --a: green;
  color: var(--a, <!--);
}`,
	),
	green(
		'css-variables/variable-reference-18.html',
		'Test declaring a non-custom property that contains a variable reference and balanced braces and square brackets.',
		`body {
  color: green;
}
p {
  color: red;
  color: { [ var(--a) ] };
}`,
	),
	green(
		'css-variables/variable-reference-19.html',
		"Test declaring a non-custom property that contains a variable reference and a non-top level ';' token.",
		`body {
  color: green;
}
p {
  color: red;
  color: [;] var(--a);
}`,
	),
	green(
		'css-variables/variable-reference-20.html',
		'Test declaring a non-custom property that contains a variable reference whose function token is in uppercase.',
		`p {
  color: red;
  --a: green;
  color: VAR(--a);
}`,
	),
	green(
		'css-variables/variable-reference-21.html',
		'Test declaring a non-custom property that contains a reference to a variable whose name must be escaped.',
		String.raw`p {
  color: red;
  --0: green;
  color: var(--\30);
}`,
	),
	green(
		'css-variables/variable-reference-22.html',
		'Test declaring a non-custom property that contains a reference to a variable whose name is U+FFFD but which was declared and referenced using a lone surrogate.',
		String.raw`p {
  color: red;
  --\d800: green;
  color: var(--\d800);
}`,
	),
	green(
		'css-variables/variable-reference-23.html',
		'Test declaring a non-custom property that contains a reference to a variable whose name is U+FFFD but which was declared using a lone surrogate.',
		String.raw`p {
  color: red;
  --\d800: green;
  color: var(--\fffd);
}`,
	),
	green(
		'css-variables/variable-reference-24.html',
		'Test declaring a non-custom property that contains a reference to a variable whose name is U+FFFD but which was declared using an out-of-range Unicode character escape.',
		String.raw`p {
  color: red;
  --\ffffff: green;
  color: var(--\fffd);
}`,
	),
	green(
		'css-variables/variable-reference-25.html',
		'Test declaring a non-custom property that contains a variable reference with no fallback and which is implicitly closed due to EOF.',
		`p {
  color: red;
  --a: green;
  color: var(--a`,
	),
	green(
		'css-variables/variable-reference-26.html',
		'Test declaring a non-custom property that contains a variable reference with white space before its comma and fallback consisting only of white space and which is implicitly closed due to EOF.',
		`p {
  color: red;
  --a: green;
  color: var(--a , `,
	),
	green(
		'css-variables/variable-reference-27.html',
		'Test declaring a non-custom property that contains a variable reference with fallback consisting only of white space and which is implicitly closed due to EOF.',
		`p {
  color: red;
  --a: green;
  color: var(--a, `,
	),
	green(
		'css-variables/variable-reference-28.html',
		'Test declaring a non-custom property that contains a variable reference whose fallback is a variable reference, both of which are implicitly closed due to EOF.',
		`p {
  color: red;
  --a: green;
  color: var(--a, var(--b`,
	),
	green(
		'css-variables/variable-reference-29.html',
		'Test declaring a non-custom property that contains a variable reference with no fallback, and whose variable name is followed by a comment, and where the comment and the variable reference are implicitly closed due to EOF.',
		`p {
  color: red;
  --a: green;
  color: var(--a /* unclosed comment`,
	),
	green(
		'css-variables/variable-reference-30.html',
		'Test declaring a non-custom property with invalid syntax due to containing two "!important" priorities.',
		`p {
  color: green;
  --a: red;
  color: var(--a) !important !important;
}`,
	),
	green(
		'css-variables/variable-reference-31.html',
		'Test declaring a non-custom property with a variable reference that has a digit after the "--" prefix.',
		`body {
  color: orange;
}
p {
  color: red;
  --0: green;
  color: var(--0);
}`,
	),
	green(
		'css-variables/variable-reference-32.html',
		'Test declaring a non-custom property with invalid syntax due to containing a variable reference with fallback that contains a bad string.',
		`body {
  color: orange;
}
p {
  color: green;
  --a: red;
  color: var(--a, "
`,
	),
	green(
		'css-variables/variable-reference-33.html',
		'Test declaring a non-custom property containing a variable reference with fallback is an implicitly closed string due to EOF.',
		`body {
  color: orange;
}
p {
  color: red;
  --a: green;
  color: var(--a, "`,
	),
	green(
		'css-variables/variable-reference-34.html',
		'Test declaring a non-custom property with invalid syntax due to containing a variable reference with fallback that contains a bad URL.',
		`body {
  color: orange;
}
p {
  color: green;
  --a: red;
  color: var(--a, url("
`,
	),
	green(
		'css-variables/variable-reference-35.html',
		'Test declaring a non-custom property containing a variable reference with fallback is an implicitly closed URL due to EOF.',
		`body {
  color: orange;
}
p {
  color: red;
  --a: green;
  color: var(--a, url("`,
	),
	pCase(
		'css-variables/variable-reference-36.html',
		'Test declaring a non-custom shorthand property containing a variable reference.',
		`p {
  background-color: red;
  --a: url(nothing) green;
  background: var(--a);
  color: white;
}`,
		body(el('p', { id: 't' })),
		'background-color',
		'green',
	),
	pCase(
		'css-variables/variable-reference-37.html',
		"Test declaring a non-custom shorthand property containing a variable reference, with a subsequent property in the declaration block that overrides one of the shorthand's components.",
		`p {
  --a: url(nothing) red;
  background: var(--a);
  background-color: green;
  color: white;
}`,
		body(el('p', { id: 't' })),
		'background-color',
		'green',
	),
	{
		file: 'css-variables/variable-reference-38.html',
		name: 'Test using variables in overlapping shorthands.',
		sheets: [
			{
				origin: 'author',
				css: `p { padding-left: 1em; }
#a { --style: solid; --left: black dotted; border-style: var(--style); border-left: var(--left); border-top: none; border-right: none; border-bottom: none; }
#b { --style: solid; --left: black dotted; border-left: var(--left); border-style: var(--style); border-top: none; border-right: none; border-bottom: none; }`,
			},
		],
		tree: body(el('p', { id: 'a' }), el('p', { id: 'b' })),
		checks: [
			{ target: 'a', property: 'border-left-style', expected: 'dotted' },
			{ target: 'a', property: 'border-left-color', expected: 'black' },
			{ target: 'b', property: 'border-left-style', expected: 'solid' },
			{ target: 'b', property: 'border-left-color', expected: 'black' },
		],
	},
	green(
		'css-variables/variable-reference-39.html',
		'Test declaring a variable that references itself but uses fallback.',
		`p {
  color: red;
  --a: var(--a, red);
  color: var(--a, green);
}`,
	),
	green(
		'css-variables/variable-supports-01.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a variable reference and no white space tokens.',
		`body { color: red; }
@supports (color:var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-02.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a white space token followed by a variable reference.',
		`body { color: red; }
@supports (color: var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-03.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a variable reference surrounded by white space tokens.',
		`body { color: red; }
@supports (color: var(--a) ) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-04.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a variable reference surrounded by white space tokens and with white space surrounding the variable name.',
		`body { color: red; }
@supports (color: var( --a ) ) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-05.html',
		'Test a non-custom property declaration in an @supports rule where the property value contains a variable reference having no fallback tokens.',
		`body { color: red; }
@supports (color: var(--a)) and (color: var(--a,)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-06.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a variable reference with fallback that is only white space.',
		`body { color: red; }
@supports (color: var(--a, )) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-07.html',
		'Test a non-custom property declaration in an @supports rule where the property value contains a variable reference having no fallback tokens, just a comment.',
		`body { color: red; }
@supports (color: var(--a)) and (color: var(--a,/**/)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-08.html',
		'Test a passing non-custom property declaration in an @supports rule where the property value contains a comment and an identifier.',
		`body { color: red; }
@supports (color: var(--a,/**/a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-09.html',
		"Test a failing non-custom property declaration in an @supports rule where the property value contains a syntactically invalid variable reference due to having a '!' token at the top level of its fallback.",
		`body { color: red; }
@supports (color: var(--a)) and (not (color: var(--a,!))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-10.html',
		'Test a failing non-custom property declaration in an @supports rule where the property value contains a syntactically invalid variable reference due to having "!important" at the top level of its fallback.',
		`body { color: red; }
@supports (color: var(--a)) and (not (color: var(--a,!important))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-11.html',
		"Test a passing 'color' property declaration in an @supports rule with a variable reference that comes after a non-color value.",
		`body { color: red; }
@supports (color: 1px var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-12.html',
		"Test a passing 'color' property declaration in an @supports rule with a variable reference that comes before a non-color value.",
		`body { color: red; }
@supports (color: var(--a) 1px) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-13.html',
		"Test a passing 'color' property declaration in an @supports rule with a range of different tokens and a variable reference not at the top level.",
		`body { color: red; }
@supports (color: something 3px url(whereever) calc(var(--a) + 1px)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-14.html',
		'Test a passing non-custom property declaration in an @supports rule with a variable reference and an "!important" priority.',
		`body { color: red; }
@supports (color: var(--a) !important) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-15.html',
		'Test a passing non-custom property declaration in an @supports rule with two adjacent variable references with no intervening white space.',
		`body { color: red; }
@supports (color: var(--a)var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-16.html',
		'Test a passing non-custom property declaration in an @supports rule with a variable reference that has a number of levels of variable reference fallbacks.',
		`body { color: red; }
@supports (color: var(--a, var(--b, var(--c, black)))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-17.html',
		'Test a failing non-custom property declaration in an @supports rule with two "!important" priorities.',
		`body { color: red; }
@supports (color: var(--a)) and (not (color: var(--a) !important !important)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-18.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference and a CDO token.',
		`body { color: red; }
@supports (color: var(--a) <!--) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-19.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference and a CDC token.',
		`body { color: red; }
@supports (color: --> var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-20.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference and balanced braces and square brackets.',
		`body { color: red; }
@supports (color: { [ var(--a) ] }) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-21.html',
		"Test a failing non-custom property declaration in an @supports rule where the property value contains a syntactically invalid variable reference due to having a ';' token at the top level of its fallback.",
		`body { color: red; }
@supports (color: var(--a)) and (not (color: var(--a,;))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-22.html',
		"Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference and a non-top level ';' token.",
		`body { color: red; }
@supports (color: [;] var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-23.html',
		"Test a failing non-custom property declaration in an @supports rule whose value contains a variable reference with a top level ';' token.",
		`body { color: red; }
@supports (color: var(--a)) and (not (color: var(--a);)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-24.html',
		"Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with a non-top level ';' token in its fallback.",
		`body { color: red; }
@supports (color: var(--a,(;))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-25.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference whose function token is in uppercase.',
		`body { color: red; }
@supports (color: VAR(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-26.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with a digit after the "--" variable name prefix.',
		`body { color: red; }
@supports (color: var(--0)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-27.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with a variable name beginning with an escaped digit.',
		String.raw`body { color: red; }
@supports (color: var(--\30)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-28.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with a U+FFFD variable name specified by an escaped lone surrogate.',
		String.raw`body { color: red; }
@supports (color: var(--\d800)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-29.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with a U+FFFD variable name specified by an out-of-range Unicode character escape.',
		String.raw`body { color: red; }
@supports (color: var(--\ffffff)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-30.html',
		'A non-custom property declaration in an @supports rule whose value is a var() reference with a dimension token as the name argument is supported.',
		`body { color: red; }
/* var()'s name argument is a <declaration-value>, so var(1px) is valid at parse time; the name
   fails to parse as a <custom-property-name> only at computed-value time, so the declaration is
   supported. https://drafts.csswg.org/css-variables-2/#funcdef-var */
@supports (color: var(--a)) and (color: var(1px)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-31.html',
		'Test a passing non-custom property declaration in an @supports rule whose value contains a variable reference with white space surrounding the fallback comma.',
		`body { color: red; }
@supports (color: var(--a , )) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-32.html',
		'Test a passing non-custom shorthand property declaration in an @supports rule whose value contains a variable reference.',
		`body { color: red; }
@supports (background: var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-33.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference.',
		`body { color: red; }
@supports (--a:var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-34.html',
		'Test a passing custom property declaration in an @supports rule whose value contains white space and a variable reference.',
		`body { color: red; }
@supports (--a: var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-35.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference surrounded by white space.',
		`body { color: red; }
@supports (--a: var(--b) ) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-36.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference surrounded by white space with the variable name also surrounded by white space.',
		`body { color: red; }
@supports (--a: var( --b ) ) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-37.html',
		'Test a custom property declaration in an @supports rule whose value contains a variable reference with no fallback tokens.',
		`body { color: red; }
@supports (--a: a) and (--a: var(--b,)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-38.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference with fallback consisting only of white space.',
		`body { color: red; }
@supports (--a: var(--b, )) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-39.html',
		'Test a property declaration in an @supports rule whose value contains a variable reference with no fallback tokens, just a comment.',
		`body { color: red; }
@supports (--a: a) and (--a: var(--b,/**/)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-40.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference with fallback consisting of a comment and an identifier.',
		`body { color: red; }
@supports (--a: var(--b,/**/a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-41.html',
		"Test a failing custom property declaration in an @supports rule whose value contains a variable reference with fallback containing a top level '!' token.",
		`body { color: red; }
@supports (--a: a) and (not (--a: var(--b,!))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-42.html',
		'Test a failing custom property declaration in an @supports rule whose value contains a variable reference with fallback containing a top level "!important".',
		`body { color: red; }
@supports (--a: a) and (not (--a: var(--b,!important))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-43.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a dimension followed by a variable reference.',
		`body { color: red; }
@supports (--a: 1px var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-44.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference followed bya dimension.',
		`body { color: red; }
@supports (--a: var(--b) 1px) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-45.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a selection of tokens and a non-top level variable reference.',
		`body { color: red; }
@supports (--a: something 3px url(whereever) calc(var(--b) + 1px)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-46.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference and an "!important" priority.',
		`body { color: red; }
@supports (--a: var(--b) !important) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-47.html',
		'Test a passing custom property declaration in an @supports rule whose value contains two adjacent variable references with no intervening white space.',
		`body { color: red; }
@supports (--a: var(--b)var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-48.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference with a number of levels of variable reference fallbacks.',
		`body { color: red; }
@supports (--a: var(--b, var(--c, var(--d, black)))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-49.html',
		'Test a failing custom property declaration in an @supports rule whose value contains two "!important" priorities.',
		`body { color: red; }
@supports (--a: a) and (not (--a: var(--b) !important !important)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-50.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference and a CDO token.',
		`body { color: red; }
@supports (--a: var(--b) <!--) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-51.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference and a CDC token.',
		`body { color: red; }
@supports (--a: --> var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-52.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference and balanced braces and square brackets.',
		`body { color: red; }
@supports (--a: { [ var(--b) ] }) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-53.html',
		"Test a failing custom property declaration in an @supports rule whose value contains a variable reference with a top level ';' token in its fallback.",
		`body { color: red; }
@supports (--a: a) and (not (--a: var(--b,;))) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-54.html',
		"Test a passing custom property declaration in an @supports rule whose value contains a variable reference and a non-top level ';' token.",
		`body { color: red; }
@supports (--a: [;] var(--b)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-55.html',
		"Test a failing custom property declaration in an @supports rule whose value contains a variable reference and a top level ';' token in its fallback.",
		`body { color: red; }
@supports (--a: a) and (not (--a: var(--b);)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-56.html',
		'Test a passing custom property declaration in an @supports rule whose value contains only a white space token.',
		`body { color: red; }
@supports (--a: ) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-57.html',
		'Test a failing custom property declaration in an @supports rule whose value contains no tokens.',
		`body { color: red; }
@supports (--a: a) and (--a:) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-58.html',
		'Test a property declaration in an @supports rule with property name "--".',
		`body { color: green; }
@supports (--: a) {
  p { color: red; }
}`,
	),
	green(
		'css-variables/variable-supports-59.html',
		'Test a passing custom property declaration in an @supports rule whose value contains a variable reference to itself.',
		`body { color: red; }
@supports (--a:var(--a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-60.html',
		'Test a passing custom property declaration in an @supports rule for a variable whose name is a digit.',
		`body { color: red; }
@supports (--0: a) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-61.html',
		'Test a passing custom property declaration in an @supports rule for a variable whose name is a digit which is specified with an escape.',
		String.raw`body { color: red; }
@supports (--\61: a) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-62.html',
		'Test a passing custom property declaration in an @supports rule for a variable whose name is U+FFFD which is specified with an escaped lone surrogate.',
		String.raw`body { color: red; }
@supports (--\d800: a) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-63.html',
		'Test a passing custom property declaration in an @supports rule for a variable whose name is U+FFFD which is specified with an out-of-range Unicode character escape.',
		String.raw`body { color: red; }
@supports (--\ffffff: a) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-64.html',
		'A custom property declaration in an @supports rule whose value is a var() reference with a dimension token as the name argument is supported.',
		`body { color: red; }
/* var()'s name argument is a <declaration-value>, so var(1px) is valid at parse time; the name
   fails to parse as a <custom-property-name> only at computed-value time, so the declaration is
   supported. https://drafts.csswg.org/css-variables-2/#funcdef-var */
@supports (--a: a) and (--a: var(1px)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-65.html',
		'Test a passing custom property declaration in an @supports rule whose value is a variable reference with white space surrounding the fallback comma.',
		`body { color: red; }
@supports (--a: var(--b , )) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-66.html',
		'Test a failing custom property declaration in an @supports rule where the property name begins with "VAR-".',
		`body { color: red; }
@supports (--a: a) and (not (VAR-a: a)) {
  p { color: green; }
}`,
	),
	green(
		'css-variables/variable-supports-67.html',
		'Test a declaration for a custom property has an invalid value does not cause the @supports rule to fail to parse.',
		`body { color: red; }
@supports (--a: !) or (--a: a) {
  p { color: green; }
}`,
	),

	// variable-cycles.html: the declarations are the style attribute of a <div>. WPT asserts that the valid ones are
	// not the empty string; each is `valid` by substitution (a cycle member's reference takes its fallback `valid`).
	...(
		[
			['Self-cycle', ['--a:var(--a)'], ['--a'], []],
			['Simple a/b cycle', ['--a:var(--b)', '--b:var(--a)'], ['--a', '--b'], []],
			[
				'Three-var cycle',
				['--a:var(--b, cycle)', '--b:var(--c, cycle)', '--c:var(--a, cycle)'],
				['--a', '--b', '--c'],
				[],
			],
			[
				'Cycle that starts in the middle of a chain',
				[
					'--x:var(--y, valid)',
					'--y:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle)',
					'--c:var(--a, cycle)',
				],
				['--a', '--b', '--c'],
				['--x', '--y'],
			],
			[
				'Cycle with extra edge',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle)',
					'--c:var(--a, cycle) var(--y)',
					'--y:valid',
				],
				['--a', '--b', '--c'],
				['--x', '--y'],
			],
			[
				'Cycle with extra edge (2)',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle) var(--y)',
					'--c:var(--a, cycle)',
					'--y:valid',
				],
				['--a', '--b', '--c'],
				['--x', '--y'],
			],
			[
				'Cycle with extra edge (3)',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle)',
					'--c:var(--a, cycle) var(--y)',
					'--y:var(--z)',
					'--z:valid',
				],
				['--a', '--b', '--c'],
				['--x', '--y', '--z'],
			],
			[
				'Cycle with secondary cycle',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle) var(--a, cycle)',
					'--c:var(--d, cycle)',
					'--d:var(--b, cycle)',
				],
				['--a', '--b', '--c', '--d'],
				['--x'],
			],
			[
				'Cycle with overlapping secondary cycle',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle)',
					'--b:var(--c, cycle)',
					'--c:var(--d, cycle) var(--a, cycle)',
					'--d:var(--b, cycle) var(--y)',
					'--y:valid',
				],
				['--a', '--b', '--c', '--d'],
				['--x', '--y'],
			],
			[
				'Cycle with deeper secondary cycle',
				[
					'--x:var(--a, valid)',
					'--a:var(--b, cycle) var(--y, valid) var(--c, cycle)',
					'--b:var(--a, cycle) ',
					'--c:var(--d, cycle)',
					'--d:var(--a, cycle)',
					'--y:valid',
				],
				['--a', '--b', '--c', '--d'],
				['--x', '--y'],
			],
			[
				'Cycle in unused fallback',
				[
					'--x:var(--a, valid)',
					'--a:var(--y, var(--b, cycle))',
					'--b:var(--y, var(--c, cycle))',
					'--c:var(--y, var(--a, cycle))',
					'--y:valid',
				],
				[],
				['--a', '--b', '--c', '--x', '--y'],
			],
		] as const
	).map(([name, declarations, invalid, valid]) =>
		c(
			'css-variables/variable-cycles.html',
			name,
			[],
			body(el('div', { id: 't', style: [...declarations, '--sanity:valid'].join(';') })),
			...invalid.map((p) => ck('t', p, '')),
			...valid.map((p) => ck('t', p, 'valid')),
			ck('t', '--sanity', 'valid'),
		),
	),

	// variable-definition-cascading.html
	...(
		[
			['t0', ['x']],
			['t1a', ['x', 'a']],
			['t1b', ['x', 'a', 'b']],
			['t1c', ['x', 'a', 'b', 'c']],
			['t1d', ['x', 'a', 'b', '', 'd']],
			['t2a', ['a']],
			['t2b', ['b', 'c']],
			['t2c', ['d', 'e']],
			['t2d', ['x', 'c', 'f']],
		] as const
	).map(([id, values]) =>
		c(
			'css-variables/variable-definition-cascading.html',
			`testing cascaded CSS Variables on div '${id}'`,
			`* {
  --var0:x;
}`,
			body(
				el('div', { id: 't0' }),
				el('div', { id: 't1a', style: '--var1:a' }, [
					el('div', { id: 't1b', style: '--var2:b' }, [
						el('div', { id: 't1c', style: '--var3:c' }),
						el('div', { id: 't1d', style: '--var4:d' }),
					]),
				]),
				el('div', { id: 't2a', style: '--var0:a' }, [
					el('div', { id: 't2b', style: '--var0:b;--var1:c' }, [
						el('div', { id: 't2c', style: '--var0:d;--var1:e' }),
						el('div', { id: 't2d', style: '--var2:f' }),
					]),
				]),
			),
			...[0, 1, 2, 3, 4].map((i) => ck(id, `--var${i}`, values[i] ?? '')),
		),
	),

	// variable-definition-keywords.html (the computed style half; the specified style half reads CSSOM)
	...(
		[
			['inheritTest', 'inherit', '20px'],
			['initialTest', 'initial', ''],
			['unsetTest', 'unset', '20px'],
			['revertTest', 'revert', '20px'],
		] as const
	).map(([id, keyword, expected]) =>
		c(
			'css-variables/variable-definition-keywords.html',
			`computed style ${keyword}`,
			`div > div
{
  --var: 10px;
}`,
			body(
				...['inherit', 'initial', 'unset', 'revert'].map((k) =>
					el('div', { id: `${k}Parent`, style: '--var: 20px;' }, [
						el('div', { id: `${k}Test`, style: `--var: ${k};` }),
					]),
				),
			),
			ck(id, '--var', expected),
		),
	),

	// variable-invalid-recovery.html: transform is not in the property table, so only color is checked.
	green(
		'css-variables/variable-invalid-recovery.html',
		'Error recovery after an invalid reference in an unparsed declaration.',
		`p {
  color: red;
  transform: scale(var(--#invalid));
}
p {
  color: green;
}`,
	),

	// wide-keyword-fallback-001.html: the reference's #inner has a 10px solid border in the initial color.
	c(
		'css-variables/wide-keyword-fallback-001.html',
		'Wide keyword can be used as a fallback variable value',
		`/* Should see a 10px border of the initial color */
#outer {
  color: transparent;
  border: 10px solid;
}
#inner {
  color: var(--unknown, initial);
  border-width: 10px;
  border-style: var(--unknown, inherit);
}`,
		body(el('div', { id: 'outer' }, [el('div', { id: 'inner' })])),
		ck('inner', 'color', 'canvastext'),
		ck('inner', 'border-top-width', '10px'),
		ck('inner', 'border-top-style', 'solid'),
	),
	c(
		'css-variables/wide-keyword-fallback-002.html',
		'Wide keyword can be used as a fallback variable value for custom properties themselves',
		`.outer1 {
  --color: green;
}
.outer2 {
  --color: var(--foo, unset);
}
.inner {
  color: var(--color);
}`,
		body(
			el('div', { class: 'outer1' }, [
				el('div', { class: 'outer2' }, [el('div', { id: 't', class: 'inner' })]),
			]),
		),
		ck('t', 'color', 'green'),
	),

	// variable-css-wide-keywords.html: the unregistered custom property cases only (the rest use @property). The test
	// asserts lightgreen's `background-color` on each element. "`revert` as a `var()` fallback" uses `unset` in the
	// test's own markup, and is transcribed as written.
	...(
		[
			[
				'`initial` as a value for an unregistered custom property',
				'background: var(--should-not-inherit, lightgreen); --should-not-inherit: initial;',
			],
			[
				'`inherit` as a value for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: inherit;',
			],
			[
				'`unset` as a value for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: unset;',
			],
			[
				'`revert` as a value for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: revert;',
			],
			[
				'`initial` as a `var()` fallback for an unregistered custom property',
				'background: var(--should-not-inherit, lightgreen); --should-not-inherit: var(--is-initial, initial);',
			],
			[
				'`inherit` as a `var()` fallback for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: var(--is-initial, inherit);',
			],
			[
				'`unset` as a `var()` fallback for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: var(--is-initial, unset);',
			],
			[
				'`revert` as a `var()` fallback for an unregistered custom property',
				'background: var(--should-inherit, tomato); --should-inherit: var(--is-initial, unset);',
			],
		] as const
	).map(([name, style]) =>
		c(
			'css-variables/variable-css-wide-keywords.html',
			name,
			`body {
  --is-initial: initial;
  --should-not-inherit: tomato;
  --should-inherit: lightgreen;
}`,
			body(el('div', { id: 't', class: 'test', style: style })),
			ck('t', 'background-color', 'rgb(144, 238, 144)'),
		),
	),
	...(
		[
			[
				'`revert-layer` as a value for an unregistered custom property',
				'regular-revert-layer',
				'--should-not-inherit: revert-layer;',
			],
			[
				'`revert-layer` as a `var()` fallback for an unregistered custom property',
				'regular-fallback-revert-layer',
				'--should-not-inherit: var(--is-initial, revert-layer);',
			],
		] as const
	).map(([name, id, declaration]) =>
		c(
			'css-variables/variable-css-wide-keywords.html',
			name,
			`body {
  --is-initial: initial;
  --should-not-inherit: tomato;
  --should-inherit: lightgreen;
}
#${id} {
  @layer {
    --should-not-inherit: lightgreen;
  }
  @layer {
    ${declaration}
  }
}`,
			body(el('div', { id, class: 'test', style: 'background: var(--should-not-inherit);' })),
			ck(id, 'background-color', 'rgb(144, 238, 144)'),
		),
	),

	// variable-css-wide-keywords-after-substitution.html: WPT asserts that `var(--empty) <keyword>` computes to the same
	// --x as `<keyword>`. --x has no value to inherit or revert to, so that is the empty string, except for revert-layer,
	// which rolls back to layer a. Each expectation is derived that way.
	...['initial', 'inherit', 'unset', 'revert', 'revert-layer'].map((keyword) =>
		c(
			'css-variables/variable-css-wide-keywords-after-substitution.html',
			`CSS-wide keyword \`${keyword}\` after var() substitution`,
			AFTER_SUBSTITUTION_CSS,
			AFTER_SUBSTITUTION_TREE,
			ck(`direct-${keyword}`, '--x', keyword === 'revert-layer' ? 'layer-a-value' : ''),
			ck(`substituted-${keyword}`, '--x', keyword === 'revert-layer' ? 'layer-a-value' : ''),
		),
	),
	c(
		'css-variables/variable-css-wide-keywords-after-substitution.html',
		'revert-layer after var() substitution takes effect on the cascade',
		AFTER_SUBSTITUTION_CSS,
		AFTER_SUBSTITUTION_TREE,
		ck('use-as-sibling', 'background-color', GREEN),
	),

	// css-vars-custom-property-case-sensitive-001.html: the first two squares are green, the others fall back to green.
	c(
		'css-variables/css-vars-custom-property-case-sensitive-001.html',
		'custom property names are case-sensitive',
		`:root {
  --lowercasegreen: green;
  --MixedCaseGreen: green;
  --lowercasered: red;
  --MixedCaseRed: red;
}
div {
  width: 100px;
  height: 25px;
}`,
		body(
			el('div', { id: 'a', style: 'background-color: var(--lowercasegreen, red);' }),
			el('div', { id: 'b', style: 'background-color: var(--MixedCaseGreen, red);' }),
			el('div', { id: 'c', style: 'background-color: var(--LowerCaseRed, green);' }),
			el('div', { id: 'd', style: 'background-color: var(--mixedcasered, green);' }),
		),
		ck('a', 'background-color', 'green'),
		ck('b', 'background-color', 'green'),
		ck('c', 'background-color', 'green'),
		ck('d', 'background-color', 'green'),
	),

	// custom-properties-inherit.html (font-size is read through the custom property only)
	c(
		'css-variables/custom-properties-inherit.html',
		'Inheritance of custom properties',
		`:root {
  --font-size: 10px;
}
div {
  font-size: var(--font-size);
}
.two {
  --font-size: 20px;
}
.three {
  --font-size: 30px;
}
#five {
  --font-size: 50px;
}
.six {
  --font-size: 60px;
}`,
		body(
			el('div', { id: 'one', class: 'one' }, [
				el('p'),
				el('div', { id: 'two', class: 'two' }, [
					el('p'),
					el('div', { id: 'three', class: 'three' }, [el('p')]),
					el('div', { id: 'four', class: 'four' }, [el('p')]),
				]),
			]),
			el('div', { id: 'five', class: 'five' }, [
				el('p'),
				el('div', { id: 'six', class: 'six' }, [el('p')]),
			]),
		),
		ck('one', '--font-size', '10px'),
		ck('two', '--font-size', '20px'),
		ck('three', '--font-size', '30px'),
		ck('four', '--font-size', '20px'),
		ck('five', '--font-size', '50px'),
		ck('six', '--font-size', '60px'),
	),

	// variables-substitute-guaranteed-invalid.html
	...(
		[
			['Custom properties in a cycle become guaranteed-invalid', ['--var1', '--var2']],
			['A custom property referencing a cycle becomes guaranteed-invalid', ['--var3']],
			[
				'A custom property referencing a non-existent variable becomes guaranteed-invalid',
				['--var4'],
			],
		] as const
	).map(([name, props]) =>
		c(
			'css-variables/variables-substitute-guaranteed-invalid.html',
			name,
			`#target1 {
  /* Cycle */
  --var1: var(--var2);
  --var2: var(--var1);
  /* Reference to cycle */
  --var3: var(--var1);
  /* Reference to non-existent property */
  --var4: var(--noexist);
}
#target1parent {
  --var3: inherited;
  --var4: inherited;
}`,
			body(el('div', { id: 'target1parent' }, [el('div', { id: 'target1' })])),
			...props.map((p) => ck('target1', p, '')),
		),
	),

	// variable-recalc-with-initial.html (the script only forces a style recalculation)
	green(
		'css-variables/variable-recalc-with-initial.html',
		'Style recalculation picks up “initial” variable declaration',
		`.a {
  --color: red;
}
.b {
  --color: initial;
}
.c {
  color: var(--color, green);
}`,
		body(
			el('div', { class: 'a' }, [el('div', { class: 'b' }, [el('div', { id: 't', class: 'c' })])]),
		),
	),

	// css-vars-custom-property-inheritance.html
	c(
		'css-variables/css-vars-custom-property-inheritance.html',
		'custom properties use normal inheritance and cascade rules',
		`/* test cascade importance */
:root { --color-1: green !important; }
:root { --color-1: red; }
div.color1 { background-color: var(--color-1); }
/* test cascade order */
:root { --color-2: green; }
div.color2 { background-color: red; }
div.color2 { background-color: var(--color-2); }
div { width: 100px; height: 50px; }`,
		body(el('div', { id: 'one', class: 'color1' }), el('div', { id: 'two', class: 'color2' })),
		ck('one', 'background-color', 'green'),
		ck('two', 'background-color', 'green'),
	),

	// revert-layer-in-fallback.html: the shorthand `margin` check is left out (it reads the shorthand's serialization).
	...(
		[
			['var(--unknown, revert-layer) in custom property', '--x', 'PASS'],
			['var(--unknown, revert-layer) in shorthand observed via longhand', 'margin-left', '1px'],
			['var(--unknown, revert-layer) in longhand', 'padding-left', '1px'],
		] as const
	).map(([name, property, expected]) =>
		c(
			'css-variables/revert-layer-in-fallback.html',
			name,
			`@layer {
  #child {
    --x:PASS;
    margin: 1px;
    padding-left: 1px;
  }
}
@layer {
  #parent {
    --x:FAIL;
    margin: -1px;
    padding-left: -1px;
  }
  #child {
    --x: var(--unknown, revert-layer);
    margin: var(--unknown, revert-layer);
    padding-left: var(--unknown, revert-layer);
  }
}`,
			body(el('div', { id: 'parent' }, [el('div', { id: 'child' })])),
			ck('child', property, expected),
		),
	),
	// revert-in-fallback.html: the test reads <body>'s user-agent display and margin at run time. The user-agent sheet is
	// the HTML rendering section's `body { margin: 8px }` and `display: block`. The class is added by script before the
	// assertions. The shorthand `margin` check is left out.
	...(
		[
			['var(--unknown, revert) in custom property', '--x', ''],
			['var(--unknown, revert) in shorthand observed via longhand', 'margin-left', '8px'],
			['var(--unknown, revert) in longhand', 'display', 'block'],
		] as const
	).map(([name, property, expected]) =>
		c(
			'css-variables/revert-in-fallback.html',
			name,
			[
				userAgent('body { display: block; margin: 8px }'),
				author(`body.revert {
  --x:FAIL;
  margin: -1px;
  display: grid;
  --x: var(--unknown, revert);
  margin: var(--unknown, revert);
  display: var(--unknown, revert);
}`),
			],
			el('body', { id: 'b', class: 'revert' }),
			ck('b', property, expected),
		),
	),

	// variable-created-element.html: the element is created by script; this is the style it ends up with.
	c(
		'css-variables/variable-created-element.html',
		"Variable reference appearing in a created element's inline style",
		[],
		body(el('div', { id: 'target', style: '--c: rgb(0, 136, 0); color: var(--c)' })),
		ck('target', '--c', 'rgb(0, 136, 0)'),
		ck('target', 'color', 'rgb(0, 136, 0)'),
	),

	// vars-background-shorthand-001.html: four green squares. d2 and d3 draw a green gradient.
	c(
		'css-variables/vars-background-shorthand-001.html',
		'variables in background shorthand',
		`div {
  width: 50px;
  height: 50px;
  padding: 50px;
  margin: 10px;
  display: inline-block;
  background: red;
}
div#d1 {
  --foo: green;
  background: var(--foo);
}
div#d2 {
  --foo: green, green;
  background: linear-gradient(var(--foo));
}
div#d3 {
  --foo: linear-gradient(green, green);
  background: var(--foo);
}
div#d4 {
  --foo: center / 0 0;
  background: green linear-gradient(red, red) var(--foo, );
}`,
		body(
			el('div', { id: 'd1' }),
			el('div', { id: 'd2' }),
			el('div', { id: 'd3' }),
			el('div', { id: 'd4' }),
		),
		ck('d1', 'background-color', 'green'),
		ck('d2', 'background-image', 'linear-gradient(green, green)'),
		ck('d3', 'background-image', 'linear-gradient(green, green)'),
		ck('d4', 'background-color', 'green'),
	),

	// variable-reference-name-substitution.html: the var() name argument is itself a substitution. The `computed()`
	// helper sets the style attribute on #target and reads `width`. The attr(), if() and random-item() cases and the
	// @property ones are in the header's skipped list.
	...(
		[
			[
				'var() name comes from another var()',
				'--myvar: --other; width: var(var(--myvar));',
				'10px',
			],
			[
				'var() name comes from a chain of var()s',
				'--myvar: --other; --indirect: --myvar; width: var(var(var(--indirect)));',
				'10px',
			],
			[
				'invalid substituted name falls back',
				'--myvar: not-a-custom-prop; width: var(var(--myvar), 20px);',
				'20px',
			],
			['unset name-providing var() falls back', 'width: var(var(--unset), 30px);', '30px'],
			[
				'whitespace around substituted name',
				'--myvar: --other; width: var( var(--myvar) );',
				'10px',
			],
			[
				'invalid substituted name without fallback is invalid at computed-value time',
				'--myvar: other; width: var(var(--myvar));',
				'auto',
			],
			[
				'name argument substituting to nothing falls back',
				'--empty: ; width: var(var(--empty), 40px);',
				'40px',
			],
			[
				'multi-token substituted name falls back',
				'--two: --other --other; width: var(var(--two), 50px);',
				'50px',
			],
			[
				'dimension-token substituted name falls back',
				'--dimension: 10px; width: var(var(--dimension), 60px);',
				'60px',
			],
			[
				'string substituted name falls back',
				'--string: "--other"; width: var(var(--string), 70px);',
				'70px',
			],
			[
				'-- as substituted name falls back',
				'--dashes: --; width: var(var(--dashes), 80px);',
				'80px',
			],
			['{}-wrapped literal name argument', 'width: var({--other});', '10px'],
			[
				'{}-wrapped substituted name argument',
				'--myvar: --other; width: var({var(--myvar)});',
				'10px',
			],
			['{}-wrapped name argument with whitespace', 'width: var( { --other } );', '10px'],
			['{}-wrapped name argument with fallback', 'width: var({--unset}, 90px);', '90px'],
			[
				'direct cycle through the name argument',
				'--self: var(var(--self)); width: var(--self, 110px);',
				'110px',
			],
			[
				'indirect cycle through the name argument',
				'--name: --cyclic; --cyclic: var(var(--name)); width: var(--cyclic, 120px);',
				'120px',
			],
			[
				'fallback of an unparsed name is not syntax checked',
				'--name: not-a-name; width: var(var(--name), 140px);',
				'140px',
			],
		] as const
	).map(([name, style, expected]) =>
		c(
			'css-variables/variable-reference-name-substitution.html',
			name,
			'#target { --other: 10px; }',
			body(el('div', { id: 'target', style })),
			ck('target', 'width', expected),
		),
	),

	// variable-external-declaration-01.html, -reference-01.html, -supports-01.html: the <link> sheets are support/*.css,
	// here plain sheets. (The font-face one is skipped.)
	green(
		'css-variables/variable-external-declaration-01.html',
		'Test declaring a variable in an external CSS file.',
		`p {
  color: red;
  --a: green;
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-external-reference-01.html',
		'Test the use of a variable in a non-custom property where the variable value is inherited within an external CSS.',
		`:root {
  --a: green;
}
p {
  color: var(--a);
}`,
	),
	green(
		'css-variables/variable-external-supports-01.html',
		'Test a passing non-custom property declaration in an @supports rule where the value contains a variable reference within an external stylesheet file.',
		`body { color: red; }
@supports (color:var(--a)) {
  p { color: green; }
}`,
	),
	// variable-created-document.html: the <style> is built in a created document and spliced into this one.
	c(
		'css-variables/variable-created-document.html',
		'Variable definition and reference appearing in a created document, spliced into the creating document',
		'#target { --c: rgb(0, 136, 0); color: var(--c) }',
		body(el('div', { id: 'target' })),
		ck('target', '--c', 'rgb(0, 136, 0)'),
		ck('target', 'color', 'rgb(0, 136, 0)'),
	),

	// css-variables/variable-substitution-*.html
	substitution(
		'Simple substitution test',
		'--gap: 20px;border-spacing: var(--gap);',
		'border-spacing',
		'20px',
	),
	substitution(
		"You can't build up a single token where part of it is provided by a variable",
		'--gap: 20;border-spacing: var(--gap)px;',
		'border-spacing',
		'0px',
	),
	substitution(
		"You can't build up a single token where part of it is provided by a variable (percentages)",
		'--v: 20;text-indent: var(--v)%;',
		'text-indent',
		'0px',
	),
	substitution(
		'Multiple variable references in a single property',
		'--gap1: 19px;--gap2: 47px;border-spacing: var(--gap1) var(--gap2);',
		'border-spacing',
		'19px 47px',
	),
	substitution(
		'Multiple variable references in a single property (no spaces)',
		'--gap1:23px;--gap2:59px;border-spacing:var(--gap1)var(--gap2);',
		'border-spacing',
		'23px 59px',
	),
	substitution('Fallback value', 'border-spacing:var(--gap,11px);', 'border-spacing', '11px'),
	substitution(
		'Fallback value which is also a variable reference',
		'--gap2: 27px; border-spacing:var(--gap,var(--gap2));',
		'border-spacing',
		'27px',
	),
	substitution(
		'Multiple var references in fallback value',
		'--gap2: 66px; --gap3: 92px; border-spacing:var(--gap,var(--gap2)var(--gap3));',
		'border-spacing',
		'66px 92px',
	),
	substitution(
		'Multiple nested fallbacks',
		'--gap4: 98px 18px; border-spacing:var(--gap1,var(--gap2,var(--gap3,var(--gap4,var(--gap5)))));',
		'border-spacing',
		'98px 18px',
	),
	substitution(
		'Bad variable reference that should inherit by default',
		'color: var(--colorVar) pink;',
		'color',
		'rgb(255, 165, 0)',
	),
	substitution(
		'Test that var reference doesn’t overwrite !important',
		'--varWidth: 28px; width: var(--varWidth);',
		'width',
		'50px',
	),
	substitution(
		'Test that !important on a property that has a variable reference can overwrite !important',
		'--varWidth: 28px; width: var(--varWidth) !important;',
		'width',
		'28px',
	),
	substitution(
		"Test that !important inside of var reference can't overwrite !important on property",
		'--varWidth: 28px !important; width: var(--varWidth);',
		'width',
		'50px',
	),
	// variable-substitution-shorthands.html (target9 is left out, see the header)
	...shorthands(
		`#target7parent > #target7 {
    margin: var(--invalid); /* invalid at compute time */
}

#target7 {
    margin: 77px;
}`,
		[
			['target1', '--prop: 8px; margin: var(--prop); margin-top: 10px'],
			['target2', '--prop: 8px; margin: var(--prop) !important; margin-top: 10px'],
			['target3', '--prop: 8px; margin-top: 10px !important; margin: var(--prop);'],
			['target4', '--prop: 3px 5px 7px 11px; margin: var(--prop);'],
			[
				'target5',
				'--border1: 5px solid rgb(0, 0, 0); --border2: 3px dotted red; border-left: var(--border2); border: var(--border1);',
			],
			[
				'target6',
				'--border1: 5px solid rgb(0, 0, 0); --border2: 3px dotted red; border: var(--border1); border-left: var(--border2);',
			],
			['target8', 'transition: opacity var(--duration); --duration: 2s'],
		],
		[
			[
				'target1',
				[
					['margin-left', '8px'],
					['margin-top', '10px'],
					['margin-right', '8px'],
					['margin-bottom', '8px'],
				],
			],
			[
				'target2',
				[
					['margin-left', '8px'],
					['margin-top', '8px'],
					['margin-right', '8px'],
					['margin-bottom', '8px'],
				],
			],
			[
				'target3',
				[
					['margin-left', '8px'],
					['margin-top', '10px'],
					['margin-right', '8px'],
					['margin-bottom', '8px'],
				],
			],
			[
				'target4',
				[
					['margin-left', '11px'],
					['margin-top', '3px'],
					['margin-right', '5px'],
					['margin-bottom', '7px'],
				],
			],
			[
				'target5',
				[
					['border-top-width', '5px'],
					['border-top-style', 'solid'],
					['border-top-color', 'rgb(0, 0, 0)'],
					['border-right-width', '5px'],
					['border-right-style', 'solid'],
					['border-right-color', 'rgb(0, 0, 0)'],
					['border-bottom-width', '5px'],
					['border-bottom-style', 'solid'],
					['border-bottom-color', 'rgb(0, 0, 0)'],
					['border-left-width', '5px'],
					['border-left-style', 'solid'],
					['border-left-color', 'rgb(0, 0, 0)'],
				],
			],
			[
				'target6',
				[
					['border-top-width', '5px'],
					['border-top-style', 'solid'],
					['border-top-color', 'rgb(0, 0, 0)'],
					['border-right-width', '5px'],
					['border-right-style', 'solid'],
					['border-right-color', 'rgb(0, 0, 0)'],
					['border-bottom-width', '5px'],
					['border-bottom-style', 'solid'],
					['border-bottom-color', 'rgb(0, 0, 0)'],
					['border-left-width', '3px'],
					['border-left-style', 'dotted'],
					['border-left-color', 'rgb(255, 0, 0)'],
				],
			],
			[
				'target7',
				[
					['margin-left', '0px'],
					['margin-top', '0px'],
					['margin-right', '0px'],
					['margin-bottom', '0px'],
				],
			],
			['target8', [['transition-duration', '2s']]],
		],
	),
	...declarationTargets(
		`#target1 {
    margin: var(--var2);
    --var2: var(--var1) 10px;
    --var1: var(--var0) 13px 17px;
    --var0: 23px;
}

#target2parent {
    --var2: var(--var1, fallback);
    --var1: var(--var2, fallback);
}
#target2 {
    --var1: good;
}

#target3 {
    --var2: var(--var1, 3px);
    --var1: var(--var0, 5px);
}

#target4 {
    --varA: var(--varB);
    --varB: var(--varA);
    --varC: var(--varB,13px);
}

#target5 {
    --varA: var(--varB);
    --varB: var(--varA) var(--varC);
    --varC: var(--varB,13px);
}

#target6 {
    --varA: var(--varB);
    --varB: var(--varA) var(--varDoesNotExist,var(--varC));
    --varC: var(--varB,13px);
}

#target7 {
    --varDoesExist: 5px;
    --varA: var(--varB);
    --varB: var(--varA) var(--varDoesExist,var(--varC));
    --varC: var(--varB,13px);
}

#target8 {
    --varA: var(--varA, 9px);
    --varB: var(--varA, 7px);
}

#target9 {
    --varA: good;
    --varB: very var(--varA, var(--varC));
    --varC: var(--varB);
}

#target10parent {
    --varA: good;
    --varB: Also good;
    --varC: another good one;
}

#target10 {
    --varA: var(--varB);
    --varB: var(--varA);
    --varC: var(--varB);
}`,
		[
			[
				'target1',
				[
					['--var2', '23px 13px 17px 10px'],
					['margin-top', '23px'],
					['margin-right', '13px'],
					['margin-bottom', '17px'],
					['margin-left', '10px'],
				],
			],
			[
				'target2parent',
				[
					['--var1', ''],
					['--var2', ''],
				],
			],
			[
				'target2',
				[
					['--var1', 'good'],
					['--var2', ''],
				],
			],
			[
				'target3',
				[
					['--var1', '5px'],
					['--var2', '5px'],
				],
			],
			[
				'target4',
				[
					['--varA', ''],
					['--varB', ''],
					['--varC', '13px'],
				],
			],
			[
				'target5',
				[
					['--varA', ''],
					['--varB', ''],
					['--varC', ''],
				],
			],
			[
				'target6',
				[
					['--varA', ''],
					['--varB', ''],
					['--varC', '13px'],
				],
			],
			[
				'target7',
				[
					['--varA', ''],
					['--varB', ''],
					['--varC', '13px'],
				],
			],
			[
				'target8',
				[
					['--varA', ''],
					['--varB', '7px'],
				],
			],
			[
				'target9',
				[
					['--varA', 'good'],
					['--varB', 'very good'],
					['--varC', 'very good'],
				],
			],
			[
				'target10',
				[
					['--varA', ''],
					['--varB', ''],
					['--varC', ''],
				],
			],
		],
	),
	...bgProps(
		`.testArea {
    width: 16px;
    height: 16px;
    display: inline-block;
    background-image: url("../../../../images/green.png");
}`,
		[
			[
				'background-attachment',
				'--foo: fixed; background-attachment: var(--foo);',
				'background-attachment',
				'fixed',
			],
			[
				'background-clip',
				'--foo: padding-box; background-clip: var(--foo);',
				'background-clip',
				'padding-box',
			],
			[
				'background-color',
				'background-image: none; --foo: rgb(0, 128, 0); background-color: var(--foo);',
				'background-color',
				'rgb(0, 128, 0)',
			],
			[
				'background-origin',
				'--foo: content-box; background-origin: var(--foo);',
				'background-origin',
				'content-box',
			],
			[
				'background-position',
				'--foo: 0% 50%; background-position: var(--foo);',
				'background-position',
				'0% 50%',
			],
			[
				'background-repeat',
				'--foo: repeat-x; background-repeat: var(--foo);',
				'background-repeat',
				'repeat-x',
			],
			['background-size', '--foo: cover; background-size: var(--foo);', 'background-size', 'cover'],
		],
	),
	...filters(
		`.testArea {
    width: 250px;
    height: 167px;
    display: inline-block;
    background-image: url("../../../../images/a.jpg");
    background-size: contain;
}`,
		[
			['blur', '--blur: 15px; filter: blur(var(--blur));', 'blur(15px)'],
			['brightness', '--foo: 0.5; filter: brightness(var(--foo));', 'brightness(0.5)'],
			['contrast', '--foo: 2; filter: contrast(var(--foo));', 'contrast(2)'],
			['grayscale', '--foo: 1; filter: grayscale(var(--foo));', 'grayscale(1)'],
			['invert', '--foo: 1; filter: invert(var(--foo));', 'invert(1)'],
			['sepia', '--foo: 1; filter: sepia(var(--foo));', 'sepia(1)'],
			['saturate', '--foo: 8; filter: saturate(var(--foo));', 'saturate(8)'],
		],
	),
];
