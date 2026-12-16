---
'@bomb.sh/css': minor
---
Reduces the embedded engine from 136 KB to 95 KB (brotli) by leaving out CSS that terminals can't render or rarely need

Removes 464 properties (print, speech, SVG painting, scroll snapping and others), `@property`, `@scope`, `@function`, `env()`, `attr()`, `lab()`, `lch()`, `color()`, relative colors, trigonometric functions, `:lang()`, `:dir()` and shadow trees. Unsupported CSS is ignored, as it is in a browser without the feature, so an earlier declaration still applies. Shadows, filters, gradients and grid tracks no longer interpolate: they change at the midpoint of an animation. `docs/subset.md` has the full list.
