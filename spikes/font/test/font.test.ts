import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { Font, FontError, type FontErrorCode } from '../font.ts';

const read = (name: string) => readFileSync(new URL(`./fonts/${name}.woff2`, import.meta.url));
const inter = read('inter-latin-700-normal');

/**
 * Positions from HarfBuzz 15.0.0 in font units, with every feature off but kern: this module has no ligatures or
 * contextual forms.
 */
const expected: Record<string, { text: string; advance: number; x: number[] }[]> = JSON.parse(
	readFileSync(new URL('./harfbuzz.json', import.meta.url), 'utf8'),
);

for (const [name, lines] of Object.entries(expected)) {
	test(`${name} is kerned as HarfBuzz kerns it`, () => {
		const font = new Font(read(name));
		for (const { text, advance, x } of lines) {
			const line = font.measure(text, font.metrics.unitsPerEm);
			assert.deepEqual([line.advance, ...line.clusters.map((c) => c.x)], [advance, ...x], text);
		}
	});
}

test('positions scale with size', () => {
	const font = new Font(inter);
	const { advance } = font.measure('AVATAR', 2048);
	assert.equal(font.measure('AVATAR', 64).advance, advance / 32);
});

test('a cluster is a grapheme, and a missing one is marked', () => {
	const font = new Font(inter);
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

test('coverage is the area of the glyph', () => {
	const font = new Font(inter);
	// Inter Bold's "l" is a 300 × 1490 unit rectangle, measured with fontTools.
	const { pixels, width, height } = font.draw('l', { size: 100, color: 0x123456 });
	let area = 0;
	for (let i = 3; i < pixels.length; i += 4) area += pixels[i]! / 255;
	assert.ok(Math.abs(area - 300 * 1490 * (100 / 2048) ** 2) < 1, `${area}`);
	assert.deepEqual([...pixels.subarray(0, 3)], [0x12, 0x34, 0x56]);
	assert.equal(pixels.length, width * height * 4);
});

test('blank text draws nothing', () => {
	const { width, height, advance } = new Font(inter).draw(' ', { size: 32, color: 0 });
	assert.deepEqual([width, height], [0, 0]);
	assert.ok(advance > 0);
});

function refuses(font: Uint8Array, code: FontErrorCode): void {
	assert.throws(
		() => new Font(font),
		(e) => e instanceof FontError && e.code === code,
	);
}

function patched(at: number, bytes: number[]): Uint8Array {
	const copy = new Uint8Array(inter);
	copy.set(bytes, at);
	return copy;
}

test('fonts it cannot read are refused by name', () => {
	const ascii = (s: string) => [...Buffer.from(s)];
	refuses(patched(0, ascii('wOFF')), 'NOT_WOFF2');
	refuses(patched(4, ascii('ttcf')), 'COLLECTION');
	refuses(patched(4, ascii('OTTO')), 'CFF');
	refuses(new Uint8Array(0), 'CORRUPT');
	refuses(inter.subarray(0, inter.length / 2), 'CORRUPT');
	const { glyf } = directory();
	refuses(patched(glyf, [10 | (3 << 6)]), 'PLAIN_GLYF');
});

/** Where the glyf entry and the Brotli stream are in Inter's file. */
function directory(): { glyf: number; stream: number } {
	let at = 48;
	let glyf = 0;
	const base128 = () => {
		while (inter[at++]! & 128);
	};
	for (let i = inter.readUInt16BE(12); i > 0; i--) {
		const flags = inter[at]!;
		const tag = flags & 63;
		if (tag === 10) glyf = at;
		at += tag === 63 ? 5 : 1;
		base128();
		if (tag === 10 || tag === 11 ? flags >> 6 === 0 : flags >> 6 !== 0) base128();
	}
	return { glyf, stream: at };
}

test('damaged tables fail cleanly', () => {
	const { stream } = directory();
	const tables = brotliDecompressSync(inter.subarray(stream, stream + inter.readUInt32BE(20)));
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
		const file = Buffer.concat([inter.subarray(0, stream), body]);
		file.writeUInt32BE(body.length, 20);
		try {
			const font = new Font(file);
			font.draw('AVATAR “Qué” fjord, Ångström & 100%', { size: 40, color: 0 });
		} catch (e) {
			// A trap would be a WebAssembly.RuntimeError.
			assert.ok(e instanceof FontError, `round ${i}: ${e}`);
			refused++;
		}
	}
	assert.ok(refused > 0 && refused < rounds);
});
