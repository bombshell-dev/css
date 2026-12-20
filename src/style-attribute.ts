import { Properties } from './computed.ts';
import { instance, write } from './engine.ts';
import { InputSizeError, ResourceError } from './errors.ts';
import { decodeValue, type CssValue } from './values.ts';

/** A declaration of a longhand, a custom property or `all`. */
export interface Declaration {
	/** The property's name: lowercase, or as written for a custom property. */
	property: string;
	/** The value as declared, not computed. */
	value: CssValue;
	important: boolean;
	/**
	 * Set when the declaration came from a shorthand whose value holds `var()`. Which part is this longhand's isn't known
	 * until `var()` is substituted, so `value` is the whole shorthand's text.
	 */
	shorthand?: string;
}

// engine/region.zena's ST_INPUT, and the words of an entry of engine/cascade-order.zena's styleList.
const ST_INPUT = 2;
const WORDS = 5;

let properties: Properties | undefined;

/** The property table of the instance the document-free functions share. */
export function sharedProperties(): Properties {
	return (properties ??= new Properties(instance()));
}

/**
 * Parses the text of a `style` attribute into the declarations it makes, in order. Shorthands are expanded to their
 * longhands, and invalid declarations are dropped. Each property appears once: its last declaration, or its last
 * `!important` one when it has any.
 */
export function parseStyleAttribute(css: string): Declaration[] {
	const x = instance();
	const props = sharedProperties();
	const [, len] = write(x, css);
	const count = x.styleParse(len);
	if (count === -ST_INPUT) throw new InputSizeError(len);
	if (count < 0) throw new ResourceError('parse a style attribute');
	const entries = new Int32Array(x.memory.buffer, x.results(), count * WORDS);
	const source = {
		view: new DataView(x.memory.buffer, x.values()),
		atom: (id: number) => props.atom(id),
	};
	const out = new Map<string, Declaration>();
	for (let i = 0; i < entries.length; i += WORDS) {
		const [prop, value, name, flag, from] = entries.subarray(i, i + WORDS) as unknown as [
			number,
			number,
			number,
			number,
			number,
		];
		const property = name < 0 ? props.names[prop]! : props.atom(name);
		const important = flag === 1;
		if (out.get(property)?.important && !important) continue;
		const declaration: Declaration = { property, value: decodeValue(source, value), important };
		if (from >= 0 && from !== prop) declaration.shorthand = props.names[from]!;
		// Deleted first, so that the declaration that wins also sets the place.
		out.delete(property);
		out.set(property, declaration);
	}
	return [...out.values()];
}
