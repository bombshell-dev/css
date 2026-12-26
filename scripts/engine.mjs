// Builds src/wasm.ts, which is not committed, unless it already records the engine's current inputs
// (scripts/provenance.mjs). scripts/build.sh downloads the pinned Zena compiler when it needs one.
// Usage: node scripts/engine.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { WASM_TS, header } from './provenance.mjs';

if (fs.existsSync(WASM_TS) && fs.readFileSync(WASM_TS, 'utf8').includes(header())) {
	console.info('engine: src/wasm.ts is current');
} else {
	const { status } = spawnSync('./scripts/build.sh', {
		cwd: new URL('../', import.meta.url),
		stdio: 'inherit',
		// Always the pinned compiler: only a direct scripts/build.sh run takes another one.
		env: { ...process.env, ZENA: '' },
	});
	process.exitCode = status ?? 1;
}
