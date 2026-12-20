// @bomb.sh/css styling a @clack/ui document, rendered by @bomb.sh/tty. Edit HTML and CSS below and save.
//
//   node --watch examples/ui.ts
//
// Full screen: the document on top, and below it the author sheet after the engine flattens it (nesting resolved,
// conditions and layers attached to each rule). Resizing re-lays out both and re-evaluates @media; the mouse drives
// :hover and `cursor`. ui owns the DOM and the frame loop (RenderApi, fps(), requestAnimationFrame); css mirrors the
// DOM into its tree, computes styles, and hands each element's packedStyle() bytes to tty's OP_OPEN_ELEMENT as is.
//
// `cursor` needs a terminal that takes OSC 22 pointer shapes (ghostty, kitty, foot, xterm 367+, or one that answers
// tty's probe). Ghostty never answers the probe; detection still finds it by TERM. TTY_POINTER_SHAPES=1 forces it on.
//
// Needs build/probe.wasm for the flattened sheet (scripts/build.sh), ../ui checked out with its deps installed, and
// ../tty-subcell built (make).
import { writeSync } from 'node:fs';
import { Dirty, State, StyleDocument } from '../src/index.ts';
import { decodeFlat, flattenProbe, R_FLAT, runFlatten, type FlatRule } from '../test/flatten.ts';
import { words } from '../test/probe.ts';
import { decode, serialize, type List, type Simple } from '../test/selectors.ts';
import { createHTMLDocument, Element, Text, type Node } from '../../ui/packages/ui/src/dom.ts';
import { RenderApi } from '../../ui/packages/ui/src/render.ts';
import { fps } from '../../ui/packages/ui/src/frame-clock.ts';
// @bomb.sh/tty from source: bombshell-dev/tty#147 (sub-cell rect edges) rebased onto main, checked out at ../tty-subcell.
// Its wire format matches main's, which the engine packs. term.render() only takes Op objects, so the
// demo drives the native renderer under createTerm() directly to splice in the engine's bytes, and resizes it with
// the native update(w, h) that term.update([{ type: 'resize' }]) wraps.
import {
	alternateBuffer,
	close,
	createInput,
	cursor,
	detectTerminal,
	fixed,
	mouseTracking,
	open,
	pack,
	settings,
	text,
	type InputEvent,
} from '../../tty-subcell/mod.ts';
import {
	createTermNative,
	POINTER_ABSENT,
	POINTER_DOWN,
	POINTER_UP,
} from '../../tty-subcell/term-native.ts';

const HTML = /* html */ `
<div class="card">
	<div class="title">@bomb.sh/css <span class="tag">→ @clack/ui → tty</span></div>
	<div class="body">@keyframes and transitions on padding, gap and color</div>
	<div class="lane"><div class="label">steps </div><div class="scanner"><div class="eye">●</div></div></div>
	<div class="lane"><div class="label">glide </div><div class="glide"><div class="puck">●</div></div></div>
	<div class="eq">
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
		<div class="band"><div class="air">▁▁</div><div class="lvl">██</div></div>
	</div>
	<div class="progress"><div class="fill">█</div><div class="rest">█</div></div>
	<div class="row">
		<div class="pulse">● live</div>
		<div class="dot">◆</div>
	</div>
</div>
`;

