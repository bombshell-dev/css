---
'@bomb.sh/css': patch
---

Adds `ComputedStyle.textDecorations`: the text decorations an element's text draws, propagated from its decorating ancestors as CSS Text Decoration 4 §2.1 says, outermost first. Each is `{ lines, style, color, thickness }`, with `currentcolor` taken as the decorating box's color where an element sets one. The cascade resolves them into each element's own style, so a renderer can read them with `inherit: false` at no cost per ancestor
