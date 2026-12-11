/* oxlint-disable max-classes-per-file, bombshell-dev/max-params, bombshell-dev/no-generic-error -- the DOM's interfaces are one module, and their signatures and the TypeErrors they throw are WebIDL's. */
// A test DOM over slice G's tree store, enough for the upstream WPT CSS suites: the store is the tree (every read
// goes to it), DOM objects are views over node ids, and stylesheets come from <style> elements through the CSSOM in
// src/cssom/. Not a product: it exists so WPT exercises the real store, matcher and cascade.
import { serialize } from '@bomb.sh/html/sink';
import { parse as parseTree, parseFragment as parseFragmentTree } from '@bomb.sh/html';
import type { ChildNode as HtmlNode } from '@bomb.sh/html';
import { computedStyle } from '../../src/cssom/computed.ts';
import type { ComputeHost } from '../../src/cssom/computed.ts';
import { compileContainer, serializeMedia } from '../../src/cssom/compile.ts';
import { conditionsText } from '../../src/cssom/container.ts';
import { CSS, registerProperty } from '../../src/cssom/css.ts';
import { CSSStyleProperties, loadDecls } from '../../src/cssom/declaration.ts';
import {
	AnimationHost,
	animateElement,
	bindAnimations,
	documentAnimations,
	elementAnimations,
} from '../../src/cssom/animations.ts';
import type { Animation, AnimationEnv, DocumentTimeline } from '../../src/cssom/animations.ts';
import { Engine, Origin, R_MOUT } from '../../src/cssom/engine.ts';
import { indexed } from '../../src/cssom/indexed.ts';
import { createSheet, setSheetHost, setSheetOwner, sheetText } from '../../src/cssom/rules.ts';
import type { CSSStyleSheet } from '../../src/cssom/rules.ts';
import { State, Tree } from '../../src/tree-source.ts';
import { addListener, dispatch, removeListener } from './events.ts';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
	formElements,
	formOwner,
	inputType,
	isValid,
	multiOf,
	resetMulti,
	sanitize,
	ValidityState,
	willValidate,
} from './forms.ts';
import type { Control } from './forms.ts';
import { Layout } from './layout.ts';
import { parseXml } from './xml.ts';
import { PreferenceManager } from './preferences.ts';

// ---- Style sheet loading ----

/** The test server's origin, and the checkout it serves. */
const ORIGIN = 'https://web-platform.test';
const WPT_ROOT = process.env['WPT_HARNESS']
	? pathToFileURL(`${process.env['WPT_HARNESS']}/wpt/`)
	: null;

/** An encoding label's encoding name, or null for a label TextDecoder doesn't know. */
function encodingOf(label: string): string | null {
	try {
		return new TextDecoder(label.trim()).encoding;
	} catch {
		return null;
	}
}

/**
 * CSS Syntax 3's decode of a style sheet's bytes (§3.2): a BOM, else the HTTP charset (from the WPT server's
 * `.headers` file), else an `@charset` rule (UTF-16 labels meaning UTF-8), else the environment encoding (the
 * document's), else UTF-8.
 */
function decodeSheet(bytes: Buffer, http: string | null, environment: string | null): string {
	const bom: [number[], string][] = [
		[[0xef, 0xbb, 0xbf], 'utf-8'],
		[[0xfe, 0xff], 'utf-16be'],
		[[0xff, 0xfe], 'utf-16le'],
	];
	for (const [mark, encoding] of bom)
		if (mark.every((b, i) => bytes[i] === b)) return new TextDecoder(encoding).decode(bytes);
	let encoding = http === null ? null : encodingOf(http);
	if (encoding === null) {
		const m = /^@charset "([^"]*)";/.exec(bytes.subarray(0, 1024).toString('latin1'));
		if (m) {
			encoding = encodingOf(m[1]!);
			if (encoding === 'utf-16be' || encoding === 'utf-16le') encoding = 'utf-8';
		}
	}
	if (encoding === null && environment !== null) encoding = encodingOf(environment);
	return new TextDecoder(encoding ?? 'utf-8').decode(bytes);
}

/** The charset of a file's `Content-Type` in its WPT `.headers` file, or null. */
function httpCharset(file: string): string | null {
	if (!existsSync(`${file}.headers`)) return null;
	const m = /^content-type:.*;\s*charset=([^;\s]+)/im.exec(readFileSync(`${file}.headers`, 'utf8'));
	return m ? m[1]!.replace(/^"|"$/g, '') : null;
}

/**
 * A style sheet's text, for a `data:` URL or a file the test server serves from the WPT checkout; null when there is
 * none (the fetch fails). environment: the referring document's encoding.
 */
export function loadSheet(href: string, environment: string | null = null): string | null {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return null;
	}
	if (url.protocol === 'data:') {
		const comma = href.indexOf(',');
		if (comma < 0) return null;
		const head = href.slice(5, comma);
		const body = href.slice(comma + 1);
		try {
			return head.endsWith(';base64')
				? Buffer.from(decodeURIComponent(body), 'base64').toString('utf8')
				: decodeURIComponent(body);
		} catch {
			return null;
		}
	}
	if (url.origin !== ORIGIN || !WPT_ROOT) return null;
	const fileURL = new URL(`.${url.pathname}`, WPT_ROOT);
	if (!fileURL.href.startsWith(WPT_ROOT.href)) return null;
	const file = fileURLToPath(fileURL);
	if (!existsSync(file)) return null;
	try {
		return decodeSheet(readFileSync(file), httpCharset(file), environment);
	} catch {
		return null;
	}
}

setSheetHost({
	base: () => (globalThis as { location?: { href: string } }).location?.href ?? 'about:blank',
	load: loadSheet,
});

/** HTML's style sheet ready steps for an element whose sheet has loaded: a `load` event, once the task is done. */
function fireSheetLoad(el: HTMLElement & { onload: ((e: Event) => unknown) | null }): void {
	setTimeout(() => {
		if (!el.isConnected) return;
		const event = new Event('load');
		el.dispatchEvent(event);
		el.onload?.call(el, event);
	}, 0);
}

export const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** ASCII lowercase (DOM Standard): only A-Z fold, so the Kelvin sign stays. */
function asciiLower(s: string): string {
	return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}
const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const K_DOCUMENT = 0;
const K_FRAGMENT = 1;
const K_ELEMENT = 2;
const K_TEXT = 3;
const K_COMMENT = 4;
const K_DOCTYPE = 5;
const K_PI = 6;

// A small user-agent sheet: what CSS tests read back most (display), so computed values look like a browser's.
const UA_SHEET = `
html, address, blockquote, body, center, dialog, div, figure, figcaption, footer, form, header, hr, legend, listing,
main, p, plaintext, pre, search, xmp, article, aside, h1, h2, h3, h4, h5, h6, hgroup, nav, section, dir, dd, dl, dt,
menu, ol, ul, fieldset, details, summary, optgroup { display: block; }
li { display: list-item; }
head, link, meta, script, style, title, template, area, base, basefont, datalist, noembed, noframes, param, rp,
[hidden] { display: none; }
table { display: table; }
:focus-visible { outline: auto 1px; }
:link { color: LinkText; }
:visited { color: VisitedText; }
:any-link:active { color: ActiveText; }
mark { background-color: Mark; color: MarkText; }
[dir]:dir(ltr), bdi:dir(ltr), input[type=tel i]:dir(ltr) { direction: ltr; }
[dir]:dir(rtl), bdi:dir(rtl), input[type=tel i]:dir(rtl) { direction: rtl; }
input, select, textarea { color: FieldText; background-color: Field; }
button, input:is([type=button i], [type=submit i], [type=reset i], [type=color i]) {
	color: ButtonText; background-color: ButtonFace; border-color: ButtonBorder;
}
`;

// ---- Events ----

class EventTargetBase {
	addEventListener(
		type: string,
		callback: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions,
	): void {
		addListener(this, String(type), callback, options);
	}

	removeEventListener(
		type: string,
		callback: EventListenerOrEventListenerObject | null,
		options?: boolean | EventListenerOptions,
	): void {
		removeListener(this, String(type), callback, options);
	}

	dispatchEvent(event: Event): boolean {
		return dispatch(event, eventPath(this));
	}
}

function eventPath(target: object): object[] {
	const path: object[] = [target];
	if (target instanceof Node) {
		for (let p = target._parentIncl(); p; p = p._parentIncl()) path.push(p);
		const top = path[path.length - 1];
		if (top instanceof Document && top.defaultView) path.push(top.defaultView);
	}
	return path;
}

// ---- Mutation observers (DOM §4.3): attribute records ----

interface ObserveOptions {
	attributes?: boolean;
	attributeOldValue?: boolean;
	attributeFilter?: string[];
	childList?: boolean;
	characterData?: boolean;
	characterDataOldValue?: boolean;
	subtree?: boolean;
}

interface Registration {
	observer: MutationObserver;
	options: ObserveOptions;
}

const registrations = new WeakMap<object, Registration[]>();

export class MutationRecord {
	readonly type: string;
	readonly target: Node;
	readonly attributeName: string | null;
	readonly attributeNamespace: string | null;
	readonly oldValue: string | null;
	readonly addedNodes: Node[] = [];
	readonly removedNodes: Node[] = [];
	readonly previousSibling: Node | null = null;
	readonly nextSibling: Node | null = null;

	/** @internal */
	constructor(init: {
		type: string;
		target: Node;
		name: string;
		namespace: string | null;
		oldValue: string | null;
	}) {
		this.type = init.type;
		this.target = init.target;
		this.attributeName = init.name;
		this.attributeNamespace = init.namespace;
		this.oldValue = init.oldValue;
	}
}

export class MutationObserver {
	readonly #callback: (records: MutationRecord[], observer: MutationObserver) => void;
	#records: MutationRecord[] = [];
	readonly #targets = new Set<object>();
	#scheduled = false;

	constructor(callback: (records: MutationRecord[], observer: MutationObserver) => void) {
		if (typeof callback !== 'function')
			throw new TypeError('MutationObserver: the callback is not a function');
		this.#callback = callback;
	}

	observe(target: Node, options: ObserveOptions = {}): void {
		const o = { ...options };
		if (
			(o.attributeOldValue !== undefined || o.attributeFilter !== undefined) &&
			o.attributes === undefined
		)
			o.attributes = true;
		if (o.characterDataOldValue !== undefined && o.characterData === undefined)
			o.characterData = true;
		if (!o.childList && !o.attributes && !o.characterData)
			throw new TypeError('MutationObserver: observe needs childList, attributes or characterData');
		if (o.attributeOldValue && !o.attributes)
			throw new TypeError('MutationObserver: attributeOldValue needs attributes');
		const list = (registrations.get(target) ?? []).filter((r) => r.observer !== this);
		list.push({ observer: this, options: o });
		registrations.set(target, list);
		this.#targets.add(target);
	}

	disconnect(): void {
		for (const t of this.#targets) {
			const list = registrations.get(t);
			if (list)
				registrations.set(
					t,
					list.filter((r) => r.observer !== this),
				);
		}
		this.#targets.clear();
		this.#records = [];
	}

	takeRecords(): MutationRecord[] {
		const r = this.#records;
		this.#records = [];
		return r;
	}

	/** @internal Queues a record, and the notification of the observer in a microtask. */
	_enqueue(record: MutationRecord): void {
		this.#records.push(record);
		if (this.#scheduled) return;
		this.#scheduled = true;
		queueMicrotask(() => {
			this.#scheduled = false;
			const records = this.takeRecords();
			if (records.length > 0) this.#callback.call(this, records, this);
		});
	}
}

/** DOM's queue a mutation record of an attribute change on target, for the observers interested in it. */
function queueAttributeRecord(
	target: Node,
	name: string,
	namespace: string | null,
	oldValue: string | null,
): void {
	const interested = new Map<MutationObserver, string | null>();
	for (let node: Node | null = target; node; node = node.parentNode) {
		for (const { observer, options } of registrations.get(node) ?? []) {
			if (node !== target && !options.subtree) continue;
			if (!options.attributes) continue;
			if (
				options.attributeFilter &&
				(namespace !== null || !options.attributeFilter.includes(name))
			)
				continue;
			if (!interested.has(observer) || options.attributeOldValue)
				interested.set(
					observer,
					options.attributeOldValue ? oldValue : (interested.get(observer) ?? null),
				);
		}
	}
	for (const [observer, old] of interested)
		observer._enqueue(
			new MutationRecord({ type: 'attributes', target, name, namespace, oldValue: old }),
		);
}

// ---- Nodes ----

/** Every node of a document, by store id. */
type Registry = Map<number, Node>;

export class Node extends EventTargetBase {
	static readonly ELEMENT_NODE = 1;
	static readonly ATTRIBUTE_NODE = 2;
	static readonly TEXT_NODE = 3;
	static readonly CDATA_SECTION_NODE = 4;
	static readonly PROCESSING_INSTRUCTION_NODE = 7;
	static readonly COMMENT_NODE = 8;
	static readonly DOCUMENT_NODE = 9;
	static readonly DOCUMENT_TYPE_NODE = 10;
	static readonly DOCUMENT_FRAGMENT_NODE = 11;
	static readonly DOCUMENT_POSITION_DISCONNECTED = 1;
	static readonly DOCUMENT_POSITION_PRECEDING = 2;
	static readonly DOCUMENT_POSITION_FOLLOWING = 4;
	static readonly DOCUMENT_POSITION_CONTAINS = 8;
	static readonly DOCUMENT_POSITION_CONTAINED_BY = 16;
	/** @internal */
	_doc!: Document;
	/** @internal */
	_id!: number;

	/** @internal Nodes are made by their document (`pending` names the store node), or are the document itself. */
	constructor() {
		super();
		const p = pending;
		pending = null;
		if (p) {
			this._doc = p[0];
			this._id = p[1];
			p[0]._nodes.set(p[1], this);
		} else {
			this._doc = this as unknown as Document;
			this._id = 0;
		}
	}

	get nodeType(): number {
		return [9, 11, 1, 3, 8, 10, 7][this._kind()]!;
	}

	_nodeName(): string {
		return '';
	}

	get nodeName(): string {
		return this._nodeName();
	}

	/** @internal */
	_kind(): number {
		return this._doc._x.nodeKind(this._id);
	}

	get ownerDocument(): Document | null {
		return this instanceof Document ? null : this._doc;
	}

	get parentNode(): Node | null {
		return this._doc._node(this._doc._x.nodeParent(this._id));
	}

	get parentElement(): Element | null {
		const p = this.parentNode;
		return p instanceof Element ? p : null;
	}

	/** @internal HTML's focus fixup, before this node is removed: the focused element in it loses focus, no events. */
	_unfocusRemoved(): void {
		// Leaving the document also takes a modal dialog or an open popover out of the top layer.
		if (this instanceof Element)
			for (const e of [this, ...this._descendants()])
				if (e instanceof Element && e._topLayer())
					e._setState(State.Modal | State.PopoverOpen, false);
		const focused = this._doc._focused;
		if (!focused) return;
		for (let n: Node | null = focused; n; n = n._parentIncl())
			if (n === this) {
				focused._focusBits(false);
				this._doc._focused = null;
				return;
			}
	}

	/** @internal The shadow-including parent: a shadow root's is its host. */
	_parentIncl(): Node | null {
		return this.parentNode ?? (this instanceof ShadowRoot ? this.host : null);
	}

	get firstChild(): Node | null {
		return this._doc._node(this._doc._x.nodeFirst(this._id));
	}

	get lastChild(): Node | null {
		return this._doc._node(this._doc._x.nodeLast(this._id));
	}

	get previousSibling(): Node | null {
		return this._doc._node(this._doc._x.nodePrev(this._id));
	}

	get nextSibling(): Node | null {
		return this._doc._node(this._doc._x.nodeNext(this._id));
	}

	get childNodes(): NodeList {
		return new NodeList(() => this._children());
	}

	/** @internal */
	_children(): Node[] {
		const out: Node[] = [];
		for (let c = this.firstChild; c; c = c.nextSibling) out.push(c);
		return out;
	}

	get isConnected(): boolean {
		return this.getRootNode({ composed: true }) instanceof Document;
	}

	get nodeValue(): string | null {
		return null;
	}

	set nodeValue(_: string | null) {}

	get textContent(): string | null {
		return null;
	}

	set textContent(_: string | null) {}

	get baseURI(): string {
		return this._doc._address?.base ?? this._doc.URL;
	}

	hasChildNodes(): boolean {
		return this.firstChild !== null;
	}

	getRootNode(options?: { composed?: boolean }): Node {
		const root = this.parentNode?.getRootNode() ?? this;
		return options?.composed && root instanceof ShadowRoot ? root.host.getRootNode(options) : root;
	}

	contains(other: Node | null): boolean {
		for (let n: Node | null = other; n; n = n.parentNode) if (n === this) return true;
		return false;
	}

	compareDocumentPosition(other: Node): number {
		if (other === this) return 0;
		if (this.getRootNode() !== other.getRootNode()) return 1 | 32 | (this._id < other._id ? 4 : 2);
		if (this.contains(other)) return 16 | 4;
		if (other.contains(this)) return 8 | 2;
		const order = (n: Node) => {
			const chain: Node[] = [];
			for (let x: Node | null = n; x; x = x.parentNode) chain.unshift(x);
			return chain;
		};
		const a = order(this);
		const b = order(other);
		let i = 0;
		while (a[i] === b[i]) i++;
		const siblings = a[i - 1]!._children();
		return siblings.indexOf(a[i]!) < siblings.indexOf(b[i]!) ? 4 : 2;
	}

	isSameNode(other: Node | null): boolean {
		return other === this;
	}

	isEqualNode(other: Node | null): boolean {
		if (!other || other.nodeType !== this.nodeType || other.nodeName !== this.nodeName)
			return false;
		if (this.nodeValue !== other.nodeValue) return false;
		const a = this._children();
		const b = other._children();
		return a.length === b.length && a.every((c, i) => c.isEqualNode(b[i]!));
	}

	appendChild<T extends Node>(child: T): T {
		return this.insertBefore(child, null);
	}