// No transforms yet, so motion is padding and gap. tty takes lengths as whole cells (a fractional px packs as 0), so
// every length animation moves a px at a time: steps(n) over n px, or step-end between keyframes. tty sizes an element
// without content at zero whatever its padding, so each moving part has a glyph, painted in its background color
// where it should read as solid.
const CSS = /* css */ `
@layer base, theme;

@layer base {
	.card {
		flex-direction: column;
		gap: 1px;
		padding: 1px 2px;
		border: 1px solid white;
	}
}

@layer theme {
	.card {
		border-color: #7aa2f7;
		cursor: pointer;
		animation: glow 3s ease-in-out infinite alternate;
		transition: padding 240ms steps(2);
		&:hover {
			background: #0001;
			padding: 1px 4px;
		}
		& .title { color: #c0caf5 }
		& .tag { color: #9ece6a }
		.body { color: #565f89 }
		@media (width < 60px) { animation: none; border-color: #f7768e }
	}
}

@keyframes glow {
	from { border-color: #7aa2f7 }
	to { border-color: #bb9af7 }
}

/* A scanner: the track's padding slides the eye across while its width holds at 25. */
@keyframes scan {
	from { padding-left: 0px; padding-right: 24px; color: #7dcfff }
	to { padding-left: 24px; padding-right: 0px; color: #f7768e }
}
.scanner { background: #1a1b26; animation: scan 1.6s steps(24) infinite alternate }

/* The same keyframes, eased. The host draws this one as tty transitions between whole-cell crossings (see glide()). */
@keyframes hue {
	from { background: #7dcfff }
	to { background: #f7768e }
}
.lane { gap: 1px }
.label { color: #565f89 }
.glide { background: #1a1b26; animation: scan 1.6s ease-in-out infinite alternate }
.puck { animation: hue 1.6s ease-in-out infinite alternate }

/* An equalizer: each band is seven cells tall, split between air (topped by a peak cap) and the level below it. */
@keyframes lvl {
	0%, 100% { padding-top: 1px; background: #9ece6a; color: #9ece6a }
	20% { padding-top: 4px; background: #e0af68; color: #e0af68 }
	40% { padding-top: 2px; background: #9ece6a; color: #9ece6a }
	60% { padding-top: 5px; background: #f7768e; color: #f7768e }
	80% { padding-top: 0px; background: #9ece6a; color: #9ece6a }
}
@keyframes air {
	0%, 100% { padding-top: 4px }
	20% { padding-top: 1px }
	40% { padding-top: 3px }
	60% { padding-top: 0px }
	80% { padding-top: 5px }
}
.eq { gap: 1px }
.band { flex-direction: column }
.band > * { animation: 900ms step-end infinite }
.air { padding-top: 4px; color: #c0caf5; animation-name: air }
.lvl { padding-top: 1px; background: #9ece6a; color: #9ece6a; animation-name: lvl }
.band:nth-child(2) > * { animation-duration: 700ms; animation-delay: -300ms }
.band:nth-child(3) > * { animation-duration: 1100ms; animation-delay: -800ms }
.band:nth-child(4) > * { animation-duration: 800ms; animation-delay: -100ms }
.band:nth-child(5) > * { animation-duration: 1300ms; animation-delay: -600ms }
.band:nth-child(6) > * { animation-duration: 600ms; animation-delay: -450ms }
.band:nth-child(7) > * { animation-duration: 1000ms; animation-delay: -200ms }
.band:nth-child(8) > * { animation-duration: 750ms; animation-delay: -500ms }

/* A progress bar: fill and rest trade 32 cells between them, then it starts over. */
@keyframes fill {
	from { padding-left: 0px; background: #7aa2f7; color: #7aa2f7 }
	to { padding-left: 32px; background: #9ece6a; color: #9ece6a }
}
@keyframes rest {
	from { padding-left: 32px }
	to { padding-left: 0px }
}
.fill { background: #7aa2f7; color: #7aa2f7; animation: fill 3s steps(32) infinite }
.rest { padding-left: 32px; background: #24283b; color: #24283b; animation: rest 3s steps(32) infinite }

@keyframes breathe {
	from { gap: 1px }
	to { gap: 4px }
}
.row { animation: breathe 1.2s steps(3) infinite alternate }

@keyframes pulse {
	from { color: #f7768e }
	to { color: red }
}
.pulse { animation: pulse 1.2s ease-in-out infinite alternate }

.dot { cursor: pointer; padding-left: 0px; color: #e0af68; transition: padding-left 1s steps(16) }
.dot.right { padding-left: 16px }
`;

// ui treats every element as a flex container except span; CSS's initial display is inline, so say so.
const UA = `
* { display: flex }
span, b, i, em, strong, code { display: inline }
head, title, style, script { display: none }
`;

// ---- ui: the document and the frame loop ----

const controller = new AbortController();
const { signal } = controller;
const render = new RenderApi({ signal, clock: fps(60) });
const document = createHTMLDocument((nodes) => render.request(nodes));
document.body!.innerHTML = HTML;

// Something to transition: flip .dot's class through ui's DOM, which css picks up on the next frame.
const dot = document.body!.querySelector('.dot')!;
const toggle = setInterval(() => {
	dot.setAttribute('class', dot.getAttribute('class') === 'dot' ? 'dot right' : 'dot');
}, 1500);

// ---- css: a mirror of ui's tree ----

const out = process.stdout;
const live = out.isTTY;
const size = () => ({ width: out.columns || 80, height: live ? out.rows || 24 : 60 });
let { width, height } = size();

