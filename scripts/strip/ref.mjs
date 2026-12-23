// The reference a strip is checked against: engine/ with groups cut in source, as if they had never been written.
// Writes a copy of engine/ to REF_OUT (default build/spike/ref/src/) with every group CUT names (separated by `|`)
// and every group that needs one of them removed:
//   stub        the function's body becomes `return <value>;`, or the type's nothing
//   words       the word becomes `-`, which no name matches; the tables after it move
//   properties  the property's line is flagged `x`: no name finds it
// Every step fails when its target isn't there, so a renamed function or property can't quietly bring a group back.
//
//   CUT='math functions|@media' node scripts/strip/ref.mjs
import fs from 'node:fs';
import { GROUPS, closeCut } from './groups.mjs';

const root = new URL('../../', import.meta.url);
const OUT = new URL(process.env.REF_OUT ?? 'build/spike/ref/src/', root);

const files = new Map();
for (const name of fs.readdirSync(new URL('engine/', root))) {
	if (name.endsWith('.zena')) files.set(name.slice(0, -5), fs.readFileSync(new URL(`engine/${name}`, root), 'utf8'));
}
const read = (file) => {
	if (!files.has(file)) throw new Error(`no engine/${file}.zena`);
	return files.get(file);
};
const list = (text) => text.split(/\s+/).filter(Boolean);

const NOTHING = { i32: 'return -1;', boolean: 'return false;', f64: 'return 0.0;', void: '' };

function stub(file, spec) {
	const [fn, value] = spec.split('=');
	const source = read(file);
	const m = new RegExp(`^(?:export )?function ${fn}\\([^)]*\\)(?:: ([^{]+?))? \\{`, 'm').exec(source);
	if (!m) throw new Error(`engine/${file}.zena has no function ${fn}`);
	const type = m[1] ?? 'void';
	if (value === undefined && !(type in NOTHING)) throw new Error(`${fn} returns ${type}; give it a value`);
	const open = m.index + m[0].length;
	const close = source.indexOf('\n}', open) + 1;
	const body = value === undefined ? NOTHING[type] : `return ${value};`;
	files.set(file, `${source.slice(0, open)}\n  ${body}\n${source.slice(close)}`);
}

// engine/values-data.zena's TABLE: one character per byte, sections at the addresses its constants name.
const data = read('values-data');
const from = data.indexOf("let TABLE = '") + 13;
const to = data.indexOf("';", from);
const bytes = Array.from(data.slice(from, to), (c) => String.fromCharCode(c.charCodeAt(0) & 0xff)).join('');
const order = [...data.matchAll(/^export let (?!PID_)(\w+): i32 = (\d+);/gm)]
	.map((m) => [m[1], Number(m[2])])
	.toSorted((a, b) => a[1] - b[1]);
const base = order[0][1];
const sections = new Map(order.map(([name, at], i) => [name, bytes.slice(at - base, (order[i + 1]?.[1] ?? Infinity) - base)]));

function blankWords(name, words) {
	const entries = sections.get(name).slice(0, -1).split(' ');
	for (const word of words) {
		const i = entries.indexOf(word);
		if (i < 0) throw new Error(`${name} has no ${word}`);
		entries[i] = '-';
	}
	sections.set(name, `${entries.join(' ')}\0`);
}

function flagRemoved(name) {
	const lines = sections.get('PROPS').split('\n');
	const at = lines.findIndex((line) => line.startsWith(`${name};`));
	if (at < 0) throw new Error(`the property table has no ${name}`);
	const fields = lines[at].split(';');
	fields[1] = `x${fields[1].slice(1)}`;
	lines[at] = fields.join(';');
	sections.set('PROPS', lines.join('\n'));
}

const cut = new Set(closeCut((process.env.CUT ?? '').split('|').filter(Boolean)));
for (const name of cut) {
	const group = GROUPS[name];
	if (!group) throw new Error(`no group ${JSON.stringify(name)}`);
	for (const [file, fns] of Object.entries(group.stub ?? {})) for (const fn of list(fns)) stub(file, fn);
	for (const [section, words] of Object.entries(group.words ?? {})) blankWords(section, list(words));
	for (const property of group.properties ?? []) flagRemoved(property);
}

let at = base;
const addresses = new Map();
for (const [name, text] of sections) {
	addresses.set(name, at);
	at += text.length;
}
let text = '';
for (const c of [...sections.values()].join('')) {
	const b = c.charCodeAt(0);
	text += String.fromCharCode(b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c ? b : 0x100 + b);
}
const head = data
	.slice(0, from)
	.replaceAll(/^export let (?!PID_)(\w+): i32 = \d+;/gm, (_, name) => `export let ${name}: i32 = ${addresses.get(name)};`);
files.set('values-data', head + text + data.slice(to));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const [name, source] of files) fs.writeFileSync(new URL(`${name}.zena`, OUT), source);
console.info(`ref: cut ${cut.size} groups into ${OUT.pathname}`);