	insertBefore<T extends Node>(child: T, ref: Node | null): T {
		if (child instanceof DocumentFragment) {
			for (const c of child._children()) this.insertBefore(c, ref);
			return child;
		}
		this._checkInsert(child, ref);
		const doc = this._doc;
		const old = child.parentNode;
		if (ref === child) ref = child.nextSibling;
		if (old) child._unfocusRemoved();
		doc._tree.insert(this._id, child._id, ref ? ref._id : null);
		doc._mutated();
		if (old !== this) child._inserted();
		connectCustom(child);
		return child;
	}

	/** @internal */
	_checkInsert(child: Node, ref: Node | null): void {
		if (!(child instanceof Node)) throw new TypeError('Not a node');
		if (child._doc !== this._doc)
			throw new DOMException('Nodes from another document are not supported', 'NotSupportedError');
		if (child.contains(this))
			throw new DOMException('The new child contains the parent', 'HierarchyRequestError');
		if (ref && ref.parentNode !== this)
			throw new DOMException('The reference is not a child', 'NotFoundError');
		if (child instanceof Document || this instanceof CharacterData)
			throw new DOMException('Invalid hierarchy', 'HierarchyRequestError');
	}

	removeChild<T extends Node>(child: T): T {
		if (!child || child.parentNode !== this) throw new DOMException('Not a child', 'NotFoundError');
		child._unfocusRemoved();
		this._doc._tree.remove(child._id);
		this._doc._mutated();
		for (const e of child instanceof Element
			? [child, ...child._descendants()]
			: child._descendants())
			if (
				e instanceof HTMLStyleElement ||
				e instanceof HTMLLinkElement ||
				e instanceof HTMLIFrameElement
			)
				e._detach();
		return child;
	}

	replaceChild<T extends Node>(child: Node, old: T): T {
		if (old.parentNode !== this) throw new DOMException('Not a child', 'NotFoundError');
		const next = old.nextSibling === child ? child.nextSibling : old.nextSibling;
		this.removeChild(old);
		this.insertBefore(child, next);
		return old;
	}

	cloneNode(deep = false): Node {
		const copy = this._cloneSelf();
		if (deep) for (const c of this._children()) copy.appendChild(c.cloneNode(true));
		return copy;
	}

	/** @internal */
	_cloneSelf(): Node {
		throw new DOMException('Cannot clone this node', 'NotSupportedError');
	}

	/** @internal Called when the node is inserted under a new parent. */
	_inserted(): void {}

	normalize(): void {
		for (const c of this._children()) {
			if (c instanceof Text) {
				if (c.data === '') {
					this.removeChild(c);
					continue;
				}
				let n = c.nextSibling;
				while (n instanceof Text) {
					c.data += n.data;
					const next = n.nextSibling;
					this.removeChild(n);
					n = next;
				}
			} else c.normalize();
		}
	}

	// ---- ParentNode ----

	get children(): HTMLCollection {
		return new HTMLCollection(() =>
			this._children().filter((c): c is Element => c instanceof Element),
		);
	}

	get childElementCount(): number {
		return this.children.length;
	}

	get firstElementChild(): Element | null {
		return this._children().find((c): c is Element => c instanceof Element) ?? null;
	}

	get lastElementChild(): Element | null {
		return this._children().findLast((c): c is Element => c instanceof Element) ?? null;
	}

	append(...nodes: (Node | string)[]): void {
		for (const n of nodes)
			this.appendChild(typeof n === 'string' ? this._doc.createTextNode(n) : n);
	}

	prepend(...nodes: (Node | string)[]): void {
		const first = this.firstChild;
		for (const n of nodes)
			this.insertBefore(typeof n === 'string' ? this._doc.createTextNode(n) : n, first);
	}

	replaceChildren(...nodes: (Node | string)[]): void {
		for (const c of this._children()) this.removeChild(c);
		this.append(...nodes);
	}

	querySelector(selectors: string): Element | null {
		return this.querySelectorAll(selectors)[0] ?? null;
	}

	querySelectorAll(selectors: string): NodeList & Element[] {
		const doc = this._doc;
		const list = doc._selector(selectors);
		const x = doc._x;
		const n = doc._engine.check('querySelectorAll', x.probeQueryAll(list, this._id));
		const ids = doc._engine.words(15).slice(0, n);
		const nodes = Array.from(ids, (id) => doc._node(id) as Element);
		return new NodeList(() => nodes) as NodeList & Element[];
	}

	getElementsByTagName(name: string): HTMLCollection {
		return new HTMLCollection(() =>
			this._descendants().filter(
				(e) =>
					name === '*' ||
					e.localName === name ||
					(e.namespaceURI === HTML_NS && e.localName === asciiLower(name)),
			),
		);
	}

	getElementsByClassName(names: string): HTMLCollection {
		const wanted = String(names)
			.split(/[\t\n\f\r ]+/)
			.filter(Boolean);
		return new HTMLCollection(() =>
			wanted.length === 0
				? []
				: this._descendants().filter((e) => wanted.every((w) => e.classList.contains(w))),
		);
	}

	/** @internal */
	_descendants(): Element[] {
		const out: Element[] = [];
		const walk = (n: Node) => {
			for (const c of n._children()) {
				if (c instanceof Element) out.push(c);
				walk(c);
			}
		};
		walk(this);
		return out;
	}

	// ---- ChildNode ----

	remove(): void {
		this.parentNode?.removeChild(this);
	}

	before(...nodes: (Node | string)[]): void {
		const p = this.parentNode;
		if (!p) return;
		for (const n of nodes)
			p.insertBefore(typeof n === 'string' ? this._doc.createTextNode(n) : n, this);
	}

	after(...nodes: (Node | string)[]): void {
		const p = this.parentNode;
		if (!p) return;
		const next = this.nextSibling;
		for (const n of nodes)
			p.insertBefore(typeof n === 'string' ? this._doc.createTextNode(n) : n, next);
	}

	replaceWith(...nodes: (Node | string)[]): void {
		const p = this.parentNode;
		if (!p) return;
		const next = this.nextSibling;
		p.removeChild(this);
		for (const n of nodes)
			p.insertBefore(typeof n === 'string' ? this._doc.createTextNode(n) : n, next);
	}
}

for (const [k, v] of Object.entries({
	ELEMENT_NODE: 1,
	ATTRIBUTE_NODE: 2,
	TEXT_NODE: 3,
	CDATA_SECTION_NODE: 4,
	PROCESSING_INSTRUCTION_NODE: 7,
	COMMENT_NODE: 8,
	DOCUMENT_NODE: 9,
	DOCUMENT_TYPE_NODE: 10,
	DOCUMENT_FRAGMENT_NODE: 11,
})) {
	Object.defineProperty(Node.prototype, k, { value: v, enumerable: true });
}

export class NodeList {
	constructor(nodes: () => Node[]) {
		const proxy = indexed(this, { length: () => nodes().length, item: (i) => nodes()[i] });
		lists.set(proxy, nodes);
		return proxy;
	}

	get length(): number {
		return lists.get(this)!().length;
	}

	item(i: number): Node | null {
		return lists.get(this)!()[i] ?? null;
	}

	forEach(cb: (n: Node, i: number, list: NodeList) => void, thisArg?: unknown): void {
		lists.get(this)!().forEach((n, i) => cb.call(thisArg, n, i, this));
	}

	[Symbol.iterator](): Iterator<Node> {
		return lists.get(this)!()[Symbol.iterator]();
	}

	entries(): IterableIterator<[number, Node]> {
		return lists.get(this)!().entries();
	}

	keys(): IterableIterator<number> {
		return lists.get(this)!().keys();
	}

	values(): IterableIterator<Node> {
		return lists.get(this)!().values();
	}
}

const lists = new WeakMap<object, () => Node[]>();

export class HTMLCollection {
	constructor(elements: () => Element[]) {
		const proxy = indexed(this, { length: () => elements().length, item: (i) => elements()[i] });
		const named = new Proxy(proxy, {
			get(t, key, receiver) {
				if (typeof key === 'string' && !(key in t) && !/^\d+$/.test(key))
					return elements().find((e) => e.id === key || e.getAttribute('name') === key);
				return Reflect.get(t, key, receiver);
			},
		});
		lists.set(named, elements);
		return named;
	}

	get length(): number {
		return lists.get(this)!().length;
	}

	item(i: number): Element | null {
		return (lists.get(this)!()[i] as Element) ?? null;
	}

	namedItem(name: string): Element | null {
		return (
			(lists.get(this)!() as Element[]).find(
				(e) => e.id === name || e.getAttribute('name') === name,
			) ?? null
		);
	}

	[Symbol.iterator](): Iterator<Node> {
		return lists.get(this)!()[Symbol.iterator]();
	}
}

// ---- Character data ----

export class CharacterData extends Node {
	get data(): string {
		return this._doc._tree.source.data(this._id);
	}

	set data(value: string) {
		this._doc._tree.setData(this._id, value === null ? '' : String(value));
		this._doc._mutated();
	}

	get length(): number {
		return this.data.length;
	}

	override get nodeValue(): string {
		return this.data;
	}

	override set nodeValue(v: string | null) {
		this.data = v ?? '';
	}

	override get textContent(): string {
		return this.data;
	}

	override set textContent(v: string | null) {
		this.data = v ?? '';
	}

	appendData(s: string): void {
		this.data += s;
	}

	insertData(offset: number, s: string): void {
		const d = this.data;
		this.data = d.slice(0, offset) + s + d.slice(offset);
	}

	deleteData(offset: number, count: number): void {
		const d = this.data;
		this.data = d.slice(0, offset) + d.slice(offset + count);
	}

	replaceData(offset: number, count: number, s: string): void {
		const d = this.data;
		this.data = d.slice(0, offset) + s + d.slice(offset + count);
	}

	substringData(offset: number, count: number): string {
		return this.data.slice(offset, offset + count);
	}

	get previousElementSibling(): Element | null {
		for (let n = this.previousSibling; n; n = n.previousSibling) if (n instanceof Element) return n;
		return null;
	}

	get nextElementSibling(): Element | null {
		for (let n = this.nextSibling; n; n = n.nextSibling) if (n instanceof Element) return n;
		return null;
	}
}

export class Text extends CharacterData {
	constructor(data = '') {
		if (!pending) {
			const doc = currentDocument();
			pending = [doc, doc._tree.createText(String(data))];
		}
		super();
	}

	override _nodeName(): string {
		return '#text';
	}

	override _cloneSelf(): Node {
		return this._doc.createTextNode(this.data);
	}

	get wholeText(): string {
		return this.data;
	}

	splitText(offset: number): Text {
		const d = this.data;
		const rest = this._doc.createTextNode(d.slice(offset));
		this.data = d.slice(0, offset);
		this.parentNode?.insertBefore(rest, this.nextSibling);
		return rest;
	}
}

export class Comment extends CharacterData {
	constructor(data = '') {
		if (!pending) {
			const doc = currentDocument();
			pending = [doc, doc._tree.createComment(String(data))];
		}
		super();
	}

	override _nodeName(): string {
		return '#comment';
	}

	override _cloneSelf(): Node {
		return this._doc.createComment(this.data);
	}
}

export class ProcessingInstruction extends CharacterData {
	override _nodeName(): string {
		return this.target;
	}

	get target(): string {
		return this._doc._tree.source.name(this._id);
	}

	override _cloneSelf(): Node {
		return this._doc.createProcessingInstruction(this.target, this.data);
	}
}

export class DocumentType extends Node {
	override _nodeName(): string {
		return this.name;
	}

	get name(): string {
		return this._doc._tree.source.name(this._id);
	}

	get publicId(): string {
		return this._doc._tree.source.data(this._id);
	}

	get systemId(): string {
		const x = this._doc._x;
		return this._doc._engine.text(x.nodeSystemAddr(this._id), x.nodeSystemLen(this._id));
	}
}

export class DocumentFragment extends Node {
	constructor() {
		if (!pending) {
			const doc = currentDocument();
			pending = [doc, doc._fragment()];
		}
		super();
	}

	override _nodeName(): string {
		return '#document-fragment';
	}

	override get textContent(): string {
		return this._descendantText();
	}

	/** @internal */
	_descendantText(): string {
		let out = '';
		const walk = (n: Node) => {
			for (const c of n._children()) {
				if (c instanceof Text) out += c.data;
				else walk(c);
			}
		};
		walk(this);
		return out;
	}

	getElementById(id: string): Element | null {
		return this._descendants().find((e) => e.id === id) ?? null;
	}

	override _cloneSelf(): Node {
		return this._doc.createDocumentFragment();
	}
}

/** A shadow root (DOM §4.8): a fragment the store hangs off its host. */
export class ShadowRoot extends DocumentFragment {
	/** @internal */
	_mode: 'open' | 'closed' = 'open';
	#adopted: CSSStyleSheet[] = [];
	delegatesFocus = false;
	slotAssignment = 'named';

	get host(): Element {
		return this._doc._node(this._doc._tree.host(this._id)) as Element;
	}

	get mode(): string {
		return this._mode;
	}

	get innerHTML(): string {
		return serialize(this._id, { source: this._doc._tree.source });
	}

	set innerHTML(html: string) {
		for (const c of this._children()) this.removeChild(c);
		const fragment = parseFragmentTree(String(html), { context: 'div', scripting: true });
		for (const c of fragment.children) this.appendChild(this._doc._build(c));
	}

	get activeElement(): Element | null {
		let f = this._doc._focused;
		while (f) {
			const r = f.getRootNode();
			if (r === this) return f;
			f = r instanceof ShadowRoot ? r.host : null;
		}
		return null;
	}

	/** The sheets of this tree's <style> elements, in tree order. */
	get styleSheets(): CSSStyleSheet[] {
		return this._descendants()
			.filter((e): e is HTMLStyleElement => e instanceof HTMLStyleElement)
			.map((e) => e.sheet)
			.filter((sheet): sheet is CSSStyleSheet => sheet !== null);
	}

