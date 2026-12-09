// Tokenizer time on corpus/synthetic.css: the engine's tokenize export alone, then the public tokenize(), which adds
// writing the input and building the JS tokens. The two run interleaved, so load on the machine hits both alike.
// Usage: node scripts/bench.ts [rounds]
import { readFileSync } from 'node:fs';
import { tokenize } from '../src/index.ts';
import { wasmBytes } from '../src/wasm.ts';

interface Exports {
	memory: { readonly buffer: ArrayBuffer };
	inbuf(cap: number): number;
	tokenize(len: number): number;
}

const rounds = Number(process.argv[2] ?? 200);
const css = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');
const x = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes()), {})
	.exports as unknown as Exports;
const ptr = x.inbuf(css.length * 3);
const bytes = new TextEncoder().encodeInto(
	css,
	new Uint8Array(x.memory.buffer, ptr, css.length * 3),
).written;
const count = x.tokenize(bytes);

// Each sample is the mean of a batch, so the timer's resolution stays well below the time measured.
function sample(run: () => void, batch: number): number {
	const start = performance.now();
	for (let i = 0; i < batch; i++) run();
	return (performance.now() - start) / batch;
}

const engine: number[] = [];
const full: number[] = [];
for (let r = -20; r < rounds; r++) {
	const e = sample(() => x.tokenize(bytes), 10);
	const f = sample(() => tokenize(css), 4);
	if (r < 0) continue;
	engine.push(e);
	full.push(f);
}

function report(name: string, times: number[]): void {
	const sorted = times.toSorted((a, b) => a - b);
	const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))]!;
	const median = at(0.5);
	console.info(
		`${name}: median ${median.toFixed(3)} ms (p25 ${at(0.25).toFixed(3)}, p75 ${at(0.75).toFixed(3)}), ${(bytes / 1e3 / median).toFixed(0)} MB/s`,
	);
}
console.info(`${bytes} bytes, ${count - 1} tokens, median of ${rounds} rounds`);
report('engine   ', engine);
report('tokenize()', full);
