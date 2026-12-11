// Summarizes a V8 .cpuprofile (from `node scripts/frame.ts --cpu-prof`): the functions with the most self time and
// the most inclusive time. Engine function names appear when the profile ran build/named/css.wasm.
//
//   node scripts/profile.ts build/prof/head/CPU.….cpuprofile [--top 25]
//   node scripts/profile.ts build/prof                        every profile under a directory, newest first
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: { top: { type: 'string', default: '25' } },
});

interface ProfileNode {
	id: number;
	callFrame: { functionName: string };
	children?: number[];
}
interface Profile {
	nodes: ProfileNode[];
	samples: number[];
	timeDeltas: number[];
}

function profiles(path: string): string[] {
	if (!statSync(path).isDirectory()) return [path];
	return readdirSync(path, { recursive: true, encoding: 'utf8' })
		.filter((f) => f.endsWith('.cpuprofile'))
		.map((f) => `${path}/${f}`)
		.toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

function summarize(file: string): void {
	const p = JSON.parse(readFileSync(file, 'utf8')) as Profile;
	const byId = new Map(p.nodes.map((n) => [n.id, n]));
	const parent = new Map<number, number>();
	for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
	const name = (id: number) => byId.get(id)!.callFrame.functionName || '(anonymous)';
	const self = new Map<string, number>();
	const inclusive = new Map<string, number>();
	let total = 0;
	p.samples.forEach((id, i) => {
		const dt = p.timeDeltas[i] ?? 0;
		total += dt;
		self.set(name(id), (self.get(name(id)) ?? 0) + dt);
		const seen = new Set<string>();
		for (let x: number | undefined = id; x !== undefined; x = parent.get(x)) {
			const k = name(x);
			if (seen.has(k)) continue;
			seen.add(k);
			inclusive.set(k, (inclusive.get(k) ?? 0) + dt);
		}
	});
	const top = Number(args.top);
	const show = (title: string, m: Map<string, number>) => {
		console.info(`  ${title}`);
		for (const [k, v] of [...m].toSorted((a, b) => b[1] - a[1]).slice(0, top)) {
			console.info(
				`  ${(v / 1000).toFixed(0).padStart(7)} ms ${((100 * v) / total).toFixed(1).padStart(5)}%  ${k}`,
			);
		}
	};
	console.info(`${file}: ${(total / 1000).toFixed(0)} ms sampled`);
	show('self', self);
	show('inclusive', inclusive);
}

for (const path of positionals.length ? positionals : ['build/prof']) {
	for (const f of profiles(path)) summarize(f);
}
