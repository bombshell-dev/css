/**
 * Writes brotli-dictionary.ts, which is Brotli's static dictionary, and COMMON in brotli.ts, which is the words of it that
 * the fonts given use. Those should be the web's most common ones, so that they don't need the rest.
 *
 *   node tools/brotli.ts DICTIONARY FONT.woff2...
 *
 * DICTIONARY is appendix A of RFC 7932 as a file, like https://github.com/google/brotli's c/common/dictionary.bin.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { decode, dictionaryOf } from '../brotli.ts';
import { streamOf } from '../test/woff2.ts';

const [dictionary = '', ...fonts] = process.argv.slice(2);
const bytes = readFileSync(dictionary);
assert.equal(bytes.length, 122784);
const text = bytes.toString('latin1');
const all = dictionaryOf(text);
// Node's own copy is the reference: most words are in this stream only as references to it.
assert.deepEqual(decode(brotliCompressSync(bytes), bytes.length, all), new Uint8Array(bytes));

const quote = (s: string) => {
	// oxlint-disable no-control-regex -- the dictionary has all of them.
	const hex = (c: string) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`;
	return `'${s
		.replace(/[\\']/g, '\\$&')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/[\0-\x1f\x7f-\xa0\xad]/g, hex)}'`;
};

const used = Array.from({ length: 25 }, () => new Set<number>());
for (const font of fonts) {
	const stream = streamOf(readFileSync(font));
	decode(stream, brotliDecompressSync(stream).length, (length, index) => {
		used[length]!.add(index);
		return all(length, index);
	});
}
const common = used.flatMap((indices, length) => {
	const words = [...indices].sort((a, b) => a - b);
	const entry = (i: number) =>
		i.toString(36).padStart(3, '0') + String.fromCharCode(...all(length, i)!);
	return words.length === 0 ? [] : [`\t${length}: ${quote(words.map(entry).join(''))},\n`];
});

writeFileSync(
	new URL('../brotli-dictionary.ts', import.meta.url),
	`// Made by tools/brotli.ts. Brotli's static dictionary, a byte per character.
// Copyright the Brotli Authors, MIT license.
export const DICTIONARY =
	${quote(text)};
`,
);
const file = new URL('../brotli.ts', import.meta.url);
const source = readFileSync(file, 'utf8');
writeFileSync(
	file,
	source.replace(/(?<=const COMMON[^\n]*\{\n)[^]*?(?=\};)/, () => common.join('')),
);
