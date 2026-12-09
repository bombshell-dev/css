# Gaps

The known gaps after wave 2, gathered from each slice's report, in the order they are being worked on. The goal is
property and value support that is as complete and as close to the specs as possible. What tty can render is a
separate workstream: packing coverage is not tracked here.

## 1. Property table from spec data

The property table (`scripts/gen/values-props.txt`) has 242 properties, written by hand. `@webref/css`, the
machine-readable extract of the CSS specs, lists 842 (64 of them legacy aliases such as `-webkit-transform`) with
their grammar, initial value, inheritance, longhands and reset longhands, plus 531 named types.

- Generate the table from `@webref/css` (pinned dev dependency), with a small local override file for anything the
  engine deliberately does differently. Each override says why.
- Legacy aliases map to their target property.
- Shorthand expansion takes its longhands and reset longhands from the same data.
- Every grammar must compile. Types the grammar engine doesn't know yet are listed, not silently dropped.

## 2. Value types

Whatever the spec grammars need that `engine/values-grammar.zena` can't match yet, measured by WPT's per-property
parsing tests (`css/*/parsing/*-valid.html` and `*-invalid.html`) through slice J's runner.

## 3. Computed values

Records hold specified values today.

- Units resolved against font size and the environment (`em`, `rem`, `ex`, `ch`, viewport units).
- `calc()` simplified to its computed form.
- Colors resolved as CSS Color 4 and 5 define, including `light-dark()` and `currentcolor`.
- Keywords and percentages computed as each property's "Computed value" line says.
- Measured by WPT's `*-computed.html` tests and `getComputedStyle` serialization.

## 4. Shorthands

- Expansion for every shorthand: `background` layers (today it sets only `background-color`), `font` with system
  keywords, `animation`, `grid`, `grid-template`, `list-style`, `outline`, `text-wrap` and the rest.
- Shorthand serialization in the CSSOM.

## 5. Logical and physical properties

No mapping between flow-relative and physical properties yet (`margin-inline-start` and `margin-left`, and so on),
which depends on `writing-mode` and `direction`.

## 6. Substitution and registration

- Typed `attr()`, `inherit()` and `if()` are invalid today; `env()` always takes its fallback.
- `@property`: registered custom properties, with typed computed values and inheritance.
- Two spec claims from slice H to check: WPT `revert-layer-005` (an important `revert-layer`), and `var()` names
  checked at computed-value time rather than parse time.

## 7. Cascade

- `@layer` statements.
- An `@layer` block inside an `@media` that doesn't apply still counts in layer order (WPT `layer-media-query`).
- Container queries never apply (they need layout feedback).

## 8. Other at-rules and selectors

Lower priority, because they are not properties or values:

- At-rules skipped today: `@scope`, `@starting-style`, `@font-face`, `@keyframes`, `@page`, `@import`.
- Selectors the matcher doesn't support: `:lang`, `:dir`, `:enabled`/`:disabled`, `:target`, `:defined`, form and
  media pseudo-classes, `:host`, attributes in other namespaces, XML documents, and pseudo-elements after
  `::details-content`.
