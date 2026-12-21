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
import { FEATURES, PROPERTIES, REQUIRES, SYSTEMS } from '../cuts.mjs';
import { Reader, SECTION, concat, functionNames, parse, rebuild, sections, sleb, u32, walk } from './wasm.mjs';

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

// Modules the shipped engine keeps: cuts.mjs's SYSTEMS, and the ones cut at their boundary with the rest of the engine.
const MODULES = {
	...SYSTEMS,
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
	// Seams that apply once another feature is cut as well.
	for (const [other, stubs] of Object.entries(spec.with ?? {})) {
		for (const [file, fns] of Object.entries(stubs)) {
			for (const entry of list(fns)) {
				const [fn, value] = entry.split('=');
				SEAMS.push({ feature, when: [feature, other], file, fn, value, ...signature(file, fn) });
			}
		}
	}
}

const I32 = 0x7f;
const F64 = 0x7c;
// A class result (Col) is a reference, 'ref' here.
const resultByte = (type) =>
	type === 'f64' ? F64 : type === 'void' ? null : /^[A-Z]/.test(type) ? 'ref' : I32;

/** Picks the function a seam names among Zena's `fn`, `fn_12`, ... by its parameter count and result. */
function resolve(seam, byName, m) {
	if (seam.file === 'main') return m.exports.find((e) => e.kind === 0 && e.name === seam.fn)?.index;
	const candidates = (byName.get(seam.fn) ?? []).filter((index) => {
		const t = m.types[m.funcTypes[index]];
		const want = resultByte(seam.type);
		const results = t.results.map((r) => r[0]);
		return (
			t.params.length === seam.params.length &&
			(want === null
				? results.length === 0
				: results.length === 1 && (want === 'ref' ? results[0] !== I32 && results[0] !== F64 : results[0] === want))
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
		// A reference result (a Col) comes only from a function nothing reaches once its feature is cut.
		else if (results[0] !== I32) expr.push(0x00);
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
const blank = (text) => [...text].map((c) => (c.charCodeAt(0) < 0x80 ? ' ' : '\u0120')).join('');

// ---- Keywords only cut code names ----
//
// engine/atoms.zena interns KEYWORDS in order, so word i is atom KW_* = i. A keyword that only code a strip step
// removes names can go: its word becomes one DEL, which loadKeywords gives its id without indexing it, so every id
// after it holds and no name finds it. Which code names it comes from the source, as
// scripts/trim.mjs's trimKeywords reads it: a function uses every word in its body, and names every function a word
// spells. A seam's body is its stub once its feature is cut.

/** Feature sets whose cut leaves each keyword unnamed: `[{ word, index, when }]`, for every keyword some cut frees. */
function keywordConditions() {
	const FN = /^(export )?function (\w+)\([\s\S]*?^\}/gm;
	const words = (text) => new Set(text.match(/\b[A-Za-z_]\w*\b/g));
	const byName = new Map();
	const bodies = new Map();
	const roots = [];
	let top = '';
	for (const name of fs.readdirSync(at(ENGINE))) {
		if (!name.endsWith('.zena') || name === 'probe.zena' || name === 'keywords.zena') continue;
		const file = name.slice(0, -5);
		const code = source(file).replaceAll(/\/\/.*/g, '').replaceAll(/^import [\s\S]*?;$/gm, '');
		for (const [text, exported, fn] of code.matchAll(FN)) {
			const key = `${file}.${fn}`;
			bodies.set(key, words(text));
			byName.set(fn, [...(byName.get(fn) ?? []), key]);
			if (file === 'main' && exported) roots.push(key);
		}
		top += code.replaceAll(FN, '');
	}
	const topWords = words(top);
	const seams = new Map();
	for (const s of SEAMS) seams.set(`${s.file}.${s.fn}`, [...(seams.get(`${s.file}.${s.fn}`) ?? []), s]);
	/** The words reachable code uses when `cut` (a set of features) is stripped. */
	const used = (cut) => {
		const out = new Set(topWords);
		const seen = new Set();
		const queue = [...roots, ...[...topWords].flatMap((w) => byName.get(w) ?? [])];
		while (queue.length > 0) {
			const key = queue.pop();
			if (seen.has(key)) continue;
			seen.add(key);
			const stub = seams.get(key)?.find((s) => (s.when ?? [s.feature]).every((f) => cut.has(f)));
			const ws = stub ? words(`${stub.value ?? ''} ${stub.decls.join(' ')}`) : bodies.get(key);
			for (const w of ws) {
				out.add(w);
				for (const k of byName.get(w) ?? []) queue.push(k);
			}
		}
		return out;
	};
	const kw = source('keywords');
	const ids = Array.from(kw.matchAll(/^export let (KW_\w+): i32 = (\d+);/gm), (m) => [m[1], Number(m[2])]);
	const spelled = /KEYWORDS = '(.*) ';/.exec(kw)[1].split(' ');
	const all = Object.keys({ ...FEATURES, ...MODULES }).filter((f) => !ONLY || ONLY.includes(f));
	const none = used(new Set());
	const every = used(new Set(all));
	const out = [];
	for (const [id, index] of ids) {
		if (!none.has(id) || every.has(id)) continue;
		// Smallest set found by dropping features one at a time while the keyword stays unnamed.
		const when = new Set(all);
		for (const f of all) {
			when.delete(f);
			if (used(when).has(id)) when.add(f);
		}
		out.push({ word: spelled[index], index, when: [...when] });
	}
	return out;
}

/**
 * Every in-place data patch: `{ when, segment, at, hex }` overwrites bytes of a data segment, and applies when every
 * feature `when` names is cut. Most patches name one feature. Text that several features share (a grammar only
 * removed properties of two groups name) names them all, so it drops out only when nothing that needs it is left.
 */
function dataPatches(m) {
	const out = [];
	const table = readTable();
	const payload = m.data.map((d) => m.bytes.subarray(d.payload, d.end));
	// Where the TABLE literal starts: a prefix of it long enough to be unique.
	const head = utf8(table.text.slice(0, 256));
	const segment = payload.findIndex((p) => indexOfBytes(p, head) >= 0);
	if (segment < 0) throw new Error('the data has no TABLE literal');
	const start = indexOfBytes(payload[segment], head);
	const byteAt = (char) => start + utf8(table.text.slice(0, char)).length;
	// A patch inside PROPS may drop its bytes: PROPS is the table's last section and the engine finds its lines by
	// scanning, so a strip step can shorten it without moving anything else.
	const patch = (when, char, bytes, drop = false) =>
		out.push({ when, segment, at: byteAt(char), hex: Buffer.from(bytes).toString('hex'), ...(drop && { drop }) });
	// Text from char `from` to `to` read as empty: DEL, then spaces of the same width.
	const emptied = (from, to) => {
		const bytes = Buffer.from(utf8(blank(table.text.slice(from, to))));
		bytes[0] = DEL;
		return bytes;
	};
	const empty = (when, from, to) => {
		if (to > from) patch(when, from, emptied(from, to), true);
	};
	const features = { ...FEATURES, ...MODULES };
	const active = Object.keys(features).filter((f) => !ONLY || ONLY.includes(f));

	for (const feature of active) {
		const spec = features[feature];
		for (const [section, words] of Object.entries(spec.words ?? {})) {
			const [from, to] = table.sections.get(section);
			const entries = table.text.slice(from, to).split(' ');
			for (const word of list(words)) {
				const i = entries.indexOf(word);
				if (i < 0) throw new Error(`${section} has no ${word}`);
				const char = from + entries.slice(0, i).join(' ').length + (i > 0 ? 1 : 0);
				patch([feature], char, Buffer.alloc(word.length, DEL));
			}
		}
		for (const rule of list(spec.rules ?? '')) {
			const alt = `|<${rule}>`;
			for (let c = table.text.indexOf(alt); c >= 0; c = table.text.indexOf(alt, c + 1)) {
				patch([feature], c, Buffer.alloc(alt.length, SPACE), true);
			}
		}
	}

	// The property lines: `name;flags;initial;expansion;grammar`, or `<rule>;;;;grammar` for a grammar rule.
	const [propsFrom, propsTo] = table.sections.get('PROPS');
	const lines = [];
	for (let line = propsFrom; line < propsTo; ) {
		const end = table.text.indexOf('\u010a', line);
		if (end < 0 || end >= propsTo) break;
		const fields = [];
		for (let f = line; f <= end; ) {
			const e = Math.min(...[table.text.indexOf(';', f), end].filter((x) => x >= 0 && x <= end));
			fields.push([f, fields.length === 4 ? end : e]);
			if (fields.length === 5) break;
			f = e + 1;
		}
		const name = table.text.slice(...fields[0]);
		const rule = name.startsWith('<');
		lines.push({ name: rule ? name.slice(1, -1) : name, rule, fields, grammar: table.text.slice(...fields[4]) });
		line = end + 1;
	}
	// The groups that remove each property.
	const groupsOf = new Map();
	for (const feature of active) {
		const res = (features[feature].properties ?? []).map((p) => new RegExp(`^${p.replaceAll('*', '.*')}$`));
		for (const l of lines) {
			if (l.rule || !res.some((re) => re.test(l.name))) continue;
			groupsOf.set(l.name, [...(groupsOf.get(l.name) ?? []), feature]);
		}
	}
	// Who names whom: a grammar names a rule as `<rule ...>` and a property as `<'name'>` (the quote may be U+0127).
	const ruleRefs = (g) => [...g.matchAll(/<([a-z][\w()-]*)/g)].map((x) => x[1]);
	const propRefs = (g) => [...g.matchAll(/<['\u0127]([\w-]+)['\u0127]/g)].map((x) => x[1]);
	// An alternative `|<rule>` a rules cut blanks dies with that cut, whatever names it.
	const ruleCut = new Map();
	for (const feature of active) for (const r of list(features[feature].rules ?? '')) ruleCut.set(r, [feature]);
	const key = (l) => (l.rule ? `<${l.name}>` : l.name);
	const referrers = new Map(lines.map((l) => [key(l), []]));
	for (const l of lines) {
		for (const r of new Set(ruleRefs(l.grammar))) referrers.get(`<${r}>`)?.push({ from: l, cut: l.grammar.includes(`|<${r}>`) && !l.grammar.replaceAll(`|<${r}>`, '').includes(`<${r}`) ? ruleCut.get(r) : undefined });
		for (const p of new Set(propRefs(l.grammar))) referrers.get(p)?.push({ from: l });
	}
	// When a line's grammar (and the name others find it by) is dead: the features that must all be cut, or null when
	// none suffice. A property's own groups don't count: one group removes it on its own. A grammar is dead when its
	// line is removed and every grammar that names it is dead. Cycles stay alive.
	const own = (l) => (l.rule ? [] : groupsOf.get(l.name)?.slice(0, 1) ?? null);
	const dead = new Map(lines.map((l) => [key(l), null]));
	for (let round = 0, changed = true; changed && round < 64; round++) {
		changed = false;
		for (const l of lines) {
			let when = own(l);
			const refs = referrers.get(key(l)).filter((r) => r.from !== l);
			if (when && l.rule && refs.length === 0) when = null;
			for (const r of refs) {
				if (!when) break;
				const d = r.cut ?? dead.get(key(r.from));
				when = d ? [...new Set([...when, ...d])] : null;
			}
			const before = dead.get(key(l));
			if (JSON.stringify(before?.toSorted()) !== JSON.stringify(when?.toSorted())) {
				dead.set(key(l), when);
				changed = true;
			}
		}
	}
	for (const l of lines) {
		const [name, flags, initial, expansion, grammar] = l.fields;
		const when = dead.get(key(l));
		if (!l.rule) {
			for (const group of groupsOf.get(l.name) ?? []) {
				patch([group], flags[0], utf8('x'));
				empty([group], ...initial);
				empty([group], ...expansion);
			}
		}
		if (when && l.rule) {
			// The whole line, newline included: blanked it still reads as a rule (no property id moves), dropped it is gone.
			const text = table.text.slice(name[0], grammar[1] + 1);
			const bytes = Buffer.concat([
				utf8(`<${blank(l.name)}>${table.text.slice(name[1], grammar[0])}`),
				grammar[1] > grammar[0] ? emptied(...grammar) : Buffer.alloc(0),
				utf8(table.text[grammar[1]]),
			]);
			if (bytes.length !== utf8(text).length) throw new Error(`${l.name}: the blanked line changed width`);
			patch(when, name[0], bytes, true);
		} else if (when) {
			patch(when, name[0], utf8(blank(l.name)), true);
			empty(when, ...grammar);
		}
	}

	// Legacy aliases, pairs of words: a pair goes, both words DEL, with the -webkit- aliases cut or its target removed.
	{
		const [from, to] = table.sections.get('ALIASES');
		const words = table.text.slice(from, to).split(' ');
		let char = from;
		for (let i = 0; i + 1 < words.length; i += 2) {
			const whens = active.filter((f) => features[f].aliases && words[i].startsWith(features[f].aliases)).map((f) => [f]);
			for (const g of groupsOf.get(words[i + 1]) ?? []) whens.push([g]);
			for (const when of whens) {
				patch(when, char, Buffer.alloc(words[i].length, DEL));
				patch(when, char + words[i].length + 1, Buffer.alloc(words[i + 1].length, DEL));
			}
			char += words[i].length + words[i + 1].length + 2;
		}
	}

	// Keywords: a removed one's word becomes one DEL (engine/atoms.zena gives it its id and no name finds it).
	const spelled = `${/KEYWORDS = '(.*) ';/.exec(source('keywords'))[1]} `;
	const kwAt = indexOfBytes(payload[segment], utf8(spelled));
	if (kwAt < 0) throw new Error('the data has no KEYWORDS literal');
	const offsets = [];
	for (let i = 0; i < spelled.length; i = spelled.indexOf(' ', i) + 1) offsets.push(i);
	for (const { word, index, when } of keywordConditions()) {
		const at = kwAt + offsets[index];
		out.push({ when, segment, at, hex: Buffer.from([DEL]).toString('hex') });
		if (word.length > 1) out.push({ when, segment, at: at + 1, hex: Buffer.alloc(word.length - 1, DEL).toString('hex'), drop: true });
	}
	return out;
}

// ---- Literals that share the table's bytes ----
//
// Zena keeps every string literal in one data blob and reads a literal as an (offset, length) slice of it, through
// string_from_shared(offset, length). A literal that is a substring of an earlier one gets no bytes of its own: `>`, `[`,
// `||` and `calc-size()` are slices of the TABLE literal. Patching the TABLE in place would then change those literals
// too (blanking `<number>` in a removed property's grammar turned the grammar parser's `>` into a space, and no value
// parsed). So every literal that overlaps a patched byte gets a copy of its own at the end of the blob.

/** Every `i32.const offset; i32.const length; call string_from_shared` in a body: `{ body, at, end, offset, length }`. */
function sharedLiterals(bytes, m, callee) {
	const out = [];
	const call = [0x10, ...u32(callee)];
	m.bodies.forEach(({ start, end }, body) => {
		let calls = 0;
		const r = new Reader(bytes, start, end);
		const groups = r.u32();
		for (let i = 0; i < groups; i++) {
			r.u32();
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
		}
		walk(r, (kind, index) => {
			if (kind === 'func' && index === callee) calls++;
		});
		for (let p = start; p < end; p++) {
			if (bytes[p] !== 0x41) continue;
			const r = new Reader(bytes, p + 1, end);
			const offset = Number(r.sleb());
			if (bytes[r.p++] !== 0x41) continue;
			const length = Number(r.sleb());
			if (!call.every((b, i) => bytes[r.p + i] === b)) continue;
			out.push({ body, at: p, end: r.p, offset, length });
			calls--;
		}
		if (calls !== 0) throw new Error(`function ${body + m.imports} calls string_from_shared without constants`);
	});
	return out;
}

/** The module with each literal that overlaps a patched byte moved to bytes of its own at the end of the blob. */
function unshareLiterals(bytes, patches) {
	const all = sections(bytes);
	const m = parse(bytes);
	const callee = [...functionNames(bytes, all)].find(([, n]) => n === 'string_from_shared')?.[0];
	if (callee === undefined) throw new Error('the module has no string_from_shared');
	if (m.data.length !== 1) throw new Error('expected one data segment, the literal blob');
	const blob = m.data[0];
	const size = blob.end - blob.payload;
	const touched = new Uint8Array(size);
	for (const { at, hex } of patches) touched.fill(1, at, at + hex.length / 2);
	const literals = sharedLiterals(bytes, m, callee);
	// The literals the patches are for: the ones each patch lies wholly inside, longest first.
	const targets = new Set();
	for (const { at, hex } of patches) {
		const t = literals
			.filter((l) => l.offset <= at && at + hex.length / 2 <= l.offset + l.length)
			.toSorted((a, b) => b.length - a.length)[0];
		if (!t) throw new Error(`no literal holds the patch at ${at}`);
		targets.add(t.offset * 2 ** 20 + t.length);
	}
	const moved = literals.filter(
		(l) =>
			!targets.has(l.offset * 2 ** 20 + l.length) &&
			touched.subarray(l.offset, l.offset + l.length).some((b) => b === 1),
	);
	if (moved.length === 0) return bytes;
	const old = bytes.subarray(blob.payload, blob.end);
	const extra = [];
	const placed = new Map();
	let next = size;
	for (const l of moved) {
		const text = Buffer.from(old.subarray(l.offset, l.offset + l.length)).toString('latin1');
		if (!placed.has(text)) {
			placed.set(text, next);
			extra.push(old.subarray(l.offset, l.offset + l.length));
			next += l.length;
		}
		l.to = placed.get(text);
	}
	// Rewrite the constants, and the blob's length where __start copies it (`i32.const 0; i32.const size; array.new_data`).
	const edits = new Map();
	for (const l of moved) {
		const list = edits.get(l.body) ?? [];
		list.push({ at: l.at, end: l.end, with: [0x41, ...sleb(l.to), 0x41, ...sleb(l.length)] });
		edits.set(l.body, list);
	}
	const lengthAt = [0x41, 0x00, 0x41, ...sleb(size), 0xfb, 0x09];
	let copies = 0;
	m.bodies.forEach(({ start, end }, body) => {
		for (let p = start; p < end; p++) {
			if (!lengthAt.every((b, i) => bytes[p + i] === b)) continue;
			const list = edits.get(body) ?? [];
			list.push({ at: p, end: p + lengthAt.length - 2, with: [0x41, 0x00, 0x41, ...sleb(next)] });
			edits.set(body, list);
			copies++;
		}
	});
	if (copies !== 1) throw new Error(`expected one copy of the literal blob, found ${copies}`);
	const bodies = m.bodies.map(({ start, end }, body) => {
		const list = (edits.get(body) ?? []).toSorted((a, b) => a.at - b.at);
		const parts = [];
		let p = start;
		for (const e of list) {
			parts.push(bytes.subarray(p, e.at), Uint8Array.from(e.with));
			p = e.end;
		}
		parts.push(bytes.subarray(p, end));
		return concat(parts);
	});
	const code = concat([Uint8Array.from(u32(bodies.length)), ...bodies.flatMap((b) => [Uint8Array.from(u32(b.length)), b])]);
	const payload = concat([old, ...extra]);
	const data = concat([Uint8Array.from(u32(1)), Uint8Array.from(u32(blob.flag)), Uint8Array.from(u32(payload.length)), payload]);
	if (blob.flag !== 1) throw new Error('expected a passive literal blob');
	return rebuild(
		bytes,
		all,
		new Map([
			[all.find((s) => s.id === SECTION.code), code],
			[all.find((s) => s.id === SECTION.data), data],
		]),
	);
}

/**
 * Who reads each literal, so a strip step can blank the ones only dead code reads: `{ at, length, users, holders }`,
 * the literal's bytes in the blob, the functions that call get_string_literal for it, and the globals __start (or any
 * function) stores it in. get_string_literal(k) is a search tree over k whose leaves, in order, are literals 0, 1, ...
 */
function literalUses(bytes) {
	const all = sections(bytes);
	const m = parse(bytes);
	const names = [...functionNames(bytes, all)];
	const getter = names.find(([, n]) => n === 'get_string_literal')?.[0];
	const shared = names.find(([, n]) => n === 'string_from_shared')?.[0];
	if (getter === undefined || shared === undefined) throw new Error('the module has no get_string_literal');
	const leaves = sharedLiterals(bytes, m, shared).filter((l) => l.body === getter - m.imports);
	const bodyStart = m.bodies[getter - m.imports].start;
	// site: where the leaf's `i32.const offset; i32.const length` sit in get_string_literal's body.
	const out = leaves.map(({ offset, length, at, end }) => ({
		at: offset,
		length,
		site: [at - bodyStart, end - bodyStart],
		users: new Set(),
		holders: new Set(),
	}));
	const call = [0x10, ...u32(getter)];
	m.bodies.forEach(({ start, end }, body) => {
		let calls = 0;
		const r = new Reader(bytes, start, end);
		const groups = r.u32();
		for (let i = 0; i < groups; i++) {
			r.u32();
			const t = r.u8();
			if (t === 0x63 || t === 0x64) r.sleb();
		}
		walk(r, (kind, index) => {
			if (kind === 'func' && index === getter) calls++;
		});
		for (let p = start; p < end; p++) {
			if (bytes[p] !== 0x41) continue;
			const r = new Reader(bytes, p + 1, end);
			const k = Number(r.sleb());
			if (!call.every((b, i) => bytes[r.p + i] === b)) continue;
			r.p += call.length;
			if (!out[k]) throw new Error(`get_string_literal has no literal ${k}`);
			if (bytes[r.p] === 0x24) out[k].holders.add(new Reader(bytes, r.p + 1).u32());
			else out[k].users.add(body + m.imports);
			calls--;
		}
		// wasm-opt folds `c ? f(1) : f(2)` into f(select(1, 2, c)): this function then reads every literal some i32.const
		// in it could name.
		if (calls === 0) return;
		for (let p = start; p < end; p++) {
			if (bytes[p] !== 0x41) continue;
			const k = Number(new Reader(bytes, p + 1, end).sleb());
			if (out[k]) out[k].users.add(body + m.imports);
		}
	});
	// Where __start copies the whole blob: `i32.const 0; i32.const size; array.new_data`.
	const blob = m.data[0];
	const size = [0x41, 0x00, 0x41, ...sleb(blob.end - blob.payload), 0xfb, 0x09];
	const copies = [];
	m.bodies.forEach(({ start, end }, body) => {
		for (let p = start; p < end; p++) {
			if (size.every((b, i) => bytes[p + i] === b)) copies.push({ func: body + m.imports, site: [p - start, p - start + size.length - 2] });
		}
	});
	if (copies.length !== 1) throw new Error(`expected one copy of the literal blob, found ${copies.length}`);
	return {
		getter,
		blob: copies[0],
		list: out.map((l) => ({ ...l, users: [...l.users], holders: [...l.holders] })),
	};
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
const patches = dataPatches(parse(fs.readFileSync(`${OUT}engine.named.wasm`)));
const bytes = unshareLiterals(fs.readFileSync(`${OUT}engine.named.wasm`), patches);
const all = sections(bytes);
const m = parse(bytes);
const finalNames = functionNames(bytes, all);
const indexOf = new Map([...finalNames].map(([i, n]) => [n, i]));
const manifest = { features: {}, requires: REQUIRES, patches, literals: literalUses(bytes), lost: [], missing };
for (const feature of Object.keys({ ...FEATURES, ...MODULES })) {
	if (ONLY && !ONLY.includes(feature)) continue;
	manifest.features[feature] = { seams: [] };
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
		...(seam.when && { when: seam.when }),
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
const seams = Object.values(manifest.features).flatMap((f) => f.seams).length;
console.info(
	`seams: ${seams} of ${SEAMS.length} kept (${missing.length} absent before wasm-opt, ${manifest.lost.length} lost in it), engine.wasm ${shipped.length} bytes`,
);
