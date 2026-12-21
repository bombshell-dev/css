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
import { FEATURES, PROPERTIES } from '../cuts.mjs';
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

// The properties scripts/cuts.mjs leaves out, one group per paragraph of PROPERTIES. A removed property keeps its line
// (so property ids and grammars naming it hold) with `x` for its flag: no name finds it and it has no name.
const PROPERTY_GROUP_NAMES = [
	'-webkit- properties',
	'speech, paged media, ruby and math properties',
	'SVG painting and mask properties',
	'writing mode and fine typography properties',
	'gap rule, border, corner and intrinsic size properties',
	'timeline, trigger, scroll snap and other properties',
];
const groups = PROPERTIES.trim().split(/\n\s*\n/);
if (groups.length !== PROPERTY_GROUP_NAMES.length) throw new Error('PROPERTIES has a paragraph with no group name');
export const PROPERTY_GROUPS = Object.fromEntries(
	PROPERTY_GROUP_NAMES.map((name, i) => [name, { properties: list(groups[i]) }]),
);
// Legacy `-webkit-` aliases of properties that stay (`-webkit-transform`).
PROPERTY_GROUPS['-webkit- aliases'] = { aliases: '-webkit-' };
Object.assign(MODULES, PROPERTY_GROUPS);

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

// ---- Data ----
//
// engine/values-data.zena's TABLE is one string literal, so it sits in the module's data as UTF-8 (each character is one
// byte, or two for those at 0x100 and up, which stand for bytes the literal can't spell). A cut word or grammar rule is
// overwritten in place with bytes of the same length, so no offset in the table or the code moves.

/** The TABLE literal as written in source, and each section's character range in it. */
function readTable() {
	const source = sources.get('values-data') ?? source_('values-data');
	const from = source.indexOf("let TABLE = '") + 13;
	const text = source.slice(from, source.indexOf("';", from));
	const addresses = [...source.matchAll(/^export let (?!PID_)(\w+): i32 = (\d+);/gm)]
		.map(([, name, value]) => [name, Number(value)])
		.toSorted((a, b) => a[1] - b[1]);
	const base = addresses[0][1];
	const sections = new Map(
		addresses.map(([name, at], i) => [name, [at - base, (addresses[i + 1]?.[1] ?? Infinity) - base]]),
	);
	return { text, sections };
}
function source_(file) {
	return source(file);
}

const utf8 = (text) => new TextEncoder().encode(text);
function indexOfBytes(hay, needle, from = 0) {
	outer: for (let i = from; i <= hay.length - needle.length; i++) {
		for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
		return i;
	}
	return -1;
}

// A cut word becomes DEL (0x7f), which no identifier the tokenizer reads contains, so it matches nothing and the list
// keeps its positions. A cut grammar alternative `|<rule>` becomes spaces.
const DEL = 0x7f;
const SPACE = 0x20;
// Spaces in place of text, each character as many bytes as the one it replaces: a character from U+0080 up stands for
// one byte of the table (its low byte), so it becomes U+0120, which stands for a space too.
/**
 * Removed properties whose grammar the stripped engine still needs. Found by bisection: blanking any one of them
 * breaks values of kept properties (accent-color, align-content, ...) and the cause is not yet known.
 */
const KEEP_GRAMMAR = new Set(['-webkit-box-flex', '-webkit-box-ordinal-group', '-webkit-text-stroke', 'background-position-block']);
const blank = (text) => [...text].map((c) => (c.charCodeAt(0) < 0x80 ? ' ' : '\u0120')).join('');

/** Feature name to `[{ segment, at, hex }]`: where its data is overwritten in the module's data segments. */
function dataPatches(m) {
	const out = new Map();
	const table = readTable();
	const payload = m.data.map((d) => m.bytes.subarray(d.payload, d.end));
	// Where the TABLE literal starts: a prefix of it long enough to be unique.
	const head = utf8(table.text.slice(0, 256));
	const segment = payload.findIndex((p) => indexOfBytes(p, head) >= 0);
	if (segment < 0) throw new Error('the data has no TABLE literal');
	const start = indexOfBytes(payload[segment], head);
	const byteAt = (char) => start + utf8(table.text.slice(0, char)).length;
	for (const [feature, spec] of Object.entries({ ...FEATURES, ...MODULES })) {
		if (ONLY && !ONLY.includes(feature)) continue;
		const patches = [];
		for (const [section, words] of Object.entries(spec.words ?? {})) {
			const [from, to] = table.sections.get(section);
			const entries = table.text.slice(from, to).split(' ');
			for (const word of list(words)) {
				const i = entries.indexOf(word);
				if (i < 0) throw new Error(`${section} has no ${word}`);
				const char = from + entries.slice(0, i).join(' ').length + (i > 0 ? 1 : 0);
				patches.push({ segment, at: byteAt(char), hex: Buffer.alloc(word.length, DEL).toString('hex') });
			}
		}
		if (spec.properties) {
			const res = spec.properties.map((p) => new RegExp(`^${p.replaceAll('*', '.*')}$`));
			const [from, to] = table.sections.get('PROPS');
			let line = from;
			while (line < to) {
				const end = table.text.indexOf('\u010a', line);
				if (end < 0 || end >= to) break;
				const name = table.text.slice(line, table.text.indexOf(';', line));
				if (!name.startsWith('<') && res.some((re) => re.test(name))) {
					patches.push({ segment, at: byteAt(line + name.length + 1), hex: '78' });
					// Blank the grammar unless another grammar names it as <'name'> (the quote may be stored as U+0127).
					// The leading DEL tells the engine the grammar is gone.
					const fields = table.text.slice(line, end).split(';');
					const text = fields.slice(4).join(';');
					if (text && !KEEP_GRAMMAR.has(name) && !new RegExp(`<['\u0127]${name}['\u0127]`).test(table.text)) {
						const offset = fields.slice(0, 4).join(';').length + 1;
						const bytes = Buffer.from(utf8(blank(text)));
						bytes[0] = DEL;
						patches.push({ segment, at: byteAt(line + offset), hex: bytes.toString('hex') });
					}
				}
				line = end + 1;
			}
		}
		if (spec.aliases) {
			const [from, to] = table.sections.get('ALIASES');
			const words = table.text.slice(from, to).split(' ');
			let char = from;
			for (let i = 0; i < words.length; i++) {
				if (i % 2 === 0 && words[i].startsWith(spec.aliases)) {
					patches.push({ segment, at: byteAt(char), hex: Buffer.alloc(words[i].length, DEL).toString('hex') });
				}
				char += words[i].length + 1;
			}
		}
		for (const rule of list(spec.rules ?? '')) {
			const alt = `|<${rule}>`;
			for (let c = table.text.indexOf(alt); c >= 0; c = table.text.indexOf(alt, c + 1)) {
				patches.push({ segment, at: byteAt(c), hex: Buffer.alloc(alt.length, SPACE).toString('hex') });
			}
		}
		out.set(feature, patches);
	}
	return out;
}

