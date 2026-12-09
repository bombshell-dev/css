// The CSS namespace's supports() and escape() (CSS Conditional 3, CSSOM).
import { compileSupports, declSupported } from './compile.ts';
import { serializeIdent } from './serialize.ts';

export const CSS = {
	supports(conditionOrProperty: string, value?: string): boolean {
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
		return serializeIdent(String(ident));
	},
};
