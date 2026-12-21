// Writes build/trimmed/: engine/ without what scripts/cuts.mjs lists, which scripts/build.sh compiles to css.wasm.
// wasm-opt then drops the code only the removed parts reached. Every step fails the build when its target isn't there,
// so a renamed function or property can't quietly bring a feature back. Usage: node scripts/trim.mjs
import fs from 'node:fs';
import { FEATURES, PROPERTIES, SYSTEMS, closeCut } from './cuts.mjs';

const root = new URL('../', import.meta.url);
const OUT = new URL(process.env.TRIM_OUT ?? 'build/trimmed/', root);

class TrimError extends Error {}

const files = new Map();
for (const name of fs.readdirSync(new URL('engine/', root))) {
	if (name.endsWith('.zena') && name !== 'probe.zena') {
		files.set(
			name.slice(0, -5),
			fs.readFileSync(new URL(`engine/${name}`, root), 'utf8').replaceAll('\r\n', '\n'),
		);
	}
}
const read = (file) => {
	if (!files.has(file)) throw new TrimError(`no engine/${file}.zena`);
	return files.get(file);
};

/** Function `file.fn`: its source offsets `{ open, close }` (just past the `{`, and its closing `}`), and type. */
function locate({ file, fn }) {
	const source = read(file);
	const m = new RegExp(`^(?:export )?function ${fn}\\([^)]*\\)(?:: ([^{]+?))? \\{`, 'm').exec(
		source,
	);
	if (!m) throw new TrimError(`engine/${file}.zena has no function ${fn}`);
	const open = m.index + m[0].length;
	return { open, close: source.indexOf('\n}', open) + 1, type: m[1] ?? 'void' };
}

function setBody(at, body) {
	const { file } = at;
	const { open, close } = locate(at);
	const source = read(file);
	files.set(file, `${source.slice(0, open)}\n  ${body}\n${source.slice(close)}`);
}

const NOTHING = { i32: 'return -1;', boolean: 'return false;', f64: 'return 0.0;', void: '' };

function stub(file, spec) {
	const [fn, value] = spec.split('=');
	const at = { file, fn };
	const { type } = locate(at);
	if (value === undefined && !(type in NOTHING))
		throw new TrimError(`${fn} returns ${type}; give it a body`);
	setBody(at, value === undefined ? NOTHING[type] : `return ${value};`);
}

function off(at, conditions) {
	const { file, fn } = at;
	const { open, close } = locate(at);
	const source = read(file);
	let body = source.slice(open, close);
	for (const c of conditions) {
		if (!body.includes(c)) throw new TrimError(`${fn} in engine/${file}.zena has no \`${c}\``);
		body = body.replaceAll(c, 'false');
	}
	files.set(file, source.slice(0, open) + body + source.slice(close));
}

function edit(file, [from, to]) {
	const parts = read(file).split(from);
	if (parts.length !== 2)
		throw new TrimError(`engine/${file}.zena has ${parts.length - 1} of \`${from}\``);
	files.set(file, parts.join(to));
}

const list = (text) => text.split(/\s+/).filter(Boolean);

/**
 * The stored table of engine/values-data.zena (scripts/gen/table.mjs): one character per byte. It is the property
 * lines, each ended by a newline, then word lists. A 0 byte ends each section, and its constant names its address.
 */
function readTable() {
	const source = read('values-data');
	const from = source.indexOf("let TABLE = '") + 13;
	const to = source.indexOf("';", from);
	const bytes = Array.from(source.slice(from, to), (c) =>
		String.fromCharCode(c.charCodeAt(0) & 0xff),
	).join('');
	const addresses = new Map();
	for (const [, name, value] of source.matchAll(/^export let (?!PID_)(\w+): i32 = (\d+);/gm)) {
		addresses.set(name, Number(value));
	}
	const order = [...addresses].toSorted((a, b) => a[1] - b[1]);
	const base = order[0][1];
	const sections = new Map(
		order.map(([name, at], i) => [
			name,
			bytes.slice(at - base, (order[i + 1]?.[1] ?? Infinity) - base),
		]),
	);
	return { source, from, to, base, sections };
}

