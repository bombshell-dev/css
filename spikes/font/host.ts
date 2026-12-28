/** What the module needs from where it runs: its wasm, and Brotli. Browsers, Node, Bun and Deno each have their own way. */

/** Node's modules, where there are any. Asked for like this, bundlers for browsers don't go looking for them. */
const node = globalThis.process?.getBuiltinModule;

/** font.wasm could not be fetched. */
export class DownloadError extends Error {
	readonly status: number;
	constructor({ url, status }: Response) {
		super(`could not load ${url}: ${status}`);
		this.name = 'DownloadError';
		this.status = status;
	}
}

let compiled: Promise<WebAssembly.Module> | undefined;

/** The engine, which every font shares. */
export function engine(): Promise<WebAssembly.Module> {
	compiled ??= compile().catch((e: unknown) => {
		// The next font gets to try again.
		compiled = undefined;
		throw e;
	});
	return compiled;
}

async function compile(): Promise<WebAssembly.Module> {
	const url = new URL('./font.wasm', import.meta.url);
	if (url.protocol === 'file:' && node)
		return WebAssembly.compile(node('node:fs').readFileSync(url));
	const response = await fetch(url);
	if (!response.ok) throw new DownloadError(response);
	// Compiling while it downloads takes the right type, which not every server gives.
	return response.headers.get('content-type') === 'application/wasm'
		? WebAssembly.compileStreaming(response)
		: WebAssembly.compile(await response.arrayBuffer());
}

/** Decodes a Brotli stream. The result has another size than `size` if the stream does, and is empty if it is damaged. */
export async function decompress(
	stream: Uint8Array<ArrayBuffer>,
	size: number,
): Promise<Uint8Array> {
	if (node) {
		try {
			return node('node:zlib').brotliDecompressSync(stream, { maxOutputLength: Math.max(size, 1) });
		} catch {
			return new Uint8Array();
		}
	}
	let native: DecompressionStream;
	try {
		native = new DecompressionStream('brotli' as CompressionFormat);
	} catch {
		// Chrome has none.
		const { commonWords, decode, dictionaryOf } = await import('./brotli.ts');
		const tables = decode(stream, size, commonWords);
		if (tables) return tables;
		const { DICTIONARY } = await import('./brotli-dictionary.ts');
		return decode(stream, size, dictionaryOf(DICTIONARY)) ?? new Uint8Array();
	}
	const out = new Uint8Array(size);
	let at = 0;
	try {
		for (const reader = new Blob([stream]).stream().pipeThrough(native).getReader(); ;) {
			const { done, value } = await reader.read();
			if (done) return out.subarray(0, at);
			// Throws when there is more than there should be.
			out.set(value, at);
			at += value.length;
		}
	} catch {
		return new Uint8Array();
	}
}
