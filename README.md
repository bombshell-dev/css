# `@bomb.sh/css`

## Install

You can install `@bomb.sh/css` manually by running this command:

```sh
npm install @bomb.sh/css
```

Looking for help? Start with our [Getting Started][docs] guide.

## Usage

A `StyleDocument` holds a tree, its style sheets and its environment, and computes each element's style.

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

[docs/host-api.md](docs/host-api.md) is the full reference. The engine supports the CSS a terminal can use;
[docs/subset.md](docs/subset.md) lists what it leaves out.

## Documentation

Visit our [official documentation][docs].

## Support

Having trouble? Get help in the official [Bombshell Discord][discord].

[docs]: https://bomb.sh/docs/css
[discord]: https://bomb.sh/chat
