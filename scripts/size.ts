// The engine's payload: css.wasm raw, gzip -9 and brotli -11, split by section, optionally against another engine.
// Brotli of the whole module is what ships (src/wasm.ts embeds it); a section's brotli is that section compressed
// alone, so those don't sum to the total. The build is deterministic, so one measurement is exact.
//
//   node scripts/size.ts                         build/css.wasm (run ./scripts/build.sh first), else src/wasm.ts
//   node scripts/size.ts --base main             and the change from the engine committed at main
//   node scripts/size.ts --base-wasm old.wasm    and the change from a wasm file
//   node scripts/size.ts --top 30                and the largest functions of build/named/css.wasm, through twiggy
//                                                (NAMES=1 ./scripts/build.sh writes that build)
//   node scripts/size.ts --json                  one JSON object instead of the table
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { wasmAt } from './engine-at.ts';

const { values: args } = parseArgs({
	options: {
		base: { type: 'string' },
		'base-wasm': { type: 'string' },
		top: { type: 'string' },
		json: { type: 'boolean', default: false },
	},
});

const SECTIONS: Record<number, string> = {
	0: 'custom',
	1: 'type',
	2: 'import',
	3: 'function',
	5: 'memory',
	6: 'global',
	7: 'export',
	8: 'start',
	9: 'element',
	10: 'code',
	11: 'data',
	12: 'datacount',
	13: 'tag',
};

const brotli = (b: Uint8Array) =>
	brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;

interface Size {
	raw: number;
	gzip: number;
	brotli: number;
	sections: Record<string, { raw: number; brotli: number }>;
}

function measure(wasm: Uint8Array): Size {
	const sections: Size['sections'] = {};
	let p = 8;
	const leb = () => {
		let r = 0;
		let shift = 0;
		let byte: number;
		do {
			byte = wasm[p++]!;
			r |= (byte & 127) << shift;
			shift += 7;
		} while (byte & 128);
		return r >>> 0;
	};
	while (p < wasm.length) {
		const id = wasm[p++]!;
		const n = leb();
		const name = SECTIONS[id] ?? `section ${id}`;
		const body = wasm.subarray(p, p + n);
		const s = (sections[name] ??= { raw: 0, brotli: 0 });
		s.raw += n;
		s.brotli += brotli(body);
		p += n;
	}
	return {
		raw: wasm.length,
		gzip: gzipSync(wasm, { level: 9 }).length,
		brotli: brotli(wasm),
		sections,
	};
}

const head = existsSync('build/css.wasm') ? readFileSync('build/css.wasm') : await wasmAt();
const size = measure(head);
const baseWasm = args['base-wasm']
	? readFileSync(args['base-wasm'])
	: args.base
		? await wasmAt({ ref: args.base })
		: undefined;
const base = baseWasm ? measure(baseWasm) : undefined;

let top: { name: string; bytes: number }[] | undefined;
if (args.top) {
	const named = 'build/named/css.wasm';
	if (!existsSync(named)) {
		console.error(`--top reads ${named}: run NAMES=1 ./scripts/build.sh first`);
		process.exit(1);
	}
	const out = execFileSync('twiggy', ['top', '-n', args.top, '--format', 'json', named], {
		encoding: 'utf8',
	});
	top = (JSON.parse(out) as { name: string; shallow_size: number }[])
		.filter((i) => !/^(Σ|\.\.\.|")/.test(i.name))
		.map((i) => ({ name: i.name, bytes: i.shallow_size }));
}

if (args.json) {
	console.info(JSON.stringify({ ...size, base, top }));
} else {
	const delta = (a: number, b?: number) => {
		if (b === undefined) return '';
		const d = a - b;
		return `  ${d > 0 ? '+' : ''}${d} (${((100 * d) / b).toFixed(1)}%)`;
	};
	const row = (name: string, [a, b]: [number, number?]) =>
		console.info(`${name.padEnd(12)}${String(a).padStart(9)}${delta(a, b)}`);
	console.info(`css.wasm${base ? `, against ${args.base ?? args['base-wasm']}` : ''}`);
	row('raw', [size.raw, base?.raw]);
	row('gzip -9', [size.gzip, base?.gzip]);
	row('brotli -11', [size.brotli, base?.brotli]);
	console.info('\nsection          raw   brotli alone');
	for (const [name, s] of Object.entries(size.sections).sort((a, b) => b[1].raw - a[1].raw)) {
		const b = base?.sections[name];
		console.info(
			`${name.padEnd(12)}${String(s.raw).padStart(9)}${String(s.brotli).padStart(9)}${delta(s.raw, b?.raw)}`,
		);
	}
	if (top) {
		console.info(`\nlargest functions (build/named/css.wasm)`);
		for (const f of top) console.info(`${String(f.bytes).padStart(9)}  ${f.name}`);
	}
}
