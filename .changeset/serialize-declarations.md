---
'@bomb.sh/css': minor
---
Adds `serializeDeclarations()`, which turns the output of `parseStyleAttribute()` back into CSS text. Longhands are folded into shorthands, as in a browser's `style.cssText`.

```ts
serializeDeclarations(parseStyleAttribute('padding: 1px; padding-top: 2px')); // 'padding: 2px 1px 1px;'
```
