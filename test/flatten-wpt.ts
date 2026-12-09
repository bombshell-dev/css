// Cases read from Web Platform Tests (wpt/css/css-nesting in ../ui's @bomb.sh/web-platform-tests checkout). Those tests
// drive a browser through CSSOM or computed style, so they are transcribed here as case lists: the stylesheet, and the
// flat rules (render() in test/flatten.ts) it parses to. Expectations come from the tests' own assertions (CSSOM
// serialization, which rules exist, computed style and what a reftest's reference renders), not from the engine.
// Reftests run in an 800x600 viewport on screen media, so every @media or @container condition is kept, not evaluated.
//
// Skipped files:
//   META.yml, WEB_FEATURES.yml: not tests.
//   delete-other-rule-crash.html, double-parent-pseudo-in-placeholder-crash.html, implicit-parent-insertion-crash.html,
//     parent-pseudo-in-placeholder-crash.html, pseudo-part-crash.html, pseudo-where-crash.html: crash tests, no assertions.
//   host-nesting-001..005.html: :host in shadow DOM.
//   invalidation-001..004.html: restyling after DOM or selectorText changes.
//   nested-rule-cssom-invalidation.html, set-selector-text.html: selectorText mutation and the restyle that follows.
//   nesting-revert-rule.html: cascade behavior of `revert-rule` (and the values slice does not accept that keyword).
//   top-level-is-scope.html: querySelectorAll with a scoped `&`, needs a DOM.
//
// Partly transcribed: cssom.html (only the two tests that assert the parsed result; the rest is insertRule, deleteRule,
// selectorText and style mutation), nested-declarations-cssom.html (the replaceSync tests; the insertRule tests are
// left out), nested-declarations-cssom-whitespace.html (the parse before the `style = ''` mutation, whose assertion is
// the rule count) and nested-declarations-matching.html (rule structure only, see below).
//
// Edits after transcription:
// - WPT asserts CSSOM text, which prints an implied `&` (`& .bar`); the canonical selector here leaves it out (`.bar`).
// - `&` is the max over its parent list when it is printed as a number, but WPT matches against the element, so
//   nested-declarations-matching.html's cases that compare `:is(&, ...)` or a group rule's declarations by the
//   specificity of whichever parent selector matched (`specificity_top_level*`, `nested_group_rule`) are transcribed
//   without specificity. The same goes for the `.nested_pseudo::after` case, whose point is that a bare declaration in
//   a group rule can match a pseudo-element.
// - `:is(.test-1, !&)` and `:is(.test-2, :unknown(div,&))` (nest-containing-forgiving.html), and
//   `:is(*, ::before) *` (contextually-invalid-selectors-002.html) print with the invalid argument dropped, as
//   test/selectors.ts's forgiving list does; browsers keep the original text in CSSOM. The first two keep no implied
//   `&` because the dropped argument contained one, which their specificity (0,1,0, not 0,2,0) shows.
// - Rules that WPT does not assert on but that the tests' own CSS parses to are included (`error3234 {**** ::}` is a
//   style rule with no valid declarations; `display:hover {}` is a style rule, as `color:hover {}` is in
//   nested-declarations-cssom.html).
// - `background` is kept as the shorthand (has-nesting.html, nesting-type-selector.html).
// - @scope rules are kept (CSS Cascade 6), so nested-declarations-cssom.html's @scope case takes the CSSScopeRule
//   branch: `--w:1` after it is a nested declarations rule.

export interface WptCase {
	/** The WPT file, relative to css/css-nesting/. */
	file: string;
	/** What the case checks, short. */
	name: string;
	/** The stylesheet text. */
	css: string;
	/** Expected flat rules, in order, each rendered as one line by render() in test/flatten.ts. */
	rules: string[];
	/** When true, each line includes specificity (render's `specificity: true`). */
	specificity?: boolean;
}

// parsing.html: `parent { sel { color: green; }}`, with the selector as CSSOM serializes it minus the implied `&`.
// rule is null when the inner rule is invalid. spec is the specificity of the inner rule (parent's is 0,1,0 per selector).
function parsing(
	[sel, rule, spec]: [string, string | null, string],
	{ parent = '.foo', parentSpec = '0,1,0' } = {},
): WptCase {
	return {
		file: 'parsing.html',
		name: rule === null ? `INVALID: ${parent} { ${sel} }` : `${parent} { ${sel} }`,
		css: `${parent} { ${sel} { color: green; }}`,
		rules: [
			`${parent} /* ${parentSpec} */ { }`,
			...(rule === null ? [] : [`${rule} /* ${spec} */ { color: green }`]),
		],
		specificity: true,
	};
}

