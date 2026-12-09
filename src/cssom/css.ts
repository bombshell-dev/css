// The CSS namespace's supports() and escape() (CSS Conditional 3, CSSOM), and registerProperty() (CSS Properties and
// Values API 1 §4.1), which registers in one document's engine.
import { compileSupports, declSupported } from './compile.ts';
import type { Engine } from './engine.ts';
import { serializeIdent } from './serialize.ts';

/** A PropertyDefinition dictionary (CSS Properties and Values API 1 §4.1). */
export interface PropertyDefinition {
	name: string;
	syntax?: string;
	inherits: boolean;
	initialValue?: string;
}

const encoder = new TextEncoder();

/**
 * Registers a custom property in the engine. Throws a TypeError for a definition that isn't a dictionary or lacks
 * name or inherits, a SyntaxError DOMException for a name that isn't a custom property name, an invalid syntax or an
 * initial value it doesn't allow, and an InvalidModificationError DOMException for a name already registered.
 */
export function registerProperty(engine: Engine, definition: unknown): void {
	/* oxlint-disable bombshell-dev/no-generic-error -- registerProperty's TypeErrors are WebIDL's. */
	if (definition === undefined || definition === null)
		throw new TypeError('A PropertyDefinition is required');
	if (typeof definition !== 'object' && typeof definition !== 'function') {
		throw new TypeError('A PropertyDefinition must be a dictionary');
	}
	const d = definition as Record<string, unknown>;
	if (d.name === undefined) throw new TypeError("PropertyDefinition's name is required");
	if (d.inherits === undefined) throw new TypeError("PropertyDefinition's inherits is required");
	/* oxlint-enable bombshell-dev/no-generic-error */
	const name = String(d.name);
	const syntax = d.syntax === undefined ? '*' : String(d.syntax);
	const inherits = Boolean(d.inherits);
	const initial = d.initialValue === undefined ? null : String(d.initialValue);
	if (!name.startsWith('--') || name.length < 3) {
		throw new DOMException(`${name} is not a custom property name`, 'SyntaxError');
	}
	const nameLen = encoder.encode(name).length;
	const synLen = encoder.encode(syntax).length;
	const iniLen = initial === null ? -1 : encoder.encode(initial).length;
	engine.input(name + syntax + (initial ?? ''));
	const r = engine.check(
		'registerProperty',
		engine.x.cascadeRegisterProperty(nameLen, synLen, inherits ? 1 : 0, iniLen),
	);
	if (r === 2) throw new DOMException(`${name} is already registered`, 'InvalidModificationError');
	if (r !== 0) throw new DOMException(`The definition of ${name} is invalid`, 'SyntaxError');
}

/* oxlint-disable bombshell-dev/no-generic-error -- the CSS namespace's missing-argument TypeErrors are WebIDL's. */
export const CSS = {
	supports(conditionOrProperty: string, value?: string): boolean {
		if (arguments.length === 0)
			throw new TypeError('supports: 1 argument required, but only 0 present');
		if (arguments.length >= 2) {
			const property = String(conditionOrProperty);
			// The property name is matched as written: no whitespace or escapes around it.
			if (!/^-?[A-Za-z_\u0080-￿-][\w\u0080-￿-]*$/.test(property)) return false;
			return declSupported(property, String(value));
		}
		const text = String(conditionOrProperty);
		const condition = compileSupports(text);
		if (condition) return condition.matches;
		// A bare declaration is accepted as if it were parenthesized.
		const wrapped = compileSupports(`(${text})`);
		return wrapped?.matches ?? false;
	},
	escape(ident: string): string {
		if (arguments.length === 0)
			throw new TypeError('escape: 1 argument required, but only 0 present');
		return serializeIdent(String(ident));
	},
};

// The namespace object's class string is "CSS" (WebIDL §3.13).
Object.defineProperty(CSS, Symbol.toStringTag, { value: 'CSS', configurable: true });
