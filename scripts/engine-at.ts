// Where the benchmarks find an engine other than the working tree's: a copy of src/ whose wasm comes from a git ref
// or from a wasm file. Each copy is a directory holding index.ts, so a benchmark imports `${dir}/index.ts`.
//
//   engineAt({ ref: 'main' })                     src/ at main, with the engine that commit builds
//   engineAt({ wasm: 'build/named/css.wasm' })    the working tree's src/, running that wasm (e.g. a named build)
import { execFileSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { ProvenanceError } from './provenance.mjs';

const root = new URL('../', import.meta.url);

export interface EngineSource {
	/** A git ref (branch, tag or commit) whose src/ and engine to use. */
	ref?: string;
	/** A css.wasm to run under the working tree's src/. */
	wasm?: string;
}

/** A directory holding the engine's src/, or the working tree's src/ when source names nothing. */
export function engineAt(source: EngineSource = {}): string {
	if (!source.ref && !source.wasm) return new URL('src/', root).pathname;
	if (source.ref) return `${checkout(source.ref)}/src`;
	const dir = mkdtempSync(`${tmpdir()}/css-engine-`);
	cpSync(new URL('src/', root), `${dir}/src`, { recursive: true });
	const wasm = realpathSync(source.wasm!);
	writeFileSync(
		`${dir}/src/wasm.ts`,
		`import { readFileSync } from 'node:fs';\nconst bytes = readFileSync(${JSON.stringify(wasm)});\nexport function wasmBytes(): Uint8Array<ArrayBuffer> {\n\treturn new Uint8Array(bytes);\n}\n`,
	);
	return `${dir}/src`;
}

/** A copy of ref's engine under build/, built by its own scripts and kept for the next run. */
function checkout(ref: string): string {
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 28 });
	const commit = git('rev-parse', '--verify', `${ref}^{commit}`).toString().trim();
	const dir = new URL(`build/base/${commit}`, root).pathname;
	// Older commits have src/wasm.ts in git.
	if (existsSync(`${dir}/src/wasm.ts`)) return dir;
	mkdirSync(dir, { recursive: true });
	const tar = git('archive', commit, 'src', 'engine', 'scripts', 'package.json');
	execFileSync('tar', ['-x', '-C', dir], { input: tar });
	if (existsSync(`${dir}/src/wasm.ts`)) return dir;

	const pinned = (path: string) =>
		JSON.parse(readFileSync(path, 'utf8')).devDependencies.binaryen as string;
	const [theirs, ours] = [`${dir}/package.json`, new URL('package.json', root).pathname].map(
		pinned,
	);
	if (theirs !== ours) {
		throw new ProvenanceError(
			'package.json',
			`${ref} builds with binaryen ${theirs}, but ${ours} is installed. Build it in its own checkout and pass --base-wasm.`,
		);
	}
	if (!existsSync(`${dir}/node_modules`)) {
		symlinkSync(new URL('node_modules', root).pathname, `${dir}/node_modules`);
	}
	// The build's output goes to stderr, since --json owns stdout.
	execFileSync(process.execPath, ['scripts/engine.mjs'], { cwd: dir, stdio: ['ignore', 2, 2] });
	return dir;
}

/** The engine's wasm bytes at a source, decoded from its src/wasm.ts. */
export async function wasmAt(source: EngineSource = {}): Promise<Uint8Array> {
	const dir = engineAt(source);
	const { wasmBytes } = (await import(`${dir}/wasm.ts`)) as { wasmBytes(): Uint8Array };
	return wasmBytes();
}
