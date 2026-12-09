import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { atomText, input } from './probe.ts';
import { compile, css, decode, mineWpt, parseNumber, supports, valueProbe } from './values.ts';
import type { Value, WptCase } from './values.ts';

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

// The differential cases run thousands of conversions; give them room on a loaded machine.
describe('parseNumber', { timeout: 30_000 }, () => {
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

// [property, value, serialization, or null when invalid]. The serialization is test/values.ts's css(), which follows
// CSSOM where the records keep enough to.
const CASES: [string, string, string | null][] = [
	// Corpus values.
	['color', 'red', 'red'],
	['color', '#34a', 'rgb(51, 68, 170)'],
	['color', 'rgb(10 20 30 / 50%)', 'rgba(10, 20, 30, 0.5)'],
	['color', 'oklch(70% .2 40)', 'oklch(0.7 0.2 40)'],
	['border-color', 'color-mix(in oklab, red 40%, blue)', 'color-mix(red 40%, blue 60%)'],
	['background-color', 'light-dark(white, black)', 'light-dark(white, black)'],
	['background-color', 'transparent', 'transparent'],
	['margin', '0', '0px'],
	['margin', '8px 16px', '8px 16px'],
	['margin', '1.5rem', '1.5rem'],
	['padding', '2px 4px 6px', '2px 4px 6px'],
	['padding', '0 auto', null],
	['font-size', '12px', '12px'],
	['font-size', '100%', '100%'],
	['width', 'auto', 'auto'],
	['width', '50%', '50%'],
	['width', 'min(10px, 2em)', 'min(10px, 2em)'],
	['display', 'block', 'block'],
	['display', 'none', 'none'],
	['opacity', '.5', '0.5'],
	['--custom', 'var(--x, 1px)', 'var(--x, 1px)'],
	['--custom', 'oklch(50% .1 200)', 'oklch(50% .1 200)'],
	['container-type', 'inline-size', 'inline-size'],
	['font-weight', 'bold', 'bold'],
	// Numbers and lengths.
	['width', '-1px', null],
	['margin', '-1px', '-1px'],
	['width', '1e3px', '1000px'],
	['width', '+.5em', '0.5em'],
	['width', '10', null],
	['width', '10foo', null],
	['width', '1Q', '1q'],
	['width', '10PX', '10px'],
	['width', '1vmin', '1vmin'],
	['width', '1cqi', '1cqi'],
	['line-height', '1.5', '1.5'],
	['line-height', '-1', null],
	['z-index', '10', '10'],
	['z-index', '-3', '-3'],
	['z-index', '1.5', null],
	['z-index', '1e1', null],
	['order', 'calc(1 + 2)', 'calc((1 + 2))'],
	['font-weight', '1000', '1000'],
	['font-weight', '0', null],
	['font-weight', '1001', null],
	['opacity', '50%', '50%'],
	['opacity', 'calc(50%)', 'calc(50%)'],
	['flex-grow', '2', '2'],
	['transition-duration', '.5s, 200ms', '0.5s, 200ms'],
	['transition-duration', '-1s', null],
	['font-style', 'oblique 10deg', 'oblique 10deg'],
	// An angle takes a unitless zero only where its grammar says <zero> (CSS Values 4).
	['font-style', 'oblique 0', null],
	// calc() and friends.
	['width', 'calc(100% - 2 * 1rem)', 'calc((100% + (-1 * (2 * 1rem))))'],
	['width', 'calc(1px+2px)', null],
	['width', 'calc(1px -2px)', null],
	['width', 'calc(1px - 2px)', 'calc((1px + (-1 * 2px)))'],
	['width', 'calc((1px + 2px) * 3)', 'calc(((1px + 2px) * 3))'],
	['width', 'calc(1px * 2px)', null],
	['width', 'calc(2 / 1px)', null],
	['width', 'calc(1px / 2)', 'calc((1px * (1 / 2)))'],
	['width', 'calc(1px + 1)', null],
	['width', 'calc(1px + 1s)', null],
	['width', 'calc(10px + 5%)', 'calc((10px + 5%))'],
	['border-width', 'calc(10px + 5%)', null],
	['width', 'calc(pi * 1px)', 'calc((pi * 1px))'],
	['width', 'calc(infinity * 1px)', 'calc((infinity * 1px))'],
	['width', 'clamp(1px, 50%, 10em)', 'clamp(1px, 50%, 10em)'],
	['width', 'clamp(none, 50%, none)', 'clamp(none, 50%, none)'],
	['width', 'clamp(1px, 2px)', null],
	['width', 'max(1px)', 'max(1px)'],
	['width', 'max()', null],
	['width', 'round(up, 15px, 10px)', 'round(up, 15px, 10px)'],
	['width', 'round(15px)', null],
	['opacity', 'round(1.5)', 'round(1.5)'],
	['width', 'mod(15px, 10px)', 'mod(15px, 10px)'],
	['width', 'calc(1px * sign(10px - 1em))', 'calc((1px * sign((10px + (-1 * 1em)))))'],
	['width', 'calc(1px * sin(45deg))', 'calc((1px * sin(45deg)))'],
	['width', 'calc(1px * sin(1px))', null],
	[
		'transition-duration',
		'calc(atan2(1px, 2px) / 1deg * 1s)',
		'calc((atan2(1px, 2px) * (1 / 1deg) * 1s))',
	],
	['transition-duration', 'calc(1s * 1deg)', null],
	['width', 'calc(1px * pow(2, 3))', 'calc((1px * pow(2, 3)))'],
	['width', 'calc(1px * pow(2px, 3))', null],
	['width', 'calc(10px / 2px * 1px)', 'calc((10px * (1 / 2px) * 1px))'],
	['width', 'calc(1px', 'calc(1px)'],
	// Colors.
	['color', 'RED', 'red'],
	['color', 'currentColor', 'currentcolor'],
	['color', 'CanvasText', 'canvastext'],
	['color', 'notacolor', null],
	['color', '#abcd', 'rgba(170, 187, 204, 0.866667)'],
	['color', '#aabbccdd', 'rgba(170, 187, 204, 0.866667)'],
	['color', '#abcde', null],
	['color', '#ggg', null],
	['color', 'rgb(1, 2, 3)', 'rgb(1, 2, 3)'],
	['color', 'rgb(1 2 3 / 0.5)', 'rgba(1, 2, 3, 0.5)'],
	['color', 'rgba(1, 2, 3)', 'rgb(1, 2, 3)'],
	['color', 'rgb(1, 2 3)', null],
	['color', 'rgb(10%, 20, 30%)', null],
	['color', 'rgb(10% 20 30%)', 'rgb(26, 20, 77)'],
	['color', 'rgb(300 -1 0)', 'rgb(255, 0, 0)'],
	['color', 'rgb(1 2 3 4)', null],
	['color', 'rgb(1 2 3 /)', null],
	['color', 'rgb(none 2 3)', 'color(srgb none 0.007843 0.011765)'],
	['color', 'rgb(none, 2, 3)', null],
	['color', 'rgb(calc(255 / 2) 0 0)', 'rgb(128, 0, 0)'],
	['color', 'rgb(calc(infinity) 0 0)', 'rgb(255, 0, 0)'],
	['color', 'rgb(calc(1px) 0 0)', null],
	['color', 'hsl(120deg 100% 50%)', 'rgb(0, 255, 0)'],
	['color', 'hsl(0.5turn 100% 50%)', 'rgb(0, 255, 255)'],
	['color', 'hsl(120, 100, 50)', null],
	['color', 'hsl(120 100 50)', 'rgb(0, 255, 0)'],
	['color', 'hsla(120 100% 50% / .5)', 'rgba(0, 255, 0, 0.5)'],
	['color', 'hsl(none 100% 50%)', 'hsl(none 100% 50%)'],
	['color', 'hwb(0 0% 0%)', 'rgb(255, 0, 0)'],
	['color', 'hwb(0 60% 60%)', 'rgb(128, 128, 128)'],
	['color', 'hwb(0, 0%, 0%)', null],
	['color', 'lab(50% 50% -20%)', 'lab(50 62.5 -25)'],
	['color', 'lab(150 0 0)', 'lab(100 0 0)'],
	['color', 'lch(50 -10 400deg)', 'lch(50 0 40)'],
	['color', 'oklab(50% 0.1 -0.1)', 'oklab(0.5 0.1 -0.1)'],
	['color', 'oklch(1.5 0.4 -90)', 'oklch(1 0.4 270)'],
	['color', 'color(display-p3 1 0 0)', 'color(display-p3 1 0 0)'],
	['color', 'color(xyz 0.5 50% none / 0.2)', 'color(xyz-d65 0.5 0.5 none / 0.2)'],
	['color', 'color(lab 1 0 0)', null],
	['color', 'color-mix(in srgb, red, blue)', 'color-mix(in srgb, red, blue)'],
	['color', 'color-mix(red, 30% blue)', 'color-mix(red 70%, blue 30%)'],
	['color', 'color-mix(in lch longer hue, red, blue)', 'color-mix(in lch longer hue, red, blue)'],
	['color', 'color-mix(in srgb longer hue, red, blue)', null],
	['color', 'color-mix(in srgb, red 101%, blue)', null],
	['color', 'color-mix(in srgb, red 10% 20%, blue)', null],
	['color', 'color-mix(in srgb red, blue)', null],
	['color', 'light-dark(red)', null],
	['color', 'light-dark(red, light-dark(blue, green))', 'light-dark(red, light-dark(blue, green))'],
	['color', 'rgb(calc(1em / 1px) 0 0)', 'rgb(calc((1em * (1 / 1px))) 0 0)'],
	// Keywords, CSS-wide keywords, substitution.
	['display', 'Flex', 'flex'],
	['display', 'inline flex', 'inline flex'],
	['display', 'flex inline', 'flex inline'],
	['display', 'flex flex', null],
	['display', 'list-item block flow', 'list-item block flow'],
	['display', 'auto', null],
	['color', 'inherit', 'inherit'],
	['width', 'INITIAL', 'initial'],
	['--x', 'unset', 'unset'],
	['width', 'revert-layer', 'revert-layer'],
	['width', 'inherit 1px', null],
	['width', 'var(--w)', 'var(--w)'],
	['width', 'calc(var(--w) + 1px)', 'calc(var(--w) + 1px)'],
	// CSS Variables 2: var()'s first argument is checked at computed-value time.
	['width', 'var(w)', 'var(w)'],
	['width', 'var(--w, a ! b)', null],
	['width', 'var(--w, (!))', 'var(--w, (!))'],
	['--x', 'var(--w, !)', null],
	['--', 'a', null],
	['width', 'env(safe-area-inset-left, 1px)', 'env(safe-area-inset-left, 1px)'],
	['color', 'var(--a) var(--b)', 'var(--a) var(--b)'],
	['--x', '', ''],
	['--x', '  { a: b } [1] (2) ', '{ a: b } [1] (2)'],
	['--x', 'a)', null],
	['--CaseKept', 'Foo', 'Foo'],
	['width', '', null],
	// Strings, urls, lists, shorthands.
	['font-family', '"Fira Code", monospace', '"Fira Code", monospace'],
	['font-family', 'Fira Code, sans-serif', 'Fira Code, sans-serif'],
	['font-family', 'initial, serif', null],
	['font-family', 'a,', null],
	['content', '"a" attr(x)', '"a" attr(x)'],
	['content', '"\\41"', '"A"'],
	['background-image', 'url(a.png)', 'url("a.png")'],
	['background-image', 'url("a b.png"), none', 'url("a b.png"), none'],
	['background-image', 'linear-gradient(red, blue)', 'linear-gradient(red, blue)'],
	['background-image', 'foo(red)', null],
	['border', '1px solid red', '1px solid red'],
	['border', 'red 1px', 'red 1px'],
	['border', 'solid solid', null],
	['border-radius', '1px 2px / 3px', '1px 2px / 3px'],
	[
		'box-shadow',
		'0 0 2px rgb(0 0 0 / .5), inset 1px 1px red',
		'0px 0px 2px rgba(0, 0, 0, 0.5), inset 1px 1px red',
	],
	['box-shadow', '1px', null],
	['font', 'bold 12px/1.5 "Fira Code", monospace', 'bold 12px / 1.5 "Fira Code", monospace'],
	['font', '12px', null],
	['flex', '1 0 auto', '1 0 auto'],
	['flex', 'none', 'none'],
	['flex', '1 1 1 1', null],
	['gap', '1px 2px', '1px 2px'],
	['aspect-ratio', '16 / 9', '16 / 9'],
	['aspect-ratio', 'auto 1', 'auto 1'],
	['transition', 'opacity 1s ease-in 2s, color 3s', 'opacity 1s ease-in 2s, color 3s'],
	['transition', '1s 2s 3s', null],
	['grid-row', 'auto / span', null],
	['container-name', 'a b', 'a b'],
	['container-name', 'a none', null],
	[
		'transition-timing-function',
		'cubic-bezier(.1, .2, .3, .4), steps(4, jump-end)',
		'cubic-bezier(0.1, 0.2, 0.3, 0.4), steps(4, jump-end)',
	],
	['transition-timing-function', 'steps(0)', null],
	['transform', 'translate(10px, 20%) rotate(45deg)', 'translate(10px, 20%) rotate(45deg)'],
	['grid-template-columns', 'repeat(2, minmax(0, 1fr)) [end]', 'repeat(2, minmax(0px, 1fr)) [end]'],
	['grid-area', '1 / span 2 / auto / foo', '1 / span 2 / auto / foo'],
	['grid-row', 'span', null],
	['width', 'fit-content(10px)', 'fit-content(10px)'],
	['width', 'fit-content(red)', null],
	['cursor', 'url(a.cur) 1 2, pointer', 'url("a.cur") 1 2, pointer'],
	['overflow', 'hidden scroll', 'hidden scroll'],
	['overflow', 'hidden scroll auto', null],
	['container', 'sidebar / inline-size', 'sidebar / inline-size'],
	['text-decoration', 'underline dotted red', 'underline dotted red'],
	['place-items', 'center start', 'center start'],
	['align-items', 'safe center', 'safe center'],
	['align-items', 'first baseline', 'first baseline'],
	['all', 'red', null],
	['all', 'initial', 'initial'],
	['nonsense', '1px', null],
];

describe('compileValue', () => {
	const x = valueProbe();
	it.each(CASES)('%s: %s', (property, value, expected) => {
		expect(css(compile(x, `${property}: ${value}`))).toBe(expected ?? '(invalid)');
	});

	it('writes typed records', () => {
		expect(compile(x, `width: 1.5PX`)).toEqual({
			kind: 'num',
			value: 1.5,
			unit: 'px',
			int: false,
		});
		expect(compile(x, `z-index: 3`)).toEqual({ kind: 'num', value: 3, unit: '', int: true });
		expect(compile(x, `width: 0`)).toEqual({ kind: 'num', value: 0, unit: 'px', int: true });
		expect(compile(x, `font-family: Foo`)).toEqual({ kind: 'keyword', name: 'Foo' });
		expect(compile(x, `display: FLEX`)).toEqual({ kind: 'keyword', name: 'flex' });
		expect(compile(x, `color: Inherit`)).toEqual({ kind: 'wide', name: 'inherit' });
		expect(compile(x, `color: Red`)).toEqual({
			kind: 'color',
			space: 'srgb',
			channels: [1, 0, 0],
			alpha: 1,
			none: 0,
			legacy: true,
			name: 'red',
		});
		expect(compile(x, `color: lch(none 10 20 / none)`)).toEqual({
			kind: 'color',
			space: 'lch',
			channels: [0, 10, 20],
			alpha: 0,
			none: 0b1001,
			legacy: false,
		});
		expect(compile(x, `width: calc(1px + 2%)`)).toEqual({
			kind: 'math',
			op: 'calc',
			type: 1 | 8,
			strategy: 0,
			args: [
				{
					kind: 'math',
					op: 'sum',
					type: 1 | 8,
					strategy: 0,
					args: [
						{ kind: 'num', value: 1, unit: 'px', int: true },
						{ kind: 'num', value: 2, unit: '%', int: true },
					],
				},
			],
		});
		expect(compile(x, `width: calc(e * 1px)`)).toMatchObject({
			args: [{ op: 'product', args: [{ kind: 'num', value: Math.E, constant: 'e' }, {}] }],
		});
		expect(compile(x, `width: 1foo`)).toBeNull();
		expect(compile(x, `transform: scale(2) rotate(1turn)`)).toMatchObject({
			kind: 'list',
			items: [
				{ kind: 'func', name: 'scale', args: [{ value: 2 }] },
				{ kind: 'func', name: 'rotate', args: [{ unit: 'turn' }] },
			],
		});
		expect(compile(x, `transform: scale(2) foo(1)`)).toBeNull();
		expect(css(compile(x, `color: rgb(calc(1em / 1px) 0 0)`))).toBe(
			'rgb(calc((1em * (1 / 1px))) 0 0)',
		);
		expect(compile(x, `--x:  a /* c */ b `)).toEqual({ kind: 'unparsed', text: 'a /* c */ b' });
	});

	it('keeps records valid after the tokens are gone', () => {
		const y = valueProbe();
		const r = y.probeValue(input(y, 'font-family: "Fira Code", Mono'));
		const before = decode(y, r);
		y.tokenize(input(y, 'something: else; entirely { different }'.repeat(50)));
		expect(decode(y, r)).toEqual(before);
		expect(css(before)).toBe('"Fira Code", Mono');
	});

	it('leaves nothing behind when a value is invalid', () => {
		const y = valueProbe();
		y.probeValue(input(y, 'width: 1px'));
		const len = y.regionLen(7);
		expect(y.probeValue(input(y, 'box-shadow: 1px 2px 3px 4px red red'))).toBe(-1);
		expect(y.probeValue(input(y, 'color: color-mix(in srgb, rgb(1 2 3), rgb(4 5 6) 200%)'))).toBe(
			-1,
		);
		expect(y.regionLen(7)).toBe(len);
	});

	it('accepts every declaration in the corpus but `padding: 0 auto`', () => {
		const corpus = readFileSync(new URL('../corpus/synthetic.css', import.meta.url), 'utf8');
		const decls = [...corpus.matchAll(/([a-z-]+)\s*:\s*([^;{}]+?)\s*(?:;|})/g)].filter(
			([, , v]) => !/^[\w-]+\)|^hover|^nth/.test(v!),
		);
		const rejected = new Set(
			decls
				.filter(([, p, v]) => compile(x, `${p!}: ${v!}`) === null)
				.map(([, p, v]) => `${p}: ${v}`),
		);
		expect(decls.length).toBeGreaterThan(1000);
		expect([...rejected]).toEqual(['padding: 0 auto']);
	});
});