// The viewport is the terminal, one CSS px per cell, so @media (width < 60px) means 60 columns.
const doc = new StyleDocument({ environment: { width, height } });
doc.addStyleSheet(UA, { origin: 'user-agent' });
doc.addStyleSheet(CSS);

// ---- glide: an eased @keyframes animation as linear tty transitions ----
//
// tty takes padding in whole cells, but its transitions move layout boxes as floats, and the sub-cell renderer draws a
// box's fractional edges as eighth blocks. So rather than the current value, the host sends the next whole cell the
// curve will reach, with a linear transition timed to land when the curve does: the curve, drawn as straight segments
// one cell long. A swing inside a single cell is lost; everything else is the curve.
//
// The curve comes from the engine itself: an oracle document holding only the animated element, ticked in lockstep
// with the real one (an animation's start time is the first tick after it's created), and queried ahead in time.

const SPAN = 24; // the scan keyframes' padding-left range, in px
const HORIZON = 1000; // how far ahead to look for a crossing, in ms
const STEP = 4; // the scan step before bisecting, in ms

const oracle = new StyleDocument({ environment: { width, height } });
oracle.addStyleSheet(UA, { origin: 'user-agent' });
oracle.addStyleSheet(CSS);
const oracleHtml = oracle.tree.createElement('html', 'http://www.w3.org/1999/xhtml', []);
oracle.tree.insert(0, oracleHtml, null);
const oracleGlide = oracle.tree.createElement('div', 'http://www.w3.org/1999/xhtml', [
	{ name: 'class', namespace: null, prefix: null, localName: 'class', value: 'glide' },
]);
oracle.tree.insert(oracleHtml, oracleGlide, null);

function padding(at: number): number {
	oracle.setTime(at);
	oracle.update();
	return Number.parseFloat(oracle.computedStyle(oracleGlide).getPropertyValue('padding-left'));
}

interface Segment {
	/** The whole px the puck is heading to. */
	cell: number;
	/** When the curve reaches it, in document time (ms). */
	at: number;
	/** The transition that lands it there, in seconds; 0 places it outright. */
	duration: number;
}

let segment: Segment = { cell: 0, at: -Infinity, duration: 0 };
let oracleTicks = 0;

/** The next whole px the curve reaches after `now`, and when; the current value rounded if none within the horizon. */
function crossing(now: number, value: number): Segment {
	const whole = Math.abs(value - Math.round(value)) < 1e-6;
	const lo = whole ? Math.round(value) - 1 : Math.floor(value);
	const hi = whole ? Math.round(value) + 1 : Math.ceil(value);
	// Within a hair counts: a turnaround that touches a whole px only at one instant would slip between samples.
	const out = (v: number) => v <= lo + 1e-3 || v >= hi - 1e-3;
	let before = now;
	for (let t = now + STEP; t <= now + HORIZON; t += STEP) {
		if (!out(padding(t))) {
			before = t;
			continue;
		}
		let after = t;
		for (let i = 0; i < 8; i++) {
			const mid = (before + after) / 2;
			if (out(padding(mid))) after = mid;
			else before = mid;
		}
		const reached = padding(after);
		const cell = reached - lo < hi - reached ? lo : hi;
		return { cell, at: after, duration: (after - now) / 1000 };
	}
	return { cell: Math.round(value), at: now + HORIZON, duration: 0 };
}

/** The glide's segment at the document's current time: kept until the puck lands, then the next one. */
function glide(actual: number): Segment {
	const now = doc.time;
	// An animation's start is pending until the next setTime after it's created. Querying the oracle before its
	// second tick would resolve that start early, so until then, place the puck where it is.
	if (oracleTicks < 2) return (segment = { cell: Math.round(actual), at: -Infinity, duration: 0 });
	const predicted = padding(now);
	// Before the animation starts, or if the oracle and the document ever disagree, place the puck where it is.
	if (Math.abs(predicted - actual) > 1e-3) return (segment = { cell: Math.round(actual), at: -Infinity, duration: 0 });
	if (now >= segment.at) segment = crossing(now, actual);
	padding(now); // leave the oracle at the present
	return segment;
}

const mirror = new Map<Node, number>();

function attributes(element: Element) {
	const list = element.attributes;
	return Array.from({ length: list.length }, (_, i) => list.item(i)!).map((a) => ({
		name: a.name,
		namespace: a.namespaceURI,
		prefix: a.prefix,
		localName: a.localName,
		value: a.value,
	}));
}