/** Blanks words of a word list, keeping their positions. No name or function token is a lone `-`. */
function blankWords(sections, { name, words }) {
	const entries = sections.get(name).slice(0, -1).split(' ');
	for (const word of words) {
		const i = entries.indexOf(word);
		if (i < 0) throw new TrimError(`${name} has no ${word}`);
		entries[i] = '-';
	}
	sections.set(name, `${entries.join(' ')}\0`);
}

/** Takes a rule out of every grammar that lists it as an alternative. */
function dropRule(sections, rule) {
	const named = `<${rule}>`;
	const lines = sections.get('PROPS').split('\n');
	const at = lines.findIndex((line) => line.startsWith(`${named};`));
	if (at < 0) throw new TrimError(`the property table has no rule ${named}`);
	lines.splice(at, 1);
	const text = lines.join('\n').replaceAll(`|${named}`, '');
	if (text.includes(named))
		throw new TrimError(`a grammar needs ${named} as more than an alternative`);
	sections.set('PROPS', text);
}

/** Flags property `name`'s line `x`, removed. */
function flagRemoved(sections, name) {
	const lines = sections.get('PROPS').split('\n');
	const at = lines.findIndex((line) => line.startsWith(`${name};`));
	if (at < 0) throw new TrimError(`the property table has no ${name}`);
	const fields = lines[at].split(';');
	fields[1] = `x${fields[1].slice(1)}`;
	lines[at] = fields.join(';');
	sections.set('PROPS', lines.join('\n'));
}

/** Drops PROPERTIES from the table, with the grammar rules only they used; returns the ids kept and dropped names. */
function dropProperties(sections, cut) {
	const lines = sections.get('PROPS').slice(0, -2).split('\n');
	const nameOf = (line) => line.slice(0, line.indexOf(';'));
	const patterns = cut.map((p) => ({
		p,
		re: new RegExp(`^${p.replaceAll('*', '.*')}$`),
		n: 0,
	}));
	const names = lines.map(nameOf).filter((n) => !n.startsWith('<'));
	const dropped = new Set();
	for (const name of names) {
		for (const pattern of patterns) {
			if (!pattern.re.test(name)) continue;
			pattern.n++;
			dropped.add(name);
		}
	}
	if (cut.length === 0) {
		const ids = new Map(lines.map((line, id) => [nameOf(line), id]));
		return { names, ids, dropped };
	}
	const idle = patterns.filter((p) => p.n === 0).map((p) => p.p);
	if (idle.length > 0) throw new TrimError(`no property matches ${idle.join(', ')}`);

	let kept = lines.filter((line) => !dropped.has(nameOf(line)));
	// A kept property's grammar may name a dropped one's (<'animation-delay-start'>): that grammar stays, as a rule.
	const byName = new Map(lines.map((line) => [nameOf(line), line]));
	for (let i = 0; i < kept.length; i++) {
		kept[i] = kept[i].replaceAll(/<'([\w-]+)'( \[[^\]]*\])?>/g, (whole, name) => {
			if (!dropped.has(name)) return whole;
			const rule = `<${name}>`;
			if (!kept.some((line) => nameOf(line) === rule)) {
				kept.push(`${rule};;;;${byName.get(name).split(';').slice(4).join(';')}`);
			}
			return rule;
		});
	}
	for (;;) {
		const text = kept.join('\n');
		const used = kept.filter((line) => {
			const name = nameOf(line);
			return !name.startsWith('<') || text.split(name.replace(/(\(\))?>$/, '')).length > 2;
		});
		if (used.length === kept.length) break;
		kept = used;
	}
	// A shorthand with no longhand left would accept a value and set nothing.
	for (const line of kept) {
		const longhands = line.split(';')[3].split(' ').slice(1);
		if (longhands.length > 0 && longhands.every((name) => dropped.has(name))) {
			throw new TrimError(`${nameOf(line)} is kept, but every longhand it sets is dropped`);
		}
	}
	sections.set('PROPS', `${kept.join('\n')}\n\0`);

	const words = list(sections.get('ALIASES').slice(0, -1));
	let aliases = '';
	for (let i = 0; i < words.length; i += 2) {
		if (!dropped.has(words[i]) && !dropped.has(words[i + 1]) && !words[i].startsWith('-webkit-')) {
			aliases += `${words[i]} ${words[i + 1]} `;
		}
	}
	sections.set('ALIASES', `${aliases}\0`);

	const ids = new Map(kept.map((line, id) => [nameOf(line), id]));
	return { names, ids, dropped };
}

