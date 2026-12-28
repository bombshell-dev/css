/* oxlint-disable bombshell-dev/max-params -- these run per symbol, where an options object would cost. */
/**
 * A Brotli decoder (RFC 7932), for browsers whose DecompressionStream has none. Loaded only there.
 *
 * Nearly every font uses Brotli's static dictionary, but of its 13,504 words only a few hundred are in the ones on Google
 * Fonts. Those are here, and all 120 KB are in brotli-dictionary.ts, which font.ts loads when a font needs another.
 */

/** Ends the decoding of a damaged stream. decode() catches it. */
class Damaged extends Error {}

/** How many bits of a code its table takes at once. The rest of longer ones, which are rare, go one by one. */
const ROOT = 9;
const TABLE = 1 << ROOT;
/** Set in a table's entries, which are a symbol over this and the bits its code takes. Codes that don't fit have none. */
const FOUND = 16;
/** Where a tree has, after its table, how many codes there are of each length, then the symbols in the codes' order. */
const COUNTS = TABLE;
const SORTED = TABLE + 16;

/** The first value of each code whose extra bits these are. */
const bases = (first: number, extra: readonly number[]): number[] =>
	extra.map((_, i) => extra.slice(0, i).reduce((sum, bits) => sum + (1 << bits), first));
const list = (text: string): number[] => text.split(' ').map(Number);

const INSERT_EXTRA = list('0 0 0 0 0 0 1 1 2 2 3 3 4 4 5 5 6 7 8 9 10 12 14 24');
const INSERT_BASE = bases(0, INSERT_EXTRA);
const COPY_EXTRA = list('0 0 0 0 0 0 0 0 1 1 2 2 3 3 4 4 5 5 6 7 8 9 10 24');
const COPY_BASE = bases(2, COPY_EXTRA);
const BLOCK_EXTRA = list('2 2 2 2 3 3 3 3 4 4 4 4 5 5 5 5 6 6 7 8 9 10 11 12 13 24');
const BLOCK_BASE = bases(1, BLOCK_EXTRA);
/** Where the insert and copy codes of each 64 commands start, over 8. */
const INSERT_CELL = list('0 0 0 0 1 1 0 2 1 2 2');
const COPY_CELL = list('0 1 0 1 0 1 2 0 2 1 2');
const LENGTH_ORDER = list('1 2 3 4 0 5 17 6 16 7 8 9 10 11 12 13 14 15');
/** The fixed code for code lengths' own lengths, by the next 4 bits: the bits it takes and the length. */
const LENGTH_BITS = list('2 2 2 3 2 2 2 4 2 2 2 3 2 2 2 4');
const LENGTH_VALUE = list('0 4 3 2 0 4 3 1 0 4 3 2 0 4 3 5');
/** Distance codes below 16: which of the last four distances, 0 being the latest, and what to add. */
const NEAR = list('0 1 2 3 0 0 0 0 0 0 1 1 1 1 1 1');
const NEAR_ADD = list('0 0 0 0 -1 1 -2 2 -3 3 -1 1 -2 2 -3 3');

/** What kind of character each of ASCII is, in hex, as a context for the literal after it. */
const KINDS =
	'000000000110010000000000000000002343353467338393bbbbbbbbbb886a733cdddcdddcdddddcdddddcddddd637333efffefffefffffefffffefffff63730';

/** For each context mode, what the byte before a literal adds to its context, then what the one before that does. */
const CONTEXTS = Uint8Array.from({ length: 4 * 512 }, (_, i) => {
	const c = i & 255;
	const isLast = (i & 256) === 0;
	const mode = i >> 9;
	if (mode === 3) {
		const size = [1, 16, 64, 128, 192, 240, 255].filter((from) => c >= from).length;
		return isLast ? size << 3 : size;
	}
	if (isLast) {
		if (mode === 0) return c & 63;
		if (mode === 1) return c >> 2;
		return c < 128 ? parseInt(KINDS[c]!, 16) << 2 : ((c >> 5) & 2) | (c & 1);
	}
	if (mode < 2 || c <= 32 || c === 127) return 0;
	if (c > 127) return c > 223 ? 2 : 0;
	return /[a-z]/.test(String.fromCharCode(c)) ? 3 : /[A-Z0-9]/.test(String.fromCharCode(c)) ? 2 : 1;
});