/** Copies ui's whole tree into the store. createRoot resets the store, running transitions included. */
function rebuild() {
	mirror.clear();
	hovered = new Set(); // the fresh store has no state
	doc.tree.createRoot(false);
	const copy = (node: Node, parent: number) => {
		let id: number;
		if (node instanceof Element) {
			id = doc.tree.createElement(node.localName, node.namespaceURI!, attributes(node));
		} else if (node instanceof Text) {
			id = doc.tree.createText(node.data);
		} else return;
		mirror.set(node, id);
		doc.tree.insert(parent, id, null);
		for (const child of node.childNodes) copy(child, id);
	};
	copy(document.documentElement!, 0);
}

/** Brings the store up to date with the nodes ui says changed: attributes and text in place, structure by rebuilding. */
function sync(changes: ReadonlySet<Node>) {
	for (const node of changes) {
		const id = mirror.get(node);
		if (id === undefined) continue;
		if (node instanceof Text) doc.tree.setData(id, node.data);
		if (!(node instanceof Element)) continue;
		if ([...node.childNodes].some((child) => !mirror.has(child))) return rebuild();
		for (const attribute of attributes(node)) doc.tree.setAttribute(id, attribute);
	}
}

// ---- tty: the native renderer, fed the engine's bytes ----

// What the terminal can do (colors, OSC 22 pointer shapes), from its environment; its probe replies refine it below.
const terminfo = live ? await detectTerminal({ signal }) : undefined;
const capabilities = {
	syncOutput: terminfo?.capabilities.syncOutput ?? false,
	pointerShape: terminfo?.capabilities.pointerShape ?? false,
	colors: terminfo?.capabilities.colors ?? 256,
	trueColor: terminfo?.capabilities.trueColor ?? true,
};
if (process.env.TTY_POINTER_SHAPES === '1') capabilities.pointerShape = true;

const term = await createTermNative(width, height, capabilities);

const ids = new WeakMap<Element, string>();
const elements = new Map<string, Element>();
let nextId = 0;
const idOf = (el: Element) => {
	let id = ids.get(el);
	if (!id) {
		ids.set(el, (id = `${el.localName}#${nextId++}`));
		elements.set(id, el);
	}
	return id;
};

const PROP_COLOR = 0x200;
const PROP_COLOR_SYMBOLIC = 0x400;

/** An inline element's own color, read back from its packed color group (tty inherits the rest itself). */
function inlineColor(bytes: Uint8Array): string | undefined {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const mask = view.getUint32(0, true);
	if (!(mask & PROP_COLOR) || mask & PROP_COLOR_SYMBOLIC) return;
	return `#${(view.getUint32(4, true) & 0xffffff).toString(16).padStart(6, '0')}`;
}

const display = (el: Element) => doc.computedStyle(mirror.get(el)!).getPropertyValue('display');
const collapse = (s: string) => s.replace(/\s+/g, ' ');

/** Writes the frame's directives into tty's transfer buffer; returns their length in words. */
function directives(): number {
	const mem = term.memory.buffer;
	const start = term.opsBuf;
	const end = start + term.opsCapacity;
	const bytes = new Uint8Array(mem);
	let o = start;
	const put = (op: Parameters<typeof pack>[0][number]) => (o += pack([op], mem, o, end) * 4);

	const inlineText = (el: Element): string =>
		[...el.childNodes]
			.map((c) =>
				c instanceof Text
					? c.data
					: c instanceof Element && display(c) !== 'none'
						? inlineText(c)
						: '',
			)
			.join('');

	const style = (el: Element, name: string) => doc.computedStyle(mirror.get(el)!).getPropertyValue(name);

	/** The glide lane: its padding at the segment's whole cell, and its puck a box that transitions there. */
	const drawGlide = (el: Element) => {
		const puck = el.firstElementChild!;
		const { cell, duration } = glide(Number.parseFloat(style(el, 'padding-left')));
		put(
			open(idOf(el), {
				layout: { padding: { left: cell, right: SPAN - cell } },
				bg: style(el, 'background-color'),
			}),
		);
		put(
			open(idOf(puck), {
				layout: { width: fixed(2), height: fixed(1) },
				bg: style(puck, 'background-color'),
				// Declared from the first frame: Clay starts a transition that appears later from the origin. A placed
				// puck gets a duration too short to see.
				transition: { duration: duration || 1e-3, easing: 'linear', properties: ['position'] },
			}),
		);
		put(close());
		put(close());
	};

	const walk = (el: Element) => {
		if (el.getAttribute('class') === 'glide') return drawGlide(el);
		const packed = doc.packedStyle(mirror.get(el)!);
		// open(id) with no properties ends in a zero mask word: overwrite it with the engine's mask and groups.
		put(open(idOf(el)));
		o -= 4;
		bytes.set(packed, o);
		o += packed.length;

		let run = '';
		const flush = () => {
			if (run.trim()) put(text(collapse(run)));
			run = '';
		};
		for (const child of el.childNodes) {
			if (child instanceof Text) run += child.data;
			if (!(child instanceof Element)) continue;
			const d = display(child);
			if (d === 'none') continue;
			if (d === 'inline') {
				flush();
				const color = inlineColor(doc.packedStyle(mirror.get(child)!));
				put(text(collapse(inlineText(child)), color ? { color } : {}));
			} else {
				flush();
				walk(child);
			}
		}
		flush();
		put(close());
	};
	put(
		open('root', {
			layout: { width: { type: 'grow' }, height: { type: 'grow' }, direction: 'ttb', gap: 1 },
		}),
	);
	walk(document.documentElement!);
	put(open('sheet', { layout: { direction: 'ttb', gap: 1 } }));
	sheet.forEach((block, i) => {
		put(open(`sheet#${i}`, { layout: { direction: 'ttb' } }));
		for (const line of block) put(text(line.text, line.attrs ? { attrs: line.attrs } : {}));
		put(close());
	});
	put(close());
	put(close());
	return (o - start) / 4;
}