	get adoptedStyleSheets(): CSSStyleSheet[] {
		return [...this.#adopted];
	}

	set adoptedStyleSheets(sheets: CSSStyleSheet[]) {
		for (const sheet of this.#adopted) setSheetOwner(sheet, null);
		this.#adopted = [...sheets];
		for (const sheet of this.#adopted)
			setSheetOwner(sheet, { node: null, changed: () => this._doc._sheetsChanged() });
		this._doc._sheetsChanged();
	}

	override _cloneSelf(): Node {
		throw new DOMException('Shadow roots cannot be cloned', 'NotSupportedError');
	}
}

/** The elements that can host a shadow root (DOM's attachShadow), besides custom elements. */
const SHADOW_HOSTS = new Set(
	'article aside blockquote body div footer h1 h2 h3 h4 h5 h6 header main nav p section span'.split(
		' ',
	),
);

/** Whether name is a valid custom element name, loosely: a lowercase letter first, a hyphen, no uppercase. */
const isCustomName = (name: string) => /^[a-z][^A-Z]*-[^A-Z]*$/.test(name);

export class FocusEvent extends Event {
	readonly relatedTarget: EventTarget | null;
	constructor(type: string, init: FocusEventInit = {}) {
		super(type, init);
		this.relatedTarget = init.relatedTarget ?? null;
	}
}

// ---- Elements ----

class Attr {
	readonly namespaceURI: string | null;
	readonly prefix: string | null;
	readonly localName: string;
	readonly value: string;
	readonly ownerElement: Element;
	constructor(
		a: { namespace: string | null; prefix: string | null; localName: string; value: string },
		owner: Element,
	) {
		this.namespaceURI = a.namespace;
		this.prefix = a.prefix;
		this.localName = a.localName;
		this.value = a.value;
		this.ownerElement = owner;
	}

	get name(): string {
		return this.prefix ? `${this.prefix}:${this.localName}` : this.localName;
	}

	get nodeName(): string {
		return this.name;
	}

	get nodeValue(): string {
		return this.value;
	}

	get specified(): boolean {
		return true;
	}
}

// A token list's element and attribute, keyed by the proxy `indexed` returns: private fields don't reach through it.
const tokenLists = new WeakMap<object, { el: Element; attr: string }>();

function tokensOf(list: object): string[] {
	const { el, attr } = tokenLists.get(list)!;
	return [...new Set((el.getAttribute(attr) ?? '').split(/[\t\n\f\r ]+/).filter(Boolean))];
}

function writeTokens(list: object, tokens: string[]): void {
	const { el, attr } = tokenLists.get(list)!;
	el.setAttribute(attr, tokens.join(' '));
}

export class DOMTokenList {
	constructor(el: Element, attr: string) {
		const proxy: DOMTokenList = indexed(this, {
			length: () => tokensOf(proxy).length,
			item: (i) => tokensOf(proxy)[i],
		});
		tokenLists.set(proxy, { el, attr });
		return proxy;
	}

	get length(): number {
		return tokensOf(this).length;
	}

	get value(): string {
		return tokenLists.get(this)!.el.getAttribute(tokenLists.get(this)!.attr) ?? '';
	}

	set value(v: string) {
		tokenLists.get(this)!.el.setAttribute(tokenLists.get(this)!.attr, v);
	}

	item(i: number): string | null {
		return tokensOf(this)[i] ?? null;
	}

	contains(t: string): boolean {
		return tokensOf(this).includes(String(t));
	}

	add(...tokens: string[]): void {
		const t = tokensOf(this);
		for (const x of tokens) if (!t.includes(x)) t.push(x);
		writeTokens(this, t);
	}

	remove(...tokens: string[]): void {
		writeTokens(
			this,
			tokensOf(this).filter((x) => !tokens.includes(x)),
		);
	}

	toggle(token: string, force?: boolean): boolean {
		const has = this.contains(token);
		if (has && force !== true) {
			this.remove(token);
			return false;
		}
		if (!has && force !== false) {
			this.add(token);
			return true;
		}
		return has;
	}

	replace(token: string, next: string): boolean {
		const t = tokensOf(this);
		const i = t.indexOf(token);
		if (i < 0) return false;
		t[i] = next;
		writeTokens(this, [...new Set(t)]);
		return true;
	}

	forEach(cb: (t: string, i: number) => void): void {
		tokensOf(this).forEach(cb);
	}

	[Symbol.iterator](): Iterator<string> {
		return tokensOf(this)[Symbol.iterator]();
	}

	toString(): string {
		return this.value;
	}
}

export class Element extends Node {
	#style: CSSStyleProperties | undefined;
	#writingStyle = false;
	#classList: DOMTokenList | undefined;

	animate(keyframes: unknown, options?: unknown): Animation {
		return animateElement(this, keyframes, options);
	}

	getAnimations(options?: { subtree?: boolean }): Animation[] {
		return elementAnimations(this, options);
	}

	/** Element.matchContainer (tentative, w3c/csswg-drafts#13551): a container query list evaluated for this element. */
	matchContainer(query: string): ContainerQueryList {
		return new ContainerQueryList(this, String(query));
	}

	get localName(): string {
		return this._doc._tree.source.name(this._id);
	}

	get namespaceURI(): string | null {
		return this._doc._tree.source.namespace(this._id);
	}

	get prefix(): string | null {
		return this._doc._tree.source.prefix?.(this._id) ?? null;
	}

	get tagName(): string {
		const q = this.prefix ? `${this.prefix}:${this.localName}` : this.localName;
		return this.namespaceURI === HTML_NS && this._doc._html ? q.toUpperCase() : q;
	}

	override _nodeName(): string {
		return this.tagName;
	}

	get id(): string {
		return this.getAttribute('id') ?? '';
	}

	set id(v: string) {
		this.setAttribute('id', v);
	}

	get className(): string {
		return this.getAttribute('class') ?? '';
	}

	set className(v: string) {
		this.setAttribute('class', v);
	}

	get classList(): DOMTokenList {
		this.#classList ??= new DOMTokenList(this, 'class');
		return this.#classList;
	}

	#partList: DOMTokenList | undefined;

	get part(): DOMTokenList {
		this.#partList ??= new DOMTokenList(this, 'part');
		return this.#partList;
	}

	set part(v: string) {
		this.setAttribute('part', v);
	}

	get attributes(): Attr[] {
		const attrs = Array.from(this._doc._tree.source.attributes(this._id), (a) => new Attr(a, this));
		return Object.assign(attrs, {
			item: (i: number) => attrs[i] ?? null,
			getNamedItem: (n: string) => attrs.find((a) => a.name === this.#attrName(n)) ?? null,
		});
	}

	#attrName(name: string): string {
		return this.namespaceURI === HTML_NS && this._doc._html
			? asciiLower(String(name))
			: String(name);
	}

	#find(name: string) {
		const n = this.#attrName(name);
		return Array.from(this._doc._tree.source.attributes(this._id)).find(
			(a) => (a.prefix ? `${a.prefix}:${a.localName}` : a.localName) === n,
		);
	}

	getAttribute(name: string): string | null {
		return this.#find(name)?.value ?? null;
	}

	getAttributeNS(ns: string | null, localName: string): string | null {
		return (
			Array.from(this._doc._tree.source.attributes(this._id)).find(
				(a) => a.namespace === (ns || null) && a.localName === localName,
			)?.value ?? null
		);
	}

	hasAttribute(name: string): boolean {
		return this.#find(name) !== undefined;
	}

	hasAttributeNS(ns: string | null, localName: string): boolean {
		return this.getAttributeNS(ns, localName) !== null;
	}

	hasAttributes(): boolean {
		return this._doc._x.nodeAttrCount(this._id) > 0;
	}

	getAttributeNames(): string[] {
		return this.attributes.map((a) => a.name);
	}

	setAttribute(name: string, value: string): void {
		const n = this.#attrName(name);
		if (!/^[^\s"'>/=\0]+$/.test(n))
			throw new DOMException(`Invalid attribute name ${name}`, 'InvalidCharacterError');
		queueAttributeRecord(this, n, null, this.getAttribute(n));
		this._doc._tree.setAttribute(this._id, { localName: n, value: String(value) });
		this._attributeChanged(n);
	}

	setAttributeNS(ns: string | null, qualified: string, value: string): void {
		const colon = qualified.indexOf(':');
		const prefix = colon < 0 ? null : qualified.slice(0, colon);
		const localName = colon < 0 ? qualified : qualified.slice(colon + 1);
		queueAttributeRecord(this, localName, ns || null, this.getAttributeNS(ns, localName));
		this._doc._tree.setAttribute(this._id, {
			namespace: ns || null,
			prefix,
			localName,
			value: String(value),
		});
		if (!ns) this._attributeChanged(localName);
	}

	removeAttribute(name: string): void {
		const n = this.#attrName(name);
		const old = this.getAttribute(n);
		if (old !== null) queueAttributeRecord(this, n, null, old);
		if (this._doc._tree.removeAttribute(this._id, { localName: n })) this._attributeChanged(n);
	}

	removeAttributeNS(ns: string | null, localName: string): void {
		this._doc._tree.removeAttribute(this._id, { localName, namespace: ns || null });
	}

	toggleAttribute(name: string, force?: boolean): boolean {
		const has = this.hasAttribute(name);
		if (has && force !== true) {
			this.removeAttribute(name);
			return false;
		}
		if (!has && force !== false) {
			this.setAttribute(name, '');
			return true;
		}
		return has;
	}

	/** @internal */
	_attributeChanged(name: string): void {
		if (name === 'style' && this.#style && !this.#writingStyle)
			loadDecls(this.#style, this.getAttribute('style'));
	}

	get style(): CSSStyleProperties {
		if (!this.#style) {
			this.#style = new CSSStyleProperties([], {
				changed: (text) => {
					this.#writingStyle = true;
					try {
						this.setAttribute('style', text);
					} finally {
						this.#writingStyle = false;
					}
				},
			});
			loadDecls(this.#style, this.getAttribute('style'));
		}
		return this.#style;
	}

	set style(text: string) {
		this.style.cssText = text;
	}

	get previousElementSibling(): Element | null {
		for (let n = this.previousSibling; n; n = n.previousSibling) if (n instanceof Element) return n;
		return null;
	}

	get nextElementSibling(): Element | null {
		for (let n = this.nextSibling; n; n = n.nextSibling) if (n instanceof Element) return n;
		return null;
	}

	override get textContent(): string {
		let out = '';
		const walk = (n: Node) => {
			for (const c of n._children()) {
				if (c instanceof Text) out += c.data;
				else if (c instanceof Element) walk(c);
			}
		};
		walk(this);
		return out;
	}

	override set textContent(v: string | null) {
		for (const c of this._children()) this.removeChild(c);
		if (v) this.appendChild(this._doc.createTextNode(String(v)));
	}

	get innerHTML(): string {
		return serialize(this._id, { source: this._doc._tree.source });
	}

	set innerHTML(html: string) {
		for (const c of this._children()) this.removeChild(c);
		const fragment = parseFragmentTree(String(html), {
			context:
				this.namespaceURI === HTML_NS
					? this.localName
					: { name: this.localName, namespace: this.namespaceURI as typeof HTML_NS },
			scripting: true,
		});
		for (const c of fragment.children) this.appendChild(this._doc._build(c));
	}

	get outerHTML(): string {
		const wrap = this._doc.createElement('div');
		wrap.appendChild(this.cloneNode(true));
		return wrap.innerHTML;
	}

	insertAdjacentElement(position: string, element: Element): Element | null {
		const parent = this.parentNode;
		switch (String(position).toLowerCase()) {
			case 'beforebegin':
				if (!parent) return null;
				parent.insertBefore(element, this);
				return element;
			case 'afterbegin':
				this.insertBefore(element, this.firstChild);
				return element;
			case 'beforeend':
				this.appendChild(element);
				return element;
			case 'afterend':
				if (!parent) return null;
				parent.insertBefore(element, this.nextSibling);
				return element;
			default:
				throw new DOMException(`Invalid position ${position}`, 'SyntaxError');
		}
	}

	insertAdjacentText(position: string, data: string): void {
		this.insertAdjacentElement(position, this._doc.createTextNode(data) as unknown as Element);
	}

	insertAdjacentHTML(position: string, html: string): void {
		const tmp = this._doc.createElement(this.parentElement?.localName ?? 'div');
		tmp.innerHTML = html;
		const nodes = tmp._children();
		switch (position.toLowerCase()) {
			case 'beforebegin':
				this.before(...nodes);
				break;
			case 'afterbegin':
				this.prepend(...nodes);
				break;
			case 'beforeend':
				this.append(...nodes);
				break;
			case 'afterend':
				this.after(...nodes);
				break;
			default:
				throw new DOMException('Invalid position', 'SyntaxError');
		}
	}

	matches(selectors: string): boolean {
		const doc = this._doc;
		const list = doc._selector(selectors);
		return doc._engine.check('matches', doc._x.probeMatches(list, this._id, this._id)) === 1;
	}

	webkitMatchesSelector(selectors: string): boolean {
		return this.matches(selectors);
	}

	closest(selectors: string): Element | null {
		const doc = this._doc;
		const list = doc._selector(selectors);
		return doc._node(
			doc._engine.check('closest', doc._x.probeClosest(list, this._id, this._id)),
		) as Element | null;
	}

	getBoundingClientRect(): DOMRectReadOnly {
		const rects = this.getClientRects();
		if (rects.length === 0) return domRect(0, 0, 0, 0);
		const left = Math.min(...rects.map((r) => r.left));
		const top = Math.min(...rects.map((r) => r.top));
		const right = Math.max(...rects.map((r) => r.right));
		const bottom = Math.max(...rects.map((r) => r.bottom));
		return domRect(left, top, right - left, bottom - top);
	}

	/** The boxes layout.ts's block flow gives the element, in viewport coordinates; none unrendered. */
	getClientRects(): DOMRectReadOnly[] {
		if (!this.isConnected || this._unrendered()) return [];
		const layout = this._doc._layout();
		return (layout.rects.get(this) ?? []).map((r) =>
			domRect(r.left, r.top - layout.scrollY, r.width, r.height),
		);
	}

	// Without layout, an element's border box is its specified px width or height with px padding and borders, and 0
	// otherwise or when it isn't rendered.
	get offsetWidth(): number {
		return this._box('width', [
			'padding-left',
			'padding-right',
			'border-left-width',
			'border-right-width',
		]);
	}

	get offsetHeight(): number {
		return this._box('height', [
			'padding-top',
			'padding-bottom',
			'border-top-width',
			'border-bottom-width',
		]);
	}

	/** @internal Whether the element generates no box: disconnected, or it or an ancestor is display: none. */
	_unrendered(): boolean {
		const win = this._doc.defaultView;
		if (!win || !this.isConnected) return true;
		const none = (e: Element) => win.getComputedStyle(e).getPropertyValue('display') === 'none';
		if (none(this)) return true;
		for (let e = this._parentIncl(); e; e = e._parentIncl())
			if (e instanceof Element && none(e)) return true;
		return false;
	}

	/** @internal */
	_box(size: string, edges: string[]): number {
		const win = this._doc.defaultView;
		if (!win || this._unrendered()) return 0;
		const cs = win.getComputedStyle(this);
		const px = (v: string) => (/^-?[\d.]+px$/.test(v) ? Number.parseFloat(v) : Number.NaN);
		const base = px(cs.getPropertyValue(size));
		if (Number.isNaN(base)) return 0;
		return edges.reduce((sum, edge) => sum + (px(cs.getPropertyValue(edge)) || 0), base);
	}

	// The document scrolls to bring the element's box to the bottom edge of the viewport, as testdriver's click asks
	// (block: end); nothing else scrolls.
	scrollIntoView(): void {
		const doc = this._doc;
		const layout = doc._layout();
		const rect = layout.rects.get(this)?.[0];
		if (rect) doc._scrollY = Math.max(0, rect.top + rect.height - layout.height);
	}

	scrollIntoViewIfNeeded(): void {}

	scrollTo(): void {}

	scrollBy(): void {}

	get offsetTop(): number {
		return 0;
	}

	get offsetLeft(): number {
		return 0;
	}

	// CSSOM View: the root element of a no-quirks document reports the viewport (no scroll bar is rendered). Every
	// other element is its padding box as offsetWidth estimates it, with no scroll bar.
	get clientWidth(): number {
		if (this._isViewportRoot()) return this._doc._viewportSize().width;
		return this._box('width', ['padding-left', 'padding-right']);
	}

	get clientHeight(): number {
		if (this._isViewportRoot()) return this._doc._viewportSize().height;
		return this._box('height', ['padding-top', 'padding-bottom']);
	}

	private _isViewportRoot(): boolean {
		const doc = this.ownerDocument;
		return doc !== null && doc.documentElement === this && doc.compatMode === 'CSS1Compat';
	}

	get scrollTop(): number {
		return 0;
	}

	set scrollTop(_: number) {}

	get scrollLeft(): number {
		return 0;
	}

	set scrollLeft(_: number) {}

	// ---- Focus ----

	/** @internal Whether the element is focusable (HTML §6.6.2), without layout. */
	_focusable(): boolean {
		if (this.namespaceURI !== HTML_NS || this._unrendered()) return false;
		const name = this.localName;
		const tabindex = this.getAttribute('tabindex');
		if (tabindex !== null && /^\s*[+-]?\d+/.test(tabindex)) return !this.matches(':disabled');
		if ((name === 'a' || name === 'area') && this.hasAttribute('href')) return true;
		if (name === 'input')
			return this.getAttribute('type')?.toLowerCase() !== 'hidden' && !this.matches(':disabled');
		if (['button', 'select', 'textarea'].includes(name)) return !this.matches(':disabled');
		if (name === 'iframe' || name === 'dialog') return true;
		if (name === 'summary') {
			const p = this.parentElement;
			return p?.localName === 'details' && p.querySelector(':scope > summary') === this;
		}
		const editable = this.closest('[contenteditable]');
		return editable !== null && editable.getAttribute('contenteditable')?.toLowerCase() !== 'false';
	}

	/** @internal Sets or clears state bits. */
	_setState(bits: number, on: boolean): void {
		const now = this._doc._x.nodeState(this._id);
		this._doc._tree.setState(this._id, on ? now | bits : now & ~bits);
	}

	/**
	 * @internal Gives or takes the focus state: :focus, :focus-visible when `visible`, :focus-within on it and its
	 * shadow-including ancestors (up to the first top layer element, which ends it), :focus on the hosts the focus is
	 * inside.
	 */
	_focusBits(on: boolean, visible = true): void {
		this._setState(State.Focus | State.FocusWithin, on);
		this._setState(State.FocusVisible, on && visible);
		let crossed = false;
		// oxlint-disable-next-line typescript/no-this-alias -- `inner` is the element whose top layer status cuts the chain.
		let inner: Element = this;
		for (let p = this._parentIncl(); p; p = p._parentIncl()) {
			// A top layer element is rendered outside its ancestors: they don't contain the focus.
			if (inner._topLayer()) break;
			if (p instanceof ShadowRoot) crossed = true;
			else if (p instanceof Element) {
				p._setState(crossed ? State.FocusWithin | State.Focus : State.FocusWithin, on);
				crossed = false;
				inner = p;
			}
		}
	}

	/** @internal Sets or clears a user-action bit on the element and its shadow-including ancestors, up to a top layer element. */
	_setChain(bit: number, on: boolean): void {
		// oxlint-disable-next-line typescript/no-this-alias -- `n` walks from this element up the chain.
		for (let n: Node | null = this; n; n = n._parentIncl()) {
			if (!(n instanceof Element)) continue;
			n._setState(bit, on);
			if (n._topLayer()) break;
		}
	}

	/** @internal Whether the element is in the top layer: a modal dialog or an open popover. */
	_topLayer(): boolean {
		return (this._doc._x.nodeState(this._id) & (State.Modal | State.PopoverOpen)) !== 0;
	}

	/** @internal Whether the element takes keyboard text input, which :focus-visible always matches (HTML §6.6.4). */
	_textEditable(): boolean {
		if (this.namespaceURI !== HTML_NS) return false;
		if (this.localName === 'textarea') return true;
		if (this.localName === 'input') {
			const type = (this.getAttribute('type') ?? 'text').toLowerCase();
			return ![
				'button',
				'checkbox',
				'color',
				'file',
				'hidden',
				'image',
				'radio',
				'range',
				'reset',
				'submit',
			].includes(type);
		}
		const editable = this.closest('[contenteditable]');
		return editable !== null && editable.getAttribute('contenteditable')?.toLowerCase() !== 'false';
	}

	focus(): void {
		this._focusWith('script');
	}

	/**
	 * @internal Focuses the element for a reason. Script focus shows the ring unless the last focus came from a
	 * pointing device; a pointer or keyboard focus shows it as the Selectors 4 heuristics say: a keyboard always, a
	 * pointer only on a control that takes text.
	 */
	_focusWith(how: 'script' | 'pointer' | 'keyboard'): void {
		// A host that delegates focus passes it to the first focusable element of its shadow tree.
		if (this._shadow?.delegatesFocus) {
			const inner = this._shadow._descendants().find((e) => e._focusable());
			if (inner) inner._focusWith(how);
			return;
		}
		if (!this._focusable()) return;
		const doc = this._doc;
		const old = doc._focused;
		if (old === this) return;
		if (how === 'pointer') doc._focusType = 'pointer';
		else if (how === 'keyboard') doc._focusType = 'keyboard';
		const visible = this._textEditable() || doc._focusType !== 'pointer';
		if (old) old._unfocus(this);
		// The blur and focusout listeners may have moved the focus or removed the element.
		if (doc._focused !== null || !this._focusable()) return;
		doc._focused = this;
		this._focusBits(true, visible);
		this.dispatchEvent(new FocusEvent('focus', { relatedTarget: old }));
		this.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: old }));
	}

	blur(): void {
		if (this._doc._focused === this) this._unfocus(null);
	}

	/** @internal Runs as the element loses focus, before blur is dispatched. */
	_onBlur(): void {}

	/** @internal */
	_unfocus(next: Element | null): void {
		this._doc._focused = null;
		this._focusBits(false);
		this._onBlur();
		this.dispatchEvent(new FocusEvent('blur', { relatedTarget: next }));
		this.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: next }));
	}

	// ---- Shadow trees ----

	/** @internal A closed shadow root, which shadowRoot doesn't show. */
	_shadow: ShadowRoot | null = null;