// ---- The static dictionary ----

/** The bytes of a word, which goes by its length and its index among those, or undefined for one this doesn't have. */
export type Dictionary = (length: number, index: number) => readonly number[] | undefined;

/** How many bits the index of a word has, for lengths from 4. */
const INDEX_BITS = list('10 10 11 11 10 10 10 10 10 9 9 8 7 7 8 7 7 6 6 5 5');

/** The words that fonts on Google Fonts use: for each length, 3 digits of index and the word, over and over. */
const COMMON: Record<number, string> = {
	4: "001down002life003left004back00mbook00qhelp00rhome00sside00uword00vlong016from018mark01aupon01bhigh01hcase01iboth01jpost01kused01tbase02acall02dplus02gpart02xfood02yking035know03dnote03ffeed03uless03vhalf03wsome040ones043race045four047face04blost04ldone04stook04ycard05eturn05ufelt062stop06rpoor06sbill070wide073lead078$('#07barms082baby08htold08uedge091soon093none095zero09bharm09jring09kfill09minit09vnear09yJSON0a6cold0a8fish0aarisk0aofair0b2,0000bdhour0bv#9990cj && 0ctgets0cw\x0d\n\x0d\n0d2most0d6hair0da&#820dccent0donull0dubeen0efbeta0egseek0f1----0fdT16:0fedoor0fifail0fkpoll0fpsoft0fqrome0g2bars0gk<h2>0gqloop0gsmoon0gvLINE0h4mike0hftone0hk000,0hu%C3%0icrent0igfoto0ijxbox0jf000)0jxalan0jzdesk0k870px0kei++)0kgeuro0kpURL 0kztwin0l4pipe0l6002)0lc\x0d\n\t\t0m420160m920210ma20220mc20240mg20280mq20130mr20120ms20110mt20100mu20090mx20060my20050n120020n320000n419990n519980n619970n819950ne19890ni19850nk19830no19790nq19770nu19730nw19710ny19690oi10000oj10240om99990othace0pbdebe0pwpiso0sbÙ\x84Ù\x86",
	5: '004media008right016large019short01aspace01jagain01qcolor01rgreen023below029press02hunder02pabove03owhich03rthree046popup04abeing04msuper04onorth04wbrand06ltrust06rStyle079final07schief083equal08aeight08lalpha09e//-->09lcross09yseven0alscore0arroman0d6...</0e5greek0edBlock0efjones0f0italy0fn{\x0d\n\t\t0fw)[0];0g6prime0gemicro0h2#039;0i6ition0j8sheet0jkdelta0ky\x0d\n\t\x0d\n0m5ahora0n0gente0oacurso0qyllega',
	6: '01jdouble02fObject02zperiod031repeat03qsecond047parent053closed05goutput061center06ldivide072prefix08bBEGIN 0awminute0dgdollar0hesrpski0iqå¸\x82å\x9cº0jkç\x89\x88æ\x9d\x830luä»»ä½\x9518rä¼¼ä¹\x8e1d7cabeza1fiÐ\x9eÐ\x9eÐ\x9e',
	7: '01pmanager01ynumbers041overlay04ycapture05iDeutsch07slanding08vrevenue0bx:false,0cbgreater0et100,0000grentered0i4Swedish0icscripts0jionline.0l2Commons0ndextinct0s3Between0u7compact0w7acronym0xynominal17perected19pnumeral1iasiempre',
	8: '00uquestion03fvertical041academic04istrength04ncurrency04pstraight056multiple057bulletin08ccarousel090/></a>\x0d\n09jstrongly0a4flexible0dpwidgets.0drthailand0dvsupports0h0commands0ru\x00\x00\x00\x00\x00\x00\x00\x000rw\x02\x00\x02\x00\x02\x00\x02\x000ry\x00\x01\x02\x03\x04\x05\x06\x070rz\x07\x06\x05\x04\x03\x02\x01\x000s0\x08\t\n\x0b\x0c\x0d\x0e\x0f0s1\x0f\x0e\x0d\x0c\x0b\n\t\x080s2\x10\x11\x12\x13\x14\x15\x16\x170s3\x17\x16\x15\x14\x13\x12\x11\x100s4\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f0s5\x1f\x1e\x1d\x1c\x1b\x1a\x19\x180s6ÿÿÿÿ\x00\x00\x00\x000s7\x00\x00\x00\x00ÿÿÿÿ0s8\x01\x00\x00\x00\x02\x00\x00\x000s9\x02\x00\x00\x00\x01\x00\x00\x000sa\x01\x00\x00\x00\x03\x00\x00\x000sbÿÿ\x00\x01\x00\x00\x00\x010sc\x00\x00ÿÿ\x00\x01\x00\x000sd\x00\x08\x00\x08\x00\x08\x00\x080se\x00\x00\x00\x01\x00\x02\x00\x030sf\x00\x04\x00\x05\x00\x06\x00\x07',
	9: '08lnarrative0jw version=',
	10: '00vapparently065efficiency078aggressive0nwÐ¶Ð¸Ð·Ð½Ð¸',
	11: '03sexclusively08qfraction of0bbinnovations0drideological0hqjavascript:',
	12: '01ophiladelphia04ynevertheless07ucolonization0dhinsufficient',
	13: '00acircumstances00fdistinguished017opportunities01ccombined with048acceptance of06tonmouseover="0bpresistance to0bsgravitational',
	14: '04cdescended from',
};

