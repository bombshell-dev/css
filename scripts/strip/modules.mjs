// Spike: what cutting whole modules could save, before anyone designs their seams. For each module (a group of engine
// files), every call from outside the module into it is treated as a seam and cut; the functions no export reaches any
// more become `unreachable`. Reports the brotli saving, how many distinct functions outsiders call (the seams a real
// cut would need to stub correctly), and how much of what dies is defined outside the module (shared helpers that only
// the module used).
//
// Functions are attributed to files by name, after wasm-opt has inlined across files, so code of one file can sit in
// another's function. A bound on the saving, not a promise.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Reader, SECTION, concat, functionNames, parse, rebuild, sections, u32, walk } from './wasm.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const bytes = fs.readFileSync(at('build/spike/hill/engine.named.wasm'));
const all = sections(bytes);
const m = parse(bytes);
const names = functionNames(bytes, all);

// File that defines each function name.
const fileOf = new Map();
for (const name of fs.readdirSync(at('engine/'))) {
	if (!name.endsWith('.zena')) continue;
	const src = fs.readFileSync(at(`engine/${name}`), 'utf8');
	for (const [, fn] of src.matchAll(/^(?:export )?function (\w+)/gm)) {
		// A name several files define is a helper they each have: it belongs to none of them.
		const file = name.slice(0, -5);
		fileOf.set(fn, fileOf.has(fn) && fileOf.get(fn) !== file ? null : file);
	}
}
const fileOfIndex = (i) => {
	const name = names.get(i) ?? '';
	const seam = /^seam\.([\w-]+)\./.exec(name);
	if (seam) return seam[1];
	return fileOf.get(name.replace(/_\d+$/, '')) ?? null;
};

const MODULES = {
	animations: /^(anim-|cascade-anim$)/,
	'transform & shape animation': /^anim-type-(transform|matrix|shape|shape-path|corner-shape)$/,
	grid: /^(cascade-expand-grid|anim-type-grid)$/,
	'colors (beyond named/hex)': /^values-color-(compute|space)$/,
	'math functions': /^(values-math|values-math-simplify|values-math-ops|cascade-compute-math|cascade-compute-calc)$/,
	images: /^values-image$/,
	'container queries': /^cascade-container$/,
	'@scope': /^cascade-scope$/,
	'custom functions': /^(cascade-function|flatten-function)$/,
	'@property': /^cascade-property$/,
	'selector matching': /^(selectors|match|match-dom|match-filter|match-pseudo)$/,
	'media and supports conditions': /^conditions$/,
	'shorthand expansion': /^cascade-expand(-core|-gaps|-grid|-layers|-text)?$/,
	'custom properties (var())': /^cascade-var$/,
	'tty packing': /^pack$/,
	'gradients and images': /^values-image$/,
};

const bodies = m.bodies.map((b) => bytes.subarray(b.start, b.end));
const calls = bodies.map((body) => {
	const r = new Reader(body);
	const groups = r.u32();
	for (let i = 0; i < groups; i++) {
		r.u32();
		const t = r.u8();
		if (t === 0x63 || t === 0x64) r.sleb();
	}
	const out = [];
	walk(r, (kind, index) => kind === 'func' && out.push(index));
	return out;
});
const roots = m.exports.filter((e) => e.kind === 0).map((e) => e.index);

function liveWithout(cutEdge) {
	const live = new Set();
	const stack = [...roots];
	for (const r of roots) live.add(r);
	while (stack.length) {
		const f = stack.pop();
		for (const g of calls[f - m.imports]) {
			if (live.has(g) || cutEdge(f, g)) continue;
			live.add(g);
			stack.push(g);
		}
	}
	return live;
}

const br = (b) =>
	zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const DEAD = Uint8Array.of(0x00, 0x00, 0x0b);
function sizeWith(live) {
	const code = all.find((s) => s.id === SECTION.code);
	const out = [Uint8Array.from(u32(bodies.length))];
	bodies.forEach((b, i) => {
		const body = live.has(i + m.imports) ? b : DEAD;
		out.push(Uint8Array.from(u32(body.length)), body);
	});
	const stripped = rebuild(bytes, all, new Map([[code, concat(out)], ...all.filter((s) => s.name === 'name').map((s) => [s, null])]));
	return br(stripped);
}

const base = sizeWith(liveWithout(() => false));
console.info(`engine (seamed, no names): ${(base / 1000).toFixed(1)} KB brotli`);
for (const [module, files] of Object.entries(MODULES)) {
	const inModule = (i) => files.test(fileOfIndex(i) ?? '');
	const entries = new Set();
	let sites = 0;
	const live = liveWithout((f, g) => {
		if (inModule(g) && !inModule(f)) {
			entries.add(g);
			sites++;
			return true;
		}
		return false;
	});
	const before = liveWithout(() => false);
	const dead = [...before].filter((i) => !live.has(i));
	const outside = dead.filter((i) => !inModule(i));
	const outsideBytes = outside.reduce((n, i) => n + bodies[i - m.imports].length, 0);
	const deadBytes = dead.reduce((n, i) => n + bodies[i - m.imports].length, 0);
	const saved = base - sizeWith(live);
	console.info(
		`${module.padEnd(28)} saves ${(saved / 1000).toFixed(1).padStart(5)} KB br  ${String(dead.length).padStart(4)} fns die (${(deadBytes / 1000).toFixed(1)} KB raw, ${(outsideBytes / 1000).toFixed(1)} KB of it outside the module)  seams ${entries.size} entry fns over ${sites} call sites`,
	);
}

// Which module functions outsiders call most, and from which files: where ownership is unclear.
if (process.env.DETAIL) {
	const files = MODULES[process.env.DETAIL];
	const inModule = (i) => files.test(fileOfIndex(i) ?? '');
	const by = new Map();
	calls.forEach((cs, k) => {
		const f = k + m.imports;
		if (inModule(f)) return;
		for (const g of cs) {
			if (!inModule(g)) continue;
			const key = `${fileOfIndex(g)}.${names.get(g)}`;
			if (!by.has(key)) by.set(key, new Map());
			const from = fileOfIndex(f) ?? '?';
			by.get(key).set(from, (by.get(key).get(from) ?? 0) + 1);
		}
	});
	const rows = [...by].map(([k, v]) => [k, [...v.values()].reduce((a, b) => a + b, 0), [...v.keys()].join(' ')]);
	rows.sort((a, b) => b[1] - a[1]);
	for (const [k, n, from] of rows.slice(0, 25)) console.info(`${String(n).padStart(4)}  ${k}  <- ${from}`);
}
