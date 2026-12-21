// What each feature group costs in the seamed engine, measured by stripping (brotli -11, KB of 1000 bytes).
//
//   saves     full engine minus the engine with only this group stripped
//   marginal  the baseline (every group stripped) plus this one group, minus the baseline. A group that needs another
//             (cuts.mjs REQUIRES) is measured with what it needs added back to both.
//
// Reads build/spike/hill/ (run scripts/strip/hill.mjs first). Prints a Markdown table.
//   node scripts/strip/costs.mjs [--reopt]   --reopt also runs wasm-opt -Oz over full and baseline, the floor a
//                                             consumer could reach by re-optimizing after the strip
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { strip } from './strip.mjs';

const root = new URL('../../', import.meta.url);
const at = (p) => new URL(p, root).pathname;
const OUT = at('build/spike/hill/');
const manifest = JSON.parse(fs.readFileSync(`${OUT}manifest.json`, 'utf8'));
const engine = fs.readFileSync(`${OUT}engine.wasm`);

const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const kb = (n) => (n / 1000).toFixed(1);
const size = (cut) => br(strip(engine, manifest, cut).bytes);

const groups = Object.keys(manifest.features);
const full = br(engine);
const baseline = size(groups);

// What g needs, transitively.
const needs = (g, out = new Set()) => {
	for (const n of manifest.requires?.[g] ?? []) if (!out.has(n)) needs(n, out.add(n));
	return out;
};
const rows = groups
	.map((g) => {
		const kept = needs(g);
		const base = kept.size ? size(groups.filter((x) => !kept.has(x))) : baseline;
		return { g, saves: full - size([g]), marginal: size(groups.filter((x) => x !== g && !kept.has(x))) - base };
	})
	.sort((a, b) => b.marginal - a.marginal);

console.log(`| group | saves | marginal |\n|---|---:|---:|`);
for (const r of rows) console.log(`| ${r.g} | ${kb(r.saves)} | ${kb(r.marginal)} |`);
const sum = rows.reduce((s, r) => s + r.marginal, 0);
console.log(`\nfull ${kb(full)} KB, baseline ${kb(baseline)} KB, full - baseline ${kb(full - baseline)} KB, sum of marginals ${kb(sum)} KB`);

if (process.argv.includes('--reopt')) {
	const FLAGS =
		'--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int'.split(' ');
	const reopt = (bytes, name) => {
		const f = `${OUT}${name}.wasm`;
		fs.writeFileSync(f, bytes);
		execFileSync(at('node_modules/.bin/wasm-opt'), [f, ...FLAGS, '--closed-world', '--gufa-optimizing', '-Oz', '-o', `${f}.opt`]);
		return br(fs.readFileSync(`${f}.opt`));
	};
	console.log(`reoptimized: full ${kb(reopt(engine, 'costs-full'))} KB, baseline ${kb(reopt(strip(engine, manifest, groups).bytes, 'costs-base'))} KB`);
}
