---
'@bomb.sh/css': minor
---
Adds `parseStyleAttribute()`, which parses the text of a `style` attribute into typed declarations without a `StyleDocument`. Shorthands are expanded to longhands and invalid declarations are dropped.

```ts
parseStyleAttribute('padding-top: 2px; color: red !important');
```
