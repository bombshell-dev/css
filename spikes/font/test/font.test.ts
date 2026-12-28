import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { Font, FontError, type FontErrorCode } from '../font.ts';
import { commonWords, decode, dictionaryOf } from '../brotli.ts';
import { DICTIONARY } from '../brotli-dictionary.ts';
import { directory, streamOf } from './woff2.ts';

const read = (name: string) => readFileSync(new URL(`./fonts/${name}.woff2`, import.meta.url));
const inter = read('inter-latin-700-normal');
const playfair = read('playfair-display-latin-700-italic');

/**
 * Positions from HarfBuzz 15.0.0 in font units, with liga and kern on and every other feature off. x is null for a
 * letter inside a ligature, which HarfBuzz gives no position.
 */
const expected: Record<string, { text: string; advance: number; x: (number | null)[] }[]> =
	JSON.parse(readFileSync(new URL('./harfbuzz.json', import.meta.url), 'utf8'));

for (const [name, lines] of Object.entries(expected)) {
	test(`${name} is positioned as HarfBuzz positions it`, async () => {
		const font = await Font.load(read(name));
		for (const { text, advance, x } of lines) {
			const line = font.measure(text, font.metrics.unitsPerEm);
			const positions = line.clusters.map((c, i) => (x[i] === null ? null : c.x));
			assert.deepEqual([line.advance, ...positions], [advance, ...x], text);
		}
	});
}

/**
 * Every glyph HarfBuzz 15.0.0 makes of a text with its default features, plus the ones given: its id, cluster, advance and
 * offsets.
 */
const shaped: {
	font: string;
	text: string;
	features?: Record<string, number>;
	axes?: Record<string, number>;
	glyphs: string;
}[] = JSON.parse(readFileSync(new URL('./shaped.json', import.meta.url), 'utf8'));

for (const { font: name, text, features, axes = {}, glyphs } of shaped) {
	const how = Object.entries({ ...axes, ...features }).map(([k, v]) => ` ${k}=${v}`);
	test(`${name} shapes ${text}${how.join('')} as HarfBuzz does`, async () => {
		const font = await Font.load(read(name));
		font.vary(axes);
		const numbers = glyphs.split(/[ |]/).map(Number);
		const ours = font.shape(text, features && { features });
		assert.deepEqual(ours.glyphs, numbers);
		assert.equal(
			ours.advance,
			numbers.filter((_, i) => i % 5 === 2).reduce((a, b) => a + b),
		);
	});
}

test('a ligature is split between its letters', async () => {
	const font = await Font.load(playfair);
	const { advance, clusters } = font.measure('ffi', 1000);
	const [first, second, third] = clusters.map((c) => c.x) as [number, number, number];
	assert.equal(first, 0);
	assert.ok(Math.abs(third - 2 * second) <= 1, 'both f take the same width');
	assert.ok(advance - third < second, 'the i takes less');
});

test('positions scale with size', async () => {
	const font = await Font.load(inter);
	const { advance } = font.measure('AVATAR', 2048);
	assert.equal(font.measure('AVATAR', 64).advance, advance / 32);
});

test('a cluster is a grapheme, and a missing one is marked', async () => {
	const font = await Font.load(inter);
	const { clusters } = font.measure('e\u0301a日', 32);
	assert.deepEqual(
		clusters.map((c) => [c.index, c.missing]),
		[
			[0, false],
			[2, false],
			[3, true],
		],
	);
	assert.equal(clusters[1]!.x, font.measure('éa', 32).clusters[1]!.x);
});

test('coverage is the area of the glyph', async () => {
	const font = await Font.load(inter);
	// Inter Bold's "l" is a 300 × 1490 unit rectangle, measured with fontTools.
	const { pixels, width, height } = font.draw('l', { size: 100, color: 0x123456 });
	let area = 0;
	for (let i = 3; i < pixels.length; i += 4) area += pixels[i]! / 255;
	assert.ok(Math.abs(area - 300 * 1490 * (100 / 2048) ** 2) < 1, `${area}`);
	assert.deepEqual([...pixels.subarray(0, 3)], [0x12, 0x34, 0x56]);
	assert.equal(pixels.length, width * height * 4);
});

test('blank text draws nothing', async () => {
	const { width, height, advance } = (await Font.load(inter)).draw(' ', { size: 32, color: 0 });
	assert.deepEqual([width, height], [0, 0]);
	assert.ok(advance > 0);
});

async function refuses(font: Uint8Array<ArrayBuffer>, code: FontErrorCode): Promise<void> {
	await assert.rejects(Font.load(font), (e) => e instanceof FontError && e.code === code);
}

function patched(at: number, bytes: number[]): Uint8Array<ArrayBuffer> {
	const copy = new Uint8Array(inter);
	copy.set(bytes, at);
	return copy;
}

