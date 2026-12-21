// The hillclimb's frozen measurement. Builds the seamed engine, then for the features a binary rewrite can cut today:
// strips them from the engine, compiles the same cut from source, and compares the two by size (brotli -11) and by
// behaviour (test/subset.test.ts in strict mode). Prints one METRIC line.
//
//   node scripts/strip/hill.mjs [--no-build] [--no-gate]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { FEATURES, SYSTEMS } from '../cuts.mjs';
import { strip } from './strip.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const OUT = at('build/spike/hill/');
fs.mkdirSync(OUT, { recursive: true });
const args = new Set(process.argv.slice(2));

// The kinds of cut that strip.mjs can make: a stubbed function, a blanked word, a dropped grammar alternative.
const STRIPPABLE = new Set(['stub', 'with', 'words', 'rules', 'properties']);
// What scripts/trim.mjs calls those kinds: a system's properties are flagged in place (its `properties` kind drops the
// shipped cut's PROPERTIES list).
const KINDS = [...STRIPPABLE].map((k) => (k === 'properties' ? 'flags' : k)).join(',');

const run = (cmd, argv, env = {}) =>
	execFileSync(cmd, argv, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
const br = (b) =>
	zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const kb = (n) => (n / 1000).toFixed(1);

if (!args.has('--no-build')) run('node', [at('scripts/strip/seams.mjs')], { SEAM_OUT: 'build/spike/hill/' });
const manifest = JSON.parse(fs.readFileSync(`${OUT}manifest.json`, 'utf8'));
const engine = fs.readFileSync(`${OUT}engine.wasm`);

const lost = new Set(manifest.lost);
const blockers = (name) => {
	const spec = FEATURES[name] ?? SYSTEMS[name];
	const out = Object.keys(spec).filter((k) => !STRIPPABLE.has(k));
	const stubs = [spec.stub ?? {}, ...Object.values(spec.with ?? {})].flatMap(Object.entries).flatMap(([file, fns]) =>
		fns.split(/\s+/).filter(Boolean).map((e) => `seam.${file}.${e.split('=')[0]}`),
	);
	if (stubs.some((s) => lost.has(s))) out.push('lost seam');
	return out;
};
// The shipped cut's features, then the systems it keeps that a strip can still remove.
const names = [...Object.keys(FEATURES), ...Object.keys(SYSTEMS)];
const ready = names.filter((n) => blockers(n).length === 0);

/** The engine compiled from source with `cut` removed, the same way seams.mjs compiles (Zena -O 1). */
function compiled(cut, kinds) {
	const dir = 'build/spike/hill/ref/';
	run('node', [at('scripts/trim.mjs')], { CUT: cut.join('|') || '-none-', KINDS: kinds, TRIM_OUT: dir });
	return compile(`${dir}main.zena`, `${OUT}ref`);
}
function compile(entry, out) {
	const FLAGS =
		'--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int'.split(
			' ',
		);
	const bin = at('node_modules/.bin/wasm-opt');
	run('zena', ['-O', '1', 'build', at(entry), '-o', `${out}.zena.wasm`, '--target', 'core']);
	run(bin, [`${out}.zena.wasm`, ...FLAGS, '--enable-multivalue', '--remove-exports',
		'--pass-arg=remove-exports@$string*,__zena_exception', '-o', `${out}.exports.wasm`]);
	run(bin, [`${out}.exports.wasm`, ...FLAGS, '--enable-multivalue', '--low-memory-unused', '--closed-world',
		'--gufa-optimizing', '--one-caller-inline-max-function-size=600', '--skip-pass=memory-packing',
		'--always-inline-max-function-size=5', '-Oz', '--converge', '--precompute-propagate',
		'--simplify-locals-nostructure', '-Oz', '--converge', '-o', `${out}.wasm`]);
	return fs.readFileSync(`${out}.wasm`);
}

const stripped = strip(engine, manifest, ready).bytes;
fs.writeFileSync(`${OUT}ready.strip.wasm`, stripped);
const ref = compiled(ready, KINDS);
fs.copyFileSync(`${OUT}ref.wasm`, `${OUT}ready.ref.wasm`);

function subset(ships, full, cut = []) {
	const r = spawnSync(
		'mise',
		['exec', 'node@22.23.4', '--', at('node_modules/.bin/vitest'), 'run', 'test/subset.test.ts', '--dir', 'test',
			'--maxWorkers=1'],
		{
			cwd: root.pathname,
			encoding: 'utf8',
			env: {
				...process.env,
				SUBSET_STRICT: '1',
				SUBSET_SHIPS: ships,
				SUBSET_FULL: full,
				SUBSET_CUT: cut.join('|'),
			},
		},
	);
	const tests = /Tests\s+(.*)/.exec(r.stdout)?.[1] ?? 'did not run';
	if (r.status !== 0) fs.writeFileSync(`${ships}.gate.log`, r.stdout + r.stderr);
	return `${r.status === 0 ? 'green' : 'RED'} (${tests.trim()})`;
}

// Gates. ready: the stripped engine answers as the compiled one does. full: the engine with nothing stripped answers
// as the full engine did before the hillclimb. tier2: the shipped cut, compiled from source, answers as it did before.
let gate = 'skipped';
let regress = '';
if (!args.has('--no-gate')) {
	gate = subset(`${OUT}ready.strip.wasm`, `${OUT}ready.ref.wasm`, ready);
	const full = subset(`${OUT}engine.wasm`, at('build/spike/baseline-full.wasm'));
	compiled(Object.keys(FEATURES), 'stub,body,off,edit,words,rules,names,properties,keywords');
	fs.copyFileSync(`${OUT}ref.wasm`, `${OUT}tier2.wasm`);
	const tier2 = subset(`${OUT}tier2.wasm`, at('build/spike/baseline-tier2.wasm'));
	regress = ` full=${full} tier2=${tier2}`;
}

// The shipped cut as a strip of the full engine: every cuts.mjs feature and property group, against the shipped cut
// compiled from source before the hillclimb.
const tier2Cut = Object.keys(manifest.features).filter(
	(f) => f in FEATURES || / properties$|^-webkit- aliases$/.test(f),
);
const tier2Strip = strip(engine, manifest, tier2Cut).bytes;
fs.writeFileSync(`${OUT}tier2.strip.wasm`, tier2Strip);
const tier2Base = fs.readFileSync(at('build/spike/baseline-tier2.wasm'));
let tier2Gate = 'skipped';
if (!args.has('--no-gate')) tier2Gate = subset(`${OUT}tier2.strip.wasm`, at('build/spike/baseline-tier2.wasm'));

for (const n of names) {
	const b = blockers(n);
	console.info(`${b.length ? '  blocked' : '  ready  '}  ${n}${b.length ? `  (${b.join(', ')})` : ''}`);
}
console.info(
	`METRIC ready=${ready.length}/${names.length} engine=${kb(br(engine))} strip=${kb(br(stripped))} compiled=${kb(br(ref))} gap=${kb(br(stripped) - br(ref))} gate=${gate}${regress} tier2strip=${kb(br(tier2Strip))} vs ${kb(br(tier2Base))} gate=${tier2Gate}`,
);
