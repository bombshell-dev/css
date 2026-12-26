// What src/wasm.ts was built from. Its header records a SHA-256 over every input of scripts/build.sh, so
// scripts/engine.mjs can tell whether the file is current without rebuilding it.
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
export const WASM_TS = new URL('src/wasm.ts', root);
export const CSS_WASM = new URL('build/css.wasm', root);

const SCRIPTS = ['scripts/build.sh', 'scripts/bundle.mjs', 'scripts/provenance.mjs'];

export class ProvenanceError extends Error {
	constructor(file, message) {
		super(`${file}: ${message}`);
		this.file = file;
	}
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The Zena release scripts/zena.sh pins, e.g. `v0.0.2-preview.2`. */
function zenaTag() {
	const tag = /^TAG=(\S+)$/m.exec(fs.readFileSync(new URL('scripts/zena.sh', root), 'utf8'))?.[1];
	if (!tag) throw new ProvenanceError('scripts/zena.sh', 'no TAG= line');
	return tag;
}

/** The engine's inputs: one `<sha256>  <path>` line per file, sorted, then the pinned tool versions. */
function manifest() {
	const engine = fs.readdirSync(new URL('engine/', root)).map((name) => `engine/${name}`);
	const lines = [...engine, ...SCRIPTS].toSorted().map((path) => {
		// A checkout with CRLF line endings builds the same engine, so it hashes the same.
		const text = fs.readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
		return `${sha256(text)}  ${path}`;
	});
	const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
	lines.push(`zena ${zenaTag()}`, `binaryen ${pkg.devDependencies.binaryen}`);
	return `${lines.join('\n')}\n`;
}

/** The header line of a src/wasm.ts built from the current inputs. */
export const header = () => `// inputs: sha256 ${sha256(manifest())}\n`;
