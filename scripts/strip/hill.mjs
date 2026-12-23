// The frozen measurement. Builds the seamed engine, strips every group whose seams all survived, compiles the same
// cut from source (scripts/strip/ref.mjs), and compares the two by size (brotli -11) and by behaviour
// (test/subset.test.ts in strict mode). Prints one METRIC line.
//
//   node scripts/strip/hill.mjs [--no-build] [--no-gate] [--each 'a|b']
//
// --each also gates each named group alone (with the groups that need it): its strip against its compiled cut.
//
// Gates: ready, the stripped engine answers as the compiled one does; full, the seamed engine with nothing stripped
// answers as the engine scripts/build.sh ships (build/css.wasm, or BASELINE).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { compile, run } from './build.mjs';
import { GROUPS, closeCut } from './groups.mjs';
import { strip } from './strip.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const OUT = at('build/spike/hill/');
fs.mkdirSync(OUT, { recursive: true });
const args = new Set(process.argv.slice(2));
const BASELINE = process.env.BASELINE ?? at('build/css.wasm');

const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const kb = (n) => (n / 1000).toFixed(1);

if (!args.has('--no-build')) run('node', [at('scripts/strip/seams.mjs')], { SEAM_OUT: 'build/spike/hill/' });
const manifest = JSON.parse(fs.readFileSync(`${OUT}manifest.json`, 'utf8'));
const engine = fs.readFileSync(`${OUT}engine.wasm`);

const lost = new Set([...manifest.lost, ...manifest.missing.map((s) => `seam.${s}`)]);
const blockers = (name) => {
	const stubs = Object.entries(GROUPS[name].stub ?? {}).flatMap(([file, fns]) =>
		fns.split(/\s+/).filter(Boolean).map((e) => `seam.${file}.${e.split('=')[0]}`),
	);
	return stubs.filter((s) => lost.has(s));
};
const names = Object.keys(GROUPS);
const ready = names.filter((n) => blockers(n).length === 0);

/** The engine compiled from source with `cut` removed, as the seamed engine is compiled. */
function compiled(cut, name) {
	const dir = `build/spike/hill/${name}/`;
	run('node', [at('scripts/strip/ref.mjs')], { CUT: cut.join('|'), REF_OUT: dir });
	return compile(at(`${dir}main.zena`), `${OUT}${name}`);
}

const stripped = strip(engine, manifest, ready).bytes;
fs.writeFileSync(`${OUT}ready.strip.wasm`, stripped);
const ref = compiled(ready, 'ready.ref');

function subset(ships, full, cut = []) {
	const r = spawnSync(
		'mise',
		['exec', 'node@22.23.4', '--', at('node_modules/.bin/vitest'), 'run', 'test/subset.test.ts',
			'--maxWorkers=1'],
		{
			cwd: root.pathname,
			encoding: 'utf8',
			env: { ...process.env, SUBSET_STRICT: '1', SUBSET_SHIPS: ships, SUBSET_FULL: full, SUBSET_CUT: cut.join('|') },
		},
	);
	const tests = /Tests\s+(.*)/.exec(r.stdout)?.[1] ?? 'did not run';
	fs.writeFileSync(`${ships}.gate.log`, r.stdout + r.stderr);
	return `${r.status === 0 ? 'green' : 'RED'} (${tests.trim()})`;
}

let gates = 'skipped';
if (!args.has('--no-gate')) {
	const readyGate = subset(`${OUT}ready.strip.wasm`, `${OUT}ready.ref.wasm`, ready);
	const fullGate = subset(`${OUT}engine.wasm`, BASELINE);
	gates = `ready=${readyGate} full=${fullGate}`;
}

const argv = process.argv.slice(2);
const each = argv.includes('--each') ? argv[argv.indexOf('--each') + 1].split('|') : [];
for (const g of each) {
	const cut = closeCut([g]);
	const slug = g.replaceAll(/\W+/g, '-');
	fs.writeFileSync(`${OUT}${slug}.strip.wasm`, strip(engine, manifest, cut).bytes);
	compiled(cut, `${slug}.ref`);
	console.info(`EACH ${g}: ${subset(`${OUT}${slug}.strip.wasm`, `${OUT}${slug}.ref.wasm`, cut)}`);
}

for (const n of names) {
	const b = blockers(n);
	console.info(`${b.length ? '  blocked' : '  ready  '}  ${n}${b.length ? `  (lost ${b.join(', ')})` : ''}`);
}
console.info(
	`METRIC ready=${ready.length}/${names.length} engine=${kb(br(engine))} strip=${kb(br(stripped))} compiled=${kb(br(ref))} gap=${kb(br(stripped) - br(ref))} shipped=${kb(br(fs.readFileSync(BASELINE)))} ${gates}`,
);