describe('declSupported', () => {
	const x = valueProbe();
	it.each([
		['color', 'red', true],
		['COLOR', 'red', true],
		['color', 'redd', false],
		['width', 'calc(1px + 2%)', true],
		['width', 'var(--x)', true],
		['--anything', '{}', true],
		['--x', ')', false],
		['not-a-property', '1px', false],
		['display', 'inline flex', true],
		['padding', '0 auto', false],
	] as const)('%s: %s is %s', (property, value, expected) => {
		expect(supports(x, `${property}: ${value}`)).toBe(expected);
	});

	it('writes nothing', () => {
		const y = valueProbe();
		supports(y, 'color: color-mix(in srgb, red, blue)');
		expect(y.regionLen(7)).toBe(0);
	});
});

describe('property table', () => {
	it('is what scripts/gen/values.mjs writes', async () => {
		const { generate } = await import('../scripts/gen/values.mjs');
		for (const [url, text] of generate() as [URL, string][])
			expect(readFileSync(url, 'utf8')).toBe(text);
	});

	const x = valueProbe();
	// The regions are placed by the first inbuf.
	input(x, ' ');
	const count = x.probePropCount();
	const names = Array.from({ length: count }, (_, p) => atomText(x, x.probePropName(p)));
	const id = (name: string) => names.indexOf(name);

	it('names its properties, custom properties first', () => {
		expect(count).toBeGreaterThan(200);
		expect(names[0]).toBe('--');
		expect(new Set(names).size).toBe(count);
		for (const name of [
			'color',
			'display',
			'margin',
			'padding-top',
			'z-index',
			'gap',
			'container-type',
		]) {
			expect(id(name)).toBeGreaterThan(0);
		}
	});

	it('marks inherited properties', () => {
		const inherited = names.filter((_, p) => x.probePropInherited(p) === 1);
		for (const name of [
			'color',
			'font-size',
			'font-family',
			'visibility',
			'white-space-collapse',
			'cursor',
			'line-height',
		]) {
			expect(inherited).toContain(name);
		}
		for (const name of [
			'width',
			'display',
			'margin-top',
			'background-color',
			'opacity',
			'border-top-color',
		]) {
			expect(inherited).not.toContain(name);
		}
	});

	it('gives each longhand an initial value its own grammar accepts', () => {
		const bad: string[] = [];
		let longhands = 0;
		for (let p = 1; p < count; p++) {
			const r = x.probeInitial(p);
			if (r === -1) continue;
			longhands++;
			const initial = decode(x, r);
			const text = css(initial);
			const parsed = compile(x, `${names[p]!}: ${text}`);
			if (parsed === null || css(parsed) !== text)
				bad.push(`${names[p]}: ${text} => ${css(parsed)}`);
		}
		expect(bad).toEqual([]);
		expect(longhands).toBeGreaterThan(150);
	});

	it('compiles every grammar', () => {
		// A value no grammar accepts walks every alternative of every grammar.
		for (const name of names.slice(1)) expect(compile(x, `${name}: )`)).toBeNull();
	});
});

