# `@bomb.sh/css`

A WebAssembly CSS engine for terminal UIs, with zero runtime dependencies and zero WebAssembly imports.

## Install

```sh
npm install @bomb.sh/css
```

## Usage

A `StyleDocument` owns a tree, its style sheets and its environment, and computes each element's style.

```ts
import { Dirty, StyleDocument } from '@bomb.sh/css';

const HTML = 'http://www.w3.org/1999/xhtml';
const doc = new StyleDocument({ environment: { width: 80, height: 24 } });
doc.addStyleSheet('.card { color: red; padding: 1px 2px }');

// The tree is a TreeSink<number>, so @bomb.sh/html's parser can build it too.
const html = doc.tree.createElement('html', HTML, []);
doc.tree.insert(0, html, null);
const card = doc.tree.createElement('div', HTML, [
	{ name: 'class', namespace: null, prefix: null, localName: 'class', value: 'card' },
]);
doc.tree.insert(html, card, null);

// Bring styles up to date, and rebuild what changed.
for (const node of doc.update()) {
	const bytes = doc.packedStyle(node); // @bomb.sh/tty's element property groups
	doc.tree.clearDirty(node, Dirty.Build);
}

doc.computedStyle(card).getPropertyValue('padding-left'); // '2px'
doc.querySelectorAll(0, 'div.card'); // [card]
```

## Documentation

- [docs/host-api.md](docs/host-api.md) documents `StyleDocument`, `Tree`, `ComputedStyle`, `tokenize`, `parseStyleAttribute`, `serializeDeclarations`, and the error types.
- [docs/subset.md](docs/subset.md) lists what CSS the engine supports and what it leaves out.
- [docs/benchmarks.md](docs/benchmarks.md) covers payload size and per-frame benchmark scripts.
- [examples/animation.ts](examples/animation.ts) drives CSS animations and transitions from a host frame loop.

## Development

The engine is written in [Zena](https://zena-lang.dev) and compiled to `src/wasm.ts`, which is not committed. Build it once after cloning, and again after changing `engine/`:

```sh
pnpm install
pnpm build:engine
```

`pnpm build` and `pnpm test` do this for you. The build downloads the pinned Zena compiler for Linux and Apple Silicon. On other platforms, put that version of `zena` on your `PATH`.

Visit our [official documentation][docs], or ask questions in the [Bombshell Discord][discord].

[docs]: https://bomb.sh/docs/css
[discord]: https://bomb.sh/chat
