// How the spike compiles an engine: scripts/build.sh's wasm-opt recipe, read from build.sh so the two can't drift, with
// Zena at -O 1. Zena -O s inlines small and single-caller functions itself, seams included; at -O 1 it inlines nothing
// and leaves inlining to wasm-opt, where --no-inline=seam.* protects the seams. -O 1 emits multivalue results that -Oz
// then removes, so the result is checked against the shipped feature set.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const BIN = at('node_modules/.bin/');
const script = fs.readFileSync(at('scripts/build.sh'), 'utf8');
const shellList = (name) => {
	const m = new RegExp(`^${name}="([^"]*)"$`, 'm').exec(script);
	if (!m) throw new Error(`scripts/build.sh sets no ${name}`);
	return m[1].split(' ');
};
export const FEATURES = shellList('FEATURES');
const CLOSED = shellList('CLOSED');
// build.sh's second wasm-opt run, after its feature and closed-world flags.
const OPTIMIZE = /\$CLOSED (.*) -o "\$OUT\/\$name\.wasm"/.exec(script)?.[1].split(' ');
if (!OPTIMIZE) throw new Error("scripts/build.sh's optimize step changed shape");

export const run = (cmd, args, env = {}) =>
	execFileSync(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
const zena = process.env.ZENA ?? 'zena';

/** Zena -O 1 and build.sh's export removal: `${out}.exports.wasm`. names keeps the name section. */
export function front(entry, out, { names = false } = {}) {
	const g = names ? ['-g'] : [];
	run(zena, [...g, '-O', '1', 'build', entry, '-o', `${out}.zena.wasm`, '--target', 'core']);
	run(`${BIN}wasm-opt`, [...g, `${out}.zena.wasm`, ...FEATURES, '--enable-multivalue', '--remove-exports',
		'--pass-arg=remove-exports@$string*,__zena_exception', '-o', `${out}.exports.wasm`]);
	return `${out}.exports.wasm`;
}

/** build.sh's optimize step on input, to output. seams keeps every `seam.*` function whole. */
export function optimize(input, output, { names = false, seams = false } = {}) {
	const extra = seams
		? // Duplicate-function elimination would merge a seam with any function of the same body, so a stub would cut both.
			['--no-inline=seam.*', '--skip-pass=duplicate-function-elimination']
		: [];
	run(`${BIN}wasm-opt`, [...(names ? ['-g'] : []), input, ...FEATURES, '--enable-multivalue', ...CLOSED, ...extra,
		...OPTIMIZE, '-o', output]);
	// Fails unless the result validates with the shipped feature set (no multivalue).
	run(`${BIN}wasm-opt`, [output, ...FEATURES, '-o', '/dev/null']);
	return fs.readFileSync(output);
}

/** The engine at entry (a main.zena), compiled the way the seamed engine is, without seams: `${out}.wasm`. */
export function compile(entry, out) {
	return optimize(front(entry, out), `${out}.wasm`);
}
