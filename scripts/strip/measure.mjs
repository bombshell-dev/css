// Spike: for each feature set, the engine stripped from build/spike/engine.wasm against the engine compiled with the
// same cut (scripts/trim.mjs with STUBS_ONLY=1), raw and brotli. Writes build/spike/<set>.{strip,ref}.wasm.
//
//   node scripts/strip/measure.mjs [set ...]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { strip } from './strip.mjs';
import { SETS } from './sets.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const OUT = at('build/spike/');
const manifest = JSON.parse(fs.readFileSync(`${OUT}manifest.json`, 'utf8'));
const engine = fs.readFileSync(`${OUT}engine.wasm`);
const BIN = at('node_modules/.bin/');
const FLAGS =
	'--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int'.split(
		' ',
	);
const CLOSED =
	'--low-memory-unused --closed-world --gufa-optimizing --one-caller-inline-max-function-size=600'.split(' ');

const br = (b) =>
	zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const kb = (n) => `${(n / 1000).toFixed(1)} KB`;

/** The engine compiled with `cut` removed in source, as build.sh compiles css.wasm. */
function reference(name, cut) {
	const dir = `build/spike/ref-${name}/`;
	execFileSync('node', [at('scripts/trim.mjs')], {
		env: { ...process.env, STUBS_ONLY: '1', CUT: cut.join('|') || '-none-', TRIM_OUT: dir },
		stdio: 'ignore',
	});
	const z = `${OUT}${name}.ref.zena.wasm`;
	execFileSync('zena', ['-O', 's', 'build', at(`${dir}main.zena`), '-o', z, '--target', 'core']);
	execFileSync(`${BIN}wasm-opt`, [
		z, ...FLAGS, '--remove-exports', '--pass-arg=remove-exports@$string*,__zena_exception',
		'-o', `${OUT}${name}.ref.exports.wasm`,
	]);
	execFileSync(`${BIN}wasm-opt`, [
		`${OUT}${name}.ref.exports.wasm`, ...FLAGS, ...CLOSED, '--skip-pass=memory-packing',
		'--always-inline-max-function-size=5', '-Oz', '--converge', '--precompute-propagate',
		'--simplify-locals-nostructure', '-Oz', '--converge', '-o', `${OUT}${name}.ref.wasm`,
	]);
	return fs.readFileSync(`${OUT}${name}.ref.wasm`);
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SETS);
const full = fs.readFileSync(at('build/full.wasm'));
console.info(`full.wasm (no seams)      ${kb(full.length)} raw, ${kb(br(full))} brotli`);
console.info(`engine.wasm (with seams)  ${kb(engine.length)} raw, ${kb(br(engine))} brotli`);
for (const name of names) {
	const cut = SETS[name].filter((f) => f in manifest.features);
	const s = strip(engine, manifest, cut);
	fs.writeFileSync(`${OUT}${name}.strip.wasm`, s.bytes);
	const ref = reference(name, cut);
	const sb = br(s.bytes);
	const rb = br(ref);
	console.info(
		`${name.padEnd(12)} cut ${String(cut.length).padStart(2)}  strip ${kb(s.bytes.length)} raw ${kb(sb)} br (${s.dead} fns dead)  compiled ${kb(ref.length)} raw ${kb(rb)} br  gap ${kb(sb - rb)}`,
	);
}
