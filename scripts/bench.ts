// Tokenizer throughput on corpus/synthetic.css, decoding included, median of rounds. Usage: node scripts/bench.ts [rounds]
import { readFileSync } from 'node:fs';
import { tokenize } from '../src/index.ts';

const rounds = Number(process.argv[2] ?? 50);
const css = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');
const bytes = new TextEncoder().encode(css).length;

for (let i = 0; i < 5; i++) tokenize(css);
const times: number[] = [];
for (let i = 0; i < rounds; i++) {
	const start = performance.now();
	tokenize(css);
	times.push(performance.now() - start);
}
const median = times.toSorted((a, b) => a - b)[rounds >> 1]!;
console.info(
	`tokenize: median ${median.toFixed(3)} ms, ${(bytes / 1e6 / (median / 1e3)).toFixed(1)} MB/s (${bytes} bytes)`,
);