	attachShadow(init: {
		mode?: string;
		delegatesFocus?: boolean;
		slotAssignment?: string;
	}): ShadowRoot {
		const mode = init?.mode;
		if (mode !== 'open' && mode !== 'closed')
			throw new TypeError('attachShadow: mode must be open or closed');
		const name = this.localName;
		if (this.namespaceURI !== HTML_NS || !(SHADOW_HOSTS.has(name) || isCustomName(name)))
			throw new DOMException(`<${name}> cannot host a shadow root`, 'NotSupportedError');
		if (this._doc._tree.shadowRoot(this._id) >= 0)
			throw new DOMException('The element already hosts a shadow root', 'NotSupportedError');
		const root = this._doc._node(this._doc._tree.attachShadow(this._id)) as ShadowRoot;
		root._mode = mode;
		root.delegatesFocus = Boolean(init.delegatesFocus);
		root.slotAssignment = init.slotAssignment === 'manual' ? 'manual' : 'named';
		if (root.slotAssignment === 'manual') this._doc._tree.setSlotAssignment(root._id, 'manual');
		this._shadow = root;
		this._doc._shadows.push(root);
		this._doc._mutated();
		return root;
	}

	get shadowRoot(): ShadowRoot | null {
		return this._shadow?._mode === 'open' ? this._shadow : null;
	}

	/** The slot this element is assigned to (DOM's find a slot, named assignment), open shadow roots only. */
	get assignedSlot(): HTMLSlotElement | null {
		const slot = assignedSlotOf(this);
		return slot && (slot.getRootNode() as ShadowRoot).mode === 'open' ? slot : null;
	}

	get slot(): string {
		return this.getAttribute('slot') ?? '';
	}

	set slot(v: string) {
		this.setAttribute('slot', v);
	}

	override _cloneSelf(): Node {
		const el = this._doc.createElementNS(
			this.namespaceURI,
			this.prefix ? `${this.prefix}:${this.localName}` : this.localName,
		);
		for (const a of Array.from(this._doc._tree.source.attributes(this._id)))
			this._doc._tree.setAttribute(el._id, a);
		return el;
	}
}

export class HTMLElement extends Element {
	/** @internal A custom element's constructor runs here: an upgrade constructs over the existing element. */
	constructor() {
		const upgraded = constructCustom(new.target);
		if (upgraded) return upgraded as this;
		super();
	}

	// Without layout, innerText is textContent; setting it doesn't turn newlines into <br>.
	get innerText(): string {
		return this.textContent ?? '';
	}

	set innerText(v: string) {
		this.textContent = v;
	}

	get hidden(): boolean {
		return this.hasAttribute('hidden');
	}

	set hidden(v: boolean) {
		this.toggleAttribute('hidden', Boolean(v));
	}

	get title(): string {
		return this.getAttribute('title') ?? '';
	}

	set title(v: string) {
		this.setAttribute('title', v);
	}

	get lang(): string {
		return this.getAttribute('lang') ?? '';
	}

	set lang(v: string) {
		this.setAttribute('lang', v);
	}

	get dir(): string {
		return this.getAttribute('dir') ?? '';
	}

	set dir(v: string) {
		this.setAttribute('dir', v);
	}

	get dataset(): Record<string, string> {
		return new Proxy(
			{},
			{
				get: (_, k) =>
					typeof k === 'string'
						? (this.getAttribute(`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) ??
							undefined)
						: undefined,
				set: (_, k, v) => {
					if (typeof k === 'string')
						this.setAttribute(
							`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
							String(v),
						);
					return true;
				},
			},
		);
	}

	click(): void {
		if (this.matches(':disabled')) return;
		if (this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
			this._buttonActivation();
	}

	/**
	 * @internal The activation behavior of a submit or reset button (HTML §4.10.5, §4.10.6): its form submits or
	 * resets. Whether the element is a button of either kind.
	 */
	_buttonActivation(): boolean {
		if (this.namespaceURI !== HTML_NS) return false;
		let kind: 'submit' | 'reset' | null = null;
		if (this.localName === 'button') {
			const t = (this.getAttribute('type') ?? '').toLowerCase();
			kind = t === 'reset' ? 'reset' : t === 'button' ? null : 'submit';
		} else if (this.localName === 'input') {
			const t = inputType(this);
			kind = t === 'submit' || t === 'image' ? 'submit' : t === 'reset' ? 'reset' : null;
		}
		if (kind === null) return false;
		if (this.matches(':disabled')) return true;
		const form = formOwner(this) as HTMLFormElement | null;
		if (kind === 'submit') form?._submit(this);
		else form?.reset();
		return true;
	}

	// Popovers (HTML §6.12): the open ones are in the top layer, and :popover-open. No light dismiss or auto
	// popover stacking.
	get popover(): string | null {
		const v = this.getAttribute('popover')?.toLowerCase();
		if (v === undefined) return null;
		return v === 'manual' ? 'manual' : 'auto';
	}

	set popover(v: string | null) {
		if (v === null) this.removeAttribute('popover');
		else this.setAttribute('popover', v);
	}

	showPopover(): void {
		if (this.popover === null)
			throw new DOMException('The element has no popover attribute', 'NotSupportedError');
		if (this.matches(':popover-open')) return;
		if (!this.isConnected)
			throw new DOMException('The element is not connected', 'InvalidStateError');
		const before = new Event('beforetoggle', { cancelable: true });
		Object.assign(before, { oldState: 'closed', newState: 'open' });
		if (!this.dispatchEvent(before)) return;
		this._setState(State.PopoverOpen, true);
		this._doc._refreshChains();
		const toggle = new Event('toggle');
		Object.assign(toggle, { oldState: 'closed', newState: 'open' });
		this.dispatchEvent(toggle);
	}

	hidePopover(): void {
		if (this.popover === null)
			throw new DOMException('The element has no popover attribute', 'NotSupportedError');
		if (!this.matches(':popover-open')) return;
		const before = new Event('beforetoggle');
		Object.assign(before, { oldState: 'open', newState: 'closed' });
		this.dispatchEvent(before);
		this._setState(State.PopoverOpen, false);
		this._doc._refreshChains();
		const toggle = new Event('toggle');
		Object.assign(toggle, { oldState: 'open', newState: 'closed' });
		this.dispatchEvent(toggle);
	}

	togglePopover(force?: boolean): boolean {
		const open = this.matches(':popover-open');
		if (open && force !== true) this.hidePopover();
		else if (!open && force !== false) this.showPopover();
		return this.matches(':popover-open');
	}

	override _inserted(): void {
		// Autofocus (HTML §6.6.3): a candidate the next rendering update flushes.
		if (this.hasAttribute('autofocus') && this.isConnected) {
			this._doc._autofocusCandidates.push(this);
			scheduleFrame(this._doc);
		}
	}

	get headingOffset(): number {
		const v = Number.parseInt(this.getAttribute('headingoffset') ?? '', 10);
		return Number.isNaN(v) || v < 0 ? 0 : Math.min(v, 8);
	}

	set headingOffset(v: number) {
		this.setAttribute('headingoffset', String(v));
	}

	get headingReset(): boolean {
		return this.hasAttribute('headingreset');
	}

	set headingReset(v: boolean) {
		this.toggleAttribute('headingreset', Boolean(v));
	}
}

export class HTMLStyleElement extends HTMLElement {
	/** @internal */
	_sheet: { text: string; media: string; sheet: CSSStyleSheet } | undefined;

	get sheet(): CSSStyleSheet | null {
		if (!this.isConnected) return null;
		const type = this.getAttribute('type');
		if (type !== null && type !== '' && type.toLowerCase() !== 'text/css') return null;
		const text = this.textContent;
		const media = this.getAttribute('media') ?? '';
		if (!this._sheet || this._sheet.text !== text || this._sheet.media !== media) {
			const doc = this._doc;
			this._sheet = {
				text,
				media,
				sheet: createSheet(
					text,
					{ node: this, changed: () => doc._sheetsChanged() },
					this.getAttribute('title'),
					media,
				),
			};
		}
		return this._sheet.sheet;
	}

	onload: ((event: Event) => unknown) | null = null;
	onerror: ((event: Event) => unknown) | null = null;

	/**
	 * @internal Connected: the sheet loads, and since @import fetches nothing here, it has loaded once the task that
	 * inserted the element is done (HTML's "the style element is ready").
	 */
	override _inserted(): void {
		if (this.isConnected) fireSheetLoad(this);
	}

	/** @internal Removed from its document: the sheet goes with it, and forgets its owner. */
	_detach(): void {
		if (this._sheet) setSheetOwner(this._sheet.sheet, null);
		this._sheet = undefined;
	}

	override _attributeChanged(name: string): void {
		super._attributeChanged(name);
		// The document's list of sheets holds the old sheet until it is made again.
		if (name === 'media' || name === 'type' || name === 'title') this._doc._mutated();
	}

	get media(): string {
		return this.getAttribute('media') ?? '';
	}

	set media(v: string) {
		this.setAttribute('media', v);
	}

	get type(): string {
		return this.getAttribute('type') ?? '';
	}

	set type(v: string) {
		this.setAttribute('type', v);
	}

	get disabled(): boolean {
		return this.sheet?.disabled ?? false;
	}

	set disabled(v: boolean) {
		const s = this.sheet;
		if (s) s.disabled = v;
	}
}

export class HTMLLinkElement extends HTMLElement {
	/** @internal */
	_sheet: { href: string; media: string; sheet: CSSStyleSheet } | undefined;
	onload: ((event: Event) => unknown) | null = null;
	onerror: ((event: Event) => unknown) | null = null;

	/** Whether the link is to a style sheet: `rel` has `stylesheet`, and not `alternate` (an alternative sheet). */
	#isStyleSheet(): boolean {
		const rel = this.rel.toLowerCase().split(/[\t\n\f\r ]+/);
		return rel.includes('stylesheet') && !rel.includes('alternate');
	}

	/** The sheet, once a style sheet link with an href that loads is connected. */
	get sheet(): CSSStyleSheet | null {
		if (!this.isConnected || !this.#isStyleSheet()) return null;
		const raw = this.getAttribute('href');
		if (raw === null || raw === '') return null;
		const type = this.getAttribute('type');
		if (type !== null && type !== '' && type.toLowerCase() !== 'text/css') return null;
		let href: string;
		try {
			href = new URL(raw, this.baseURI).href;
		} catch {
			return null;
		}
		const media = this.getAttribute('media') ?? '';
		if (!this._sheet || this._sheet.href !== href || this._sheet.media !== media) {
			// HTML's fallback encoding for a linked style sheet: the link's charset, when it is an encoding, else the
			// document's.
			const own = this.getAttribute('charset');
			const meta = this._doc.querySelector('meta[charset]')?.getAttribute('charset') ?? null;
			const text = loadSheet(href, own !== null && encodingOf(own) !== null ? own : meta);
			if (text === null) return null;
			const doc = this._doc;
			const sheet = createSheet(
				text,
				{ node: this, changed: () => doc._sheetsChanged() },
				this.getAttribute('title'),
				media,
			);
			sheet._setHref(href);
			this._sheet = { href, media, sheet };
		}
		return this._sheet.sheet;
	}

	override _inserted(): void {
		if (this.isConnected && this.#isStyleSheet()) fireSheetLoad(this);
	}

	override _attributeChanged(name: string): void {
		super._attributeChanged(name);
		// The document's list of sheets holds the old sheet until it is made again.
		if (['rel', 'href', 'media', 'type', 'title', 'charset'].includes(name)) this._doc._mutated();
	}

	/** @internal */
	_detach(): void {
		if (this._sheet) setSheetOwner(this._sheet.sheet, null);
		this._sheet = undefined;
	}

	get rel(): string {
		return this.getAttribute('rel') ?? '';
	}

	set rel(v: string) {
		this.setAttribute('rel', v);
	}

	get href(): string {
		return this.getAttribute('href') ?? '';
	}

	set href(v: string) {
		this.setAttribute('href', v);
	}
}

/** HTML's "rules for parsing dimension values", as far as pixels: a width or height attribute's px, or null. */
function dimensionAttribute(value: string | null): number | null {
	const m = value === null ? null : /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i.exec(value);
	return m ? Number(m[1]) : null;
}

/** An iframe's initial size, when neither its styles nor its attributes give one (HTML §15.5.5). */
const DEFAULT_FRAME_SIZE = { width: 300, height: 150 };

export class HTMLIFrameElement extends HTMLElement {
	/** @internal The nested browsing context, once the iframe is connected and has been navigated. */
	_frame: { window: Window; document: Document } | null = null;
	onload: ((event: Event) => unknown) | null = null;

	get contentDocument(): Document | null {
		return this._content()?.document ?? null;
	}

	get contentWindow(): Window | null {
		return this._content()?.window ?? null;
	}

	private _content(): { window: Window; document: Document } | null {
		if (!this.isConnected) return null;
		return this._frame ?? this._navigate();
	}

	get src(): string {
		const raw = this.getAttribute('src');
		if (raw === null) return '';
		try {
			return new URL(raw, this.baseURI).href;
		} catch {
			return raw;
		}
	}

	set src(v: string) {
		this.setAttribute('src', v);
	}

	get srcdoc(): string {
		return this.getAttribute('srcdoc') ?? '';
	}

	set srcdoc(v: string) {
		this.setAttribute('srcdoc', v);
	}

	get width(): string {
		return this.getAttribute('width') ?? '';
	}

	set width(v: string) {
		this.setAttribute('width', v);
	}

	get height(): string {
		return this.getAttribute('height') ?? '';
	}

	set height(v: string) {
		this.setAttribute('height', v);
	}

	/**
	 * @internal The size of the iframe's content box in px, which is its content document's viewport: the computed
	 * width and height, else the attributes (the presentational hints), else 300 by 150.
	 */
	_contentSize(): [number, number] {
		const doc = this._doc;
		doc._flush();
		const cs = doc._computedNoFlush(this._id);
		const px = (v: string) => (/^-?[\d.]+px$/.test(v.trim()) ? Number.parseFloat(v) : Number.NaN);
		const axis = (prop: 'width' | 'height', sides: [string, string]): number => {
			let size = px(cs.getPropertyValue(prop));
			if (Number.isNaN(size))
				return dimensionAttribute(this.getAttribute(prop)) ?? DEFAULT_FRAME_SIZE[prop];
			if (cs.getPropertyValue('box-sizing') === 'border-box') {
				for (const side of sides) {
					size -= px(cs.getPropertyValue(`padding-${side}`)) || 0;
					size -= px(cs.getPropertyValue(`border-${side}-width`)) || 0;
				}
				size = Math.max(size, 0);
			}
			return size;
		};
		return [axis('width', ['left', 'right']), axis('height', ['top', 'bottom'])];
	}

	/**
	 * @internal Navigates the nested browsing context to what `srcdoc` and `src` name: a new window and document, a
	 * `load` event once the task is done. A source that can't be read (a cross-origin or missing file) is `about:blank`.
	 */
	_navigate(): { window: Window; document: Document } {
		this._detach();
		const parent = this._doc;
		let html: string | null = null;
		let address: { url: string; base: string } | null = null;
		const srcdoc = this.getAttribute('srcdoc');
		const src = this.getAttribute('src');
		if (srcdoc !== null) {
			html = srcdoc;
			address = { url: 'about:srcdoc', base: this.baseURI };
		} else if (src !== null && src.trim() !== '') {
			try {
				const url = new URL(src, this.baseURI).href;
				html = url === 'about:blank' ? null : loadSheet(url);
				if (html !== null) address = { url, base: url };
			} catch {
				html = null;
			}
		}
		const document =
			html === null
				? createHTMLDocument()
				: isXmlAddress(address?.url)
					? parseXmlDocument(html)
					: parseDocument(html);
		document._owner = this;
		document._address = address ?? { url: 'about:blank', base: this.baseURI };
		const saved = current;
		const window = Window.init(Object.create(namedProperties(document)) as Window, document);
		current = saved;
		const top = parent.defaultView;
		Object.defineProperties(window, {
			DOMException: { value: globalThis.DOMException, configurable: true },
			window: { value: window, configurable: true },
			self: { value: window, configurable: true },
			parent: { value: top ?? window, configurable: true },
			top: { value: (top as { top?: Window } | null)?.top ?? top ?? window, configurable: true },
			frameElement: {
				get: () => (this._frame?.document === document ? this : null),
				configurable: true,
			},
		});
		const frame = { window, document };
		this._frame = frame;
		parent._frames.add(this);
		// A document loaded from a file runs its inline scripts, which set the globals the parent's test reads.
		if (src !== null && srcdoc === null) runInlineScripts(window, document);
		document._setLoaded(false);
		setTimeout(() => {
			if (this._frame !== frame) return;
			document._setLoaded(true);
			const event = new Event('load');
			dispatch(event, [window], document);
			this.dispatchEvent(new Event('load'));
		}, 0);
		return frame;
	}

	override _inserted(): void {
		if (this.isConnected) this._navigate();
	}

	override _attributeChanged(name: string): void {
		super._attributeChanged(name);
		if ((name === 'src' || name === 'srcdoc') && this._frame && this.isConnected) this._navigate();
	}

	/** @internal Removed from its document: the nested browsing context goes. */
	_detach(): void {
		this._frame = null;
		this._doc._frames.delete(this);
	}
}

/** The element a window's named property reaches: the first with that `id`, or that `name` when it's an `img` or alike. */
function namedElement(document: Document, key: PropertyKey): Element | undefined {
	if (typeof key !== 'string' || key === '') return undefined;
	const all = document._descendants();
	return (
		all.find((e) => e.getAttribute('id') === key) ??
		all.find(
			(e) =>
				e.namespaceURI === HTML_NS &&
				['embed', 'form', 'img', 'object'].includes(e.localName) &&
				e.getAttribute('name') === key,
		)
	);
}

/**
 * A prototype for an iframe's window with the document's named elements on it, so `win.target` finds `<div
 * id=target>` (HTML §7.3.3). Like the harness does for the test's own window: names are never own properties.
 */
function namedProperties(document: Document): object {
	const base = Object.create(Window.prototype) as object;
	return new Proxy(base, {
		get: (target, key, receiver) =>
			Reflect.has(target, key) ? Reflect.get(target, key, receiver) : namedElement(document, key),
		has: (target, key) => Reflect.has(target, key) || namedElement(document, key) !== undefined,
	});
}

/** Whether a document's address says it is XML (an XHTML, XML or SVG file). */
function isXmlAddress(url: string | undefined): boolean {
	if (!url) return false;
	try {
		return /\.(xhtml|xht|xml|svg)$/i.test(new URL(url).pathname);
	} catch {
		return false;
	}
}

/** An XML document for text, empty when the text isn't well formed. */
function parseXmlDocument(text: string): XMLDocument {
	const doc = new XMLDocument(false);
	try {
		parseXml(text, doc);
	} catch {
		while (doc.firstChild) doc.removeChild(doc.firstChild);
	}
	return doc;
}

/** Runs the document's classic inline scripts in its window, in order; one that throws doesn't stop the next. */
function runInlineScripts(window: Window, document: Document): void {
	const context = vm.isContext(window) ? window : vm.createContext(window);
	for (const script of document._descendants()) {
		if (!(script instanceof Element) || script.localName !== 'script') continue;
		const type = (script.getAttribute('type') ?? '').toLowerCase();
		if (
			script.hasAttribute('src') ||
			!['', 'text/javascript', 'application/javascript'].includes(type)
		)
			continue;
		try {
			vm.runInContext(script.textContent ?? '', context);
		} catch {
			// The test that needed it fails on its own.
		}
	}
}

/** DOMParser (DOM Parsing): HTML into an HTML document, the XML types into an XML document. */
export class DOMParser {
	parseFromString(text: string, type: string): Document {
		const t = String(type).toLowerCase();
		if (t === 'text/html') return parseDocument(String(text));
		if (['text/xml', 'application/xml', 'application/xhtml+xml', 'image/svg+xml'].includes(t))
			return parseXmlDocument(String(text));
		throw new TypeError(
			`The provided value '${type}' is not a valid enum value of type DOMParserSupportedType`,
		);
	}
}

/** A document for HTML text, with scripts left inert. */
function parseDocument(html: string): Document {
	const doc = new Document();
	const parsed = parseTree(html, { scripting: true });
	for (const c of parsed.children) doc.appendChild(doc._build(c));
	return doc;
}

export class HTMLTemplateElement extends HTMLElement {
	get content(): DocumentFragment {
		const doc = this._doc;
		const id = doc._tree.templateContents(this._id);
		return (doc._nodes.get(id) as DocumentFragment) ?? doc._wrap(id);
	}
}

/** The slot a slottable is assigned to: the first slot in its parent's shadow tree with its slot name. */
function assignedSlotOf(n: Node): HTMLSlotElement | null {
	const host = n.parentNode;
	if (!(host instanceof Element) || !host._shadow) return null;
	if (!(n instanceof Element) && !(n instanceof Text)) return null;
	if (host._shadow.slotAssignment === 'manual') return manualSlotOf(n, host._shadow);
	const name = n instanceof Element ? (n.getAttribute('slot') ?? '') : '';
	return (
		(host._shadow
			._descendants()
			.find(
				(e): e is HTMLSlotElement =>
					e instanceof HTMLSlotElement && (e.getAttribute('name') ?? '') === name,
			) as HTMLSlotElement | undefined) ?? null
	);
}

export class HTMLSlotElement extends HTMLElement {
	get name(): string {
		return this.getAttribute('name') ?? '';
	}

	set name(v: string) {
		this.setAttribute('name', v);
	}

	assignedNodes(options?: { flatten?: boolean }): Node[] {
		const root = this.getRootNode();
		if (!(root instanceof ShadowRoot)) return [];
		const nodes =
			root.slotAssignment === 'manual'
				? manualAssignedNodes(this, root)
				: root.host._children().filter((c) => assignedSlotOf(c) === this);
		if (!options?.flatten) return nodes;
		return nodes.flatMap((n) => (n instanceof HTMLSlotElement ? n.assignedNodes(options) : [n]));
	}

	assignedElements(options?: { flatten?: boolean }): Element[] {
		return this.assignedNodes(options).filter((n): n is Element => n instanceof Element);
	}
}

/** A form control's `disabled` attribute, reflected. */
class HTMLDisableableElement extends HTMLElement {
	get disabled(): boolean {
		return this.hasAttribute('disabled');
	}

	set disabled(v: boolean) {
		this.toggleAttribute('disabled', Boolean(v));
	}

	get name(): string {
		return this.getAttribute('name') ?? '';
	}

	set name(v: string) {
		this.setAttribute('name', v);
	}
}

/** The constraint validation API of the listed form controls (HTML §4.10.20). */
class HTMLConstrainedElement extends HTMLDisableableElement {
	/** @internal */
	_custom = '';
	/** @internal Whether the user's last edit set the value. */
	_userDirty = false;
	/** @internal Whether the user edited the control since it last lost focus. */
	_edited = false;
	#validity: ValidityState | undefined;

	constructor() {
		super();
		this._doc._controls.add(this);
	}

	get form(): HTMLFormElement | null {
		return formOwner(this) as HTMLFormElement | null;
	}

	get willValidate(): boolean {
		return willValidate(this);
	}

	get validity(): ValidityState {
		return (this.#validity ??= new ValidityState(this as unknown as Control));
	}

	get validationMessage(): string {
		if (!willValidate(this) || isValid(this as unknown as Control)) return '';
		return this._custom === '' ? 'Constraints not satisfied' : this._custom;
	}

	setCustomValidity(message: string): void {
		this._custom = String(message);
	}

	checkValidity(): boolean {
		if (!willValidate(this) || isValid(this as unknown as Control)) return true;
		this.dispatchEvent(new Event('invalid', { cancelable: true }));
		return false;
	}

	reportValidity(): boolean {
		return this.checkValidity();
	}

	/** @internal HTML's user interacted flag, which :user-valid and :user-invalid need. */
	_markInteracted(): void {
		this._setState(State.UserInteracted, true);
	}

	/** @internal The reset algorithm: back to the default value and checkedness, user interaction forgotten. */
	_reset(): void {
		this._userDirty = false;
		this._edited = false;
		this._setState(State.UserInteracted, false);
	}

	override _onBlur(): void {
		if (this._edited) {
			this._edited = false;
			this._markInteracted();
		}
	}
}

export class HTMLButtonElement extends HTMLConstrainedElement {}
export class HTMLFieldSetElement extends HTMLConstrainedElement {}
export class HTMLOptGroupElement extends HTMLDisableableElement {}

export class HTMLFormElement extends HTMLElement {
	get elements(): Element[] {
		return formElements(this);
	}

	get length(): number {
		return this.elements.length;
	}

	get noValidate(): boolean {
		return this.hasAttribute('novalidate');
	}

	set noValidate(v: boolean) {
		this.toggleAttribute('novalidate', Boolean(v));
	}

	/** Statically validates the constraints: each invalid control gets an invalid event. */
	checkValidity(): boolean {
		const invalid = this.elements.filter(
			(e) => willValidate(e) && !isValid(e as unknown as Control),
		);
		for (const e of invalid) e.dispatchEvent(new Event('invalid', { cancelable: true }));
		return invalid.length === 0;
	}

	reportValidity(): boolean {
		return this.checkValidity();
	}

	/** Validates and, when the form is valid, fires submit; no navigation follows. */
	requestSubmit(submitter?: Element | null): void {
		this._submit(submitter ?? null);
	}

	/** Submits without validating or firing submit, which navigation would follow. */
	submit(): void {}

	reset(): void {
		if (!this.dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }))) return;
		for (const e of this.elements) (e as HTMLConstrainedElement)._reset?.();
	}