test('fonts it cannot read are refused by name', async () => {
	const ascii = (s: string) => [...Buffer.from(s)];
	await refuses(patched(0, ascii('wOFF')), 'NOT_WOFF2');
	await refuses(patched(4, ascii('ttcf')), 'COLLECTION');
	await refuses(patched(4, ascii('OTTO')), 'CFF');
	await refuses(new Uint8Array(0), 'NOT_WOFF2');
	await refuses(inter.subarray(0, inter.length / 2), 'CORRUPT');
	const { glyf } = directory(inter);
	await refuses(patched(glyf, [10 | (3 << 6)]), 'PLAIN_GLYF');
});

const samples: Record<string, string> = {
	'inter-latin-700-normal': 'AVATAR “Qué” -> fjord, 1/2 & 100%',
	'playfair-display-latin-700-italic': 'AVATAR “Qué” fjord, waffle, Ångström & 100%',
	'source-sans-3-latin-wght-normal': 'AVATAR “Qué” fjord, waffle, Ångström & 100%',
	'cairo-arabic-400-normal': 'مُحَمَّدٌ ١٢٣ (نص) لا',
	'noto-sans-devanagari-devanagari-400-normal': 'क्षत्रिय कार्य र्कि र्क्त्रि ि',
	old: 'AVATA q\u0323\u0301 0\ufe00',
};
for (const [name, text] of Object.entries(samples)) {
	test(`damaged ${name} tables fail cleanly`, async () => {
		const whole = read(name);
		const { stream } = directory(whole);
		const tables = brotliDecompressSync(whole.subarray(stream, stream + whole.readUInt32BE(20)));
		// A fixed linear congruential generator, so a failure repeats.
		let seed = Number(process.env['SEED'] ?? 1);
		const random = (n: number) => {
			seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
			return Math.floor((seed / 2 ** 32) * n);
		};
		let refused = 0;
		const rounds = Number(process.env['ROUNDS'] ?? 300);
		for (let i = 0; i < rounds; i++) {
			const damaged = new Uint8Array(tables);
			for (let k = random(20); k >= 0; k--) damaged[random(damaged.length)] = random(256);
			const body = brotliCompressSync(damaged, { params: { [constants.BROTLI_PARAM_QUALITY]: 0 } });
			const file = Buffer.concat([whole.subarray(0, stream), body]);
			file.writeUInt32BE(body.length, 20);
			try {
				const font = await Font.load(file);
				if (font.axes.length > 0) font.vary({ wght: 650 });
				font.draw(text, { size: 40, color: 0 });
			} catch (e) {
				// A trap would be a WebAssembly.RuntimeError.
				assert.ok(e instanceof FontError, `round ${i}: ${e}`);
				refused++;
			}
		}
		assert.ok(refused > 0 && refused < rounds);
	});
}

/** What fonts have in common with each other is short, so these are streams of every kind the encoder makes. */
const streams: Record<string, Buffer> = {
	prose: Buffer.from(
		'The quick brown fox jumps over the lazy dog, and colonization is distinguished. '.repeat(40),
	),
	code: readFileSync(new URL('../shape.ts', import.meta.url)),
	wasm: readFileSync(new URL('../font.wasm', import.meta.url)),
	noise: Buffer.from(
		Uint32Array.from({ length: 5000 }, (_, i) => Math.imul(i + 1, 2654435761)).buffer,
	),
	zeros: Buffer.alloc(100000),
	nothing: Buffer.alloc(0),
};

test('brotli.ts decodes what Node encodes', () => {
	const all = dictionaryOf(DICTIONARY);
	for (const [name, bytes] of Object.entries(streams)) {
		for (const quality of [0, 2, 5, 9, 11]) {
			const stream = brotliCompressSync(bytes, {
				params: { [constants.BROTLI_PARAM_QUALITY]: quality },
			});
			assert.ok(bytes.equals(decode(stream, bytes.length, all)!), `${name} at ${quality}`);
		}
	}
});

test('brotli.ts decodes fonts with the words it has', () => {
	for (const name of Object.keys(samples)) {
		if (name === 'old') continue;
		const stream = streamOf(read(name));
		const tables = brotliDecompressSync(stream);
		assert.ok(tables.equals(decode(stream, tables.length, commonWords)!), name);
	}
	assert.equal(
		decode(brotliCompressSync('bibliothèque manufacturers'), 27, commonWords),
		undefined,
	);
});

test('damaged Brotli streams come out as Node has them, if it can read them', () => {
	const all = dictionaryOf(DICTIONARY);
	const stream = streamOf(read('old'));
	const size = brotliDecompressSync(stream).length;
	for (let i = 0; i < stream.length * 8; i++) {
		const damaged = Uint8Array.from(stream);
		damaged[i >> 3]! ^= 1 << (i & 7);
		const ours = decode(damaged, size, all)!;
		let theirs: Buffer;
		try {
			theirs = brotliDecompressSync(damaged);
		} catch {
			continue;
		}
		assert.ok(theirs.length === size ? theirs.equals(ours) : ours.length === 0, `bit ${i}`);
	}
});
