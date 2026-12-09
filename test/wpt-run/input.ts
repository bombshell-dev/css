/* oxlint-disable bombshell-dev/max-params, bombshell-dev/no-generic-error -- the event helpers mirror the DOM's event init shapes, and testdriver rejects with plain Errors. */
// User input for the test DOM, through testdriver: keyboard events from `send_keys` and key actions, and a mouse that
// moves, presses and releases over layout.ts's boxes (`test_driver.click` and pointer actions). Each does what a
// browser does that CSS can see: it dispatches the events, sets the user-action state the engine reads (:hover,
// :active, :focus, :focus-visible), and runs the default actions focus and click have. The harness supplies key
// actions (`dispatch`, `isFocusable`); the pointer is added here, by wrapping `test_driver_internal`.
import { State } from '../../src/tree-source.ts';
import {
	Element,
	HTMLElement,
	HTMLInputElement,
	HTMLTextAreaElement,
	type Document,
	type ShadowRoot,
} from './dom.ts';
import type { Node } from './dom.ts';
import { flatChildren } from './layout.ts';

interface KeyInit {
	key: string;
	code?: string;
	location?: number;
	repeat?: boolean;
	altKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
	shiftKey?: boolean;
}

interface Dispatch {
	(event: KeyInit & { type: 'keydown' | 'keyup' }): void;
}

type Init = EventInit & Record<string, unknown>;

export class UIEvent extends Event {
	readonly detail: number;
	readonly view: unknown;
	constructor(type: string, init: Init = {}) {
		super(type, init);
		this.detail = Number(init.detail ?? 0);
		this.view = init.view ?? null;
	}
}

export class MouseEvent extends UIEvent {
	readonly clientX: number;
	readonly clientY: number;
	readonly screenX: number;
	readonly screenY: number;
	readonly button: number;
	readonly buttons: number;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly relatedTarget: EventTarget | null;
	constructor(type: string, init: Init = {}) {
		super(type, init);
		this.clientX = Number(init.clientX ?? 0);
		this.clientY = Number(init.clientY ?? 0);
		this.screenX = Number(init.screenX ?? this.clientX);
		this.screenY = Number(init.screenY ?? this.clientY);
		this.button = Number(init.button ?? 0);
		this.buttons = Number(init.buttons ?? 0);
		this.altKey = Boolean(init.altKey);
		this.ctrlKey = Boolean(init.ctrlKey);
		this.metaKey = Boolean(init.metaKey);
		this.shiftKey = Boolean(init.shiftKey);
		this.relatedTarget = (init.relatedTarget as EventTarget | null | undefined) ?? null;
	}
}

export class PointerEvent extends MouseEvent {
	readonly pointerId: number;
	readonly pointerType: string;
	readonly isPrimary: boolean;
	readonly width: number;
	readonly height: number;
	readonly pressure: number;
	constructor(type: string, init: Init = {}) {
		super(type, init);
		this.pointerId = Number(init.pointerId ?? 1);
		this.pointerType = String(init.pointerType ?? 'mouse');
		this.isPrimary = Boolean(init.isPrimary ?? true);
		this.width = Number(init.width ?? 1);
		this.height = Number(init.height ?? 1);
		this.pressure = Number(init.pressure ?? 0);
	}
}

export class KeyboardEvent extends UIEvent {
	readonly key: string;
	readonly code: string;
	readonly location: number;
	readonly repeat: boolean;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	constructor(type: string, init: Init = {}) {
		super(type, init);
		this.key = String(init.key ?? '');
		this.code = String(init.code ?? '');
		this.location = Number(init.location ?? 0);
		this.repeat = Boolean(init.repeat);
		this.altKey = Boolean(init.altKey);
		this.ctrlKey = Boolean(init.ctrlKey);
		this.metaKey = Boolean(init.metaKey);
		this.shiftKey = Boolean(init.shiftKey);
	}
}

// ---- Focus navigation ----

function walk(node: Node, out: Element[]): void {
	if (node instanceof Element) out.push(node);
	for (const child of node instanceof Element ? flatChildren(node) : node._children())
		walk(child, out);
}

