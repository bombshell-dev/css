/* oxlint-disable bombshell-dev/max-params -- listener calls keep the DOM's (target, type, callback, options) shape. */
// Event dispatch for the test DOM: capture, target and bubble phases over the tree, then the window. Listeners live
// in a WeakMap, so any object (the worker global included) can be a target without a native EventTarget's brand.

interface Listener {
	callback: EventListenerOrEventListenerObject;
	capture: boolean;
	once: boolean;
	passive: boolean;
	removed: boolean;
}

const listeners = new WeakMap<object, Map<string, Listener[]>>();
const stopped = new WeakSet<Event>();

function flag(
	options: boolean | AddEventListenerOptions | EventListenerOptions | undefined,
	key: 'capture' | 'once' | 'passive',
): boolean {
	if (typeof options === 'boolean') return key === 'capture' && options;
	return Boolean(options && (options as Record<string, unknown>)[key]);
}

export function addListener(
	target: object,
	type: string,
	callback: EventListenerOrEventListenerObject | null,
	options?: boolean | AddEventListenerOptions,
): void {
	if (!callback) return;
	let byType = listeners.get(target);
	if (!byType) listeners.set(target, (byType = new Map()));
	let list = byType.get(type);
	if (!list) byType.set(type, (list = []));
	const capture = flag(options, 'capture');
	if (list.some((l) => !l.removed && l.callback === callback && l.capture === capture)) return;
	const signal = typeof options === 'object' ? options.signal : undefined;
	if (signal?.aborted) return;
	const entry = {
		callback,
		capture,
		once: flag(options, 'once'),
		passive: flag(options, 'passive'),
		removed: false,
	};
	list.push(entry);
	signal?.addEventListener('abort', () => removeListener(target, type, callback, { capture }));
}

export function removeListener(
	target: object,
	type: string,
	callback: EventListenerOrEventListenerObject | null,
	options?: boolean | EventListenerOptions,
): void {
	const list = listeners.get(target)?.get(type);
	if (!list || !callback) return;
	const capture = flag(options, 'capture');
	const i = list.findIndex((l) => l.callback === callback && l.capture === capture);
	if (i >= 0) {
		list[i]!.removed = true;
		list.splice(i, 1);
	}
}

function set(event: Event, key: string, value: unknown): void {
	Object.defineProperty(event, key, { value, configurable: true });
}

function invoke(target: object, event: Event, capture: boolean | null): void {
	const list = listeners.get(target)?.get(event.type);
	set(event, 'currentTarget', target);
	if (list) {
		for (const l of list.slice()) {
			if (l.removed) continue;
			if (capture !== null && l.capture !== capture) continue;
			if (l.once) removeListener(target, event.type, l.callback, { capture: l.capture });
			try {
				if (typeof l.callback === 'function') l.callback.call(target, event);
				else l.callback.handleEvent(event);
			} catch (error) {
				reportError(error);
			}
			if (stopped.has(event)) return;
		}
	}
	const handler = (target as Record<string, unknown>)[`on${event.type}`];
	if (typeof handler === 'function' && capture !== true) {
		try {
			const r = handler.call(target, event);
			if (r === false) event.preventDefault();
		} catch (error) {
			reportError(error);
		}
	}
}

function reportError(error: unknown): void {
	// The harness's uncaughtException hook turns this into a window error event, as a browser would.
	queueMicrotask(() => {
		throw error;
	});
}

/** Dispatches event at target along path (target first, then its ancestors out to the window). */
export function dispatch(event: Event, path: object[], target = path[0]!): boolean {
	set(event, 'target', target);
	set(event, 'srcElement', target);
	set(event, 'composedPath', () => [...path]);
	const stop = event.stopImmediatePropagation.bind(event);
	set(event, 'stopImmediatePropagation', () => {
		stopped.add(event);
		stop();
	});
	const halted = () => stopped.has(event) || event.cancelBubble;
	set(event, 'eventPhase', 1);
	for (let i = path.length - 1; i > 0 && !halted(); i--) invoke(path[i]!, event, true);
	if (!halted()) {
		set(event, 'eventPhase', 2);
		invoke(path[0]!, event, null);
	}
	if (event.bubbles) {
		set(event, 'eventPhase', 3);
		for (let i = 1; i < path.length && !halted(); i++) invoke(path[i]!, event, false);
	}
	set(event, 'eventPhase', 0);
	set(event, 'currentTarget', null);
	return !event.defaultPrevented;
}
