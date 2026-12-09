// Indexed property access (`list[0]`) for the CSSOM's list-like interfaces. The returned proxy is the object scripts
// see; state lives in a WeakMap keyed by it, since class private fields don't work through a proxy.

export interface Indexed<T> {
	length(): number;
	item(index: number): T | undefined;
}

const INDEX = /^(?:0|[1-9]\d*)$/;

export function indexed<O extends object, T>(target: O, list: Indexed<T>): O {
	function* iterate(): Generator<T> {
		for (let i = 0; i < list.length(); i++) yield list.item(i) as T;
	}
	return new Proxy(target, {
		get(t, key, receiver) {
			if (typeof key === 'string' && INDEX.test(key)) return list.item(Number(key));
			if (key === Symbol.iterator && !(key in t)) return iterate;
			return Reflect.get(t, key, receiver);
		},
		has(t, key) {
			if (typeof key === 'string' && INDEX.test(key)) return Number(key) < list.length();
			return Reflect.has(t, key);
		},
		set(t, key, value, receiver) {
			if (typeof key === 'string' && INDEX.test(key)) return true;
			return Reflect.set(t, key, value, receiver);
		},
		ownKeys(t) {
			const keys = Array.from({ length: list.length() }, (_, i) => String(i));
			return [...keys, ...Reflect.ownKeys(t)];
		},
		getOwnPropertyDescriptor(t, key) {
			if (typeof key === 'string' && INDEX.test(key)) {
				const i = Number(key);
				if (i >= list.length()) return undefined;
				return { value: list.item(i), enumerable: true, configurable: true, writable: false };
			}
			return Reflect.getOwnPropertyDescriptor(t, key);
		},
	});
}
