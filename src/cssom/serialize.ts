// CSSOM's serialization primitives (https://drafts.csswg.org/cssom/#common-serializing-idioms) and number
// formatting shared by the value, selector and rule serializers.

const hex = (c: number) => `\\${c.toString(16)} `;

/** An identifier that starts with a letter and holds only letters, digits, hyphens and underscores. */
const PLAIN_IDENT = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** CSSOM's serialize an identifier. */
export function serializeIdent(s: string): string {
	// Almost every identifier is plain: no escapes.
	if (PLAIN_IDENT.test(s)) return s;
	const cps = Array.from(s, (ch) => ch.codePointAt(0)!);
	if (cps.length === 1 && cps[0] === 0x2d) return '\\-';
	let out = '';
	cps.forEach((c, i) => {
		if (c === 0) out += '�';
		else if ((c >= 1 && c <= 0x1f) || c === 0x7f) out += hex(c);
		else if (c >= 0x30 && c <= 0x39 && (i === 0 || (i === 1 && cps[0] === 0x2d))) out += hex(c);
		else if (
			c >= 0x80 ||
			c === 0x2d ||
			c === 0x5f ||
			(c >= 0x30 && c <= 0x39) ||
			(c >= 0x41 && c <= 0x5a) ||
			(c >= 0x61 && c <= 0x7a)
		)
			out += String.fromCodePoint(c);
		else out += `\\${String.fromCodePoint(c)}`;
	});
	return out;
}

/** CSSOM's serialize a string. */
export function serializeString(s: string): string {
	let out = '"';
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (c === 0) out += '�';
		else if ((c >= 1 && c <= 0x1f) || c === 0x7f) out += hex(c);
		else if (c === 0x22 || c === 0x5c) out += `\\${ch}`;
		else out += ch;
	}
	return `${out}"`;
}

/** CSSOM's serialize a URL. */
export function serializeUrl(s: string): string {
	return `url(${serializeString(s)})`;
}

/** A number as CSSOM serializes <number>: shortest round trip, at most six decimals, no exponent. */
export function serializeNumber(v: number): string {
	if (Number.isNaN(v)) return 'NaN';
	if (v === Infinity) return 'infinity';
	if (v === -Infinity) return '-infinity';
	const r = Number(v.toFixed(6));
	if (Object.is(r, -0) || r === 0) return '0';
	const s = String(r);
	if (!s.includes('e')) return s;
	// Large magnitudes: write the digits out.
	return r.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 6 });
}
