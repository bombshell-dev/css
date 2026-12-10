// A host driving CSS animations and transitions through @bomb.sh/css's public API: the shape a renderer such as
// @bomb.sh/tty takes. The engine has no clock. Each frame, the host gives it the time, asks what changed, and redraws.
//
//   node examples/animation.ts          live in a terminal (Ctrl-C to stop)
//   node examples/animation.ts | cat    a table of sampled frames
import { Dirty, StyleDocument } from '../src/index.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

const doc = new StyleDocument({ environment: { width: 80, height: 24 } });

doc.addStyleSheet(`
	@keyframes grow {
		from { width: 4px;  color: rgb(255 80 80) }
		to   { width: 48px; color: rgb(80 160 255) }
	}
	.bar  { animation: grow 1.2s ease-in-out infinite alternate }

	.dot  { margin-left: 0px; transition: margin-left 600ms cubic-bezier(.2, .8, .2, 1) }
	.dot.right { margin-left: 40px }
`);

// The tree: html > div.bar, div.dot. @bomb.sh/html's parser could build this through the same TreeSink calls.
const html = doc.tree.createElement('html', HTML, []);
doc.tree.insert(0, html, null);
const bar = doc.tree.createElement('div', HTML, [attr('class', 'bar')]);
const dot = doc.tree.createElement('div', HTML, [attr('class', 'dot')]);
doc.tree.insert(html, bar, null);
doc.tree.insert(html, dot, null);

/** Reads what a renderer would: the animated values, straight from computed style. */
function sample() {
	const b = doc.computedStyle(bar);
	const d = doc.computedStyle(dot);
	return {
		width: Number.parseFloat(b.getPropertyValue('width')),
		color: b.getPropertyValue('color'),
		left: Number.parseFloat(d.getPropertyValue('margin-left')),
	};
}

/** One frame: time in, restyle, rebuild what changed. Returns the elements the host had to rebuild. */
function frame(now: number): number[] {
	doc.setTime(now);
	const changed = doc.update();
	for (const node of changed) doc.tree.clearDirty(node, Dirty.Build);
	return changed;
}

/** Flips the dot's class, which starts a transition from wherever it is now. */
function toggleDot(on: boolean) {
	doc.tree.setAttribute(dot, attr('class', on ? 'dot right' : 'dot'));
}

if (process.stdout.isTTY) {
	const start = performance.now();
	let on = false;
	const toggle = setInterval(() => toggleDot((on = !on)), 1500);
	const tick = () => {
		frame(performance.now() - start);
		const { width, color, left } = sample();
		const [r, g, bl] = color.match(/\d+/g)!.map(Number);
		const paint = `\x1b[38;2;${r};${g};${bl}m`;
		process.stdout.write(
			`\x1b[2J\x1b[H  @keyframes grow (animation, infinite alternate)\n\n  ${paint}${'█'.repeat(Math.round(width / 2))}\x1b[0m ${width.toFixed(1)}px\n\n` +
				`  transition: margin-left (toggles every 1.5s)\n\n  ${' '.repeat(Math.round(left / 2))}●  ${left.toFixed(1)}px\n\n` +
				`  doc.time ${doc.time.toFixed(0)}ms   doc.animating ${doc.animating}\n`,
		);
	};
	const loop = setInterval(tick, 16);
	process.on('SIGINT', () => {
		clearInterval(loop);
		clearInterval(toggle);
		process.stdout.write('\n');
		process.exit(0);
	});
} else {
	console.log('time    bar width  bar color            dot margin-left  rebuilt  animating');
	for (let t = 0; t <= 1800; t += 150) {
		if (t === 600) toggleDot(true); // the transition starts at the next restyle, at the current time
		const rebuilt = frame(t).length;
		const { width, color, left } = sample();
		console.log(
			`${String(t).padStart(4)}ms  ${width.toFixed(2).padStart(7)}px  ${color.padEnd(20)} ${left.toFixed(2).padStart(9)}px      ${String(rebuilt).padStart(4)}     ${doc.animating}`,
		);
	}
}
