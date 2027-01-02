// The errors the public API throws, one class per cause, so a host can tell them apart with instanceof. Tree writes
// throw StoreError (src/tree-source.ts).

/** The engine's memory cannot hold the input. */
export class InputSizeError extends Error {
	/** The bytes the engine was asked to reserve. */
	readonly bytes: number;
	constructor(bytes: number) {
		super(`css: the engine cannot hold ${bytes} bytes of input`);
		this.name = 'InputSizeError';
		this.bytes = bytes;
	}
}

/** The engine ran out of memory: `memory.grow` failed, or it would pass 2 GiB. */
export class ResourceError extends Error {
	constructor(what: string) {
		super(`css: memory ran out while trying to ${what}`);
		this.name = 'ResourceError';
	}
}

/**
 * A selector that doesn't parse as a `<selector-list>`, an empty one included. A DOM maps it to a `SyntaxError`
 * `DOMException`.
 */
export class SelectorError extends Error {
	/** The selector text. */
	readonly selector: string;
	constructor(selector: string) {
		super(`css: ${JSON.stringify(selector)} is not a valid selector`);
		this.name = 'SelectorError';
		this.selector = selector;
	}
}

/** A style sheet handle that this document didn't create, or that was removed. */
export class StyleSheetError extends Error {
	constructor(what: string) {
		super(`css: cannot ${what}: the style sheet was removed or belongs to another document`);
		this.name = 'StyleSheetError';
	}
}

/** A property name the engine doesn't know, or one that can't be used where it was given. */
export class PropertyError extends Error {
	/** The property name. */
	readonly property: string;
	constructor(property: string, reason: string) {
		super(`css: ${JSON.stringify(property)} ${reason}`);
		this.name = 'PropertyError';
		this.property = property;
	}
}

/** A system color a host can't set (`Environment.systemColors`): a name that isn't one, or a value it can't take. */
export class SystemColorError extends Error {
	/** The system color's name, as given. */
	readonly color: string;
	constructor(color: string, reason: string) {
		super(`css: system color ${JSON.stringify(color)} ${reason}`);
		this.name = 'SystemColorError';
		this.color = color;
	}
}

/** An animation call that can't be done. */
export class AnimationError extends Error {
	/**
	 * `value`: an argument isn't valid, which a DOM maps to a `TypeError`. `state`: the animation can't do it as it is,
	 * an `InvalidStateError` `DOMException`. `released`: the animation or effect was released, or never
	 * existed.
	 */
	readonly reason: 'value' | 'state' | 'released';
	constructor(reason: 'value' | 'state' | 'released', message: string) {
		super(`css: ${message}`);
		this.name = 'AnimationError';
		this.reason = reason;
	}
}

/** A value record the decoder doesn't know: the engine and this package disagree, which is a bug in css. */
export class RecordError extends Error {
	/** The record's kind byte and its offset. */
	readonly kind: number;
	readonly offset: number;
	constructor(kind: number, offset: number) {
		super(`css: unknown value record kind ${kind} at offset ${offset}`);
		this.name = 'RecordError';
		this.kind = kind;
		this.offset = offset;
	}
}