/** The elements sequential focus navigation visits, in order: positive tabindex ascending, then the rest in tree order. */
function tabOrder(doc: Document): Element[] {
	const all: Element[] = [];
	if (doc.documentElement) walk(doc.documentElement, all);
	const stops = all.filter((e) => {
		const t = Number.parseInt(e.getAttribute('tabindex') ?? '', 10);
		return e._focusable() && !(t < 0) && !e._shadow?.delegatesFocus;
	});
	const index = (e: Element) => {
		const t = Number.parseInt(e.getAttribute('tabindex') ?? '', 10);
		return t > 0 ? t : Number.POSITIVE_INFINITY;
	};
	return stops.toSorted((a, b) => index(a) - index(b));
}

function tabTo(doc: Document, backwards: boolean): void {
	const order = tabOrder(doc);
	if (order.length === 0) return;
	const at = doc._focused ? order.indexOf(doc._focused) : -1;
	let next: Element | undefined;
	if (backwards) next = at < 0 ? order[order.length - 1] : order[at - 1];
	else next = order[at + 1];
	if (next) next._focusWith('keyboard');
	else doc._focused?.blur();
}

// ---- Keyboard ----

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

/** The native key dispatcher testdriver's key actions drive. */
export function createKeyboard(doc: Document): Dispatch {
	return (e) => {
		const target = doc._focused ?? doc.body ?? doc.documentElement;
		if (!target) return;
		const init = {
			bubbles: true,
			cancelable: true,
			composed: true,
			key: e.key,
			code: e.code,
			location: e.location,
			repeat: e.repeat,
			altKey: e.altKey,
			ctrlKey: e.ctrlKey,
			metaKey: e.metaKey,
			shiftKey: e.shiftKey,
		};
		// A key shows the focus ring unless it only changes a modifier or is part of a shortcut (Ctrl, Alt or Meta held).
		const shortcut = e.altKey || e.ctrlKey || e.metaKey;
		if (e.type === 'keydown' && !MODIFIERS.has(e.key) && !shortcut) {
			doc._focusType = 'keyboard';
			// A key press shows the ring on the focused element, even if the page cancels the key.
			doc._focused?._setState(State.FocusVisible, true);
		}
		const event = new KeyboardEvent(e.type, init);
		if (!target.dispatchEvent(event) || e.type !== 'keydown') {
			if (e.type === 'keyup' && !event.defaultPrevented && e.key === ' ') activate(target);
			return;
		}
		const printable = e.key.length === 1 && !shortcut;
		if (printable || e.key === 'Enter') {
			const press = new KeyboardEvent('keypress', init);
			if (!target.dispatchEvent(press)) return;
		}
		const multi = target instanceof HTMLInputElement && !shortcut ? target : null;
		if (e.altKey && e.key.length === 1) accessKey(doc, e.key);
		else if (e.key !== 'Tab' && multi?._multiKey(e.key, e.shiftKey === true)) return;
		else if (e.key === 'Tab' && !shortcut) {
			// The field editor of a date or time input keeps Tab until its last field (or first, backwards).
			if (!multi?._multiKey('Tab', e.shiftKey === true)) tabTo(doc, e.shiftKey === true);
		} else if (e.key === 'Enter') {
			if (!implicitSubmit(target)) activate(target, true);
		} else if (
			(printable || e.key === 'Backspace') &&
			(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
			target._textEditable()
		)
			target._userEdit(e.key === 'Backspace' ? target.value.slice(0, -1) : target.value + e.key);
	};
}

/** Alt (with Shift or Control) and a character: the first element whose accesskey names it is focused or clicked. */
function accessKey(doc: Document, key: string): void {
	const all: Element[] = [];
	if (doc.documentElement) walk(doc.documentElement, all);
	const target = all.find((e) =>
		(e.getAttribute('accesskey') ?? '')
			.split(/\s+/)
			.some((k) => k.toLowerCase() === key.toLowerCase()),
	);
	if (!target) return;
	if (target._focusable()) target._focusWith('keyboard');
	else click(target);
}

/** Enter in a single-line text control submits its form (HTML implicit submission); whether it did. */
function implicitSubmit(target: Element): boolean {
	if (!(target instanceof HTMLInputElement) || !target.form) return false;
	const type = (target.getAttribute('type') ?? 'text').toLowerCase();
	if (
		['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file', 'range', 'color'].includes(
			type,
		)
	)
		return false;
	const form = target.form;
	const button = form.elements.find(
		(e) =>
			(e.localName === 'button' &&
				!['reset', 'button'].includes((e.getAttribute('type') ?? '').toLowerCase())) ||
			(e.localName === 'input' &&
				['submit', 'image'].includes((e.getAttribute('type') ?? '').toLowerCase())),
	);
	if (button) click(button);
	else form._submit(null);
	return true;
}

/** The activation behavior a key press has: a link, button or checkbox is clicked. */
function activate(target: Element, enter = false): void {
	const name = target.localName;
	const type = (target.getAttribute('type') ?? '').toLowerCase();
	const space = !enter && (name === 'button' || (name === 'input' && type !== 'text'));
	if (enter ? name === 'a' || name === 'button' || name === 'input' : space) click(target);
}

// ---- Pointer ----

interface Pointer {
	x: number;
	y: number;
	over: Element | null;
	down: Element | null;
	buttons: number;
}

const pointers = new WeakMap<Document, Pointer>();

function pointerOf(doc: Document): Pointer {
	let p = pointers.get(doc);
	if (!p) pointers.set(doc, (p = { x: 0, y: 0, over: null, down: null, buttons: 0 }));
	return p;
}

function chain(el: Element | null): Element[] {
	const out: Element[] = [];
	for (let n: Node | null = el; n; n = n._parentIncl()) if (n instanceof Element) out.push(n);
	return out;
}

/** Sets or clears bit on el and its shadow-including ancestors, as far as the top layer reaches. */
function setChain(el: Element | null, bit: number, on: boolean): void {
	el?._setChain(bit, on);
}

function mouseInit(doc: Document, p: Pointer, extra: Init = {}): Init {
	return {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: p.x,
		clientY: p.y,
		buttons: p.buttons,
		view: doc.defaultView,
		...extra,
	};
}

/** Fires the pointer event and, unless it was cancelled, the compatibility mouse event of the same name. */
function fire(
	target: Element,
	pointerType: string,
	mouseType: string | null,
	init: Init,
	cancelablePointer = true,
): boolean {
	const e = new PointerEvent(pointerType, {
		...init,
		cancelable: cancelablePointer && init.cancelable !== false,
	});
	target.dispatchEvent(e);
	if (mouseType === null || e.defaultPrevented) return !e.defaultPrevented;
	return target.dispatchEvent(new MouseEvent(mouseType, init));
}

function moveTo(doc: Document, x: number, y: number): void {
	const p = pointerOf(doc);
	p.x = x;
	p.y = y;
	const layout = doc._layout();
	const next = layout.elementsFromPoint(x, y)[0] ?? null;
	const old = p.over;
	if (next === old) {
		if (next) fire(next, 'pointermove', 'mousemove', mouseInit(doc, p));
		return;
	}
	const before = chain(old);
	const after = chain(next);
	for (const e of before) if (!after.includes(e)) setChain(e, State.Hover, false);
	setChain(next, State.Hover, true);
	p.over = next;
	doc._hovered = next;
	if (old) {
		fire(old, 'pointerout', 'mouseout', mouseInit(doc, p, { relatedTarget: next }));
		for (const e of before)
			if (!after.includes(e)) {
				const init = mouseInit(doc, p, { bubbles: false, relatedTarget: next });
				fire(e, 'pointerleave', 'mouseleave', init, false);
			}
	}
	if (next) {
		fire(next, 'pointerover', 'mouseover', mouseInit(doc, p, { relatedTarget: old }));
		for (const e of after.toReversed())
			if (!before.includes(e)) {
				const init = mouseInit(doc, p, { bubbles: false, relatedTarget: old });
				fire(e, 'pointerenter', 'mouseenter', init, false);
			}
		fire(next, 'pointermove', 'mousemove', mouseInit(doc, p));
	}
}

/** The closest flat-tree ancestor-or-self that can take focus. */
function focusableFrom(el: Element | null): Element | null {
	for (let n: Node | null = el; n; n = n._parentIncl())
		if (n instanceof Element && n._focusable()) return n;
	return null;
}

function press(doc: Document, button: number): void {
	const p = pointerOf(doc);
	const target = p.over ?? doc.documentElement;
	if (!target) return;
	p.buttons |= 1 << button;
	p.down ??= target;
	doc._pressed = p.down;
	setChain(target, State.Active, true);
	const init = mouseInit(doc, p, { button });
	if (!fire(target, 'pointerdown', 'mousedown', init)) return;
	if (button !== 0) return;
	// The default action of mousedown: focus the focusable area under the pointer, or clear focus.
	const area = focusableFrom(target);
	if (area) area._focusWith('pointer');
	else {
		doc._focusType = 'none';
		doc._focused?.blur();
	}
}

function release(doc: Document, button: number): void {
	const p = pointerOf(doc);
	const target = p.over ?? doc.documentElement;
	const down = p.down;
	p.buttons &= ~(1 << button);
	if (!target) return;
	const init = mouseInit(doc, p, { button });
	// :active ends with the press, before the listeners of the release see it.
	if (p.buttons === 0) {
		setChain(down, State.Active, false);
		p.down = null;
		doc._pressed = null;
	}
	fire(target, 'pointerup', 'mouseup', init);
	if (button !== 0 || !down) return;
	// The click goes to the nearest common ancestor of where the button went down and up.
	const up = chain(target);
	const common = chain(down).find((e) => up.includes(e));
	if (common) click(common, init);
}

/** Dispatches a click, then runs the activation behavior of the nearest activatable ancestor if it wasn't cancelled. */
function click(target: Element, init: Init = {}): void {
	const event = new MouseEvent('click', {
		bubbles: true,
		cancelable: true,
		composed: true,
		view: target.ownerDocument?.defaultView,
		detail: 1,
		...init,
	});
	if (!target.dispatchEvent(event)) return;
	for (const e of chain(target)) if (activation(e)) return;
}

/** An element's activation behavior (HTML §4.8 onwards, as far as selectors can see it); whether it has one. */
function activation(el: Element): boolean {
	if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
	if (el instanceof HTMLInputElement) {
		const type = el.type.toLowerCase();
		if (el.matches(':disabled')) return true;
		if (type === 'checkbox' || type === 'radio') {
			if (type === 'radio' && el.checked) return true;
			el.checked = type === 'radio' ? true : !el.checked;
			el._markInteracted();
			el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
		} else el._buttonActivation();
		return true;
	}
	if (el.localName === 'label') {
		const id = el.getAttribute('for');
		const control =
			id === null
				? el.querySelector('input, button, select, textarea')
				: (el.getRootNode() as Document | ShadowRoot).getElementById?.(id);
		if (control instanceof Element) {
			control._focusWith('pointer');
			click(control);
		}
		return true;
	}
	if (el.localName === 'summary') {
		const details = el.parentElement;
		if (details?.localName === 'details' && details.querySelector(':scope > summary') === el)
			details.toggleAttribute('open');
		return true;
	}
	if (el.localName === 'button') {
		(el as HTMLElement)._buttonActivation();
		return true;
	}
	return el.localName === 'a';
}

interface Action {
	type: string;
	x?: number;
	y?: number;
	origin?: unknown;
	button?: number;
	duration?: number;
	value?: string;
}

interface Source {
	type: string;
	id: string;
	actions: Action[];
}

/** Moves the pointer where a pointerMove action says: relative to the viewport, the pointer or an element's center. */
function moveAction(doc: Document, a: Action): void {
	const p = pointerOf(doc);
	let x = Number(a.x ?? 0);
	let y = Number(a.y ?? 0);
	const origin = a.origin ?? 'viewport';
	if (origin === 'pointer') {
		x += p.x;
		y += p.y;
	} else if (origin instanceof Element) {
		const rect = origin.getBoundingClientRect();
		x += rect.left + rect.width / 2;
		y += rect.top + rect.height / 2;
	}
	moveTo(doc, x, y);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** WebDriver's key values for the private-use code points testdriver sends, and the keys they name. */
const KEYS: Record<string, { key: string; code: string; location?: number }> = {
	'': { key: 'Backspace', code: 'Backspace' },
	'': { key: 'Tab', code: 'Tab' },
	'': { key: 'Enter', code: 'Enter' },
	'': { key: 'Enter', code: 'NumpadEnter', location: 3 },
	'': { key: 'Shift', code: 'ShiftLeft', location: 1 },
	'': { key: 'Control', code: 'ControlLeft', location: 1 },
	'': { key: 'Alt', code: 'AltLeft', location: 1 },
	'': { key: 'Escape', code: 'Escape' },
	'': { key: ' ', code: 'Space' },
	'': { key: 'PageUp', code: 'PageUp' },
	'': { key: 'PageDown', code: 'PageDown' },
	'': { key: 'End', code: 'End' },
	'': { key: 'Home', code: 'Home' },
	'': { key: 'ArrowLeft', code: 'ArrowLeft' },
	'': { key: 'ArrowUp', code: 'ArrowUp' },
	'': { key: 'ArrowRight', code: 'ArrowRight' },
	'': { key: 'ArrowDown', code: 'ArrowDown' },
	'': { key: 'Delete', code: 'Delete' },
	'': { key: 'Meta', code: 'MetaLeft', location: 1 },
};

function keyOf(value: string): { key: string; code: string; location?: number } {
	return (
		KEYS[value] ?? { key: value, code: /^[a-z]$/i.test(value) ? `Key${value.toUpperCase()}` : '' }
	);
}

/** The modifiers held, by key name, across a document's key sequences. */
const held = new WeakMap<Document, Set<string>>();

function keyEvent(doc: Document, send: Dispatch, down: boolean, value: string): void {
	const pressed = held.get(doc) ?? new Set<string>();
	held.set(doc, pressed);
	const k = keyOf(value);
	const repeat = down && pressed.has(k.key);
	if (down) pressed.add(k.key);
	else pressed.delete(k.key);
	send({
		type: down ? 'keydown' : 'keyup',
		...k,
		repeat,
		altKey: pressed.has('Alt'),
		ctrlKey: pressed.has('Control'),
		metaKey: pressed.has('Meta'),
		shiftKey: pressed.has('Shift'),
	});
}

/** Performs sources' actions, ticks in step. */
async function run(doc: Document, send: Dispatch, sources: Source[]): Promise<void> {
	// The call returns its promise before any of it happens, as a browser's does.
	await sleep(0);
	const ticks = Math.max(0, ...sources.map((s) => s.actions.length));
	for (let tick = 0; tick < ticks; tick++) {
		let duration = 0;
		for (const source of sources) {
			const a = source.actions[tick];
			if (!a) continue;
			if (a.type === 'pause') duration = Math.max(duration, a.duration ?? 0);
			else if (source.type === 'pointer' && a.type === 'pointerMove') moveAction(doc, a);
			else if (source.type === 'pointer' && a.type === 'pointerDown') press(doc, a.button ?? 0);
			else if (source.type === 'pointer' && a.type === 'pointerUp') release(doc, a.button ?? 0);
			else if (source.type === 'key' && a.type === 'keyDown')
				keyEvent(doc, send, true, a.value ?? '');
			else if (source.type === 'key' && a.type === 'keyUp')
				keyEvent(doc, send, false, a.value ?? '');
			else throw new Error(`Unsupported testdriver action: ${source.type} ${a.type}`);
		}
		await sleep(Math.min(duration, 50));
	}
}

/** Types text into the element: focus it, then press and release each key (U+E000 releases the modifiers). */
async function sendKeys(
	doc: Document,
	send: Dispatch,
	element: Element,
	text: string,
): Promise<void> {
	await sleep(0);
	if (element !== doc.body) {
		if (!element._focusable())
			throw new Error('testdriver send_keys target is not keyboard-interactable');
		element.focus();
	}
	const pressed: string[] = [];
	for (const ch of text) {
		if (ch === '') {
			for (const m of pressed.splice(0)) keyEvent(doc, send, false, m);
			continue;
		}
		keyEvent(doc, send, true, ch);
		if (['Shift', 'Control', 'Alt', 'Meta'].includes(keyOf(ch).key)) pressed.push(ch);
		else keyEvent(doc, send, false, ch);
	}
	for (const m of pressed.toReversed()) keyEvent(doc, send, false, m);
}

/**
 * Gives a window testdriver's input: when testdriver.js defines `test_driver_internal`, `click`, `send_keys` and
 * `action_sequence` become these. The harness assigns its own after testdriver-vendor.js runs (a keyboard only, and
 * only in newer builds); those assignments are ignored, so one implementation keeps the key and pointer state
 * together.
 */
export function installInput(win: object, doc: Document): void {
	const send = createKeyboard(doc);
	let internal: Record<string, unknown> | undefined;
	const own = (value: unknown) => ({
		configurable: true,
		enumerable: true,
		get: () => value,
		set: () => {},
	});
	Object.defineProperty(win, 'test_driver_internal', {
		configurable: true,
		get: () => internal,
		set(value: Record<string, unknown>) {
			internal = value;
			Object.defineProperties(value, {
				action_sequence: own((actions: Source[]) => run(doc, send, actions)),
				send_keys: own((element: Element, text: string) =>
					sendKeys(doc, send, element, String(text)),
				),
				click: own(async (_element: Element, at: { x: number; y: number }) => {
					await sleep(0);
					moveTo(doc, at.x, at.y);
					press(doc, 0);
					release(doc, 0);
				}),
			});
		},
	});
}
