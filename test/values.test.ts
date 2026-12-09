import { describe, expect, it } from 'vitest';
import { parseNumber, valueProbe } from './values.ts';

// A seeded PRNG (mulberry32), so a failure reproduces.
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

const view = new DataView(new ArrayBuffer(8));
const fromBits = (b: bigint) => {
	view.setBigUint64(0, b);
	return view.getFloat64(0);
};

/** The exact decimal halfway between the positive double with bits b and the next one up, as `digits` and `exp`. */
function midpoint(b: bigint): { digits: bigint; exp: number } {
	const parts = (bits: bigint) => {
		const e = Number(bits >> 52n);
		const f = bits & ((1n << 52n) - 1n);
		return e === 0 ? { m: f, k: -1074 } : { m: f | (1n << 52n), k: e - 1075 };
	};
	const a = parts(b);
	const c = parts(b + 1n);
	const m = c.k > a.k ? a.m + 2n * c.m : a.m + c.m;
	const q = a.k - 1;
	if (q >= 0) return { digits: m << BigInt(q), exp: 0 };
	// m * 2^q = m * 5^-q * 10^q.
	return { digits: m * 5n ** BigInt(-q), exp: q };
}

function randomBits(next: () => number): bigint {
	const hi = BigInt(Math.floor(next() * 0x7ff00000));
	const lo = BigInt(Math.floor(next() * 2 ** 32));
	return (hi << 32n) | lo;
}

function digits(next: () => number, n: number): string {
	let s = '';
	for (let i = 0; i < n; i++) s += String(Math.floor(next() * 10));
	return s;
}

describe('parseNumber', () => {
	const x = valueProbe();
	const check = (texts: string[]) => {
		const bad: string[] = [];
		for (const t of texts) {
			const got = parseNumber(x, t);
			if (!Object.is(got, Number(t)))
				bad.push(`${t.length > 80 ? `${t.slice(0, 80)}…` : t}: ${got} ≠ ${Number(t)}`);
		}
		expect(bad.slice(0, 10)).toEqual([]);
	};

	it('converts hand-picked numbers', () => {
		check([
			'0',
			'-0',
			'+0',
			'0.0',
			'-.0e5',
			'1',
			'+.5',
			'-.5',
			'1.5',
			'100',
			'0.1',
			'.25',
			'1e3',
			'1E3',
			'1e+3',
			'1e-3',
			'00012.3400',
			'1e23',
			'9007199254740993',
			'9007199254740993.0000000001',
			'123456789012345678901234567890',
			'3.14159265358979323846264338327950288',
			// The largest double, the overflow threshold between it and 2^1024, and just under that threshold.
			'1.7976931348623157e308',
			'1.7976931348623158e308',
			'1.797693134862315807937289714053e308',
			'1.7976931348623159e308',
			'2e308',
			'1e309',
			// The smallest subnormal, and the threshold between it and 0.
			'5e-324',
			'4.9406564584124654e-324',
			'2.4703282292062327e-324',
			'2.4703282292062328e-324',
			'2.47032822920623272088284396434110686182529901307162382212792841250337753635104375932649918180817996189898282347722858865463328355177969898199387398005390939063150356595155702263922908583924491051844359318028499365361525003193704576782492193656236698636584807570015857692699037063119282795585513329278343384093519780155312465972635795746227664652728272200563740064854999770965994704540208281662262378573934507363390079677619305775067401763246736009689513405355374585166611342237666786041621596804619144672918403005300575308490487653917113865916462395249126236538818796362393732804238910186723484976682350898633885879256283027559956575244555072551893136908362547791869486679949683240497058210285131854513962138377228261454376934125320985913276672363281255e-324',
			'2.2250738585072011e-308',
			'2.2250738585072012e-308',
			'2.2250738585072014e-308',
			// A double's exact value, and one past it either way in the last of 55 digits.
			'1.00000000000000011102230246251565404236316680908203125',
			'1.00000000000000011102230246251565404236316680908203124',
			'1.00000000000000011102230246251565404236316680908203126',
			'1e-400',
			'1e400',
			'1e-1000000000000',
			'1e1000000000000',
			'0e1000000000000',
			`1${'0'.repeat(400)}e-400`,
			`0.${'0'.repeat(400)}1e400`,
			`${'9'.repeat(1200)}e-1200`,
			`${'1'.repeat(2000)}`,
			'7.2057594037927933e16',
			'0.000000000000000000000000000000000001',
		]);
	});

	it('matches Number() on random doubles in shortest, 17-digit and long forms', () => {
		const next = rng(1);
		const texts: string[] = [];
		for (let i = 0; i < 20000; i++) {
			const d = fromBits(randomBits(next));
			texts.push(
				String(d),
				d.toPrecision(17),
				d.toExponential(20),
				d.toPrecision(next() < 0.5 ? 15 : 16),
			);
		}
		check(texts);
	});

	it('matches Number() at exact halfway points and one digit either side', () => {
		const next = rng(2);
		const texts: string[] = [];
		const add = (b: bigint) => {
			const { digits: m, exp } = midpoint(b);
			texts.push(
				`${m}e${exp}`,
				`${m - 1n}e${exp}`,
				`${m}1e${exp - 1}`,
				`${m}${'0'.repeat(30)}1e${exp - 31}`,
			);
		};
		for (let i = 0; i < 5000; i++) add(randomBits(next));
		// Subnormals, the subnormal to normal boundary, powers of two and the top of the range.
		for (let i = 0; i < 1000; i++) add(BigInt(Math.floor(next() * 2 ** 32)));
		for (const b of [
			0n,
			1n,
			2n,
			(1n << 52n) - 2n,
			(1n << 52n) - 1n,
			1n << 52n,
			0x7fefffffffffffffn - 1n,
		])
			add(b);
		for (let e = 1n; e < 2046n; e += 7n) add((e << 52n) - 1n);
		check(texts);
	});

	it('matches Number() on random digit strings, short, long and very long', () => {
		const next = rng(3);
		const texts: string[] = [];
		for (let i = 0; i < 20000; i++) {
			const r = next();
			const n =
				r < 0.6
					? 1 + Math.floor(next() * 20)
					: r < 0.95
						? 20 + Math.floor(next() * 60)
						: 700 + Math.floor(next() * 500);
			const s = digits(next, n);
			const dot = Math.floor(next() * (n + 1));
			const mantissa =
				next() < 0.3 ? s : `${s.slice(0, dot)}.${s.slice(dot)}${dot === n ? '0' : ''}`;
			const exp = Math.floor(next() * 720) - 380;
			const sign = next() < 0.2 ? '-' : next() < 0.1 ? '+' : '';
			texts.push(
				next() < 0.2 ? `${sign}${mantissa}` : `${sign}${mantissa}${next() < 0.5 ? 'e' : 'E'}${exp}`,
			);
		}
		check(texts);
	});

	it('matches Number() near every power of ten', () => {
		const texts: string[] = [];
		for (let e = -330; e <= 310; e++) {
			for (const m of [
				'1',
				'9.999999999999999',
				'5',
				'4.999999999999999999999',
				'1.0000000000000001',
			])
				texts.push(`${m}e${e}`);
		}
		check(texts);
	});
});
