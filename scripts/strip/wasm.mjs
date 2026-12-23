// A small WebAssembly reader and writer: sections, the function and code sections, the name section, and a walker over
// instructions that reports the function, data and global indices each one names. Plain JS, no dependencies, so that
// scripts/strip/strip.mjs can run at a consumer's build without binaryen or Zena.

export class Reader {
	constructor(bytes, pos = 0, end = bytes.length) {
		this.b = bytes;
		this.p = pos;
		this.end = end;
	}
	u8() {
		return this.b[this.p++];
	}
	u32() {
		let result = 0;
		let shift = 0;
		for (;;) {
			const byte = this.b[this.p++];
			result += (byte & 0x7f) * 2 ** shift;
			if ((byte & 0x80) === 0) return result;
			shift += 7;
		}
	}
	/** Signed LEB of any width, as a BigInt only when it doesn't fit a double exactly. */
	sleb() {
		let result = 0n;
		let shift = 0n;
		let byte;
		do {
			byte = this.b[this.p++];
			result |= BigInt(byte & 0x7f) << shift;
			shift += 7n;
		} while (byte & 0x80);
		if (byte & 0x40) result -= 1n << shift;
		return result;
	}
	skipLeb() {
		while (this.b[this.p++] & 0x80);
	}
	bytes(n) {
		const out = this.b.subarray(this.p, this.p + n);
		this.p += n;
		return out;
	}
	name() {
		return new TextDecoder().decode(this.bytes(this.u32()));
	}
	done() {
		return this.p >= this.end;
	}
}

export function u32(n) {
	const out = [];
	do {
		let byte = n & 0x7f;
		n = Math.floor(n / 128);
		if (n !== 0) byte |= 0x80;
		out.push(byte);
	} while (n !== 0);
	return out;
}

export function sleb(value) {
	let n = BigInt(value);
	const out = [];
	for (;;) {
		const byte = Number(n & 0x7fn);
		n >>= 7n;
		if ((n === 0n && (byte & 0x40) === 0) || (n === -1n && (byte & 0x40) !== 0)) {
			out.push(byte);
			return out;
		}
		out.push(byte | 0x80);
	}
}

export const SECTION = {
	custom: 0,
	type: 1,
	import: 2,
	function: 3,
	table: 4,
	memory: 5,
	global: 6,
	export: 7,
	start: 8,
	element: 9,
	code: 10,
	data: 11,
	dataCount: 12,
	tag: 13,
};

/** The module's sections in order, each `{ id, start, end }` over its contents, and `name` for custom ones. */
export function sections(bytes) {
	const view = new Reader(bytes, 8);
	if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d)
		throw new Error('not a wasm module');
	const out = [];
	while (!view.done()) {
		const id = view.u8();
		const size = view.u32();
		const start = view.p;
		const s = { id, start, end: start + size };
		if (id === SECTION.custom) s.name = new Reader(bytes, start).name();
		out.push(s);
		view.p = start + size;
	}
	return out;
}

// Value and heap types: an abbreviation is one byte; (ref null? ht) is 0x63/0x64 and a heap type, which is either an
// abbreviation byte or a type index (s33).
function skipHeapType(r) {
	r.sleb();
}
export function skipValType(r) {
	const t = r.u8();
	if (t === 0x63 || t === 0x64) skipHeapType(r);
}
function skipBlockType(r) {
	const t = r.b[r.p];
	if (t === 0x40) r.p++;
	else if (t === 0x63 || t === 0x64) {
		r.p++;
		skipHeapType(r);
	} else if (t >= 0x6a && t <= 0x7f) r.p++;
	else if (t >= 0x69 && t <= 0x74) r.p++;
	else r.sleb();
}
function skipMemarg(r) {
	const align = r.u32();
	if (align & 0x40) r.u32();
	r.u32();
}

/**
 * Walks the instructions of an expression from r.p until its final `end`, calling `on(kind, index)` for every
 * function (`func`), data segment (`data`) and global (`global`) an instruction names. Throws on an opcode it doesn't
 * know rather than guessing at its immediates.
 */
