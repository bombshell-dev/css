// Writes a static table as Zena source. Zena has no data segments, so a table ships as a string literal that
// loadBytes (engine/mem.zena) copies to its fixed address at instantiation. Each byte b becomes one character: b
// itself when it is printable ASCII other than ' and \, U+0100 + b otherwise. The same scheme as @bomb.sh/html's
// scripts/gen/layout.mjs.

/** A generator's output broke one of its invariants. */
export class GeneratorError extends Error {
	constructor(generator, message) {
		super(`${generator}: ${message}`);
		this.generator = generator;
	}
}

/**
 * Zena source declaring `load<name>()`, which copies bytes to base. Fails when they overrun limit, the end of the
 * owner's area in engine/layout.zena.
 */
export function zenaTable({ generator, name, base, bytes, limit }) {
	if (base + bytes.length > limit) {
		throw new GeneratorError(generator, `${bytes.length} bytes at ${base} overrun ${limit}`);
	}
	let s = '';
	for (const b of bytes) {
		s += String.fromCharCode(b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c ? b : 0x100 + b);
	}
	return `
// The stored table, ${bytes.length} bytes copied to ${base} at instantiation (zenaTable in scripts/gen/table.mjs).
let TABLE = '${s}';

export function load${name}(): void {
  loadBytes(${base}, TABLE, ${Buffer.byteLength(s)});
}
`;
}