// ---- the flattened sheet ----

function specificity(s: number) {
	return `(${s >> 20},${(s >> 10) & 0x3ff},${s & 0x3ff})`;
}

const probe = flattenProbe();
const count = runFlatten(probe, CSS);

/** A selector list with every `&` (written or implied) replaced by the list it stands for. */
function resolve(list: List): List {
	const simple = (s: Simple): Simple => {
		if (s.kind === 'nest') {
			const parent = resolve(decode(probe, s.parent));
			const text = serialize(parent);
			return { kind: 'raw', text: parent.selectors.length > 1 ? `:is(${text})` : text } as Simple;
		}
		if (s.kind === 'is' || s.kind === 'where' || s.kind === 'not' || s.kind === 'has')
			return { ...s, list: resolve(s.list) };
		return s;
	};
	return {
		...list,
		selectors: list.selectors.map((c) => ({
			...c,
			compounds: c.compounds.map((p) => ({ ...p, simples: p.simples.map(simple) })),
		})),
	};
}

/** Each flat rule's selector list record, in R_FLAT's order (engine/flatten.zena: header word 0 is the first rule,
 * a rule's word 0 the next and word 1 its list). decodeFlat prints `&` as written; this resolves it. */
function selectors(): string[] {
	const w = words(probe, R_FLAT);
	const out: string[] = [];
	for (let r = w[0]!; r >= 0; r = w[r]!) out.push(serialize(resolve(decode(probe, w[r + 1]!))));
	return out;
}

const BOLD = 1;
const DIM = 2;

interface Line {
	text: string;
	attrs?: number;
}

/** The heading, then one block of lines per rule. */
function printFlat(rules: FlatRule[]): Line[][] {
	const resolved = selectors();
	const blocks: Line[][] = [[{ text: `flattened sheet (${count} rules)`, attrs: BOLD }]];
	rules.forEach((r, i) => {
		const lines: Line[] = [];
		blocks.push(lines);
		const context = [
			r.layer && `@layer ${r.layer}`,
			...r.conditions.map((c) => `@${c.kind} ${c.text}`),
			r.scope && `@scope ${r.scope}`,
		].filter(Boolean);
		if (context.length) lines.push({ text: context.join(' · '), attrs: DIM });
		const note = `/* ${r.specificity.map(specificity).join(', ')}${r.nested ? ', nested declarations' : ''} */`;
		lines.push({ text: `${resolved[i]} {  ${note}` });
		for (const d of r.decls)
			lines.push({ text: `  ${d.name}: ${d.value}${d.important ? ' !important' : ''};` });
		lines.push({ text: '}' });
	});
	return blocks;
}

const sheet = printFlat(decodeFlat(probe));

// ---- input: the pointer, and the terminal's probe replies ----

/** Where the mouse is, in cells (tty's hit test reads it), or undefined before it moves. */
let pointer: { x: number; y: number; down: boolean } | undefined;
let hovered = new Set<Element>();