const bytesOf = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

export const commonWords: Dictionary = (length, index) => {
	const words = COMMON[length] ?? '';
	const step = length + 3;
	for (let i = 0; i < words.length; i += step)
		if (parseInt(words.slice(i, i + 3), 36) === index) return bytesOf(words.slice(i + 3, i + step));
	return undefined;
};

/** All of them, from a string with a character for each byte. */
export function dictionaryOf(text: string): Dictionary {
	return (length, index) => {
		const from = INDEX_BITS.slice(0, length - 4).reduce(
			(sum, bits, i) => sum + ((i + 4) << bits),
			index * length,
		);
		return bytesOf(text.slice(from, from + length));
	};
}

/**
 * What can be done to a word: what goes before it, a letter and what goes after it. `a` leaves the word alone, `b` to `j`
 * drop its last 1 to 9 bytes, `k` makes its first letter a capital, `l` all of them, and `m` to `u` drop its first 1 to 9.
 */
const TRANSFORMS =
	'~a|~a | ~a |~m|~k |~a the | ~a|s ~a |~a of |~k|~a and |~n|~b|, ~a |~a, | ~k |~a in |~a to |e ~a |~a"|~a.|~a">|~a\n|~d|~a]|~a for |~o|~c|~a a |~a that | ~k|~a. |.~a| ~a, |~p|~a with |~a\'|~a from |~a by |~q|~r| the ~a|~e|~a. The |~l|~a on |~a as |~a is |~h|~bing |~a\n\t|~a:| ~a. |~aed |~u|~s|~g|~a(|~k, |~i|~a at |~aly | the ~a of |~f|~j| ~k, |~k"|.~a(|~l |~k">|~a="| ~a.|.com/~a| the ~a of the |~k\'|~a. This |~a,|.~a |~k(|~k.|~a not | ~a="|~aer | ~l |~aal | ~l|~a=\'|~l"|~k. | ~a(|~aful | ~k. |~aive |~aless |~l\'|~aest | ~k.|~l">| ~a=\'|~k,|~aize |~l.|Â\xa0~a| ~a,|~k="|~l="|~aous |~l, |~k=\'| ~k,| ~l="| ~l, |~l,|~l(|~l. | ~l.|~l=\'| ~l. | ~k="| ~l=\'| ~k=\''.split(
		'|',
	);

/** Flips the case of the UTF-8 character at i the way Brotli does, which is right for few but ASCII. Returns its length. */
function capitalize(word: number[], i: number): number {
	const c = word[i]!;
	if (c < 0xc0) {
		if (c >= 97 && c <= 122) word[i] = c ^ 32;
		return 1;
	}
	const long = c < 0xe0 ? 1 : 2;
	if (i + long < word.length) word[i + long]! ^= long === 1 ? 32 : 5;
	return long + 1;
}

