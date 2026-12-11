// Where the benchmarks find an engine other than the working tree's: a copy of src/ whose wasm comes from a git ref
// or from a wasm file. Each copy is a directory holding index.ts, so a benchmark imports `${dir}/index.ts`.
//
//   engineAt({ ref: 'main' })                     src/ as committed at main, with that commit's engine
//   engineAt({ wasm: 'build/named/css.wasm' })    the working tree's src/, running that wasm (e.g. a named build)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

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
	const dir = mkdtempSync(`${tmpdir()}/css-engine-`);
	if (source.ref) {
		const tar = execFileSync('git', ['archive', source.ref, 'src'], {
			cwd: root,
			maxBuffer: 1 << 28,
		});
		execFileSync('tar', ['-x', '-C', dir], { input: tar });
	} else {
		cpSync(new URL('src/', root), `${dir}/src`, { recursive: true });
		const wasm = realpathSync(source.wasm!);
		writeFileSync(
			`${dir}/src/wasm.ts`,
			`import { readFileSync } from 'node:fs';\nconst bytes = readFileSync(${JSON.stringify(wasm)});\nexport function wasmBytes(): Uint8Array<ArrayBuffer> {\n\treturn new Uint8Array(bytes);\n}\n`,
		);
	}
	return `${dir}/src`;
}

/** The engine's wasm bytes at a source, decoded from its src/wasm.ts. */
export async function wasmAt(source: EngineSource = {}): Promise<Uint8Array> {
	const dir = engineAt(source);
	const { wasmBytes } = (await import(`${dir}/wasm.ts`)) as { wasmBytes(): Uint8Array };
	return wasmBytes();
}
