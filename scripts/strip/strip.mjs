// Consumer side of the spike: removes features from the prebuilt engine without Zena or binaryen.
//
//   node scripts/strip/strip.mjs <engine.wasm> <manifest.json> <out.wasm> [--cut "a|b"] [--keep "a|b"] [--css f.css ...]
//
// --cut lists the features to remove; --keep removes every other one; --css removes every feature scan.mjs doesn't
// find in the given files. Each removed feature's seams get the manifest's stub body, then every function no export
// reaches any more gets a body that is only `unreachable`. Function indices don't change, so no instruction needs
// rewriting.
import fs from 'node:fs';
import { Reader, SECTION, concat, parse, rebuild, u32, walk } from './wasm.mjs';

const DEAD = Uint8Array.of(0x00, 0x00, 0x0b);

/** Strips `cut` (feature names) from `bytes`. Returns the new module and what it did. */
export function strip(bytes, manifest, cut) {
	const m = parse(bytes);
	const bodies = m.bodies.map((b) => bytes.subarray(b.start, b.end));
	let stubbed = 0;
	const data = m.data.map((d) => Uint8Array.from(bytes.subarray(d.start, d.end)));
	let patched = 0;
	for (const feature of cut) {
		const spec = manifest.features[feature];
		if (!spec) throw new Error(`the manifest has no feature ${JSON.stringify(feature)}`);
		for (const seam of spec.seams) {
			bodies[seam.index - m.imports] = Buffer.from(seam.body, 'hex');
			stubbed++;
		}
	}
	// A data patch applies when every feature it names is cut.
	const cutSet = new Set(cut);
	for (const { when, segment, at, hex } of manifest.patches) {
		if (!when.every((f) => cutSet.has(f))) continue;
		const d = m.data[segment];
		data[segment].set(Buffer.from(hex, 'hex'), d.payload - d.start + at);
		patched++;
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
	while (stack.length) {
		const f = stack.pop();
		if (f < m.imports) continue;
		const body = bodies[f - m.imports];
		const r = new Reader(body);
		const groups = r.u32();
		for (let i = 0; i < groups; i++) {
			r.u32();
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
		}
		walk(r, reach);
	}

	let dead = 0;
	for (let i = 0; i < bodies.length; i++) {
		if (!live.has(i + m.imports) && bodies[i].length > DEAD.length) {
			bodies[i] = DEAD;
			dead++;
		}
	}
	// A literal only dead code reads becomes zeros, unless a literal live code reads shares its bytes.
	const read = new Set(m.exports.filter((e) => e.kind === 3).map((e) => e.index));
	const onGlobal = (kind, index, set) => {
		if (kind === 'global' && !set) read.add(index);
	};
	for (const f of live) {
		if (f < m.imports) continue;
		const r = new Reader(bodies[f - m.imports]);
		const groups = r.u32();
		for (let i = 0; i < groups; i++) {
			r.u32();
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
		}
		walk(r, onGlobal);
	}
	const keep = (l) => l.users.some((f) => live.has(f)) || l.holders.some((g) => read.has(g));
	const literals = manifest.literals ?? [];
	const d0 = m.data[0];
	const kept = new Uint8Array(d0 ? d0.end - d0.payload : 0);
	for (const l of literals) if (keep(l)) kept.fill(1, l.at, l.at + l.length);
	let blanked = 0;
	for (const l of literals) {
		if (keep(l)) continue;
		for (let i = l.at; i < l.at + l.length; i++) {
			if (kept[i]) continue;
			data[0][d0.payload - d0.start + i] = 0;
			blanked++;
		}
	}
	if (blanked > 0) patched++;
	const code = m.sections.find((s) => s.id === SECTION.code);
	const out = [Uint8Array.from(u32(bodies.length))];
	for (const b of bodies) out.push(Uint8Array.from(u32(b.length)), b);
	const replace = new Map([[code, concat(out)]]);
	if (patched > 0) {
		const dataSection = m.sections.find((s) => s.id === SECTION.data);
		replace.set(dataSection, concat([Uint8Array.from(u32(data.length)), ...data]));
	}
	return {
		bytes: rebuild(bytes, m.sections, replace),
		stubbed,
		patched,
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