/** The word that a distance this far past the start of the text stands for. */
function wordAt(
	dictionary: Dictionary,
	length: number,
	distance: number,
): readonly number[] | undefined {
	const bits = INDEX_BITS[length - 4];
	const transform = bits && TRANSFORMS[distance >> bits];
	if (!transform) throw new Damaged();
	const found = dictionary(length, distance & ((1 << bits) - 1));
	if (!found) return undefined;
	const [before = '', rest = ''] = transform.split('~');
	const how = rest.charCodeAt(0) - 97;
	const word =
		how < 10 ? found.slice(0, Math.max(0, length - how)) : found.slice(Math.max(0, how - 11));
	if (how === 10) capitalize(word, 0);
	if (how === 11) for (let i = 0; i < word.length;) i += capitalize(word, i);
	return [...bytesOf(before), ...word, ...bytesOf(rest.slice(1))];
}

// ---- The decoder ----

/**
 * Decodes a stream that comes to exactly `size` bytes. Returns undefined when it needs a word the dictionary doesn't
 * have, and nothing at all when it is damaged.
 */
export function decode(
	input: Uint8Array,
	size: number,
	dictionary: Dictionary,
): Uint8Array | undefined {
	try {
		return decodeStream(input, size, dictionary);
	} catch {
		return new Uint8Array();
	}
}

