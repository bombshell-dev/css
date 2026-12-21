// Maintainer side of the spike: builds the full engine once with every feature's seams kept as functions of their
// own, and writes the manifest a consumer's strip step reads. Needs Zena and binaryen; consumers need neither.
//
//   node scripts/strip/seams.mjs   writes build/spike/engine.wasm and build/spike/manifest.json
//
// A seam is a function scripts/cuts.mjs stubs. Inlining would dissolve it into its callers, so the build renames each
// one `seam.<file>.<fn>` and passes `--no-inline=seam.*` to wasm-opt. The manifest records, for each feature, the
// function index of every seam in the optimized module and the body that replaces it: the value a browser without the
// feature would get, as scripts/trim.mjs would have written it in source.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { FEATURES } from '../cuts.mjs';
import { Reader, concat, functionNames, parse, rebuild, sections, sleb, u32 } from './wasm.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
// SEAM_ENGINE and SEAM_OUT build from another source tree, such as build/trimmed/ (what ships).
const ENGINE = process.env.SEAM_ENGINE ?? 'engine/';
const OUT = at(process.env.SEAM_OUT ?? 'build/spike/');
fs.mkdirSync(OUT, { recursive: true });
const BIN = at('node_modules/.bin/');
const FEATURE_FLAGS =
	'--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int'.split(
		' ',
	);
const CLOSED =
	'--low-memory-unused --closed-world --gufa-optimizing --one-caller-inline-max-function-size=600'.split(' ');
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });

const list = (text) => text.split(/\s+/).filter(Boolean);
const sources = new Map();
const source = (file) => {
	if (!sources.has(file)) sources.set(file, fs.readFileSync(at(`${ENGINE}${file}.zena`), 'utf8'));
	return sources.get(file);
};

/** `{ params, type }` of `file.fn` in source: parameter names and the declared return type. */
function signature(file, fn) {
	const m = new RegExp(`^(?:export )?function ${fn}\\(([^)]*)\\)(?:: ([^{]+?))? \\{`, 'm').exec(source(file));
	if (!m) throw new Error(`engine/${file}.zena has no function ${fn}`);
	const decls = m[1].split(',').map((p) => p.trim()).filter(Boolean);
	return { params: decls.map((p) => p.split(':')[0].trim()), decls, type: m[2]?.trim() ?? 'void' };
}

/** The value of a named i32 constant anywhere in the engine. */
function constant(name) {
	for (const file of fs.readdirSync(at(ENGINE))) {
		if (!file.endsWith('.zena')) continue;
		const m = new RegExp(`let ${name}: i32 = (-?\\d+);`).exec(source(file.slice(0, -5)));
		if (m) return Number(m[1]);
	}
	throw new Error(`no constant ${name}`);
}

// Modules cuts.mjs doesn't have, cut at their boundary with the rest of the engine.
const MODULES = {
	// No CSS animation, transition or script animation runs: every element keeps its style without animations, and
	// time does nothing. Property values of animation-* and transition-* still compute.
	animations: {
		stub: {
			cascade: 'animate=base onBase',
			// Zena inlines anim-abi's tiny entry points into the exports, so the seams are the exports themselves.
			main: 'animTime=0 animRunning=0',
			'anim-store': 'ownsAny effectsOn animReset',
			'anim-css': 'cssReset',
			'anim-easing': 'easingReset',
		},
	},
};

// Every seam: `{ feature, file, fn, value }`, value as in cuts.mjs (`undefined` is the type's nothing).
const SEAMS = [];
const ONLY = process.env.SEAM_ONLY?.split('|');
for (const [feature, spec] of Object.entries({ ...FEATURES, ...MODULES })) {
	if (ONLY && !ONLY.includes(feature)) continue;
	for (const [file, fns] of Object.entries(spec.stub ?? {})) {
		for (const entry of list(fns)) {
			const [fn, value] = entry.split('=');
			SEAMS.push({ feature, file, fn, value, ...signature(file, fn) });
		}
	}
}

const I32 = 0x7f;
const F64 = 0x7c;
const resultByte = (type) => (type === 'f64' ? F64 : type === 'void' ? null : I32);