	/** @internal HTML's submit algorithm as far as selectors see it: every control counts as interacted with. */
	_submit(submitter: Element | null): void {
		for (const e of this.elements) (e as HTMLConstrainedElement)._markInteracted?.();
		const skip = this.noValidate || submitter?.hasAttribute('formnovalidate');
		if (!skip && !this.checkValidity()) return;
		const event = new Event('submit', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'submitter', { value: submitter });
		this.dispatchEvent(event);
	}
}

export class HTMLTextAreaElement extends HTMLConstrainedElement {
	#value: string | null = null;

	get value(): string {
		return this.#value ?? this.textContent;
	}

	set value(v: string) {
		this.#value = String(v);
		this._userDirty = false;
		this._doc._tree.setValue(this._id, this.#value);
	}

	/** @internal A user's edit of the value. */
	_userEdit(value: string): void {
		this.#value = value;
		this._userDirty = true;
		this._edited = true;
		this._doc._tree.setValue(this._id, value);
		this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
	}

	override _reset(): void {
		super._reset();
		this.#value = null;
		this._doc._tree.setValue(this._id, null);
	}

	get defaultValue(): string {
		return this.textContent;
	}

	set defaultValue(v: string) {
		this.textContent = v;
	}

	get readOnly(): boolean {
		return this.hasAttribute('readonly');
	}

	set readOnly(v: boolean) {
		this.toggleAttribute('readonly', Boolean(v));
	}

	get required(): boolean {
		return this.hasAttribute('required');
	}

	set required(v: boolean) {
		this.toggleAttribute('required', Boolean(v));
	}
}

export class HTMLOptionElement extends HTMLDisableableElement {
	get selected(): boolean {
		return this.matches(':checked');
	}

	set selected(v: boolean) {
		const select = this.closest('select');
		if (v && select && !select.hasAttribute('multiple'))
			for (const o of select.querySelectorAll('option'))
				if (o !== this) {
					o._setState(State.Checked, false);
					o._setState(State.CheckedSet, true);
				}
		this._setState(State.Checked, Boolean(v));
		this._setState(State.CheckedSet, true);
	}

	get defaultSelected(): boolean {
		return this.hasAttribute('selected');
	}

	set defaultSelected(v: boolean) {
		this.toggleAttribute('selected', Boolean(v));
	}

	get value(): string {
		return this.getAttribute('value') ?? this.textContent.trim();
	}

	set value(v: string) {
		this.setAttribute('value', v);
	}

	get text(): string {
		return this.textContent;
	}
}

export class HTMLSelectElement extends HTMLDisableableElement {
	get options(): HTMLOptionElement[] {
		return Array.from(this.querySelectorAll('option')) as HTMLOptionElement[];
	}

	get selectedIndex(): number {
		return this.options.findIndex((o) => o.selected);
	}

	set selectedIndex(i: number) {
		this.options.forEach((o, k) => {
			o.selected = k === i;
		});
	}

	get value(): string {
		return this.options.find((o) => o.selected)?.value ?? '';
	}

	set value(v: string) {
		for (const o of this.options) o.selected = o.value === v;
	}

	get multiple(): boolean {
		return this.hasAttribute('multiple');
	}

	set multiple(v: boolean) {
		this.toggleAttribute('multiple', Boolean(v));
	}

	get required(): boolean {
		return this.hasAttribute('required');
	}

	set required(v: boolean) {
		this.toggleAttribute('required', Boolean(v));
	}
}

export class HTMLInputElement extends HTMLConstrainedElement {
	// The value and checkedness are the control's own once set (HTML's dirty flags); the store holds them for
	// :placeholder-shown, :dir(), :checked and validity.
	#value: string | null = null;

	get value(): string {
		const type = inputType(this);
		if (type === 'checkbox' || type === 'radio') return this.getAttribute('value') ?? 'on';
		return this.#value ?? sanitize(type, this.getAttribute('value') ?? '');
	}