function writeTable({ source, from, to, base, sections }, { names, ids }) {
	let at = base;
	const addresses = new Map();
	for (const [name, bytes] of sections) {
		addresses.set(name, at);
		at += bytes.length;
	}
	let text = '';
	for (const c of [...sections.values()].join('')) {
		const b = c.charCodeAt(0);
		text += String.fromCharCode(b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c ? b : 0x100 + b);
	}
	const head = source.slice(0, from).replaceAll(
		/^export let (\w+): i32 = (\d+);/gm,
		// A dropped property's id is -1, which no property has and indexing with which traps.
		(_, name, value) =>
			`export let ${name}: i32 = ${name.startsWith('PID_') ? (ids.get(names[value]) ?? -1) : addresses.get(name)};`,
	);
	const tail = source.slice(to);
	files.set('values-data', head + text + tail);
}

/** The animation types, one character per property id. */
function trimAnimTypes({ names, ids }) {
	const source = read('anim-types-data');
	const table = /^let TABLE: String = '([^']*)';$/m.exec(source)?.[1].replaceAll('\\\\', '\\');
	if (table?.length !== names.length)
		throw new TrimError('anim-types-data.zena does not match the property table');
	const kept = [...table].filter((_, id) => ids.has(names[id])).join('');
	files.set(
		'anim-types-data',
		source
			.replace(
				/^let TABLE: String = '[^']*';$/m,
				() => `let TABLE: String = '${kept.replaceAll('\\', '\\\\')}';`,
			)
			.replace(`p >= ${names.length}`, `p >= ${kept.length}`),
	);
}

/** Removes the statements that set up a dropped property, and checks none is left that passes its id to a call. */
function dropSetup({ names, ids }) {
	const constants = new Map();
	for (const [, id, value] of files
		.get('values-data')
		.matchAll(/^export let (PID_\w+): i32 = (-?\d+);/gm)) {
		if (value === '-1') constants.set(id, true);
	}
	if (constants.size !== names.length - names.filter((n) => ids.has(n)).length) {
		throw new TrimError('the PID constants do not match the property table');
	}
	for (const file of ['cascade-compute', 'cascade-expand']) {
		files.set(
			file,
			read(file).replaceAll(/^  (?:setCls|pair|mirror)\((PID_\w+)\b.*\);\n/gm, (line, id) =>
				constants.has(id) ? '' : line,
			),
		);
	}
}

/** Keeps the keywords some reachable function names, in order: engine/conditions.zena compares a range of ids. */
function trimKeywords() {
	const FN = /^(export )?function (\w+)\([\s\S]*?^\}/gm;
	const words = (text) => new Set(text.match(/\b[A-Za-z_]\w*\b/g));
	const functions = new Map();
	const roots = [];
	let top = '';
	for (const [file, source] of files) {
		if (file === 'keywords') continue;
		const code = source.replaceAll(/\/\/.*/g, '').replaceAll(/^import [\s\S]*?;$/gm, '');
		for (const [text, exported, name] of code.matchAll(FN)) {
			const uses = functions.get(name) ?? new Set();
			for (const w of words(text)) uses.add(w);
			functions.set(name, uses);
			if (file === 'main' && exported) roots.push(name);
		}
		top += code.replaceAll(FN, '');
	}
	const used = words(top);
	const seen = new Set();
	for (const queue = [...roots, ...used]; queue.length > 0;) {
		const name = queue.pop();
		if (seen.has(name) || !functions.has(name)) continue;
		seen.add(name);
		for (const w of functions.get(name)) {
			used.add(w);
			queue.push(w);
		}
	}
	const source = read('keywords');
	const ids = Array.from(source.matchAll(/^export let (KW_\w+): i32 = \d+;/gm), (m) => m[1]);
	const spelled = /KEYWORDS = '(.*) ';/.exec(source)[1].split(' ');
	if (ids.length !== spelled.length)
		throw new TrimError('keywords.zena: ids and words differ in number');
	const keep = ids.map((id) => used.has(id));
	let next = 0;
	const value = new Map(ids.map((id, i) => [id, keep[i] ? next++ : -1]));
	files.set(
		'keywords',
		source
			.replaceAll(
				/^export let (KW_\w+): i32 = \d+;/gm,
				(_, id) => `export let ${id}: i32 = ${value.get(id)};`,
			)
			.replace(/KEYWORD_COUNT: i32 = \d+/, `KEYWORD_COUNT: i32 = ${next}`)
			.replace(
				/KEYWORDS = '.*';/,
				() => `KEYWORDS = '${spelled.filter((_, i) => keep[i]).join(' ')} ';`,
			),
	);
	return { kept: next, all: ids.length };
}

