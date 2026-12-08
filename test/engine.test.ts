import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blocks } from '../src/index.ts';
import { wasmBytes } from '../src/wasm.ts';

const corpus = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');

describe('engine', () => {
	it('has no imports', () => {
		expect(WebAssembly.Module.imports(new WebAssembly.Module(wasmBytes()))).toEqual([]);
	});

	it('scans the synthetic corpus', () => {
		expect(blocks(corpus)).toBe(corpus.split('{').length - 1);
	});

	it('scans empty and non-ASCII input', () => {
		expect(blocks('')).toBe(0);
		expect(blocks('.é { content: "→" } a{}')).toBe(2);
	});
});
