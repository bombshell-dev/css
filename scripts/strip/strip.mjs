// Consumer side of the spike: removes features from the prebuilt engine without Zena or binaryen.
//
//   node scripts/strip/strip.mjs <engine.wasm> <manifest.json> <out.wasm> [--cut "a|b"] [--keep "a|b"] [--css f.css ...]
//
// --cut lists the features to remove; --keep removes every other one; --css removes every feature scan.mjs doesn't
// find in the given files. Each removed feature's seams get the manifest's stub body, then every function no export
// reaches any more gets a body that is only `unreachable`. Function indices don't change, so no instruction needs
// rewriting.
import fs from 'node:fs';
import { Reader, SECTION, concat, parse, rebuild, sleb, u32, walk } from './wasm.mjs';

const DEAD = Uint8Array.of(0x00, 0x00, 0x0b);

/** Strips `cut` (feature names) from `bytes`. Returns the new module and what it did. */
export function strip(bytes, manifest, wanted) {
	const m = parse(bytes);
	// Cutting a feature cuts every one that needs it.
	const cut = new Set(wanted);
	for (let grew = true; grew; ) {
		grew = false;
		for (const [f, needs] of Object.entries(manifest.requires ?? {})) {
			if (!cut.has(f) && needs.some((n) => cut.has(n))) {
				cut.add(f);
				grew = true;
			}
		}
	}
	const bodies = m.bodies.map((b) => bytes.subarray(b.start, b.end));
	let stubbed = 0;
	for (const feature of cut) {
		const spec = manifest.features[feature];
		if (!spec) throw new Error(`the manifest has no feature ${JSON.stringify(feature)}`);
		for (const seam of spec.seams) {
			if (seam.when && !seam.when.every((f) => cut.has(f))) continue;
			bodies[seam.index - m.imports] = Buffer.from(seam.body, 'hex');
			stubbed++;
		}
	}

	// Functions reached from the exports, the start function, tables and global initializers.
	const live = new Set();
	const stack = [];
	const reach = (kind, index) => {
		if (kind === 'func' && !live.has(index)) {
			live.add(index);
			stack.push(index);
		}
	};
	for (const e of m.exports) if (e.kind === 0) reach('func', e.index);
	if (m.start !== undefined) reach('func', m.start);
	for (const f of m.elementRoots ?? []) reach('func', f);
	if (m.globalSection) {
		const r = new Reader(bytes, m.globalSection.start, m.globalSection.end);
		const n = r.u32();
		for (let i = 0; i < n; i++) {
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
			r.u8();
			walk(r, reach);
		}
	}
	// Globals live code reads (exported ones count as read).
	const read = new Set(m.exports.filter((e) => e.kind === 3).map((e) => e.index));
	const visit = (kind, index, set) => {
		reach(kind, index);
		if (kind === 'global' && !set) read.add(index);
	};
	while (stack.length) {
		const f = stack.pop();
		if (f < m.imports) continue;
		const r = new Reader(bodies[f - m.imports]);
		const groups = r.u32();
		for (let i = 0; i < groups; i++) {
			r.u32();
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
		}
		walk(r, visit);
	}

	let dead = 0;
	for (let i = 0; i < bodies.length; i++) {
		if (!live.has(i + m.imports) && bodies[i].length > DEAD.length) {
			bodies[i] = DEAD;
			dead++;
		}
	}

	// The literal blob: patch it, then drop what nothing reads any more and move every literal to its new place.
	const replace = new Map();
	const { literals } = manifest;
	if (m.data.length !== 1) throw new Error('expected one data segment, the literal blob');
	const d = m.data[0];
	const blob = Uint8Array.from(bytes.subarray(d.payload, d.end));
	const drop = new Uint8Array(blob.length);
	// A data patch applies when every feature it names is cut. A droppable one's bytes may go altogether.
	let patched = 0;
	for (const { when, at, hex, drop: droppable } of manifest.patches) {
		if (!when.every((f) => cut.has(f))) continue;
		blob.set(Buffer.from(hex, 'hex'), at);
		if (droppable) drop.fill(1, at, at + hex.length / 2);
		patched++;
	}
	// A literal only dead code reads goes, except bytes a literal live code reads shares.
	const keep = (l) => l.users.some((f) => live.has(f)) || l.holders.some((g) => read.has(g));
	const kept = new Uint8Array(blob.length);
	for (const l of literals.list) if (keep(l)) kept.fill(1, l.at, l.at + l.length);
	for (const l of literals.list) {
		if (keep(l)) continue;
		for (let i = l.at; i < l.at + l.length; i++) if (!kept[i]) drop[i] = 1;
	}
	// to[i]: where byte i of the old blob lands (or would have, for a dropped one).
	const to = new Uint32Array(blob.length + 1);
	for (let i = 0; i < blob.length; i++) to[i + 1] = to[i] + (drop[i] ? 0 : 1);
	const compact = blob.filter((_, i) => !drop[i]);
	const edits = new Map();
	const edit = (func, [from, end], values) => {
		const list = edits.get(func) ?? [];
		list.push({ from, end, with: values.flatMap((v) => [0x41, ...sleb(v)]) });
		edits.set(func, list);
	};
	for (const l of literals.list) edit(literals.getter, l.site, [to[l.at], to[l.at + l.length] - to[l.at]]);
	edit(literals.blob.func, literals.blob.site, [0, compact.length]);
	for (const [func, list] of edits) {
		const i = func - m.imports;
		if (bodies[i] !== undefined && bodies[i].length !== m.bodies[i].end - m.bodies[i].start)
			throw new Error(`function ${func} holds literal offsets, so it can't be a seam`);
		const body = bodies[i];
		const parts = [];
		let p = 0;
		for (const e of list.toSorted((a, b) => a.from - b.from)) {
			parts.push(body.subarray(p, e.from), Uint8Array.from(e.with));
			p = e.end;
		}
		parts.push(body.subarray(p));
		bodies[i] = concat(parts);
	}
	replace.set(
		m.sections.find((s) => s.id === SECTION.data),
		concat([Uint8Array.from([...u32(1), ...u32(d.flag), ...u32(compact.length)]), compact]),
	);

	const code = m.sections.find((s) => s.id === SECTION.code);
	const out = [Uint8Array.from(u32(bodies.length))];
	for (const b of bodies) out.push(Uint8Array.from(u32(b.length)), b);
	replace.set(code, concat(out));
	return {
		bytes: rebuild(bytes, m.sections, replace),
		stubbed,
		patched,
		dropped: blob.length - compact.length,
		dead,
		live: live.size,
		total: bodies.length,
	};
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const [input, manifestPath, output, ...rest] = process.argv.slice(2);
	const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	const all = Object.keys(manifest.features);
	const flag = (name) => {
		const i = rest.indexOf(name);
		return i < 0 ? null : rest[i + 1].split('|').filter(Boolean);
	};
	let cut = flag('--cut') ?? [];
	const keep = flag('--keep');
	if (keep) cut = all.filter((f) => !keep.includes(f));
	const cssAt = rest.indexOf('--css');
	if (cssAt >= 0) {
		const { scan } = await import('./scan.mjs');
		const used = scan(
			rest.slice(cssAt + 1).map((f) => fs.readFileSync(f, 'utf8')),
			all,
		);
		cut = all.filter((f) => !used.has(f));
	}
	const result = strip(fs.readFileSync(input), manifest, cut);
	fs.writeFileSync(output, result.bytes);
	console.info(
		`strip: cut ${cut.length} features (${result.stubbed} seams), ${result.dead} of ${result.total} functions now unreachable, ${result.bytes.length} bytes`,
	);
}