function decodeStream(
	input: Uint8Array,
	size: number,
	dictionary: Dictionary,
): Uint8Array | undefined {
	const out = new Uint8Array(size);
	let at = 0;
	let next = 0;
	let bits = 0;
	let held = 0;

	const fail = (): never => {
		throw new Damaged();
	};
	/** Makes sure of n bits, up to 24. Past the end they are zeros, which the caller finds out about later. */
	const need = (n: number) => {
		while (held < n) {
			bits |= input[next++]! << held;
			held += 8;
		}
	};
	const take = (n: number): number => {
		need(n);
		const value = bits & ((1 << n) - 1);
		bits >>>= n;
		held -= n;
		return value;
	};

	// ---- Prefix codes ----

	const makeTree = (lengths: Uint8Array): Uint16Array => {
		const tree = new Uint16Array(SORTED + lengths.length);
		const starts = new Uint16Array(17);
		for (const length of lengths) if (length > 0) tree[COUNTS + length]!++;
		let space = 1 << 15;
		for (let n = 1; n < 16; n++) {
			starts[n + 1] = starts[n]! + tree[COUNTS + n]!;
			space -= tree[COUNTS + n]! << (15 - n);
		}
		if (space !== 0) fail();
		lengths.forEach((length, symbol) => {
			if (length > 0) tree[SORTED + starts[length]!++] = symbol;
		});
		// Codes come first bit first, so entries are at the codes' bits in reverse.
		let code = 0;
		let i = SORTED;
		for (let n = 1; n <= ROOT; n++) {
			for (let k = tree[COUNTS + n]!; k > 0; k--) {
				for (let entry = code; entry < TABLE; entry += 1 << n)
					tree[entry] = (tree[i]! << 5) | FOUND | n;
				i++;
				// Adds one to the reversed code.
				let bit = 1 << (n - 1);
				while (code & bit) bit >>= 1;
				code = bit === 0 ? 0 : (code & (bit - 1)) | bit;
			}
		}
		return tree;
	};

	const only = (symbol: number): Uint16Array => new Uint16Array(TABLE).fill((symbol << 5) | FOUND);

	const read = (tree: Uint16Array): number => {
		need(15);
		const entry = tree[bits & (TABLE - 1)]!;
		if (entry !== 0) {
			bits >>>= entry & 15;
			held -= entry & 15;
			return entry >> 5;
		}
		// The code's value, less the first one of its length, is how far it is among them.
		let code = 0;
		let i = SORTED;
		for (let n = 1; n < 16; n++) {
			code = (code << 1) | (bits & 1);
			bits >>>= 1;
			held--;
			const count = tree[COUNTS + n]!;
			if (code < count) return tree[i + code]!;
			code -= count;
			i += count;
		}
		return fail();
	};

	const readTree = (symbols: number): Uint16Array => {
		const skip = take(2);
		const lengths = new Uint8Array(symbols);
		if (skip === 1) {
			const n = take(2) + 1;
			const wide = 32 - Math.clz32(symbols - 1);
			const all = Array.from({ length: n }, () => take(wide));
			if (new Set(all).size < n || Math.max(...all) >= symbols) fail();
			if (n === 1) return only(all[0]!);
			const shape =
				n === 4 && take(1) === 1
					? [1, 2, 3, 3]
					: [
							[1, 1],
							[1, 2, 2],
							[2, 2, 2, 2],
						][n - 2]!;
			all.forEach((symbol, i) => (lengths[symbol] = shape[i]!));
			return makeTree(lengths);
		}

		const outer = new Uint8Array(18);
		let space = 32;
		let used = 0;
		let last = 0;
		for (let i = skip; i < 18 && space > 0; i++) {
			need(4);
			const length = LENGTH_VALUE[bits & 15]!;
			take(LENGTH_BITS[bits & 15]!);
			if (length === 0) continue;
			last = LENGTH_ORDER[i]!;
			outer[last] = length;
			space -= 32 >> length;
			used++;
		}
		const tree = used === 1 ? only(last) : makeTree(outer);

		space = 1 << 15;
		let repeated = 8;
		let run = 0;
		let runOf = -1;
		for (let i = 0; i < symbols && space > 0;) {
			const length = read(tree);
			if (length < 16) {
				lengths[i++] = length;
				if (length > 0) {
					repeated = length;
					space -= 1 << (15 - length);
				}
				runOf = -1;
				continue;
			}
			// Runs of the same kind that follow each other are digits of one longer run.
			const value = length === 16 ? repeated : 0;
			const extra = length - 14;
			if (runOf !== length) run = 0;
			runOf = length;
			const before = run;
			run = (run > 0 ? (run - 2) << extra : 0) + take(extra) + 3;
			const end = i + run - before;
			if (end > symbols) fail();
			lengths.fill(value, i, end);
			i = end;
			if (value > 0) space -= (run - before) << (15 - value);
		}
		if (space !== 0) fail();
		return makeTree(lengths);
	};

	// ---- What a part of the stream starts with ----

	/** 1 to 256. */
	const readCount = (): number => {
		if (take(1) === 0) return 1;
		const n = take(3);
		return take(n) + (1 << n) + 1;
	};

	const readLong = (
		tree: Uint16Array,
		base: readonly number[],
		extra: readonly number[],
	): number => {
		const code = read(tree);
		return base[code]! + take(extra[code]!);
	};

	/** One of the three interleaved streams, whose symbols come in blocks of different types. */
	const readBlocks = () => {
		const types = readCount();
		const typeTree = types > 1 ? readTree(types + 2) : undefined;
		const lengthTree = types > 1 ? readTree(26) : undefined;
		const blocks = {
			types,
			type: 0,
			left: lengthTree ? readLong(lengthTree, BLOCK_BASE, BLOCK_EXTRA) : 1 << 30,
			turn,
		};
		let previous = 1;
		function turn(): void {
			if (!typeTree) return;
			const code = read(typeTree);
			const type = code === 0 ? previous : code === 1 ? (blocks.type + 1) % types : code - 2;
			previous = blocks.type;
			blocks.type = type;
			blocks.left = readLong(lengthTree!, BLOCK_BASE, BLOCK_EXTRA);
		}
		return blocks;
	};

	/** Which tree each context uses, and how many trees there are. */
	const readMap = (contexts: number): [Uint8Array, number] => {
		const map = new Uint8Array(contexts);
		const trees = readCount();
		if (trees === 1) return [map, trees];
		const runs = take(1) === 1 ? take(4) + 1 : 0;
		const tree = readTree(trees + runs);
		for (let i = 0; i < contexts;) {
			const code = read(tree);
			if (code > 0 && code <= runs) i += (1 << code) + take(code);
			else map[i++] = code === 0 ? 0 : code - runs;
			if (i > contexts) fail();
		}
		if (take(1) === 1) {
			const recent = Array.from({ length: 256 }, (_, i) => i);
			for (let i = 0; i < contexts; i++) {
				const [value] = recent.splice(map[i]!, 1);
				recent.unshift(value!);
				map[i] = value!;
			}
		}
		return [map, trees];
	};

	const readTrees = (n: number, symbols: number) =>
		Array.from({ length: n }, () => readTree(symbols));

	// ---- The stream ----

	let window = 16;
	if (take(1) === 1) {
		const n = take(3);
		if (n > 0) window = 17 + n;
		else {
			const m = take(3);
			if (m === 1) fail();
			window = m === 0 ? 17 : 8 + m;
		}
	}
	const reach = (1 << window) - 16;
	/** The last four distances, the latest at `latest`. */
	const near = [16, 15, 11, 4];
	let latest = 3;

	for (let isLast = false; !isLast;) {
		if (next > input.length + 4) fail();
		isLast = take(1) === 1;
		if (isLast && take(1) === 1) break;
		const nibbles = take(2) + 4;
		if (nibbles === 7) {
			// Something for others to read.
			if (isLast || take(1) === 1) fail();
			const n = take(2);
			const skipped = n === 0 ? 0 : take(n * 8) + 1;
			next += skipped - (held >> 3);
			bits = 0;
			held = 0;
			continue;
		}
		let end = at + 1;
		for (let i = 0; i < nibbles; i++) end += take(4) << (i * 4);
		if (end > size) fail();
		if (!isLast && take(1) === 1) {
			// Stored as it is, from the next whole byte.
			next -= held >> 3;
			bits = 0;
			held = 0;
			if (next + end - at > input.length) fail();
			out.set(input.subarray(next, next + end - at), at);
			next += end - at;
			at = end;
			continue;
		}

		const literals = readBlocks();
		const commands = readBlocks();
		const distances = readBlocks();
		const postfix = take(2);
		const direct = 16 + (take(4) << postfix);
		const modes = Array.from({ length: literals.types }, () => take(2) << 9);
		const [literalMap, literalTrees] = readMap(literals.types * 64);
		const [distanceMap, distanceTrees] = readMap(distances.types * 4);
		const forLiterals = readTrees(literalTrees, 256);
		const forCommands = readTrees(commands.types, 704);
		const forDistances = readTrees(distanceTrees, direct + (48 << postfix));

		while (at < end) {
			if (commands.left-- === 0) {
				commands.turn();
				commands.left--;
			}
			const command = read(forCommands[commands.type]!);
			const cell = command >> 6;
			const insertCode = INSERT_CELL[cell]! * 8 + ((command >> 3) & 7);
			const copyCode = COPY_CELL[cell]! * 8 + (command & 7);
			const insert = INSERT_BASE[insertCode]! + take(INSERT_EXTRA[insertCode]!);
			const copy = COPY_BASE[copyCode]! + take(COPY_EXTRA[copyCode]!);
			if (at + insert > end) fail();

			for (const until = at + insert; at < until; at++) {
				if (literals.left-- === 0) {
					literals.turn();
					literals.left--;
				}
				const mode = modes[literals.type]!;
				const context =
					CONTEXTS[mode + (at > 0 ? out[at - 1]! : 0)]! |
					CONTEXTS[mode + 256 + (at > 1 ? out[at - 2]! : 0)]!;
				out[at] = read(forLiterals[literalMap[literals.type * 64 + context]!]!);
			}
			if (at === end) break;

			let code = 0;
			if (command >= 128) {
				if (distances.left-- === 0) {
					distances.turn();
					distances.left--;
				}
				code = read(forDistances[distanceMap[distances.type * 4 + Math.min(copy, 5) - 2]!]!);
			}
			let distance: number;
			if (code < 16) distance = near[(latest - NEAR[code]!) & 3]! + NEAR_ADD[code]!;
			else if (code < direct) distance = code - 15;
			else {
				const far = code - direct;
				const extra = 1 + (far >> (postfix + 1));
				const high = ((2 + ((far >> postfix) & 1)) << extra) - 4 + take(extra);
				distance = (high << postfix) + (far & ((1 << postfix) - 1)) + direct - 15;
			}
			if (distance <= 0) fail();

			const most = Math.min(at, reach);
			if (distance > most) {
				const word = wordAt(dictionary, copy, distance - most - 1);
				if (!word) return undefined;
				if (at + word.length > end) fail();
				out.set(word, at);
				at += word.length;
				continue;
			}
			if (code > 0) near[(latest = (latest + 1) & 3)] = distance;
			if (at + copy > end) fail();
			if (distance >= copy) {
				out.copyWithin(at, at - distance, at - distance + copy);
				at += copy;
			} else for (const until = at + copy; at < until; at++) out[at] = out[at - distance]!;
		}
	}
	if (at !== size || next - (held >> 3) > input.length) fail();
	return out;
}
