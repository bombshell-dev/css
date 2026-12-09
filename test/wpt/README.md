# Vendored Web Platform Tests

Copied byte for byte from `@bomb.sh/web-platform-tests`'s `wpt` checkout (in `../ui`), at WPT revision
`b719612f963a05ece9c89a7dd7598c1c59618874`. Those tests drive a browser's DOM; `test/match-wpt.ts` reads them as case
lists for the selector matcher.

| File | From |
| --- | --- |
| `selectors.js`, `ParentNode-querySelector-All-content.html` | `dom/nodes/` |
| `has-basic.html`, `has-relative-argument.html`, `is-where-basic.html` | `css/selectors/` |

WPT is licensed under the 3-Clause BSD License.