export function walk(r, on = () => {}) {
	let depth = 1;
	while (depth > 0) {
		const op = r.u8();
		switch (op) {
			case 0x00: case 0x01: case 0x05: case 0x0f: case 0x1a: case 0x1b: case 0x0a: case 0x19:
			case 0xd1: case 0xd3: case 0xd4:
				break;
			case 0x0b:
				depth--;
				break;
			case 0x02: case 0x03: case 0x04: case 0x06:
				skipBlockType(r);
				depth++;
				break;
			case 0x1f: {
				skipBlockType(r);
				depth++;
				const n = r.u32();
				for (let i = 0; i < n; i++) {
					const kind = r.u8();
					if (kind === 0 || kind === 1) r.u32();
					r.u32();
				}
				break;
			}
			case 0x07: case 0x08: case 0x09: case 0x0c: case 0x0d: case 0x18: case 0xd5: case 0xd6:
			case 0x14: case 0x15: case 0x25: case 0x26:
				r.u32();
				break;
			case 0x0e: {
				const n = r.u32();
				for (let i = 0; i <= n; i++) r.u32();
				break;
			}
			case 0x10: case 0x12: case 0xd2:
				on('func', r.u32());
				break;
			case 0x11: case 0x13:
				r.u32();
				r.u32();
				break;
			case 0x1c: {
				const n = r.u32();
				for (let i = 0; i < n; i++) skipValType(r);
				break;
			}
			case 0x20: case 0x21: case 0x22:
				r.u32();
				break;
			case 0x23: case 0x24:
				on('global', r.u32(), op === 0x24);
				break;
			case 0x3f: case 0x40:
				r.u32();
				break;
			case 0x41: case 0x42:
				r.sleb();
				break;
			case 0x43:
				r.p += 4;
				break;
			case 0x44:
				r.p += 8;
				break;
			case 0xd0:
				skipHeapType(r);
				break;
			case 0xfb:
				gc(r, on);
				break;
			case 0xfc:
				misc(r, on);
				break;
			case 0xfd:
				simd(r);
				break;
			default:
				if (op >= 0x28 && op <= 0x3e) skipMemarg(r);
				else if (op >= 0x45 && op <= 0xc4) break;
				else throw new Error(`unknown opcode 0x${op.toString(16)} at ${r.p - 1}`);
		}
	}
}

function gc(r, on) {
	const op = r.u32();
	switch (op) {
		case 0: case 1: case 6: case 7: case 11: case 12: case 13: case 14: case 16:
			r.u32();
			break;
		case 2: case 3: case 4: case 5: case 8: case 10: case 17: case 19:
			r.u32();
			r.u32();
			break;
		case 9: case 18:
			r.u32();
			on('data', r.u32());
			break;
		case 15: case 26: case 27: case 28: case 29: case 30:
			break;
		case 20: case 21: case 22: case 23:
			skipHeapType(r);
			break;
		case 24: case 25:
			r.u8();
			r.u32();
			skipHeapType(r);
			skipHeapType(r);
			break;
		default:
			throw new Error(`unknown GC opcode 0xfb ${op}`);
	}
}

function misc(r, on) {
	const op = r.u32();
	if (op <= 7) return;
	switch (op) {
		case 8:
			on('data', r.u32());
			r.u32();
			break;
		case 9:
			on('data', r.u32());
			break;
		case 10: case 12: case 14:
			r.u32();
			r.u32();
			break;
		case 11: case 13: case 15: case 16: case 17:
			r.u32();
			break;
		default:
			throw new Error(`unknown misc opcode 0xfc ${op}`);
	}
}

function simd(r) {
	const op = r.u32();
	if (op <= 11 || op === 92 || op === 93) skipMemarg(r);
	else if (op === 12 || op === 13) r.p += 16;
	else if (op >= 21 && op <= 34) r.p += 1;
	else if (op >= 84 && op <= 91) {
		skipMemarg(r);
		r.p += 1;
	}
}