export const wptCases: WptCase[] = [
	// parsing.html
	parsing(['&', '&', '0,1,0']),
	parsing(['&.bar', '&.bar', '0,2,0']),
	parsing(['& .bar', '& .bar', '0,2,0']),
	parsing(['& > .bar', '& > .bar', '0,2,0']),
	parsing(['> .bar', '> .bar', '0,2,0']),
	parsing(['> & .bar', '> & .bar', '0,3,0']),
	parsing(['+ .bar &', '+ .bar &', '0,3,0']),
	parsing(['+ .bar, .foo, > .baz', '+ .bar, .foo, > .baz', '0,2,0 0,2,0 0,2,0']),
	parsing(['.foo', '.foo', '0,2,0']),
	parsing(['.test > & .bar', '.test > & .bar', '0,3,0']),
	parsing(['.foo, .foo &', '.foo, .foo &', '0,2,0 0,2,0']),
	parsing(['.foo, .bar', '.foo, .bar', '0,2,0 0,2,0']),
	parsing([':is(.bar, .baz)', ':is(.bar, .baz)', '0,2,0']),
	parsing(['&:is(.bar, .baz)', '&:is(.bar, .baz)', '0,2,0']),
	parsing([':is(.bar, &.baz)', ':is(.bar, &.baz)', '0,2,0']),
	parsing(['&:is(.bar, &.baz)', '&:is(.bar, &.baz)', '0,3,0']),
	parsing(['div&', 'div&', '0,1,1']),
	parsing(['&div', null, '']),
	parsing(['.class&', '.class&', '0,2,0']),
	parsing(['&.class', '&.class', '0,2,0']),
	parsing(['[attr]&', '[attr]&', '0,2,0']),
	parsing(['&[attr]', '&[attr]', '0,2,0']),
	parsing(['#id&', '#id&', '1,1,0']),
	parsing(['&#id', '&#id', '1,1,0']),
	parsing([':hover&', ':hover&', '0,2,0']),
	parsing(['&:hover', '&:hover', '0,2,0']),
	parsing([':is(div)&', ':is(div)&', '0,1,1']),
	parsing(['&:is(div)', '&:is(div)', '0,1,1']),
	parsing(['& .bar & .baz & .qux', '& .bar & .baz & .qux', '0,6,0']),
	parsing(['&&', '&&', '0,2,0']),
	parsing(['& > section, & > article', '& > section, & > article', '0,1,1 0,1,1']),
	parsing(['& + .baz, &.qux', '& + .baz, &.qux', '0,2,0 0,2,0'], {
		parent: '.foo, .bar',
		parentSpec: '0,1,0 0,1,0',
	}),

	// invalid-inner-rules.html: @font-face is not a conditional rule, so it and its contents are dropped.
	{
		file: 'invalid-inner-rules.html',
		name: '@font-face inside a style rule and inside nested @media is dropped',
		css: `div {
  @font-face {
    &.a { font-size: 10px; }
  }

  @media screen {
    &.a { color: red; }

    @font-face {
      &.a { font-size: 10px; }
    }
  }
}`,
		rules: ['div { }', '@media screen &.a { color: red }'],
	},

	// nested-error-recovery.html
	{
		file: 'nested-error-recovery.html',
		name: 'invalid nested rules and declarations are dropped, the rest survives',
		css: `html {
    z-index: 0;

    error3234 {**** ::}

    #test1 {
      @media screen {
        z-index: 1;
      }
    }

    { whatever }

    :doesntexist {z-index: 9;}

    #test2 {
      z-index: 2;
    }

    #test3 {
      z-index: 3;
      @media screen {
        error3234;
        { foo }
        z-index:4;
      }
      { foo }
      z-index: 5;
    }
}`,
		rules: [
			'html { z-index: 0 }',
			'error3234 { }',
			'#test1 { }',
			'@media screen & { z-index: 1 }',
			'#test2 { z-index: 2 }',
			'#test3 { z-index: 3 }',
			'@media screen & { z-index: 4 }',
			'& { z-index: 5 }',
		],
	},

	// mixed-declarations-rules.html
	{
		file: 'mixed-declarations-rules.html',
		name: 'a declaration after a nested group rule is a nested declarations rule',
		css: `div {
  width: 100px;
  height: 100px;
  background-color: blue;
  @media all {
    background-color: red;
  }
  background-color: green;
}`,
		rules: [
			'div { width: 100px; height: 100px; background-color: blue }',
			'@media all & { background-color: red }',
			'& { background-color: green }',
		],
	},

	// nested-declarations-matching.html
	{
		file: 'nested-declarations-matching.html',
		name: 'trailing declarations after a nested rule',
		css: `.trailing {
    --x: FAIL;
    & { --x: FAIL; }
    --x: PASS;
  }`,
		rules: ['.trailing { --x: FAIL }', '& { --x: FAIL }', '& { --x: PASS }'],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'trailing declarations, no leading ones',
		css: `.trailing_no_leading {
    & { --x: FAIL; }
    --x: PASS;
  }`,
		rules: ['.trailing_no_leading { }', '& { --x: FAIL }', '& { --x: PASS }'],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'declarations between nested rules group into one rule each',
		css: `.trailing_multiple {
    --x: FAIL;
    --y: FAIL;
    --z: FAIL;
    --w: FAIL;
    & { --x: FAIL; }
    --x: PASS;
    --y: PASS;
    & { --z: FAIL; }
    --z: PASS;
    --w: PASS;
  }`,
		rules: [
			'.trailing_multiple { --x: FAIL; --y: FAIL; --z: FAIL; --w: FAIL }',
			'& { --x: FAIL }',
			'& { --x: PASS; --y: PASS }',
			'& { --z: FAIL }',
			'& { --z: PASS; --w: PASS }',
		],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'nested declarations rule has the outer selector specificity',
		css: `.trailing_specificity {
    --x: FAIL;
    :is(&, div.nomatch2) { --x: PASS; }
    --x: FAIL;
  }`,
		rules: [
			'.trailing_specificity /* 0,1,0 */ { --x: FAIL }',
			':is(&, div.nomatch2) /* 0,1,1 */ { --x: PASS }',
			'& /* 0,1,0 */ { --x: FAIL }',
		],
		specificity: true,
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'top-level selector list: structure (WPT compares the matched selector)',
		css: `#nomatch, .specificity_top_level {
    --x: FAIL;
    :is(&, div.nomatch2) { --x: PASS; }
    --x: FAIL;
  }`,
		rules: [
			'#nomatch, .specificity_top_level { --x: FAIL }',
			':is(&, div.nomatch2) { --x: PASS }',
			'& { --x: FAIL }',
		],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'top-level selector list with :where(&): structure',
		css: `#nomatch, .specificity_top_level_max, div.specificity_top_level_max {
    --x: FAIL;
    :is(:where(&), div.nomatch2) { --x: FAIL; }
    --x: PASS;
  }`,
		rules: [
			'#nomatch, .specificity_top_level_max, div.specificity_top_level_max { --x: FAIL }',
			':is(:where(&), div.nomatch2) { --x: FAIL }',
			'& { --x: PASS }',
		],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'bare declaration in a nested group rule under a pseudo-element',
		css: `.nested_pseudo::after {
    --x: FAIL;
    @media (width > 0px) {
      --x: PASS;
    }
  }`,
		rules: ['.nested_pseudo::after { --x: FAIL }', '@media (width > 0px) & { --x: PASS }'],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'nested group rule then trailing declaration',
		css: `#nomatch, .nested_group_rule {
    --x: FAIL;
    @media (width > 0px) {
      --x: FAIL;
    }
    --x: PASS;
  }`,
		rules: [
			'#nomatch, .nested_group_rule { --x: FAIL }',
			'@media (width > 0px) & { --x: FAIL }',
			'& { --x: PASS }',
		],
	},
	{
		file: 'nested-declarations-matching.html',
		name: "@scope's own declarations apply to its root, not the div",
		css: `.nested_scope_rule {
    div:where(&) {
      --x: PASS;
    }
    @scope (&) {
      --x: FAIL;
    }
  }`,
		rules: [
			'.nested_scope_rule /* 0,1,0 */ { }',
			'div:where(&) /* 0,0,1 */ { --x: PASS }',
			'@scope (&) & /* 0,0,0 */ { --x: FAIL }',
		],
		specificity: true,
	},
	{
		file: 'nested-declarations-matching.html',
		name: '@scope with its own declarations and rules',
		css: `.nested_scope_rule_trailing {
    div:where(&) {
      --x: PASS;
    }
    @scope (&) {
      --ignored: 1;
      .ignored {}
      --x: FAIL;
    }
  }`,
		rules: [
			'.nested_scope_rule_trailing { }',
			'div:where(&) { --x: PASS }',
			'@scope (&) & { --ignored: 1 }',
			'@scope (&) .ignored { }',
			'@scope (&) & { --x: FAIL }',
		],
	},
	{
		file: 'nested-declarations-matching.html',
		name: 'declaration after an empty nested rule',
		css: `.set_parent_selector_text {
    div {
      color: red;
    }
    .a1 {
      .ignored {}
      color: green;
    }
  }`,
		rules: [
			'.set_parent_selector_text { }',
			'div { color: red }',
			'.a1 { }',
			'.ignored { }',
			'& { color: green }',
		],
	},

	// nested-declarations-cssom.html
	{
		file: 'nested-declarations-cssom.html',
		name: 'trailing declarations',
		css: `.a {
        & { --x:1; }
        --x:2;
      }`,
		rules: ['.a { }', '& { --x: 1 }', '& { --x: 2 }'],
	},
	{
		file: 'nested-declarations-cssom.html',
		name: 'mixed declarations',
		css: `.a {
        --a:1;
        --b:1;
        & { --c:1; }
        --d:1;
        --e:1;
        & { --f:1; }
        --g:1;
        --h:1;
        --i:1;
        & { --j:1; }
        --k:1;
        --l:1;
      }`,
		rules: [
			'.a { --a: 1; --b: 1 }',
			'& { --c: 1 }',
			'& { --d: 1; --e: 1 }',
			'& { --f: 1 }',
			'& { --g: 1; --h: 1; --i: 1 }',
			'& { --j: 1 }',
			'& { --k: 1; --l: 1 }',
		],
	},
	{
		file: 'nested-declarations-cssom.html',
		name: 'CSSNestedDeclarations.style holds only the declarations after the rule',
		css: `.a {
        & { --x:1; }
        --y:2;
        --z:3;
      }`,
		rules: ['.a { }', '& { --x: 1 }', '& { --y: 2; --z: 3 }'],
	},
	{
		file: 'nested-declarations-cssom.html',
		name: 'nested group rule',
		css: `.a {
        @media (width > 100px) {
          --x:1;
          --y:1;
          .b { }
          --z:1;
        }
        --w:1;
      }`,
		rules: [
			'.a { }',
			'@media (width > 100px) & { --x: 1; --y: 1 }',
			'@media (width > 100px) .b { }',
			'@media (width > 100px) & { --z: 1 }',
			'& { --w: 1 }',
		],
	},
	{
		file: 'nested-declarations-cssom.html',
		name: 'nested @scope rule (CSSScopeRule branch)',
		css: `.a {
        @scope (.foo) {
          --x:1;
          --y:1;
          .b { }
          --z:1;
        }
        --w:1;
      }`,
		rules: [
			'.a { }',
			'@scope (.foo) & { --x: 1; --y: 1 }',
			'@scope (.foo) .b { }',
			'@scope (.foo) & { --z: 1 }',
			'& { --w: 1 }',
		],
	},
	{
		file: 'nested-declarations-cssom.html',
		name: 'inner rule starting with an ident',
		css: `a {
        & { --x:1; }
        width: 100px;
        height: 200px;
        color:hover {}
        --y: 2;
      }`,
		rules: [
			'a { }',
			'& { --x: 1 }',
			'& { width: 100px; height: 200px }',
			'color:hover { }',
			'& { --y: 2 }',
		],
	},

	// nested-declarations-cssom-whitespace.html
	{
		file: 'nested-declarations-cssom-whitespace.html',
		name: 'four child rules in a style rule',
		css: `.a {
        & { }
        left: 1px;
        & { }
        right: 1px;
      }`,
		rules: ['.a { }', '& { }', '& { left: 1px }', '& { }', '& { right: 1px }'],
	},
	{
		file: 'nested-declarations-cssom-whitespace.html',
		name: 'four child rules in a nested @media',
		css: `.a {
        @media (width > 1px) {
          & { }
          left: 1px;
          & { }
          right: 1px;
        }
      }`,
		rules: [
			'.a { }',
			'@media (width > 1px) & { }',
			'@media (width > 1px) & { left: 1px }',
			'@media (width > 1px) & { }',
			'@media (width > 1px) & { right: 1px }',
		],
	},

	// serialize-group-rules-with-decls.html
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'declarations in a top-level @media style rule',
		css: '@media screen {\n  div { color: red; background-color: green; }\n}',
		rules: ['@media screen div { color: red; background-color: green }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'declarations in an @media nested in a style rule',
		css: 'div { @media screen { color: red; background-color: green; } }',
		rules: ['div { }', '@media screen & { color: red; background-color: green }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'declarations in a true @supports, then &:hover',
		css: 'div {\n  @supports selector(&) { color: red; background-color: green; } &:hover { color: navy; } }',
		rules: ['div { }', '& { color: red; background-color: green }', '&:hover { color: navy }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'explicit & inside @media',
		css: 'div {\n  @media screen {\n  & { color: red; }\n}\n}',
		rules: ['div { }', '@media screen & { color: red }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'explicit & with an empty &:hover inside, braces left open',
		css: 'div { @media screen { & { color: red; &:hover { } } }',
		rules: ['div { }', '@media screen & { color: red }', '@media screen &:hover { }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: '&.cls then & in @media, braces left open',
		css: 'div { @media screen { &.cls { color: red; } & { color: red; }',
		rules: ['div { }', '@media screen &.cls { color: red }', '@media screen & { color: red }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'two & rules in @media, braces left open',
		css: 'div { @media screen { & { color: red; } & { color: red; }',
		rules: ['div { }', '@media screen & { color: red }', '@media screen & { color: red }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'declaration then & rule in @media, braces left open',
		css: 'div { @media screen { color: red; & { color: red; }',
		rules: ['div { }', '@media screen & { color: red }', '@media screen & { color: red }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'declaration then & rule with another value, braces left open',
		css: 'div { @media screen { color: red; & { color: blue; }',
		rules: ['div { }', '@media screen & { color: red }', '@media screen & { color: blue }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: '& in a selector list in @media, braces left open',
		css: 'div { @media screen { &, p > & { color: blue; }',
		rules: ['div { }', '@media screen &, p > & { color: blue }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: '& rule in a style rule',
		css: 'div { & { color: red; } }',
		rules: ['div { }', '& { color: red }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'empty @media emits nothing',
		css: '@media screen {\n}',
		rules: [],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'empty style rule',
		css: 'div { }',
		rules: ['div { }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'empty @media inside a style rule emits nothing',
		css: 'div {\n  @media screen {\n}\n}',
		rules: ['div { }'],
	},
	{
		file: 'serialize-group-rules-with-decls.html',
		name: 'empty style rule inside @media',
		css: '@media screen {\n  div { }\n}',
		rules: ['@media screen div { }'],
	},

	// conditional-rules.html (reference: every block is green, i.e. each nested rule applies under its condition)
	{
		file: 'conditional-rules.html',
		name: '@media, @supports, @layer, @scope and @container with &',
		css: `
  .test {
    background-color: red;
    width: 30px;
    height: 30px;
    display: grid;
  }

  .test-5 {
    @media (min-width: 10px) {
      & {
        background-color: green;
      }
    }
  }

  .test-6 {
    @media (min-width: 10px) {
      background-color: green;
    }
  }

  .test-10 {
    @supports (display: grid) {
      & {
        background-color: green;
      }
    }
  }

  .test-11 {
    @layer {
      & {
        background-color: green !important;
      }
    }
  }

  .test-12 {
    @scope (&) {
      :scope {
        background-color: green;
      }
    }
  }

  div {
    container-type: inline-size;
  }
  .test-13 {
    @container (width >= 0px) {
      & {
        background-color: green;
      }
    }
  }

  body * + * {
    margin-top: 8px;
  }`,
		rules: [
			'.test { background-color: red; width: 30px; height: 30px; display: grid }',
			'.test-5 { }',
			'@media (width >= 10px) & { background-color: green }',
			'.test-6 { }',
			'@media (width >= 10px) & { background-color: green }',
			'.test-10 { }',
			'& { background-color: green }',
			'.test-11 { }',
			'@layer <anon:1> & { background-color: green !important }',
			'.test-12 { }',
			'@scope (&) :scope { background-color: green }',
			'div { container-type: inline-size }',
			'.test-13 { }',
			'@container (width >= 0px) & { background-color: green }',
			'body * + * { margin-top: 8px }',
		],
	},

	// conditional-properties.html
	{
		file: 'conditional-properties.html',
		name: 'bare declarations in nested @media and @supports',
		css: `
  .test {
    background-color: red;
    width: 100px;
    height: 100px;
    display: grid;
  }

  .test-5 {
    @media (min-width: 50px) {
      background-color: green;
    }
  }

  .test-10 {
    @supports (display: grid) {
      background-color: green;
    }
  }

  body * + * {
    margin-top: 8px;
  }`,
		rules: [
			'.test { background-color: red; width: 100px; height: 100px; display: grid }',
			'.test-5 { }',
			'@media (width >= 50px) & { background-color: green }',
			'.test-10 { }',
			'& { background-color: green }',
			'body * + * { margin-top: 8px }',
		],
	},

	// supports-rule.html: selector(> .test-N) is not a valid selector() argument, selector(&) is.
	{
		file: 'supports-rule.html',
		name: '@supports selector() with nesting',
		css: `
  .test {
    background-color: red;
    width: 100px;
    height: 100px;
    display: grid;
  }

  @supports(not selector(> .test-1)) {
    .test-1 {
      background-color: green;
    }
  }

  .test {
    > .test-2 {
      background-color: green;
    }
    @supports (selector(> .test-2)) {
      > .test-2 {
        background-color: red;
      }
    }
  }

  .test-3 {
    @supports (selector(&)) {
      & {
        background-color: green;
      }
    }
  }

  @supports(selector(&)) {
    .test-4 {
      background-color: green;
    }
  }

  body * + * {
    margin-top: 8px;
  }`,
		rules: [
			'.test { background-color: red; width: 100px; height: 100px; display: grid }',
			'.test-1 { background-color: green }',
			'.test { }',
			'> .test-2 { background-color: green }',
			'.test-3 { }',
			'& { background-color: green }',
			'.test-4 { background-color: green }',
			'body * + * { margin-top: 8px }',
		],
	},

	// supports-is-consistent.html
	{
		file: 'supports-is-consistent.html',
		name: '@supports selector(&) is true when nesting works',
		css: `
  @supports selector(&) {
    p {
      color: red;
      & { color: inherit; }
    }
  }`,
		rules: ['p { color: red }', '& { color: inherit }'],
	},

	// nesting-layer.html
	{
		file: 'nesting-layer.html',
		name: '@layer statement nested in a style rule has no effect, nested @layer block layers its rules',
		css: `
  .a {
    @layer theme, base;
  }

  @layer base, theme;

  .a {
    @layer theme {
      & {
        z-index: 1;
      }

      .b {
        background-color: green;
      }
    }
  }

  @layer base {
    .a {
      z-index: 0;
    }
    .a .b {
      background-color: red;
    }
  }`,
		rules: [
			'.a { }',
			'.a { }',
			'@layer theme & { z-index: 1 }',
			'@layer theme .b { background-color: green }',
			'@layer base .a { z-index: 0 }',
			'@layer base .a .b { background-color: red }',
		],
	},

	// nested-media-in-layer.html
	{
		file: 'nested-media-in-layer.html',
		name: 'nested @media in @layer',
		css: '@layer x { .a { @media all { @media all { color: red } } } }',
		rules: ['@layer x .a { }', '@layer x @media all @media all & { color: red }'],
	},

	// top-level-parent-pseudo-specificity.html
	{
		file: 'top-level-parent-pseudo-specificity.html',
		name: 'top-level & and :where(&) have zero specificity',
		css: `
  & { color: red; }
  :where(&) { color: green; }`,
		rules: ['& /* 0,0,0 */ { color: red }', ':where(&) /* 0,0,0 */ { color: green }'],
		specificity: true,
	},

	// block-skipping.html (its block-skipping.css)
	{
		file: 'block-skipping.html',
		name: 'no whitespace between nested blocks',
		css: `.test{span{color:red}span{color:green}}

/*
 * There needs to be some text here, or the bug
 * will not manifest for unrelated reasons.
 */`,
		rules: ['.test { }', 'span { color: red }', 'span { color: green }'],
	},

	// implicit-nesting.html
	{
		file: 'implicit-nesting.html',
		name: 'implicit & before relative selectors, lists and type selectors',
		css: `
  .test {
    background-color: red;
    width: 30px;
    height: 30px;
    display: grid;
  }

  .test-1 {
    > div {
      background-color: green;
    }
  }

  .test-2 {
    .test-2-child {
      background-color: green;
    }
  }
  .test-2-child {
    background-color: red;
  }

  .test-3-child {
    background-color: red;
  }
  .test-3-child {
    .test-3 & {
      background-color: green;
    }
  }

  .test-4 {
    :is(&) {
      background-color: green;
    }
  }

  .test-5 {
    :is(.test-5, &.does-not-exist) {
      background-color: green;
    }
  }

  .test-6 {
    > .foo,.test-6-child,+ .bar {
      background-color: green;
    }
  }

  .test-7 {
    > .foo, .bar, + .test-7-sibling {
      background-color: green;
    }
  }

  .test-8 {
    > .foo, .test-8-child, + .bar {
      background-color: green;
    }
  }

  body * + * {
    margin-top: 8px;
  }`,
		rules: [
			'.test { background-color: red; width: 30px; height: 30px; display: grid }',
			'.test-1 { }',
			'> div { background-color: green }',
			'.test-2 { }',
			'.test-2-child { background-color: green }',
			'.test-2-child { background-color: red }',
			'.test-3-child { background-color: red }',
			'.test-3-child { }',
			'.test-3 & { background-color: green }',
			'.test-4 { }',
			':is(&) { background-color: green }',
			'.test-5 { }',
			':is(.test-5, &.does-not-exist) { background-color: green }',
			'.test-6 { }',
			'> .foo, .test-6-child, + .bar { background-color: green }',
			'.test-7 { }',
			'> .foo, .bar, + .test-7-sibling { background-color: green }',
			'.test-8 { }',
			'> .foo, .test-8-child, + .bar { background-color: green }',
			'body * + * { margin-top: 8px }',
		],
	},

	// implicit-nesting-ident.html
	{
		file: 'implicit-nesting-ident.html',
		name: 'nested rule starting with a tag',
		css: `
  #main {
    div {
      color: green;
    }
  }`,
		rules: ['#main { }', 'div { color: green }'],
	},

	// implicit-nesting-ident-recovery.html
	{
		file: 'implicit-nesting-ident-recovery.html',
		name: 'unknown declaration does not consume the next declaration',
		css: `
  #target1 {
    display:block;
    display:new-block;
    color:green;
  }`,
		rules: ['#target1 { display: block; color: green }'],
	},
	{
		file: 'implicit-nesting-ident-recovery.html',
		name: 'an ident-led rule with a block does not consume the next declaration',
		css: `
  #target2 {
    display:block;
    display:hover {};
    color:green;
  }`,
		rules: ['#target2 { display: block }', 'display:hover { }', '& { color: green }'],
	},

	// nesting-basic.html
	{
		file: 'nesting-basic.html',
		name: 'basic nesting forms',
		css: `
  .test {
    background-color: red;
    width: 30px;
    height: 30px;
    display: grid;
  }

  .test-1 {
    & > div {
      background-color: green;
    }
  }

  .test-2 {
    & > div {
      background-color: green;
    }
  }

  .test-3 {
    & .test-3-child {
      background-color: green;
    }
  }

  span > b {
    .test-4 section & {
      display: inline-block;
      background-color: green;
      width: 100%;
      height: 100%;
    }

    .test-4 section > & {
      background-color: red;
    }
  }

  .test-6 {
    &.test {
      background-color: green;
    }
  }

  .test-7, .t7- {
    & + .test-7-child, &.t7-- {
      background-color: green;
    }
  }

  .test-8 {
    & {
      background-color: green;
    }
  }

  .test-9 {
    &:is(.t9-, &.t9--) {
      background-color: green;
    }
  }

  .test-10 {
    & {
      background-color: red;
    }
    background-color: green;
  }

  .test-11 {
    & {
      background-color: red;
    }
    background-color: green !important;
  }

  & .test-12 {
    background-color: green;
  }
  & > .test-12 {
    background-color: red !important;
  }

  .test-13::before {
    background-color: green;
    content: "";
  }
  .test-13::before {
    & {
      background-color: red;
    }
  }
  div.test-14 {
      div& {  background-color: green; }
  }

  body * + * {
    margin-top: 8px;
  }`,
		rules: [
			'.test { background-color: red; width: 30px; height: 30px; display: grid }',
			'.test-1 { }',
			'& > div { background-color: green }',
			'.test-2 { }',
			'& > div { background-color: green }',
			'.test-3 { }',
			'& .test-3-child { background-color: green }',
			'span > b { }',
			'.test-4 section & { display: inline-block; background-color: green; width: 100%; height: 100% }',
			'.test-4 section > & { background-color: red }',
			'.test-6 { }',
			'&.test { background-color: green }',
			'.test-7, .t7- { }',
			'& + .test-7-child, &.t7-- { background-color: green }',
			'.test-8 { }',
			'& { background-color: green }',
			'.test-9 { }',
			'&:is(.t9-, &.t9--) { background-color: green }',
			'.test-10 { }',
			'& { background-color: red }',
			'& { background-color: green }',
			'.test-11 { }',
			'& { background-color: red }',
			'& { background-color: green !important }',
			'& .test-12 { background-color: green }',
			'& > .test-12 { background-color: red !important }',
			'.test-13::before { background-color: green; content: "" }',
			'.test-13::before { }',
			'& { background-color: red }',
			'div.test-14 { }',
			'div& { background-color: green }',
			'body * + * { margin-top: 8px }',
		],
	},

	// nesting-type-selector.html
	{
		file: 'nesting-type-selector.html',
		name: 'bare type selector nested in :root',
		css: `
:root {
  div {
    width: 100px;
    height: 100px;
    background: green;
  }
}`,
		rules: [':root { }', 'div { width: 100px; height: 100px; background: green }'],
	},

	// nest-containing-forgiving.html: the dropped argument still contains `&`, so no `&` is implied (specificity 0,1,0).
	{
		file: 'nest-containing-forgiving.html',
		name: ':is(.test-1, !&) keeps .test-1 and implies no &',
		css: `
  .does-not-exist {
    :is(.test-1, !&) {
      background-color: green;
    }
  }`,
		rules: [
			'.does-not-exist /* 0,1,0 */ { }',
			':is(.test-1) /* 0,1,0 */ { background-color: green }',
		],
		specificity: true,
	},
	{
		file: 'nest-containing-forgiving.html',
		name: ':is(.test-2, :unknown(div,&)) keeps .test-2 and implies no &',
		css: `
  .does-not-exist {
    :is(.test-2, :unknown(div,&)) {
      background-color: green;
    }
  }`,
		rules: [
			'.does-not-exist /* 0,1,0 */ { }',
			':is(.test-2) /* 0,1,0 */ { background-color: green }',
		],
		specificity: true,
	},

	// contextually-invalid-selectors-001..003.html: a pseudo-element in the parent list adds no specificity to `&`.
	{
		file: 'contextually-invalid-selectors-001.html',
		name: 'implicit :is() ignores the ::before parent selector',
		css: `
    div {
        color: green;
        background-color: currentColor;
        width: 100px;
        height: 100px;
    }

    p {
        color: initial;
    }

    *,
    ::before {
        & * {
            color: red;
        }
    }`,
		rules: [
			'div /* 0,0,1 */ { color: green; background-color: currentcolor; width: 100px; height: 100px }',
			'p /* 0,0,1 */ { color: initial }',
			'*, ::before /* 0,0,0 0,0,1 */ { }',
			'& * /* 0,0,0 */ { color: red }',
		],
		specificity: true,
	},
	{
		file: 'contextually-invalid-selectors-002.html',
		name: ':is(*, ::before) drops the ::before and adds no specificity',
		css: `
    div {
        color: green;
        background-color: currentColor;
        width: 100px;
        height: 100px;
    }

    p {
        color: initial;
    }

    :is(*, ::before) * {
        color: purple;
    }`,
		rules: [
			'div /* 0,0,1 */ { color: green; background-color: currentcolor; width: 100px; height: 100px }',
			'p /* 0,0,1 */ { color: initial }',
			':is(*) * /* 0,0,0 */ { color: purple }',
		],
		specificity: true,
	},
	{
		file: 'contextually-invalid-selectors-003.html',
		name: '& under a pseudo-element parent has no specificity',
		css: `
    div {
        color: green;
        background-color: currentColor;
        width: 100px;
        height: 100px;
    }

    p {
        color: initial;
    }

    div::before {
        & {
            color: red;
        }
    }`,
		rules: [
			'div /* 0,0,1 */ { color: green; background-color: currentcolor; width: 100px; height: 100px }',
			'p /* 0,0,1 */ { color: initial }',
			'div::before /* 0,0,2 */ { }',
			'& /* 0,0,0 */ { color: red }',
		],
		specificity: true,
	},

	// has-nesting.html
	{
		file: 'has-nesting.html',
		name: ':has(> &) nested in a style rule',
		css: `
ul { background: green }

li:has(strong) {
  display: none;

  :has(> &) {
    background: red;
  }
}`,
		rules: [
			'ul { background: green }',
			'li:has(strong) { display: none }',
			':has(> &) { background: red }',
		],
	},

	// nesting-braces-in-strings.html
	{
		file: 'nesting-braces-in-strings.html',
		name: '} in a string, no trailing declarations',
		css: '.parent { div:hover { content: "}"; background-color: red } }',
		rules: ['.parent { }', 'div:hover { content: "}"; background-color: red }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '} in a string, with trailing declarations in the parent',
		css: '.parent { div:hover { content: "}"; background-color: red } --x: 1 }',
		rules: ['.parent { }', 'div:hover { content: "}"; background-color: red }', '& { --x: 1 }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '{ in a string, no trailing declarations',
		css: '.parent { div:hover { content: "{"; color: green } }',
		rules: ['.parent { }', 'div:hover { content: "{"; color: green }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '{ in a string, with trailing declarations in the parent',
		css: '.parent { div:hover { content: "{"; color: green } --x: 1 }',
		rules: ['.parent { }', 'div:hover { content: "{"; color: green }', '& { --x: 1 }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '{} in a string',
		css: '.parent { div:hover { content: "{}"; color: green } }',
		rules: ['.parent { }', 'div:hover { content: "{}"; color: green }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: 'multiple declarations after a string containing }',
		css: '.parent { div:hover { content: "}"; color: green; background-color: red } }',
		rules: ['.parent { }', 'div:hover { content: "}"; color: green; background-color: red }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '} in a string, trailing custom properties',
		css: '.parent { div:hover { content: "}"; color: green } --y: 2; --z: 3 }',
		rules: ['.parent { }', 'div:hover { content: "}"; color: green }', '& { --y: 2; --z: 3 }'],
	},
	{
		file: 'nesting-braces-in-strings.html',
		name: '} in a string as the only child',
		css: '.parent { span:first-child { content: "}"; color: green } }',
		rules: ['.parent { }', 'span:first-child { content: "}"; color: green }'],
	},

	// cssom.html (the two tests that assert the parsed result)
	{
		file: 'cssom.html',
		name: 'a declaration then two nested rules',
		css: `.a {
  color: red;
  & .b { color: green; }
  & .c { color: blue; }
}`,
		rules: ['.a { color: red }', '& .b { color: green }', '& .c { color: blue }'],
	},
	{
		file: 'cssom.html',
		name: 'unknown property in a nested rule is dropped',
		css: `div {
          z-index: 1;
          &.test { foo:bar; }
        }`,
		rules: ['div { z-index: 1 }', '&.test { }'],
	},
];