/** Picks the function a seam names among Zena's `fn`, `fn_12`, ... by its parameter count and result. */
function resolve(seam, byName, m) {
	if (seam.file === 'main') return m.exports.find((e) => e.kind === 0 && e.name === seam.fn)?.index;
	const candidates = (byName.get(seam.fn) ?? []).filter((index) => {
		const t = m.types[m.funcTypes[index]];
		const want = resultByte(seam.type);
		const results = t.results.map((r) => r[0]);
		return (
			t.params.length === seam.params.length &&
			(want === null ? results.length === 0 : results.length === 1 && results[0] === want)
		);
	});
	if (candidates.length > 1) throw new Error(`${seam.file}.${seam.fn} is ambiguous: ${candidates}`);
	return candidates[0];
}

function renameSeams(file) {
	const bytes = fs.readFileSync(file);
	const all = sections(bytes);
	const m = parse(bytes);
	const names = functionNames(bytes, all);
	const byName = new Map();
	for (const [index, name] of names) {
		const base = name.replace(/_\d+$/, '');
		if (!byName.has(base)) byName.set(base, []);
		byName.get(base).push(index);
	}
	const missing = [];
	for (const seam of SEAMS) {
		const index = resolve(seam, byName, m);
		if (index === undefined) missing.push(`${seam.file}.${seam.fn}`);
		else names.set(index, `seam.${seam.file}.${seam.fn}`);
	}
	fs.writeFileSync(file, replaceFunctionNames(bytes, all, names));
	return missing;
}

/** The module with the name section's function names replaced. */
function replaceFunctionNames(bytes, all, names) {
	const s = all.find((x) => x.name === 'name');
	const r = new Reader(bytes, s.start, s.end);
	r.name();
	const chunks = [Uint8Array.of(...u32(4)), new TextEncoder().encode('name')];
	while (!r.done()) {
		const id = r.u8();
		const size = r.u32();
		const start = r.p;
		r.p += size;
		if (id !== 1) {
			chunks.push(Uint8Array.of(id, ...u32(size)), bytes.subarray(start, start + size));
			continue;
		}
		const entries = [...names].sort((a, b) => a[0] - b[0]);
		const body = [u32(entries.length)];
		for (const [index, name] of entries) {
			const text = new TextEncoder().encode(name);
			body.push(u32(index), u32(text.length), text);
		}
		const flat = concat(body.map((x) => Uint8Array.from(x)));
		chunks.push(Uint8Array.of(1, ...u32(flat.length)), flat);
	}
	return rebuild(bytes, all, new Map([[s, concat(chunks)]]));
}

function f64Bytes(value) {
	const b = new Uint8Array(8);
	new DataView(b.buffer).setFloat64(0, value, true);
	return [...b];
}

/** The stub's code-section body: no locals, the feature's "nothing" value, end. */
function stubBody(seam, type) {
	const results = type.results.map((r) => r[0]);
	const expr = [];
	if (results.length === 1) {
		const { value } = seam;
		if (results[0] === F64) expr.push(0x44, ...f64Bytes(value === undefined ? 0 : Number(value)));
		else if (results[0] !== I32) throw new Error(`${seam.fn}: stub of a reference result`);
		else if (value === undefined) expr.push(0x41, ...sleb(seam.type === 'boolean' ? 0 : -1));
		else if (value === 'true' || value === 'false') expr.push(0x41, value === 'true' ? 1 : 0);
		else if (/^-?\d+$/.test(value)) expr.push(0x41, ...sleb(Number(value)));
		else if (seam.params.includes(value)) {
			if (type.params.length !== seam.params.length)
				throw new Error(`${seam.fn}: wasm-opt changed its parameters, so ${value} has no index`);
			expr.push(0x20, ...u32(seam.params.indexOf(value)));
		} else expr.push(0x41, ...sleb(constant(value)));
	}
	return [0x00, ...expr, 0x0b];
}