	set value(v: string) {
		const type = inputType(this);
		if (type === 'checkbox' || type === 'radio') {
			this.setAttribute('value', v);
			return;
		}
		this.#value = sanitize(type, String(v));
		this._userDirty = false;
		resetMulti(this);
		this._doc._tree.setValue(this._id, this.#value);
	}

	/** @internal A user's edit of the value: it counts as the user's, and fires input. */
	_userEdit(value: string): void {
		this.#value = sanitize(inputType(this), value);
		this._userDirty = true;
		this._edited = true;
		this._doc._tree.setValue(this._id, this.#value);
		this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
	}

	/**
	 * @internal A key for the field editor of a date, time or datetime-local input; whether the editor used it (else
	 * the key does what it does elsewhere). The value follows the fields at once, and the user interacted flag with it.
	 */
	_multiKey(key: string, shift: boolean): boolean {
		const m = multiOf(this);
		if (!m) return false;
		if (key === 'Tab') return m.tab(shift);
		let used: boolean;
		if (key === 'Backspace' || key === 'Delete') {
			m.clear();
			used = true;
		} else used = key.length === 1 && m.press(key);
		if (!used) return key.length === 1;
		const next = m.value();
		if (next !== this.value) {
			this.#value = next;
			this._userDirty = true;
			this._doc._tree.setValue(this._id, next);
			this._markInteracted();
			this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
		}
		return true;
	}

	override _onBlur(): void {
		super._onBlur();
		const m = multiOf(this);
		if (m) m.index = 0;
	}

	override _reset(): void {
		super._reset();
		this.#value = null;
		resetMulti(this);
		this._doc._tree.setValue(this._id, null);
		const type = inputType(this);
		if (type === 'checkbox' || type === 'radio') {
			this._setState(State.CheckedSet | State.Checked, false);
		}
	}

	get defaultValue(): string {
		return this.getAttribute('value') ?? '';
	}

	set defaultValue(v: string) {
		this.setAttribute('value', v);
	}

	get checked(): boolean {
		const state = this._doc._x.nodeState(this._id);
		if (state & State.CheckedSet) return (state & State.Checked) !== 0;
		return this.hasAttribute('checked');
	}

	set checked(v: boolean) {
		// Checking a radio button unchecks the others in its group (same name, same tree).
		if (v && this.type.toLowerCase() === 'radio' && this.name !== '') {
			const root = this.getRootNode();
			for (const other of root instanceof Node ? root._descendants() : [])
				if (
					other !== this &&
					other instanceof HTMLInputElement &&
					other.type.toLowerCase() === 'radio' &&
					other.name === this.name
				)
					other._setCheckedness(false);
		}
		this._setCheckedness(Boolean(v));
	}

	/** @internal */
	_setCheckedness(on: boolean): void {
		this._setState(State.CheckedSet, true);
		this._setState(State.Checked, on);
	}

	get defaultChecked(): boolean {
		return this.hasAttribute('checked');
	}

	set defaultChecked(v: boolean) {
		this.toggleAttribute('checked', Boolean(v));
	}

	get indeterminate(): boolean {
		return (this._doc._x.nodeState(this._id) & State.Indeterminate) !== 0;
	}

	set indeterminate(v: boolean) {
		this._setState(State.Indeterminate, Boolean(v));
	}

	get readOnly(): boolean {
		return this.hasAttribute('readonly');
	}

	set readOnly(v: boolean) {
		this.toggleAttribute('readonly', Boolean(v));
	}

	get required(): boolean {
		return this.hasAttribute('required');
	}

	set required(v: boolean) {
		this.toggleAttribute('required', Boolean(v));
	}

	get placeholder(): string {
		return this.getAttribute('placeholder') ?? '';
	}

	set placeholder(v: string) {
		this.setAttribute('placeholder', v);
	}

	get min(): string {
		return this.getAttribute('min') ?? '';
	}

	set min(v: string) {
		this.setAttribute('min', v);
	}

	get max(): string {
		return this.getAttribute('max') ?? '';
	}

	set max(v: string) {
		this.setAttribute('max', v);
	}

	get type(): string {
		return this.getAttribute('type') ?? 'text';
	}

	set type(v: string) {
		this.setAttribute('type', v);
	}
}

export class HTMLAnchorElement extends HTMLElement {
	get href(): string {
		return this.getAttribute('href') ?? '';
	}

	set href(v: string) {
		this.setAttribute('href', v);
	}
}

const HTML_CLASSES: Record<string, typeof HTMLElement> = {};
export const htmlInterfaces: Record<string, typeof HTMLElement> = {
	HTMLElement,
	HTMLStyleElement,
	HTMLLinkElement,
	HTMLIFrameElement,
	HTMLTemplateElement,
	HTMLInputElement,
	HTMLAnchorElement,
	HTMLSlotElement,
	HTMLButtonElement,
	HTMLFieldSetElement,
	HTMLOptGroupElement,
	HTMLTextAreaElement,
	HTMLOptionElement,
	HTMLSelectElement,
};
// Elements with an interface of their own and nothing more than HTMLElement in this DOM.
for (const [name, tags] of Object.entries({
	HTMLDivElement: ['div'],
	HTMLSpanElement: ['span'],
	HTMLParagraphElement: ['p'],
	HTMLBodyElement: ['body'],
	HTMLHeadElement: ['head'],
	HTMLHtmlElement: ['html'],
	HTMLTitleElement: ['title'],
	HTMLMetaElement: ['meta'],
	HTMLScriptElement: ['script'],
	HTMLUListElement: ['ul'],
	HTMLOListElement: ['ol'],
	HTMLLIElement: ['li'],
	HTMLHeadingElement: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
	HTMLImageElement: ['img'],
	HTMLTableElement: ['table'],
	HTMLTableRowElement: ['tr'],
	HTMLTableCellElement: ['td', 'th'],
	HTMLLabelElement: ['label'],
	HTMLPreElement: ['pre'],
	HTMLBRElement: ['br'],
	HTMLHRElement: ['hr'],
	HTMLDetailsElement: ['details'],
	HTMLDialogElement: ['dialog'],
	HTMLCanvasElement: ['canvas'],
	HTMLVideoElement: ['video'],
	HTMLAudioElement: ['audio'],
	HTMLUnknownElement: [],
})) {
	const cls = { [name]: class extends HTMLElement {} }[name]!;
	htmlInterfaces[name] = cls;
	for (const t of tags) HTML_CLASSES[t] = cls;
}
Object.assign(HTML_CLASSES, {
	style: HTMLStyleElement,
	link: HTMLLinkElement,
	iframe: HTMLIFrameElement,
	template: HTMLTemplateElement,
	input: HTMLInputElement,
	a: HTMLAnchorElement,
	slot: HTMLSlotElement,
	button: HTMLButtonElement,
	fieldset: HTMLFieldSetElement,
	form: HTMLFormElement,
	optgroup: HTMLOptGroupElement,
	textarea: HTMLTextAreaElement,
	option: HTMLOptionElement,
	select: HTMLSelectElement,
});

export class SVGElement extends Element {}
export class MathMLElement extends Element {}

// ---- Documents ----

let current: Document | undefined;
/** The document and store id the next Node constructor takes. */
let pending: [Document, number] | null = null;

/** The document constructors without an owner (`new Text()`) create their node in. */
function currentDocument(): Document {
	if (!current) throw new TypeError('No document');
	return current;
}

/** The test window's viewport, the environment media queries read; an iframe's document has its own. */
const TOP_VIEWPORT = { width: 800, height: 600, dppx: 1 };

export class Document extends Node {
	/** @internal */
	readonly _engine: Engine;
	/** @internal */
	readonly _x: Engine['x'];
	/** @internal */
	readonly _tree: Tree;
	/** @internal */
	_nodes!: Registry;
	/** @internal */
	readonly _html: boolean;
	/** @internal */
	_window: Window | null = null;
	/** @internal The focused element. */
	_focused: Element | null = null;
	/** @internal What the last user input that moved or cleared focus was: nothing, a key or a pointer. */
	_focusType: 'none' | 'keyboard' | 'pointer' = 'none';
	/** @internal Counts the changes to the tree, its sheets and the viewport: layout.ts's cache is good for one value. */
	_generation = 0;
	#layout: { key: string; layout: Layout } | null = null;
	#animations: AnimationHost | undefined;

	/** @internal The document's animations (src/cssom/animations.ts): its timeline and the engine's frame step. */
	_animations(): AnimationHost {
		return (this.#animations ??= new AnimationHost(animationEnv(this), performance.now()));
	}

	/** @internal The animation host when one exists. */
	_animationsIfAny(): AnimationHost | undefined {
		return this.#animations;
	}

	get timeline(): DocumentTimeline {
		return this._animations().timeline;
	}

	getAnimations(): Animation[] {
		return documentAnimations(this._animations());
	}

	/** @internal The synthetic layout of the document as it is now. */
	_layout(): Layout {
		const size = this._viewportSize();
		const key = `${this._generation}:${this._scrollY}:${size.width}x${size.height}`;
		if (this.#layout?.key !== key) this.#layout = { key, layout: new Layout(this) };
		return this.#layout.layout;
	}

	/** @internal The element the pointer is over, and the one it pressed. */
	_hovered: Element | null = null;
	_pressed: Element | null = null;

	/**
	 * @internal Puts :hover, :active and :focus-within on the right ancestors again, after an element entered or left
	 * the top layer: they stop at a top layer element (Selectors 4's user action pseudo-classes).
	 */
	_refreshChains(): void {
		const clear = (el: Element | null, bits: number) => {
			for (let n: Node | null = el; n; n = n._parentIncl())
				if (n instanceof Element) n._setState(bits, false);
		};
		clear(this._hovered, State.Hover);
		this._hovered?._setChain(State.Hover, true);
		clear(this._pressed, State.Active);
		this._pressed?._setChain(State.Active, true);
		const focused = this._focused;
		if (focused) {
			const visible = (this._x.nodeState(focused._id) & State.FocusVisible) !== 0;
			clear(focused, State.Focus | State.FocusWithin | State.FocusVisible);
			focused._focusBits(true, visible);
		}
	}

	/** @internal Whether autofocus has focused an element. */
	_autofocused = false;
	/** @internal Elements with autofocus inserted since the last rendering update. */
	_autofocusCandidates: Element[] = [];
	/** @internal How far scrollIntoView moved the viewport down. */
	_scrollY = 0;
	#sheetsDirty = true;
	#cascadeDirty = true;
	#sheets: CSSStyleSheet[] = [];
	#adopted: CSSStyleSheet[] = [];
	#loaded: string[] = [];
	/** @internal Element.matchContainer's lists, checked for changes when the window updates the rendering. */
	readonly _containerLists = new Set<ContainerQueryList>();
	/** Query container sizes last reported to the engine, by node id. */
	#reported = new Map<number, [number, number]>();
	#layingOut = false;
	/** Whether the last layout settled with nothing restyled since. */
	#settled = false;
	/** Computed styles read during one layout, by node id. */
	#boxStyles = new Map<number, CSSStyleProperties>();
	/** The synthetic layout of the round being laid out, when a size needed it. */
	#roundLayout: Layout | null = null;

	constructor(html = true) {
		super();
		const engine = new Engine();
		this._engine = engine;
		this._x = engine.x;
		this._tree = new Tree(engine.x);
		// Every tree write changes what layout.ts would find.
		const tree = this._tree as unknown as Record<string, (...args: unknown[]) => unknown>;
		for (const write of [
			'insert',
			'remove',
			'setAttribute',
			'removeAttribute',
			'setData',
			'setState',
			'appendText',
			'addAttributes',
			'moveChildren',
			'createRoot',
		]) {
			const original = tree[write]!.bind(tree);
			tree[write] = (...args) => {
				this._generation++;
				return original(...args);
			};
		}
		this._tree.createRoot(false);
		if (!html) this._tree.setXml(true);
		engine.x.cascadeResetProbe();
		this._animations();
		// The first frame, so that what the document starts with is styled and its events sent.
		scheduleFrame(this);
		this._nodes = new Map([[0, this]]);
		this._html = html;
		// oxlint-disable-next-line typescript/no-this-alias -- `current` is the document new nodes belong to.
		current ??= this;
		this.#writeViewport();
	}

	/** The viewport this document's environment holds. */
	#viewport = { ...TOP_VIEWPORT };
	/** @internal The `<iframe>` this is the content document of. */
	_owner: HTMLIFrameElement | null = null;
	/** @internal The address and base URL of an iframe's document, when it isn't the test's. */
	_address: { url: string; base: string } | null = null;
	/** @internal The iframes whose content documents exist. */
	readonly _frames = new Set<HTMLIFrameElement>();
	/** @internal MediaQueryLists with change listeners, checked when the window updates the rendering. */
	readonly _mediaLists = new Set<MediaQueryList>();
	/** The viewport size the last rendering update reported (a window `resize` event follows a change), if any. */
	#frameReported: { width: number; height: number } | null = null;
	#readyState = 'complete';

	#writeViewport(): void {
		const v = this.#viewport;
		const env = new DataView(this._x.memory.buffer, this._x.env(), 40);
		env.setFloat64(0, v.width, true);
		env.setFloat64(8, v.height, true);
		env.setFloat64(16, v.dppx, true);
	}

	/** @internal The viewport, for an iframe's document brought up to date with its element's size first. */
	_viewportSize(): { width: number; height: number; dppx: number } {
		const owner = this._owner;
		if (owner) {
			const [width, height] = owner._contentSize();
			const v = this.#viewport;
			if (width !== v.width || height !== v.height) {
				v.width = width;
				v.height = height;
				this.#writeViewport();
			}
			this.#frameReported ??= { width, height };
		}
		return this.#viewport;
	}

	/** @internal Marks the document as loading (`false`) or loaded. */
	_setLoaded(loaded: boolean): void {
		this.#readyState = loaded ? 'complete' : 'loading';
	}

	get readyState(): string {
		return this.#readyState;
	}

	/**
	 * @internal HTML's "update the rendering" for this document and its frames: a `resize` event when the viewport's
	 * size changed since the last update, then the media query lists and container query lists whose result flipped.
	 */
	_updateRendering(): void {
		const size = this._viewportSize();
		const last = this.#frameReported;
		if (last && (last.width !== size.width || last.height !== size.height)) {
			this.#frameReported = { width: size.width, height: size.height };
			this._window?.dispatchEvent(new Event('resize'));
		}
		// HTML's focus fixup rule: an element that stopped being focusable (display: none, removed) loses the focus.
		const focused = this._focused;
		if (focused && !focused._focusable()) {
			this._focused = null;
			focused._focusBits(false);
		}
		for (const list of Array.from(this._mediaLists)) list._check();
		for (const list of this._containerLists) list._check();
		for (const frame of Array.from(this._frames)) frame._frame?.document._updateRendering();
		// Flush autofocus candidates, before the animation frame callbacks: the first one still connected takes the
		// focus when nothing has it.
		for (const el of this._autofocusCandidates.splice(0)) {
			if (this._focused !== null || this._autofocused) break;
			if (!el.isConnected || el._doc !== this) continue;
			this._autofocused = true;
			el._focusWith('script');
		}
	}

	override _nodeName(): string {
		return '#document';
	}

	override _kind(): number {
		return K_DOCUMENT;
	}

	/** @internal The DOM object for a store id, made on first sight. */
	_node(id: number): Node | null {
		if (id < 0) return null;
		return this._nodes.get(id) ?? this._wrap(id);
	}

	/** @internal */
	_wrap(id: number): Node {
		const kind = this._x.nodeKind(id);
		let node: Node;
		const make = <T extends Node>(cls: new () => T): T => {
			pending = [this, id];
			return new cls();
		};
		switch (kind) {
			case K_ELEMENT: {
				const ns = this._tree.source.namespace(id);
				const name = this._tree.source.name(id);
				const custom = ns === HTML_NS ? definitionByName(this, name) : undefined;
				if (custom) return wrapCustom(this, id, custom);
				node = make(
					ns === HTML_NS
						? (HTML_CLASSES[name] ?? htmlInterfaces.HTMLElement!)
						: ns === SVG_NS
							? SVGElement
							: ns === MATHML_NS
								? MathMLElement
								: Element,
				);
				break;
			}
			case K_TEXT:
				node = make(Text);
				break;
			case K_COMMENT:
				node = make(Comment);
				break;
			case K_DOCTYPE:
				node = make(DocumentType);
				break;
			case K_PI:
				node = make(ProcessingInstruction);
				break;
			case K_FRAGMENT:
				node = make(this._tree.host(id) >= 0 ? ShadowRoot : DocumentFragment);
				break;
			default:
				throw new DOMException(`Unknown node kind ${kind}`, 'InvalidStateError');
		}
		return node;
	}

	/** @internal A new parentless fragment node. */
	_fragment(): number {
		return this._engine.check('storeFragment', this._x.storeFragment());
	}

	/** @internal Builds a parsed HTML node through this document. */
	_build(n: HtmlNode): Node {
		switch (n.type) {
			case 'text':
				return this.createTextNode(n.data);
			case 'comment':
				return this.createComment(n.data);
			case 'doctype':
				return this.implementation.createDocumentType(n.name, n.publicId, n.systemId);
			case 'processing-instruction':
				return this.createProcessingInstruction(n.target, n.data);
			case 'element': {
				const el =
					n.namespace === HTML_NS
						? this.createElement(n.name)
						: this.createElementNS(n.namespace, n.name);
				for (const a of n.attributes) this._tree.setAttribute(el._id, a);
				for (const c of n.children) el.appendChild(this._build(c));
				if (n.content) {
					const content = (el as HTMLTemplateElement).content;
					for (const c of n.content.children) content.appendChild(this._build(c));
				}
				return el;
			}
		}
	}

	/** @internal A node was inserted, removed or changed its text. */
	_mutated(): void {
		this._generation++;
		this.#sheetsDirty = true;
		this.#updateQuirks();
	}

	#quirks = 'no-quirks';

	/**
	 * Sets the tree's quirks mode from the doctype, as HTML's parser would: none is quirks mode, the plain `html`
	 * doctype is not, and a public identifier is quirks mode but for the XHTML 1.0 and HTML 4.01 transitional and
	 * frameset ones (limited, the latter with a system identifier). The identifiers HTML lists beyond those aren't
	 * read. An XML document, or one without a root element yet, has no quirks.
	 */
	#updateQuirks(): void {
		if (!this._html || this.parentNode !== null) return;
		let mode = 'no-quirks';
		if (this.documentElement) {
			const doctype = this._children().find((n): n is DocumentType => n instanceof DocumentType);
			if (!doctype) mode = 'quirks';
			else {
				const pub = doctype.publicId.toLowerCase();
				const sys = doctype.systemId;
				if (doctype.name.toLowerCase() !== 'html') mode = 'quirks';
				else if (/^-\/\/w3c\/\/dtd xhtml 1\.0 (transitional|frameset)\/\//.test(pub))
					mode = 'limited-quirks';
				else if (/^-\/\/w3c\/\/dtd html 4\.01 (transitional|frameset)\/\//.test(pub))
					mode = sys === '' ? 'quirks' : 'limited-quirks';
				else if (pub !== '' && pub !== '-//w3c//dtd html 4.0//en') mode = 'quirks';
			}
		}
		if (mode === this.#quirks) return;
		this.#quirks = mode;
		this._tree.setQuirksMode(mode as 'quirks');
	}

	/** @internal A sheet's rules changed. */
	_sheetsChanged(): void {
		this._generation++;
		this.#cascadeDirty = true;
	}

	/** @internal Every form control wrapped so far, whose validity the engine reads as a state bit. */
	readonly _controls = new Set<Element>();

	/**
	 * @internal Sets State.ValidityFailed on each form control that is a candidate for constraint validation and
	 * isn't valid, and clears it elsewhere (docs/host-api.md): the engine counts the bit as a failure it can't compute.
	 */
	_syncValidity(): void {
		for (const el of this.querySelectorAll('input, textarea, select, button'))
			this._controls.add(el);
		for (const el of this._controls) {
			const failed = willValidate(el) && !isValid(el as Control);
			const has = (this._x.nodeState(el._id) & State.ValidityFailed) !== 0;
			if (failed !== has) el._setState(State.ValidityFailed, failed);
		}
	}

	/** @internal A selector list compiled for matching, or a SyntaxError. */
	_selector(text: string): number {
		if (/valid/i.test(text)) this._syncValidity();
		const e = this._engine;
		const list = e.check('compileSelector', e.x.probeSelector(e.input(String(text))));
		if (list < 0) throw new DOMException(`'${text}' is not a valid selector`, 'SyntaxError');
		return list;
	}

	/** @internal Brings the engine's sheets up to date. */
	_flush(): void {
		this._viewportSize();
		this._syncValidity();
		const sheets = [...this.styleSheets, ...this.#adopted].filter(
			(s) => !s.disabled && this._mediaMatches(s.media.mediaText),
		);
		// Each shadow tree's sheets after the document's, scoped to it.
		const scoped: [number, CSSStyleSheet][] = sheets.map((sheet) => [0, sheet]);
		for (const root of this._shadowRoots())
			for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets])
				if (!sheet.disabled && this._mediaMatches(sheet.media.mediaText))
					scoped.push([root._id, sheet]);
		const texts = scoped.map(([scope, sheet]) => `${scope}\u0000${sheetText(sheet)}`);
		if (
			!this.#cascadeDirty &&
			texts.length === this.#loaded.length &&
			texts.every((t, i) => t === this.#loaded[i])
		) {
			this._layoutContainers();
			return;
		}
		const x = this._x;
		x.cascadeSheetsClear();
		this._engine.check(
			'cascadeSheetAdd',
			x.cascadeSheetAdd(this._engine.input(UA_SHEET), Origin.UserAgent),
		);
		for (const [scope, sheet] of scoped) {
			const id = this._engine.check(
				'cascadeSheetAdd',
				x.cascadeSheetAdd(this._engine.input(sheetText(sheet)), Origin.Author),
			);
			if (scope !== 0) x.cascadeSheetScope(id, scope);
			// A constructed stylesheet has no owner node, which roots its implicit @scope at its tree.
			const owner = sheet.ownerNode as { _id: number } | null;
			if (owner) x.cascadeSheetOwner(id, owner._id);
		}
		this.#loaded = texts;
		this.#cascadeDirty = false;
		this._layoutContainers();
	}

	/**
	 * @internal Stands in for layout where container queries need it: reports each query container's content box to
	 * the engine when its styles state the size outright (a px width or height, or a percentage of an ancestor's that
	 * does), and leaves every other size unknown. Sizes can depend on container queries, so it repeats until they
	 * settle.
	 */
	_layoutContainers(): void {
		if (this.#layingOut) return;
		// Containers come from sheets, or from style attributes, which records computed earlier show.
		const uses =
			this.#loaded.some((t) => /container/i.test(t)) || this._x.cascadeContainersProbe() > 0;
		if (!uses) return;
		this.#layingOut = true;
		try {
			const x = this._x;
			const e = this._engine;
			for (let round = 0; round < 4; round++) {
				const restyled = e.check('cascadeUpdate', x.cascadeUpdateProbe());
				if (round === 0 && restyled === 0 && this.#settled) return;
				this.#settled = false;
				this.#boxStyles.clear();
				this.#roundLayout = null;
				const n = e.check('containers', x.cascadeContainersProbe());
				const ids = Array.from(new Int32Array(x.memory.buffer, x.region(R_MOUT), n));
				let changed = false;
				for (const id of ids) {
					const [w, h] = this._contentBox(id);
					const last = this.#reported.get(id);
					if (last && Object.is(last[0], w) && Object.is(last[1], h)) continue;
					this.#reported.set(id, [w, h]);
					const v = new DataView(x.memory.buffer, x.inbuf(16), 16);
					v.setFloat64(0, w, true);
					v.setFloat64(8, h, true);
					e.check('containerSize', x.cascadeContainerSizeProbe(id));
					changed = true;
				}
				if (!changed) {
					this.#settled = true;
					break;
				}
				// Reported sizes restyle: what layout.ts found is stale.
				this._generation++;
			}
			// Sizes that still change after the rounds (a cycle: a container's max-width set by a query on its own
			// width) stay as reported until something else changes, rather than redoing the rounds on every read.
			this.#settled = true;
		} finally {
			this.#layingOut = false;
			this.#roundLayout = null;
			this.#boxStyles.clear();
		}
	}

	/** Whether every ancestor of element id lays its children out in block flow (not flex, grid, table or inline). */
	#blockParent(id: number, style: (n: number) => CSSStyleProperties): boolean {
		for (let p = this._elementParent(id); p >= 0; p = this._elementParent(p)) {
			if (!/^(block|flow-root|list-item)$/.test(style(p).getPropertyValue('display').trim()))
				return false;
		}
		return true;
	}

	/** @internal Element id's content box [width, height] in px as its computed styles state it, NaN where unknown. */
	_contentBox(id: number): [number, number] {
		const style = (n: number) => {
			let cs = this.#boxStyles.get(n);
			if (!cs) this.#boxStyles.set(n, (cs = this._computedNoFlush(n)));
			return cs;
		};
		for (let n = id; n >= 0; n = this._elementParent(n))
			if (style(n).getPropertyValue('display') === 'none') return [NaN, NaN];
		const cs = style(id);
		// Size containment doesn't apply to inline boxes, tables and their internal boxes, ruby, display: contents or
		// SVG's insides (CSS Contain 2 §3.1): such a container has no size to query.
		const display = cs.getPropertyValue('display').trim();
		if (
			/^(inline|contents|ruby|ruby-.*)$/.test(display) ||
			/table/.test(display) ||
			(this._tree.source.namespace(id) === SVG_NS && this._tree.source.name(id) !== 'svg')
		)
			return [NaN, NaN];
		const px = (v: string) => {
			const m = /^(-?[\d.]+(?:e[+-]?\d+)?)px$/i.exec(v.trim());
			return m ? Number(m[1]) : NaN;
		};
		const axis = (prop: 'width' | 'height', i: 0 | 1, sides: [string, string]) => {
			const v = cs.getPropertyValue(prop).trim();
			let size = px(v);
			const pct = /^(-?[\d.]+)%$/.exec(v);
			if (pct) {
				const parent = this._elementParent(id);
				size = parent < 0 ? NaN : (this._contentBox(parent)[i] * Number(pct[1])) / 100;
			}
			// An auto width of an in-flow block-level box is the containing block's: layout.ts has it.
			if (
				Number.isNaN(size) &&
				prop === 'width' &&
				/^(block|flex|grid|flow-root|list-item)$/.test(display) &&
				/^(static|relative)$/.test(cs.getPropertyValue('position')) &&
				cs.getPropertyValue('float') === 'none' &&
				cs.getPropertyValue('width') === 'auto' &&
				this.#blockParent(id, style)
			) {
				const el = this._node(id) as Element;
				const rect = (this.#roundLayout ??= new Layout(this)).rects.get(el)?.[0];
				if (rect) {
					let content = rect.width;
					for (const side of sides) {
						content -= px(cs.getPropertyValue(`padding-${side}`)) || 0;
						content -= px(cs.getPropertyValue(`border-${side}-width`)) || 0;
					}
					return Math.max(content, 0);
				}
			}
			if (Number.isNaN(size)) return NaN;
			if (cs.getPropertyValue('box-sizing') === 'border-box') {
				for (const side of sides) {
					size -= px(cs.getPropertyValue(`padding-${side}`)) || 0;
					size -= px(cs.getPropertyValue(`border-${side}-width`)) || 0;
				}
				size = Math.max(size, 0);
			}
			return size;
		};
		return [axis('width', 0, ['left', 'right']), axis('height', 1, ['top', 'bottom'])];
	}

	/** @internal The parent element's id, -1 at the top. */
	_elementParent(id: number): number {
		const p = this._x.nodeParent(id);
		return p >= 0 && this._x.nodeKind(p) === K_ELEMENT ? p : -1;
	}

	/** @internal Element id's computed style, without flushing sheets or layout (layout reads it). */
	_computedNoFlush(id: number): CSSStyleProperties {
		return computedStyle(
			{ engine: this._engine, flush: () => {}, parent: (n) => this._elementParent(n) },
			id,
		);
	}

	/** @internal Every shadow root attached in this document, in attachment order. */
	_shadows: ShadowRoot[] = [];

	/** @internal The connected shadow roots. */
	_shadowRoots(): ShadowRoot[] {
		return this._shadows.filter((r) => r.isConnected);
	}

	/** @internal Whether a media query list matches the viewport. */
	_mediaMatches(text: string): boolean {
		if (text.trim() === '') return true;
		this._viewportSize();
		const e = this._engine;
		const m = e.check('compileMedia', e.x.probeMediaList(e.input(text)));
		return m >= 0 && e.x.probeEvalMedia(m) === 1;
	}

	get styleSheets(): CSSStyleSheet[] & { item(i: number): CSSStyleSheet | null } {
		if (this.#sheetsDirty) {
			this.#sheets = this._descendants()
				.filter(
					(e): e is HTMLStyleElement | HTMLLinkElement =>
						e instanceof HTMLStyleElement || e instanceof HTMLLinkElement,
				)
				.map((e) => e.sheet)
				.filter((s): s is CSSStyleSheet => s !== null);
			this.#sheetsDirty = false;
		}
		const list = [...this.#sheets];
		return Object.assign(list, { item: (i: number) => list[i] ?? null });
	}

	get adoptedStyleSheets(): CSSStyleSheet[] {
		return [...this.#adopted];
	}

	set adoptedStyleSheets(sheets: CSSStyleSheet[]) {
		for (const s of this.#adopted) setSheetOwner(s, null);
		this.#adopted = [...sheets];
		for (const s of this.#adopted)
			setSheetOwner(s, { node: null, changed: () => this._sheetsChanged() });
		this.#cascadeDirty = true;
	}

	get documentElement(): Element | null {
		return this.firstElementChild;
	}

	get head(): Element | null {
		return (
			this.documentElement
				?._children()
				.find((c): c is Element => c instanceof Element && c.localName === 'head') ?? null
		);
	}

	get body(): Element | null {
		return (
			this.documentElement
				?._children()
				.find((c): c is Element => c instanceof Element && c.localName === 'body') ?? null
		);
	}

	// The test's own address, when the harness gives one (it runs each file at its URL).
	get URL(): string {
		return (
			this._address?.url ??
			(globalThis as { location?: { href: string } }).location?.href ??
			'about:blank'
		);
	}

	get documentURI(): string {
		return this.URL;
	}

	get title(): string {
		return (this.querySelector('title')?.textContent ?? '').replace(/[\t\n\f\r ]+/g, ' ').trim();
	}

	get defaultView(): Window | null {
		return this._window;
	}

	get compatMode(): string {
		return this._tree.source.mode?.(0) === 'quirks' ? 'BackCompat' : 'CSS1Compat';
	}

	get contentType(): string {
		return this._html ? 'text/html' : 'application/xml';
	}

	get characterSet(): string {
		return 'UTF-8';
	}

	get activeElement(): Element | null {
		// Retargeted out of shadow trees.
		let f = this._focused;
		while (f) {
			const r = f.getRootNode();
			if (r === this) return f;
			f = r instanceof ShadowRoot ? r.host : null;
		}
		return this.body;
	}

	elementsFromPoint(x: number, y: number): Element[] {
		return this._layout().elementsFromPoint(Number(x), Number(y));
	}

	elementFromPoint(x: number, y: number): Element | null {
		return this.elementsFromPoint(x, y)[0] ?? null;
	}

	get fonts(): { ready: Promise<unknown>; status: string } {
		return { ready: Promise.resolve(this), status: 'loaded' };
	}

	get implementation(): DOMImplementation {
		return new DOMImplementation(this);
	}

	hasFocus(): boolean {
		return true;
	}

	override get textContent(): null {
		return null;
	}

	getElementById(id: string): Element | null {
		return this._descendants().find((e) => e.id === id) ?? null;
	}

	getElementsByName(name: string): Element[] {
		return this._descendants().filter((e) => e.getAttribute('name') === name);
	}

	#with<T>(fn: () => T): T {
		const saved = current;
		// oxlint-disable-next-line typescript/no-this-alias -- `current` is the document new nodes belong to.
		current = this;
		try {
			return fn();
		} finally {
			current = saved;
		}
	}

	createElement(name: string): HTMLElement {
		const local = this._html ? asciiLower(String(name)) : String(name);
		if (!/^[\p{L}:_][^\s/>\0]*$/u.test(local))
			throw new DOMException(`Invalid element name ${name}`, 'InvalidCharacterError');
		const id = this._tree.createElement(local, this._html ? HTML_NS : null);
		const state = initialState(local, this._html);
		if (state) this._tree.setState(id, state);
		return this._node(id) as HTMLElement;
	}

	createElementNS(ns: string | null, qualified: string): Element {
		const colon = qualified.indexOf(':');
		const local = colon < 0 ? qualified : qualified.slice(colon + 1);
		const id = this._tree.createElement(local, ns || null);
		return this._node(id) as Element;
	}

	createTextNode(data: string): Text {
		return this.#with(() => new Text(data));
	}

	createComment(data: string): Comment {
		return this.#with(() => new Comment(data));
	}

	createProcessingInstruction(target: string, data: string): ProcessingInstruction {
		return this._node(
			this._tree.createProcessingInstruction(target, data),
		) as ProcessingInstruction;
	}

	createDocumentFragment(): DocumentFragment {
		return this.#with(() => new DocumentFragment());
	}

	createEvent(type: string): Event {
		void type;
		return new Event('');
	}

	importNode(node: Node, deep = false): Node {
		if (node._doc === this) return node.cloneNode(deep);
		const html = node instanceof Element ? node.outerHTML : (node.textContent ?? '');
		const tmp = this.createElement('template') as HTMLTemplateElement;
		tmp.innerHTML = html;
		return tmp.content.firstChild ?? this.createTextNode('');
	}

	adoptNode(node: Node): Node {
		if (node._doc === this) return node;
		throw new DOMException(
			'Adopting nodes between documents is not supported',
			'NotSupportedError',
		);
	}
}

export class XMLDocument extends Document {}

export class DOMImplementation {
	readonly #doc: Document;
	constructor(doc: Document) {
		this.#doc = doc;
	}

	createDocumentType(name: string, publicId: string, systemId: string): DocumentType {
		return this.#doc._node(this.#doc._tree.createDoctype(name, publicId, systemId)) as DocumentType;
	}

	createHTMLDocument(title?: string): Document {
		const doc = createHTMLDocument();
		if (title !== undefined) {
			const t = doc.createElement('title');
			t.textContent = title;
			doc.head!.appendChild(t);
		}
		return doc;
	}

	createDocument(ns: string | null, qualified: string | null): XMLDocument {
		const doc = new XMLDocument(false);
		if (qualified) doc.appendChild(doc.createElementNS(ns, qualified));
		return doc;
	}

	hasFeature(): boolean {
		return true;
	}
}

function domRect(x: number, y: number, width: number, height: number): DOMRectReadOnly {
	return {
		x,
		y,
		width,
		height,
		top: y,
		left: x,
		right: x + width,
		bottom: y + height,
		toJSON: () => ({ x, y, width, height }),
	} as DOMRectReadOnly;
}

/** An HTML document with `html`, `head` and `body`. */
export function createHTMLDocument(): Document {
	const doc = new Document();
	doc.appendChild(doc.implementation.createDocumentType('html', '', ''));
	const html = doc.appendChild(doc.createElement('html'));
	html.appendChild(doc.createElement('head'));
	html.appendChild(doc.createElement('body'));
	return doc;
}

// ---- Window ----

// engine/selectors.zena's ids of the pseudo-elements getComputedStyle reads; the legacy four take one colon too.
const PSEUDO_IDS: Record<string, number> = {
	before: 69,
	after: 70,
	'first-line': 71,
	'first-letter': 72,
	marker: 73,
	placeholder: 74,
	selection: 75,
	backdrop: 76,
	'file-selector-button': 77,
	'grammar-error': 78,
	'spelling-error': 79,
	'target-text': 80,
	'details-content': 82,
	checkmark: 83,
	'picker-icon': 84,
	'scroll-marker': 85,
	'scroll-marker-group': 86,
	'search-text': 96,
};

function pseudoId(text: string | null | undefined): number | undefined {
	if (!text) return undefined;
	const m = /^(::?)([a-z-]+)$/i.exec(String(text));
	if (!m) return undefined;
	const name = m[2]!.toLowerCase();
	if (m[1] === ':' && !['before', 'after', 'first-line', 'first-letter'].includes(name))
		return undefined;
	return PSEUDO_IDS[name];
}

class ContainerQueryList extends EventTargetBase {
	readonly query: string;
	readonly #text: string;
	readonly #element: Element;
	readonly #valid: boolean;
	#last: boolean;
	onchange: ((e: Event) => void) | null = null;

	constructor(element: Element, text: string) {
		super();
		this.#element = element;
		this.#text = text;
		const conditions = compileContainer(text);
		this.#valid = conditions !== null;
		this.query = conditions ? conditionsText(conditions) : '';
		this.#last = this.matches;
		element._doc._containerLists.add(this);
	}

	get matches(): boolean {
		if (!this.#valid) return false;
		const doc = this.#element._doc;
		doc._flush();
		const e = doc._engine;
		const r = e.x.cascadeMatchContainerProbe(this.#element._id, e.input(this.#text));
		return e.check('matchContainer', r) === 1;
	}

	/** @internal Fires `change` when matches flipped since the last check. */
	_check(): void {
		const m = this.matches;
		if (m === this.#last) return;
		this.#last = m;
		const event = new Event('change');
		dispatch(event, [this]);
		if (typeof this.onchange === 'function') this.onchange.call(this, event);
	}
}

class MediaQueryList extends EventTargetBase {
	readonly media: string;
	readonly #doc: Document;
	#last: boolean | null = null;
	#onchange: ((e: Event) => void) | null = null;
	constructor(doc: Document, query: string) {
		super();
		this.#doc = doc;
		this.media = serializeMedia(query);
	}

	get matches(): boolean {
		return this.#doc._mediaMatches(this.media === '' ? 'all' : this.media);
	}

	get onchange(): ((e: Event) => void) | null {
		return this.#onchange;
	}

	set onchange(handler: ((e: Event) => void) | null) {
		this.#onchange = typeof handler === 'function' ? handler : null;
		if (this.#onchange) this.#watch();
	}

	/** Starts checking for a change at each rendering update, from the result as it is now. */
	#watch(): void {
		if (this.#last === null) this.#last = this.matches;
		this.#doc._mediaLists.add(this);
	}

	override addEventListener(
		type: string,
		callback: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions,
	): void {
		if (type === 'change') this.#watch();
		super.addEventListener(type, callback, options);
	}

	addListener(cb: EventListener | null): void {
		this.addEventListener('change', cb);
	}

	removeListener(cb: EventListener | null): void {
		this.removeEventListener('change', cb);
	}

	/** @internal Fires `change` when matches flipped since the last check. */
	_check(): void {
		const m = this.matches;
		if (m === this.#last) return;
		this.#last = m;
		const event = new Event('change');
		Object.defineProperties(event, {
			media: { value: this.media },
			matches: { value: m },
		});
		dispatch(event, [this]);
		this.#onchange?.call(this, event);
	}
}

// Windows are made by giving a scope Window's prototype (Window.init), so they hold no private fields.
const navigators = new WeakMap<Window, object>();
const cssNamespaces = new WeakMap<
	Window,
	typeof CSS & { registerProperty(definition: unknown): void }
>();
/** Node's navigator, read before any window's scope can shadow it. */
const hostNavigator = globalThis.navigator as Navigator | undefined;

/** Whether the element is in its document's flat tree, in a document that is rendered (CSSOM §getComputedStyle). */
function inFlatTree(element: Element): boolean {
	let n: Node = element;
	for (;;) {
		const p = n.parentNode;
		if (p === null) return false;
		if (p instanceof Document) {
			const owner = p._owner;
			return owner === null || (!owner._unrendered() && inFlatTree(owner));
		}
		if (p instanceof ShadowRoot) n = p.host;
		else if (p instanceof Element && p._shadow) {
			const slot = assignedSlotOf(n);
			if (!slot) return false;
			n = slot;
		} else n = p;
	}
}

let frameIds = 0;
const frameQueues = new WeakMap<
	object,
	{ callbacks: Map<number, (t: number) => void>; timer?: unknown }
>();

function frameQueue(doc: Document | null | undefined) {
	const key = doc ?? globalThis;
	let queue = frameQueues.get(key);
	if (!queue) frameQueues.set(key, (queue = { callbacks: new Map() }));
	return queue;
}

/** Schedules the document's next frame: the rendering update, the animation step, then the callbacks asked for. */
function scheduleFrame(doc: Document | null | undefined): void {
	const queue = frameQueue(doc);
	queue.timer ??= setTimeout(() => {
		queue.timer = undefined;
		const run = [...queue.callbacks.values()];
		queue.callbacks.clear();
		// Updating the rendering reports resizes and evaluates media and container query lists first.
		doc?._updateRendering();
		const animations = doc?._animationsIfAny();
		animations?.frame(performance.now());
		const now = animations ? animations.time : performance.now();
		for (const callback of run) callback(now);
		if (queue.callbacks.size > 0 || animations?.needsFrame()) scheduleFrame(doc);
	}, 16);
}

/** What src/cssom/animations.ts needs from the document that owns an animation host. */
function animationEnv(doc: Document): AnimationEnv {
	return {
		engine: doc._engine,
		flushStyle: () => {
			doc._flush();
			doc._engine.check('cascadeUpdate', doc._x.cascadeUpdateProbe());
		},
		element: (id) => doc._node(id),
		nodeOf: (target) => (target instanceof Element && target._doc === doc ? target._id : -1),
		pseudoId: (text) => pseudoId(text),
		before: (a, b) => {
			const na = doc._node(a);
			const nb = doc._node(b);
			return na !== null && nb !== null && (na.compareDocumentPosition(nb) & 4) !== 0;
		},
		wake: () => scheduleFrame(doc),
		rendered: (id) => {
			const node = doc._node(id);
			if (!(node instanceof Element) || !node.isConnected) return false;
			for (let e: Element | null = node; e; e = e.parentElement) {
				if (doc._computedNoFlush(e._id).getPropertyValue('display') === 'none') return false;
			}
			return true;
		},
		styleOf: (id) => {
			const node = doc._node(id);
			return node instanceof HTMLElement || node instanceof SVGElement ? node.style : null;
		},
	};
}

bindAnimations({
	hostOf: (target) => (target instanceof Element ? target._doc._animations() : null),
	current: () => currentDocument()._animations(),
});

export class Window extends EventTargetBase {
	declare readonly document: Document;

	static init(window: Window, document: Document): Window {
		Object.defineProperty(window, 'document', { get: () => document, configurable: true });
		document._window = window;
		current = document;
		return window;
	}

	get innerWidth(): number {
		return this.document._viewportSize().width;
	}

	get innerHeight(): number {
		return this.document._viewportSize().height;
	}

	get devicePixelRatio(): number {
		return this.document._viewportSize().dppx;
	}

	/** A navigator with navigator.preferences (preferences.ts) over this window's document. */
	get navigator(): object {
		const host = hostNavigator;
		let nav = navigators.get(this);
		if (nav) return nav;
		nav = {
			userAgent: host?.userAgent ?? '',
			language: host?.language ?? 'en-US',
			languages: host?.languages ?? ['en-US'],
			platform: host?.platform ?? '',
			hardwareConcurrency: host?.hardwareConcurrency ?? 1,
			preferences: new PreferenceManager((offset, value) => {
				const x = this.document._x;
				new DataView(x.memory.buffer, x.env(), 168).setInt32(offset, value, true);
			}),
		};
		navigators.set(this, nav);
		return nav;
	}

	get CSS(): typeof CSS & { registerProperty(definition: unknown): void } {
		const engine = this.document._engine;
		// One namespace object per window, with the class string a namespace object has (WebIDL §3.13).
		let css = cssNamespaces.get(this);
		if (!css) {
			css = Object.defineProperty(
				{
					...CSS,
					registerProperty: (definition: unknown) => registerProperty(engine, definition),
				},
				Symbol.toStringTag,
				{ value: 'CSS', configurable: true },
			);
			cssNamespaces.set(this, css);
		}
		return css;
	}

	getComputedStyle(element: Element, pseudo?: string | null): CSSStyleProperties {
		const doc = element._doc;
		const host: ComputeHost = {
			engine: doc._engine,
			flush: () => {
				doc._flush();
				doc._animationsIfAny()?.afterStyle();
			},
			// The flat tree's parent, as the engine inherits (a shadow root's host, a slotted element's slot).
			parent: (id) => {
				const x = doc._x;
				const p = x.nodeParent(id);
				if (p < 0) return -1;
				if (x.nodeKind(p) !== K_ELEMENT) return x.nodeHost(p);
				if (x.nodeShadowRoot(p) < 0) return p;
				const node = doc._node(id);
				return (node && assignedSlotOf(node)?._id) ?? p;
			},
			// The style is live: an element with no box in the flat tree (detached, outside it, or in a frame that isn't
			// rendered) has an empty declaration whenever it is read (CSSOM §getComputedStyle).
			connected: () => inFlatTree(element),
		};
		const pe = pseudoId(pseudo);
		if (pe !== undefined) host.pseudo = pe;
		return computedStyle(host, element._id);
	}

	matchMedia(query: string): MediaQueryList {
		return new MediaQueryList(this.document, String(query));
	}

	requestAnimationFrame(cb: (t: number) => void): number {
		// Tests call it bare, so `this` may be unset; the latest document is the window's.
		const doc = (this as Window | undefined)?.document ?? current;
		const queue = frameQueue(doc);
		const id = ++frameIds;
		queue.callbacks.set(id, cb);
		// The callbacks asked for before the frame run in it, after the rendering update.
		scheduleFrame(doc);
		return id;
	}

	cancelAnimationFrame(id: number): void {
		frameQueue((this as Window | undefined)?.document ?? current).callbacks.delete(Number(id));
	}

	scrollTo(): void {}

	scrollBy(): void {}

	getSelection(): null {
		return null;
	}

	override dispatchEvent(event: Event): boolean {
		return dispatch(event, [this]);
	}
}

// ---- Custom elements (HTML §4.13) ----
// A registry per document. Defining a name upgrades the document's elements with it (shadow trees included): the
// constructor runs with the element as `this`, the element is :defined (State.Defined), and connectedCallback runs
// for a connected one. Elements created with a defined name are built by their constructor; connectedCallback runs
// when one is inserted into the document. Customized built-ins and the other reactions aren't supported.

interface CustomDefinition {
	readonly name: string;
	readonly ctor: CustomElementConstructor;
}

const customDefinitions = new WeakMap<Document, Map<string, CustomDefinition>>();
const definedPromises = new WeakMap<
	Document,
	Map<string, { promise: Promise<unknown>; resolve(v: unknown): void }>
>();
/** The element an upgrade constructs over: HTMLElement's constructor returns it. */
let upgrading: HTMLElement | null = null;

function definitionByName(doc: Document, name: string): CustomDefinition | undefined {
	return customDefinitions.get(doc)?.get(name);
}

function definitionByCtor(doc: Document, ctor: unknown): CustomDefinition | undefined {
	for (const d of customDefinitions.get(doc)?.values() ?? []) if (d.ctor === ctor) return d;
	return undefined;
}

/** HTMLElement's constructor: the element being upgraded, or null after preparing `new` of a defined element. */
function constructCustom(target: unknown): HTMLElement | null {
	const up = upgrading;
	if (up) {
		upgrading = null;
		return up;
	}
	if (!pending) {
		const doc = currentDocument();
		const def = definitionByCtor(doc, target);
		if (!def) throw new TypeError('Illegal constructor');
		const id = doc._tree.createElement(def.name, HTML_NS);
		doc._tree.setState(id, State.Defined);
		pending = [doc, id];
	}
	return null;
}

/** Builds the wrapper of a new element with a defined name through its constructor, and marks it :defined. */
function wrapCustom(doc: Document, id: number, def: CustomDefinition): Node {
	pending = [doc, id];
	const el = Reflect.construct(def.ctor, []) as unknown as HTMLElement;
	el._setState(State.Defined, true);
	return el;
}

/** Every element below root, shadow trees included, in tree order. */
function shadowIncluding(root: Node): Element[] {
	const out: Element[] = [];
	const walk = (n: Node) => {
		const sr = n instanceof Element ? n._shadow : null;
		if (sr) walk(sr);
		for (const c of n._children()) {
			if (c instanceof Element) out.push(c);
			walk(c);
		}
	};
	walk(root);
	return out;
}

function upgrade(doc: Document, el: Element, def: CustomDefinition): void {
	if (el instanceof def.ctor) return;
	Object.setPrototypeOf(el, def.ctor.prototype as object);
	upgrading = el as HTMLElement;
	try {
		Reflect.construct(def.ctor, []);
	} finally {
		upgrading = null;
	}
	(el as HTMLElement)._setState(State.Defined, true);
	if (el.isConnected) connected(el);
}

function connected(el: Element): void {
	const cb = (el as { connectedCallback?: () => void }).connectedCallback;
	if (typeof cb === 'function') cb.call(el);
}

/** Runs connectedCallback for the custom elements a node's insertion connected. */
function connectCustom(node: Node): void {
	const defs = customDefinitions.get(node._doc);
	if (!defs || defs.size === 0 || !node.isConnected) return;
	const all = node instanceof Element ? [node, ...shadowIncluding(node)] : shadowIncluding(node);
	for (const el of all) {
		const def = el.namespaceURI === HTML_NS ? defs.get(el.localName) : undefined;
		if (def && el instanceof def.ctor) connected(el);
	}
}

export class CustomElementRegistry {
	readonly #doc: Document;

	constructor(doc: Document) {
		this.#doc = doc;
	}

	define(name: string, ctor: CustomElementConstructor): void {
		const n = String(name);
		if (typeof ctor !== 'function') throw new TypeError('The constructor is not a function');
		if (!isCustomName(n))
			throw new DOMException(`${n} is not a valid custom element name`, 'SyntaxError');
		let defs = customDefinitions.get(this.#doc);
		if (!defs) customDefinitions.set(this.#doc, (defs = new Map()));
		if (defs.has(n)) throw new DOMException(`${n} is already defined`, 'NotSupportedError');
		if (definitionByCtor(this.#doc, ctor))
			throw new DOMException('The constructor is already defined', 'NotSupportedError');
		const def = { name: n, ctor };
		defs.set(n, def);
		for (const el of shadowIncluding(this.#doc))
			if (el.namespaceURI === HTML_NS && el.localName === n) upgrade(this.#doc, el, def);
		definedPromises.get(this.#doc)?.get(n)?.resolve(ctor);
	}

	get(name: string): CustomElementConstructor | undefined {
		return definitionByName(this.#doc, String(name))?.ctor;
	}

	getName(ctor: unknown): string | null {
		return definitionByCtor(this.#doc, ctor)?.name ?? null;
	}

	whenDefined(name: string): Promise<unknown> {
		const n = String(name);
		if (!isCustomName(n))
			return Promise.reject(
				new DOMException(`${n} is not a valid custom element name`, 'SyntaxError'),
			);
		const def = definitionByName(this.#doc, n);
		if (def) return Promise.resolve(def.ctor);
		let map = definedPromises.get(this.#doc);
		if (!map) definedPromises.set(this.#doc, (map = new Map()));
		let entry = map.get(n);
		if (!entry) {
			let resolve!: (v: unknown) => void;
			const promise = new Promise((r) => {
				resolve = r;
			});
			entry = { promise, resolve };
			map.set(n, entry);
		}
		return entry.promise;
	}

	upgrade(root: Node): void {
		for (const el of [root, ...shadowIncluding(root)]) {
			if (!(el instanceof Element) || el.namespaceURI !== HTML_NS) continue;
			const def = definitionByName(this.#doc, el.localName);
			if (def) upgrade(this.#doc, el, def);
		}
	}
}

const registries = new WeakMap<Document, CustomElementRegistry>();

Object.defineProperty(Window.prototype, 'customElements', {
	configurable: true,
	get(this: Window): CustomElementRegistry {
		let r = registries.get(this.document);
		if (!r) registries.set(this.document, (r = new CustomElementRegistry(this.document)));
		return r;
	},
});

/** CustomStateSet: an element's custom states, which :state() matches (Tree.setCustomStates). */
export class CustomStateSet {
	readonly #el: Element;
	readonly #set = new Set<string>();

	constructor(el: Element) {
		this.#el = el;
	}

	#sync(): void {
		this.#el._doc._tree.setCustomStates(this.#el._id, this.#set);
	}

	add(value: string): this {
		const v = String(value);
		if (!this.#set.has(v)) {
			this.#set.add(v);
			this.#sync();
		}
		return this;
	}

	delete(value: string): boolean {
		const had = this.#set.delete(String(value));
		if (had) this.#sync();
		return had;
	}

	has(value: string): boolean {
		return this.#set.has(String(value));
	}

	clear(): void {
		if (this.#set.size === 0) return;
		this.#set.clear();
		this.#sync();
	}

	get size(): number {
		return this.#set.size;
	}

	forEach(cb: (value: string, key: string, set: CustomStateSet) => void, thisArg?: unknown): void {
		this.#set.forEach((v) => cb.call(thisArg, v, v, this));
	}

	values(): IterableIterator<string> {
		return this.#set.values();
	}

	keys(): IterableIterator<string> {
		return this.#set.keys();
	}

	entries(): IterableIterator<[string, string]> {
		return this.#set.entries();
	}

	[Symbol.iterator](): IterableIterator<string> {
		return this.#set.values();
	}
}

export class ElementInternals {
	readonly #el: HTMLElement;
	readonly states: CustomStateSet;

	constructor(el: HTMLElement) {
		this.#el = el;
		this.states = new CustomStateSet(el);
	}

	get shadowRoot(): ShadowRoot | null {
		return this.#el._shadow;
	}
}

const internals = new WeakMap<Element, ElementInternals>();

Object.defineProperty(HTMLElement.prototype, 'attachInternals', {
	configurable: true,
	writable: true,
	value(this: HTMLElement): ElementInternals {
		if (!isCustomName(this.localName))
			throw new DOMException('attachInternals is only for custom elements', 'NotSupportedError');
		if (internals.has(this))
			throw new DOMException('Internals are already attached', 'NotSupportedError');
		const i = new ElementInternals(this);
		internals.set(this, i);
		return i;
	},
});

// ---- Manual slot assignment (DOM §4.2.2.3) ----
// slot.assign() keeps each slottable's slot here and in the store (Tree.assignSlot); a shadow root attached with
// slotAssignment: 'manual' tells the store too (Tree.setSlotAssignment).

const manualSlot = new WeakMap<Node, HTMLSlotElement>();
const manuallyAssigned = new WeakMap<HTMLSlotElement, Node[]>();

/** The slot slottable n is manually assigned to, while that slot is in the shadow tree root. */
function manualSlotOf(n: Node, root: ShadowRoot): HTMLSlotElement | null {
	const slot = manualSlot.get(n);
	return slot && slot.getRootNode() === root ? slot : null;
}

/** The nodes slot.assign() gave a slot that are children of its root's host, in the order given. */
function manualAssignedNodes(slot: HTMLSlotElement, root: ShadowRoot): Node[] {
	return (manuallyAssigned.get(slot) ?? []).filter((n) => n.parentNode === root.host);
}

function assignSlot(this: HTMLSlotElement, ...nodes: Node[]): void {
	for (const n of nodes)
		if (!(n instanceof Element) && !(n instanceof Text))
			throw new TypeError('assign() takes elements and text nodes');
	const tree = this._doc._tree;
	for (const n of manuallyAssigned.get(this) ?? []) {
		manualSlot.delete(n);
		tree.assignSlot(n._id, -1);
	}
	const set: Node[] = [];
	for (const n of nodes) {
		if (set.includes(n)) continue;
		const old = manualSlot.get(n);
		if (old && old !== this)
			manuallyAssigned.set(
				old,
				(manuallyAssigned.get(old) ?? []).filter((m) => m !== n),
			);
		manualSlot.set(n, this);
		tree.assignSlot(n._id, this._id);
		set.push(n);
	}
	manuallyAssigned.set(this, set);
}

Object.defineProperty(HTMLSlotElement.prototype, 'assign', {
	configurable: true,
	writable: true,
	value: assignSlot,
});

// ---- Dialogs, details and media elements ----

/** The dialog element (HTML §4.11.4): show() and showModal() open it, close() and requestClose() close it. */
export class HTMLDialogElement extends HTMLElement {
	returnValue = '';

	get open(): boolean {
		return this.hasAttribute('open');
	}

	set open(v: boolean) {
		if (v) this.setAttribute('open', '');
		else this.#closed(null);
	}

	show(): void {
		if (this.open) return;
		this.setAttribute('open', '');
	}

	showModal(): void {
		const modal = (this._doc._x.nodeState(this._id) & State.Modal) !== 0;
		if (this.open && modal) return;
		if (this.open) throw new DOMException('The dialog is already open', 'InvalidStateError');
		if (!this.isConnected)
			throw new DOMException('The dialog is not connected', 'InvalidStateError');
		this.setAttribute('open', '');
		this._setState(State.Modal, true);
		this._doc._refreshChains();
	}

	close(result?: string): void {
		this.#closed(result ?? null);
	}

	requestClose(result?: string): void {
		if (!this.open) return;
		this.dispatchEvent(new Event('cancel', { cancelable: true }));
		this.#closed(result ?? null);
	}

	#closed(result: string | null): void {
		if (!this.open) return;
		this.removeAttribute('open');
		this._setState(State.Modal, false);
		this._doc._refreshChains();
		if (result !== null) this.returnValue = result;
		setTimeout(() => this.dispatchEvent(new Event('close')), 0);
	}
}

/** The details element's open attribute, reflected. */
export class HTMLDetailsElement extends HTMLElement {
	get open(): boolean {
		return this.hasAttribute('open');
	}

	set open(v: boolean) {
		if (v) this.setAttribute('open', '');
		else this.removeAttribute('open');
	}
}

/**
 * A media element without media (HTML §4.8.11): setting src loads at once (loadedmetadata, loadeddata, canplay),
 * play() and pause() switch the paused attribute, muted and currentTime set :muted and :seeking. Each change sets the
 * store's state bits (State.Playing, Paused, Seeking, Muted); a media element starts paused (Document.createElement).
 */
export class HTMLMediaElement extends HTMLElement {
	#paused = true;
	#muted = false;
	#time = 0;
	#seeking = false;
	#src = '';
	volume = 1;
	readyState = 0;

	get src(): string {
		return this.getAttribute('src') ?? '';
	}

	set src(v: string) {
		this.setAttribute('src', v);
		this.#load();
	}

	load(): void {
		this.#load();
	}

	get currentSrc(): string {
		return this.#src;
	}

	/** The media element load algorithm's resets: not seeking, at time 0, paused. */
	#load(): void {
		this.#src = this.src;
		this.#time = 0;
		if (this.#seeking) {
			this.#seeking = false;
			this._setState(State.Seeking, false);
		}
		if (!this.#paused) {
			this.#paused = true;
			this._setState(State.Playing, false);
			this._setState(State.Paused, true);
			setTimeout(() => this.dispatchEvent(new Event('pause')), 0);
		}
		if (!this.#src) return;
		setTimeout(() => {
			this.readyState = 4;
			for (const type of ['loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough'])
				this.dispatchEvent(new Event(type));
		}, 0);
	}

	get paused(): boolean {
		return this.#paused;
	}

	play(): Promise<void> {
		if (this.#paused) {
			this.#paused = false;
			this._setState(State.Paused, false);
			this._setState(State.Playing, true);
			setTimeout(() => {
				this.dispatchEvent(new Event('play'));
				this.dispatchEvent(new Event('playing'));
			}, 0);
		}
		return Promise.resolve();
	}

	pause(): void {
		if (this.#paused) return;
		this.#paused = true;
		this._setState(State.Playing, false);
		this._setState(State.Paused, true);
		setTimeout(() => this.dispatchEvent(new Event('pause')), 0);
	}

	get muted(): boolean {
		return this.#muted;
	}

	set muted(v: boolean) {
		this.#muted = Boolean(v);
		this._setState(State.Muted, this.#muted);
		setTimeout(() => this.dispatchEvent(new Event('volumechange')), 0);
	}

	get defaultMuted(): boolean {
		return this.hasAttribute('muted');
	}

	set defaultMuted(v: boolean) {
		if (v) this.setAttribute('muted', '');
		else this.removeAttribute('muted');
	}

	get seeking(): boolean {
		return this.#seeking;
	}

	get currentTime(): number {
		return this.#time;
	}

	set currentTime(v: number) {
		this.#time = Number(v);
		this.#seeking = true;
		this._setState(State.Seeking, true);
		setTimeout(() => {
			this.dispatchEvent(new Event('seeking'));
			setTimeout(() => {
				this.#seeking = false;
				this._setState(State.Seeking, false);
				this.dispatchEvent(new Event('timeupdate'));
				this.dispatchEvent(new Event('seeked'));
			}, 0);
		}, 0);
	}
}

export class HTMLVideoElement extends HTMLMediaElement {}
export class HTMLAudioElement extends HTMLMediaElement {}

Object.assign(htmlInterfaces, {
	HTMLDialogElement,
	HTMLDetailsElement,
	HTMLMediaElement,
	HTMLVideoElement,
	HTMLAudioElement,
});
Object.assign(HTML_CLASSES, {
	dialog: HTMLDialogElement,
	details: HTMLDetailsElement,
	video: HTMLVideoElement,
	audio: HTMLAudioElement,
});

/** Whether a new element starts with state the host owns: a media element is paused. */
function initialState(local: string, html: boolean): number {
	return html && (local === 'video' || local === 'audio') ? State.Paused : 0;
}