// WPT's css-color and css-values parsing tests as case lists (test/values.ts's mineWpt), kept in values-wpt.json.
// Set WPT_DIR to a wpt checkout's css directory to regenerate it.
const SNAPSHOT = new URL('./values-wpt.json', import.meta.url);
const WPT_DIRS = ['css-color/parsing', 'css-values'];
// Features the engine doesn't parse yet: color layers (CSS Color 6), sibling-index(), progress(), random(), *-mix()
// other than color-mix(), and typed arithmetic beyond Values 3 products.
const UNSUPPORTED = /sibling-|color-layers|progress\(|random|(?<!color)-mix\(/;
// Serializations this file's css() doesn't follow: relative colors, alpha() and contrast-color() (CSSOM's color.ts
// serializes those, and the WPT runner checks them).
const SERIALIZED_ELSEWHERE = /\bfrom\b|alpha\(|contrast-color/;
// Cases where this WPT snapshot predates CSS Color 5: equal color-mix() percentages above 100% / N are dropped
// (§9.1, "they are all equal to each other and greater than 100% / N").
const SPEC_NEWER = new Set(['color-mix(in srgb, red 75%,       blue 75%)']);
// Values whose grammar here is approximate (generic functions), so they accept what WPT rejects.
const APPROXIMATE = /gradient\(|hue-rotate\(|rotate\(/;

describe.runIf(process.env.WPT_DIR)('WPT snapshot', () => {
	it('regenerates values-wpt.json', () => {
		const dir = process.env.WPT_DIR!;
		const cases: WptCase[] = [];
		for (const sub of WPT_DIRS) {
			for (const f of readdirSync(`${dir}/${sub}`)
				.filter((n) => n.endsWith('.html'))
				.sort()) {
				cases.push(...mineWpt(`${sub}/${f}`, readFileSync(`${dir}/${sub}/${f}`, 'utf8')));
			}
		}
		// One case per line, as [file, property, value, valid, expected?], so diffs stay readable.
		const rows = cases.map((c) =>
			JSON.stringify([
				c.file,
				c.property,
				c.value,
				c.valid,
				...(c.expected === undefined ? [] : [c.expected]),
			]),
		);
		writeFileSync(SNAPSHOT, `[\n${rows.join(',\n')}\n]\n`);
	});
});

function closeEnough(got: string, want: string): boolean {
	const num = /([-+]?[\d.]+(?:e[-+]?\d+)?)/;
	const a = got.split(num);
	const b = want.split(num);
	if (a.length !== b.length) return false;
	return a.every((s, i) => {
		if (i % 2 === 0) return s === b[i];
		const y = Number(b[i]);
		return Math.abs(Number(s) - y) <= Math.max(0.011, 0.006 * Math.abs(y));
	});
}

describe.runIf(existsSync(SNAPSHOT))('WPT parsing cases', () => {
	const x = valueProbe();
	type Row = [string, string, string, boolean, string?];
	const rows = existsSync(SNAPSHOT) ? (JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Row[]) : [];
	const all = rows.map(([file, property, value, valid, expected]): WptCase => ({
		file,
		property,
		value,
		valid,
		expected,
	}));
	const known = (c: WptCase) => compile(x, `${c.property}: initial`) !== null;
	const cases = all.filter(
		(c) =>
			!UNSUPPORTED.test(c.value) && !(c.valid === false && APPROXIMATE.test(c.value)) && known(c),
	);

	it(`accepts and rejects as WPT does (${cases.length} of ${all.length} cases)`, () => {
		const wrong = cases
			.filter((c) => (compile(x, `${c.property}: ${c.value}`) !== null) !== c.valid)
			.map((c) => `${c.file}: ${c.valid ? 'valid' : 'invalid'} ${c.property}: ${c.value}`);
		expect(wrong).toEqual([]);
		expect(cases.length).toBeGreaterThan(1000);
	});

	it('resolves colors to the values WPT expects', () => {
		const colors = cases.filter(
			(c) =>
				c.valid &&
				c.property === 'color' &&
				c.expected &&
				!c.expected.includes('calc(') &&
				!SERIALIZED_ELSEWHERE.test(c.value) &&
				!SPEC_NEWER.has(c.value),
		);
		const wrong = colors
			.map((c) => [c, css(compile(x, `${c.property}: ${c.value}`) as Value)] as const)
			.filter(([c, got]) => !closeEnough(got, c.expected!))
			.map(([c, got]) => `${c.value}: ${got}, expected ${c.expected}`);
		expect(wrong).toEqual([]);
		expect(colors.length).toBeGreaterThan(600);
	});
});