// Zena inlines a function into its only caller, so every seam gets a second one: a keeper in its own file (seams
// needn't be exported), called from an export of the entry that the first wasm-opt run removes again. Zena still
// inlines very small functions everywhere they're called; those seams are reported as absent.
function writeSources() {
	const dir = `${OUT}src/`;
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	const extra = new Map();
	const imports = [];
	const exports = [];
	SEAMS.forEach((seam, i) => {
		// An export of the entry is never inlined away.
		if (seam.file === 'main') return;
		const type = seam.type;
		const call = (name) => `${name}(${seam.params.join(', ')})`;
		const body = (name) => (type === 'void' ? `${call(name)};` : `return ${call(name)};`);
		const decl = (name) => `export function ${name}(${seam.decls.join(', ')}): ${type} { ${body(seam.fn)} }`;
		extra.set(seam.file, `${extra.get(seam.file) ?? ''}\n${decl(`seamKeep_${i}`)}`);
		imports.push(`import { seamKeep_${i} } from './${seam.file}.zena';`);
		exports.push(
			`export function seamKeep${i}(${seam.decls.join(', ')}): ${type} { ${body(`seamKeep_${i}`).replace(seam.fn, `seamKeep_${i}`)} }`,
		);
	});
	for (const name of fs.readdirSync(at(ENGINE))) {
		if (!name.endsWith('.zena')) continue;
		const file = name.slice(0, -5);
		fs.writeFileSync(`${dir}${name}`, source(file) + (extra.get(file) ?? ''));
	}
	fs.writeFileSync(
		`${dir}entry.zena`,
		`${imports.join('\n')}\n${source('main')}\n${exports.join('\n')}\n`,
	);
	return `${dir}entry.zena`;
}

const named = `${OUT}named.zena.wasm`;
run('zena', ['-g', '-O', 's', 'build', writeSources(), '-o', named, '--target', 'core']);
run(`${BIN}wasm-opt`, [
	'-g',
	named,
	...FEATURE_FLAGS,
	'--remove-exports',
	'--pass-arg=remove-exports@$string*,__zena_exception,seamKeep*',
	'-o',
	`${OUT}named.exports.wasm`,
]);
const missing = renameSeams(`${OUT}named.exports.wasm`);
run(`${BIN}wasm-opt`, [
	'-g',
	`${OUT}named.exports.wasm`,
	...FEATURE_FLAGS,
	...CLOSED,
	'--no-inline=seam.*',
	'--skip-pass=memory-packing',
	'--always-inline-max-function-size=5',
	'-Oz',
	'--converge',
	'--precompute-propagate',
	'--simplify-locals-nostructure',
	'-Oz',
	'--converge',
	'-o',
	`${OUT}engine.named.wasm`,
]);

const bytes = fs.readFileSync(`${OUT}engine.named.wasm`);
const all = sections(bytes);
const m = parse(bytes);
const finalNames = functionNames(bytes, all);
const indexOf = new Map([...finalNames].map(([i, n]) => [n, i]));
const manifest = { features: {}, lost: [], missing };
for (const seam of SEAMS) {
	const name = `seam.${seam.file}.${seam.fn}`;
	const index = indexOf.get(name);
	if (index === undefined) {
		if (!missing.includes(`${seam.file}.${seam.fn}`)) manifest.lost.push(name);
		continue;
	}
	const body = stubBody(seam, m.types[m.funcTypes[index]]);
	(manifest.features[seam.feature] ??= []).push({
		name,
		index,
		body: Buffer.from(body).toString('hex'),
	});
}
// What ships: the same module without its name section.
const shipped = rebuild(
	bytes,
	all,
	new Map(all.filter((s) => s.name === 'name').map((s) => [s, null])),
);
fs.writeFileSync(`${OUT}engine.wasm`, shipped);
fs.writeFileSync(`${OUT}manifest.json`, `${JSON.stringify(manifest, null, '\t')}\n`);
const seams = Object.values(manifest.features).flat().length;
console.info(
	`seams: ${seams} of ${SEAMS.length} kept (${missing.length} absent before wasm-opt, ${manifest.lost.length} lost in it), engine.wasm ${shipped.length} bytes`,
);