/** :hover is the host's to set: every element tty's last frame hit-tested under the pointer. */
function hover() {
	const next = new Set<Element>();
	for (const id of term.getPointerOverIds()) {
		const el = elements.get(id);
		if (el && mirror.has(el)) next.add(el);
	}
	let changed = false;
	for (const el of hovered) {
		if (next.has(el) || !mirror.has(el)) continue;
		doc.tree.setState(mirror.get(el)!, 0);
		changed = true;
	}
	for (const el of next) {
		if (hovered.has(el)) continue;
		doc.tree.setState(mirror.get(el)!, State.Hover);
		changed = true;
	}
	hovered = next;
	return changed;
}

function handle(events: InputEvent[]) {
	for (const event of events) {
		switch (event.type) {
			case 'keydown':
				// Raw mode: Ctrl-C arrives as a key, not SIGINT.
				if (event.ctrl && event.key === 'c') exit();
				break;
			case 'mousemove':
			case 'mousedown':
			case 'mouseup':
				pointer = {
					x: event.x,
					y: event.y,
					down: event.type !== 'mouseup' && event.type !== 'mousemove',
				};
				render.request();
				break;
			case 'capability':
				if (event.key === 'pointer-shape') capabilities.pointerShape = event.value === true;
				else if (event.key === 'colordepth') capabilities.trueColor = event.value === 'truecolor';
				else break;
				term.setCapabilities(capabilities);
				render.request();
				break;
		}
	}
}

let drawn = 0; // the document time of the last frame, for tty's transition clock

/** One frame into tty: directives in, cell and OSC 22 bytes out. */
function frame(withPointer = true) {
	// tty's transitions run on the same clock as the engine: the document time since the last frame, in seconds.
	const dt = Math.max(0, doc.time - drawn) / 1000;
	drawn = doc.time;
	const p = withPointer ? pointer : undefined;
	const state = p ? (p.down ? POINTER_DOWN : POINTER_UP) : POINTER_ABSENT;
	term.reduce(term.statePtr, term.opsBuf, directives(), 0, 1, dt, p?.x ?? 0, p?.y ?? 0, state);
	return new Uint8Array(term.memory.buffer, term.output(term.statePtr), term.length(term.statePtr));
}

// ---- run ----

const screen = settings(cursor(false), alternateBuffer(), mouseTracking());

function exit() {
	controller.abort();
	clearInterval(toggle);
	if (live) {
		// A frame without the pointer resolves the `default` shape, which resets the terminal's pointer.
		writeSync(1, frame(false)); // synchronously: process.exit doesn't wait for stream writes
		writeSync(1, screen.revert);
		process.stdin.setRawMode(false);
	}
	process.exit(0);
}
process.on('SIGINT', exit);
process.on('SIGTERM', exit);

if (live) {
	out.write(screen.apply);
	out.on('resize', () => {
		({ width, height } = size());
		term.update(width, height); // a fresh front buffer: the next frame redraws every cell
		doc.setEnvironment({ width, height });
		render.request();
	});

	const input = await createInput({ terminfo });
	let escape: ReturnType<typeof setTimeout> | undefined;
	process.stdin.setRawMode(true);
	process.stdin.on('data', (bytes: Uint8Array) => {
		clearTimeout(escape);
		const result = input.scan(bytes);
		handle(result.events);
		// A lone ESC waits to see whether a sequence follows.
		if (result.pending)
			escape = setTimeout(() => handle(input.scan().events), result.pending.delay);
	});
	out.write(terminfo!.probe);
}

const t0 = performance.now();
let ticking = false;
function tick(timestamp: number) {
	ticking = false;
	doc.setTime(timestamp - t0);
	// The oracle ticks with the document, so its animation starts on the same tick (see glide()).
	oracle.setTime(timestamp - t0);
	oracle.update();
	oracleTicks++;
}
function schedule() {
	if (ticking) return;
	ticking = true;
	render.requestAnimationFrame(tick);
}

rebuild();
schedule();

for await (const changes of render) {
	sync(changes);
	for (const node of doc.update()) doc.tree.clearDirty(node, Dirty.Build);
	out.write(frame());

	if (!live) exit();
	// Hover follows the frame tty just hit-tested; a change restyles on the next frame.
	if (pointer && hover()) render.request();
	// Transitions start inside update(), after the last setTime, so a frame with changes ticks once more to see them.
	if (doc.animating || changes.size > 0) schedule();
}