// SKIP names features to leave in, separated by `|`: for measuring what one costs.
const skip = new Set((process.env.SKIP ?? '').split('|'));
// Spike: KINDS names the kinds of cut to make (comma-separated; default all), so a reference build can make only the
// cuts a binary rewrite makes too; CUT names the only features to cut, separated by `|`.
const kinds = new Set(
	(process.env.KINDS ?? 'stub,body,off,edit,words,rules,names,properties,keywords').split(','),
);
// A system (cuts.mjs SYSTEMS) is cut only when CUT names it, and cutting a feature cuts every one that needs it.
const only = process.env.CUT ? new Set(closeCut(process.env.CUT.split('|'))) : null;
const table = readTable();
for (const [name, feature] of Object.entries({ ...FEATURES, ...SYSTEMS })) {
	if (skip.has(name) || (only && !only.has(name)) || (!only && name in SYSTEMS)) continue;
	if (kinds.has('stub'))
		for (const [file, fns] of Object.entries(feature.stub ?? {}))
			for (const fn of list(fns)) stub(file, fn);
	// Stubs that apply once another feature is cut as well.
	if (kinds.has('stub'))
		for (const [other, stubs] of Object.entries(feature.with ?? {}))
			if (only?.has(other) || (!only && other in FEATURES && !skip.has(other)))
				for (const [file, fns] of Object.entries(stubs)) for (const fn of list(fns)) stub(file, fn);
	if (kinds.has('body'))
		for (const [file, fns] of Object.entries(feature.body ?? {})) {
		for (const [fn, body] of Object.entries(fns)) setBody({ file, fn }, body);
	}
	if (kinds.has('off'))
		for (const [file, fns] of Object.entries(feature.off ?? {})) {
			for (const [fn, conditions] of Object.entries(fns)) off({ file, fn }, conditions);
		}
	if (kinds.has('edit'))
		for (const [file, edits] of Object.entries(feature.edit ?? {}))
			for (const e of edits) edit(file, e);
	if (kinds.has('words'))
		for (const [section, words] of Object.entries(feature.words ?? {}))
			blankWords(table.sections, { name: section, words: list(words) });
	if (kinds.has('rules')) for (const rule of list(feature.rules ?? '')) dropRule(table.sections, rule);
	// A system's properties keep their lines, flagged `x`: no name finds them (what a strip step does).
	if (kinds.has('flags') || kinds.has('properties'))
		for (const name of feature.properties ?? []) flagRemoved(table.sections, name);
	// nameId takes the first entry that matches, so a name spelled as entry 0 is one it doesn't know.
	for (const name of kinds.has('names') ? list(feature.names ?? '') : []) {
		const source = read('selectors');
		const at = source.indexOf('let NAMES = [');
		const end = source.indexOf('];', at);
		const names = source.slice(at, end).replace(new RegExp(`\\bKW_${name}\\b`), 'KW_NOT');
		if (names === source.slice(at, end))
			throw new TrimError(`selectors.zena's NAMES has no KW_${name}`);
		files.set('selectors', source.slice(0, at) + names + source.slice(end));
	}
}
const properties = dropProperties(table.sections, kinds.has('properties') ? list(PROPERTIES) : []);
writeTable(table, properties);
trimAnimTypes(properties);
dropSetup(properties);
let keywords = { kept: 0, all: 0 };
if (kinds.has('keywords')) keywords = trimKeywords();

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const [name, source] of files) fs.writeFileSync(new URL(`${name}.zena`, OUT), source);
console.info(
	`trimmed: ${properties.names.length - properties.dropped.size} of ${properties.names.length} properties, ${keywords.kept} of ${keywords.all} keywords`,
);