const named = `${OUT}named.zena.wasm`;
// Zena -O s inlines small and single-caller functions itself, seams included. At -O 1 it inlines nothing and leaves
// inlining to wasm-opt, where --no-inline=seam.* protects the seams. (-O 1 also comes out 5.6 KB smaller for the whole
// engine, measured 2026-12-20.) -O 1 emits multivalue results that -Oz then removes: the final module must not need it.
let missing = [];
// SEAM_REUSE=1 keeps the last build's module and only rewrites the manifest.
if (process.env.SEAM_REUSE !== '1') {
run('zena', ['-g', '-O', '1', 'build', at(`${ENGINE}main.zena`), '-o', named, '--target', 'core']);
run(`${BIN}wasm-opt`, [
	'-g',
	named,
	...FEATURE_FLAGS,
	'--enable-multivalue',
	'--remove-exports',
	'--pass-arg=remove-exports@$string*,__zena_exception',
	'-o',
	`${OUT}named.exports.wasm`,
]);
missing = renameSeams(`${OUT}named.exports.wasm`);
run(`${BIN}wasm-opt`, [
	'-g',
	`${OUT}named.exports.wasm`,
	...FEATURE_FLAGS,
	'--enable-multivalue',
	...CLOSED,
	'--no-inline=seam.*',
	// Duplicate-function elimination would merge a seam with any function of the same body, so a stub would cut both.
	'--skip-pass=duplicate-function-elimination',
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

} else missing = JSON.parse(fs.readFileSync(`${OUT}manifest.json`, 'utf8')).missing;
// Fails unless the result validates with the shipped feature set (no multivalue).
run(`${BIN}wasm-opt`, [`${OUT}engine.named.wasm`, ...FEATURE_FLAGS, '-o', '/dev/null']);
const bytes = fs.readFileSync(`${OUT}engine.named.wasm`);
const all = sections(bytes);
const m = parse(bytes);
const finalNames = functionNames(bytes, all);
const indexOf = new Map([...finalNames].map(([i, n]) => [n, i]));
const manifest = { features: {}, lost: [], missing };
for (const feature of Object.keys({ ...FEATURES, ...MODULES })) {
	if (ONLY && !ONLY.includes(feature)) continue;
	manifest.features[feature] = { seams: [], patches: [] };
}
for (const seam of SEAMS) {
	const name = `seam.${seam.file}.${seam.fn}`;
	const index = indexOf.get(name);
	if (index === undefined) {
		if (!missing.includes(`${seam.file}.${seam.fn}`)) manifest.lost.push(name);
		continue;
	}
	const body = stubBody(seam, m.types[m.funcTypes[index]]);
	manifest.features[seam.feature].seams.push({
		name,
		index,
		body: Buffer.from(body).toString('hex'),
	});
}
for (const [feature, patches] of dataPatches(m)) manifest.features[feature].patches.push(...patches);

// What ships: the same module without its name section.
const shipped = rebuild(
	bytes,
	all,
	new Map(all.filter((s) => s.name === 'name').map((s) => [s, null])),
);
fs.writeFileSync(`${OUT}engine.wasm`, shipped);
fs.writeFileSync(`${OUT}manifest.json`, `${JSON.stringify(manifest, null, '\t')}\n`);
const seams = Object.values(manifest.features).flatMap((f) => f.seams).length;
console.info(
	`seams: ${seams} of ${SEAMS.length} kept (${missing.length} absent before wasm-opt, ${manifest.lost.length} lost in it), engine.wasm ${shipped.length} bytes`,
);