/** Everything strip.mjs needs from a module, without copying the bytes. */
export function parse(bytes) {
	const all = sections(bytes);
	const m = { bytes, sections: all, imports: 0, funcTypes: [], types: [], bodies: [], data: [], exports: [] };
	for (const s of all) {
		const r = new Reader(bytes, s.start, s.end);
		if (s.id === SECTION.type) m.types = readTypes(r);
		else if (s.id === SECTION.import) {
			const n = r.u32();
			for (let i = 0; i < n; i++) {
				r.name();
				r.name();
				const kind = r.u8();
				if (kind === 0) {
					m.imports++;
					m.funcTypes.push(r.u32());
				} else throw new Error('strip handles function imports only');
			}
		} else if (s.id === SECTION.function) {
			const n = r.u32();
			for (let i = 0; i < n; i++) m.funcTypes.push(r.u32());
		} else if (s.id === SECTION.export) {
			const n = r.u32();
			for (let i = 0; i < n; i++) m.exports.push({ name: r.name(), kind: r.u8(), index: r.u32() });
		} else if (s.id === SECTION.start) m.start = r.u32();
		else if (s.id === SECTION.global) m.globalSection = s;
		else if (s.id === SECTION.element) m.elementRoots = readElements(r);
		else if (s.id === SECTION.code) {
			const n = r.u32();
			for (let i = 0; i < n; i++) {
				const size = r.u32();
				m.bodies.push({ start: r.p, end: r.p + size });
				r.p += size;
			}
		} else if (s.id === SECTION.data) {
			const n = r.u32();
			for (let i = 0; i < n; i++) {
				const start = r.p;
				const flag = r.u32();
				if (flag === 2) r.u32();
				if (flag !== 1) walk(r);
				const len = r.u32();
				m.data.push({ start, flag, payload: r.p, end: r.p + len });
				r.p += len;
			}
		}
	}
	return m;
}

/**
 * The functions element segments keep alive. A declarative segment (flags 3 and 7) only declares functions that
 * `ref.func` names, so it keeps nothing alive itself; active and passive ones fill tables, so they do.
 */
function readElements(r) {
	const roots = [];
	const n = r.u32();
	for (let i = 0; i < n; i++) {
		const flags = r.u32();
		const declarative = (flags & 3) === 3;
		if ((flags & 1) === 0) {
			if (flags & 2) r.u32();
			walk(r);
		}
		const exprs = (flags & 4) !== 0;
		if (flags & 3) {
			if (exprs) skipValType(r);
			else r.u8();
		}
		const k = r.u32();
		for (let j = 0; j < k; j++) {
			if (exprs) walk(r, (kind, index) => kind === 'func' && !declarative && roots.push(index));
			else {
				const f = r.u32();
				if (!declarative) roots.push(f);
			}
		}
	}
	return roots;
}

/** Function types: `{ params, results }` as raw value-type byte strings (enough to emit a stub body). */
function readTypes(r) {
	const out = [];
	const n = r.u32();
	for (let i = 0; i < n; i++) {
		let form = r.u8();
		if (form === 0x4e) {
			// rec group
			const k = r.u32();
			for (let j = 0; j < k; j++) out.push(readSubType(r, r.u8()));
			continue;
		}
		out.push(readSubType(r, form));
	}
	return out;
}
function readSubType(r, form) {
	if (form === 0x50 || form === 0x4f) {
		const n = r.u32();
		for (let i = 0; i < n; i++) r.u32();
		form = r.u8();
	}
	if (form === 0x60) {
		const vec = () => {
			const k = r.u32();
			const items = [];
			for (let i = 0; i < k; i++) {
				const at = r.p;
				skipValType(r);
				items.push(r.b.slice(at, r.p));
			}
			return items;
		};
		return { kind: 'func', params: vec(), results: vec() };
	}
	if (form === 0x5f) {
		const k = r.u32();
		for (let i = 0; i < k; i++) {
			skipValType(r);
			r.u8();
		}
		return { kind: 'struct' };
	}
	if (form === 0x5e) {
		skipValType(r);
		r.u8();
		return { kind: 'array' };
	}
	throw new Error(`unknown type form 0x${form.toString(16)}`);
}

/** Function index to name, from the name section's function names subsection. */
export function functionNames(bytes, all = sections(bytes)) {
	const out = new Map();
	const s = all.find((x) => x.name === 'name');
	if (!s) return out;
	const r = new Reader(bytes, s.start, s.end);
	r.name();
	while (!r.done()) {
		const id = r.u8();
		const size = r.u32();
		const end = r.p + size;
		if (id === 1) {
			const n = r.u32();
			for (let i = 0; i < n; i++) out.set(r.u32(), r.name());
		}
		r.p = end;
	}
	return out;
}

/** The module with each listed section's contents replaced (`null` drops the section). */
export function rebuild(bytes, all, replace) {
	const parts = [bytes.subarray(0, 8)];
	for (const s of all) {
		let body = replace.has(s) ? replace.get(s) : bytes.subarray(s.start, s.end);
		if (body === null) continue;
		if (s.id === SECTION.custom && replace.has(s) && body !== null) {
			// a replaced custom section supplies its name itself
		}
		parts.push(Uint8Array.of(s.id, ...u32(body.length)), body);
	}
	const size = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(size);
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

export function concat(chunks) {
	const size = chunks.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(size);
	let at = 0;
	for (const p of chunks) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}
