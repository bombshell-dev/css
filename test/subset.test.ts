// Spike (scripts/strip/): two engines through the public API, which must give the same answers. SUBSET_SHIPS and
// SUBSET_FULL name the two wasm files: a stripped engine and the engine compiled with the same groups cut from source
// (SUBSET_CUT names them), or the seamed engine and the one scripts/build.sh ships. Skipped without SUBSET_SHIPS.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GROUPS } from '../scripts/strip/groups.mjs';
import { State, StyleDocument } from '../src/index.ts';
import { engineAt } from '../scripts/engine-at.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const ENVIRONMENT = { width: 800, height: 600 };
type Document = typeof StyleDocument;
const SHIPS = process.env.SUBSET_SHIPS;
const SUBSET_CUT = new Set((process.env.SUBSET_CUT ?? '').split('|').filter(Boolean));
const engineOf = async (wasm: string) =>
	((await import(`${engineAt({ wasm })}/index.ts`)) as typeof import('../src/index.ts')).StyleDocument;
const ENGINES = {
	ships: SHIPS ? await engineOf(SHIPS) : StyleDocument,
	full: process.env.SUBSET_FULL ? await engineOf(process.env.SUBSET_FULL) : StyleDocument,
};

const attr = (localName: string, value: string) => ({ name: localName, namespace: null, prefix: null, localName, value });

/** html > main > count elements with classes `x` and `x0`, `x1`, ... */
function page(Engine: Document, { css = '', count = 1 }: { css?: string; count?: number } = {}) {
	const d = new Engine({ environment: ENVIRONMENT });
	d.addStyleSheet(css);
	const html = d.tree.createElement('html', HTML, []);
	d.tree.insert(0, html, null);
	const parent = d.tree.createElement('main', HTML, []);
	d.tree.insert(html, parent, null);
	const els = Array.from({ length: count }, (_, i) => {
		const el = d.tree.createElement('div', HTML, [attr('class', `x x${i}`), attr('lang', 'en')]);
		d.tree.insert(parent, el, null);
		return el;
	});
	return { d, els, parent };
}

/** engine/values-data.zena's property table by name: a longhand's initial value, a shorthand's longhands. */
function readTable() {
	const data = readFileSync(new URL('../engine/values-data.zena', import.meta.url), 'utf8');
	const addresses = [...data.matchAll(/^export let (?!PID_)(\w+): i32 = (\d+);/gm)].map((m) => [m[1]!, Number(m[2])] as const);
	const base = Math.min(...addresses.map((a) => a[1]));
	const props = addresses.find((a) => a[0] === 'PROPS')![1] - base;
	const stored = data.slice(data.indexOf("let TABLE = '") + 13 + props);
	const lines = Array.from(stored.slice(0, stored.indexOf('\u0100')), (c) => String.fromCharCode(c.charCodeAt(0) & 0xff))
		.join('')
		.split('\n')
		.filter(Boolean);
	return new Map(
		lines.map((line) => {
			const [name, , initial, expansion, ...grammar] = line.split(';');
			return [name!, { initial: initial!, longhands: expansion!.split(' ').slice(1), grammar: grammar.join(';') }];
		}),
	);
}
const table = readTable();
const PROPERTIES = [...table.keys()].filter((name) => !name.startsWith('<') && name !== '--' && name !== 'all');
const LONGHANDS = PROPERTIES.filter((name) => table.get(name)!.longhands.length === 0);
const isLonghand = new Set(LONGHANDS);
const longhandsOf = (name: string): string[] =>
	isLonghand.has(name) ? [name] : (table.get(name)?.longhands ?? []).flatMap(longhandsOf);

/** The keywords a property's grammar names, through the rules and properties it refers to. */
function keywordsOf(name: string, seen = new Set<string>()): Set<string> {
	const out = new Set<string>();
	if (seen.has(name)) return out;
	seen.add(name);
	const grammar = table.get(name)?.grammar ?? '';
	for (const [, quoted, rule] of grammar.matchAll(/<(?:'([\w-]+)'|([\w-]+(?:\(\))?))[^>]*>/g)) {
		for (const k of keywordsOf(quoted ?? `<${rule}>`, seen)) out.add(k);
	}
	for (const [word] of grammar.replaceAll(/<[^>]*>/g, ' ').matchAll(/(?<![\w(-])[a-z][a-z-]*(?![\w(-])/g)) out.add(word);
	return out;
}

const VALUES = `
	0|1|2.5|-1|1px|0.5em|2rem|10%|-3px|calc(1px + 2em)|calc(10% - 1px)|min(10%, 3px)|clamp(1px, 2em, 9px)|50cqw|2vw
	round(up, 5.2px, 2px)|mod(7px, 4px)|calc(pow(2, 3) * 1px)|hypot(3px, 4px)|calc(sqrt(16))|calc(log(8, 2))|abs(-2px)
	90deg|0.25turn|200ms|1s|1px 2px|1px 2px 3px|1px 2px 3px 4px|10% 20%|auto 1px|1 2|1 1 0|2 1 10px|1 / 3|span 2|a / b
	red|#0f08|rgb(1 2 3 / 50%)|rgb(10%, 20%, 30%)|hsl(120 50% 50%)|hwb(40 10% 20%)|oklch(0.7 0.1 200)|oklab(0.5 0.1 -0.1)
	color-mix(in srgb, red, blue)|color-mix(in oklab, red 20%, blue)|color-mix(in oklch longer hue, red, blue)
	color-mix(in hsl, red, lime)|color-mix(in xyz, red, blue)|color-mix(in srgb-linear, red, blue)|light-dark(red, blue)
	color-mix(in lab, red, blue)|color-mix(in lch longer hue, red, blue)|lab(50 1 2)|lch(50 10 20)|rgb(calc(1) 2 3)
	-ansi-cyan|canvastext|currentcolor|red blue|1px solid red|thin dotted|solid|2px dashed -ansi-red|medium none
	url(a.png)|linear-gradient(red, blue)|linear-gradient(in oklab, red 10%, blue)|linear-gradient(45deg, red, blue 50%)
	radial-gradient(circle at top, red, blue)|conic-gradient(from 45deg, red, blue)|repeating-linear-gradient(red, blue 2px)
	linear-gradient(in hsl longer hue, red, blue)|url(a.png) no-repeat center / cover|red url(a.png)|top left|center 10px
	1px 2px red|1px 2px 3px 4px blue, inset 0 0 1px|blur(2px)|brightness(50%) blur(1px)|drop-shadow(1px 1px red)
	translate(1px, 50%)|rotate(45deg) scale(2)|rotate3d(1, 1, 0, 45deg)|matrix(1, 0, 0, 1, 2, 3)|translateX(1px)|x 45deg|1 2 3
	perspective(10px) rotateY(20deg)|matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)|scale(2) translate(1px)|0.5 2
	circle(50%)|inset(1px round 2px)|polygon(0 0, 100% 0, 50% 50%)|ellipse(1px 2px at center)|path("M0 0L1 1")
	1fr 2fr|repeat(3, 1fr)|minmax(1px, 1fr) auto|[a] 1px [b] 2px|repeat(auto-fill, 10px)|"a b" "c d"
	"a b" 1px "c d" 2px / 1fr 1fr|auto-flow / 1fr|1px / 2px|row dense|"x"|"x" counter(a)|counter(a, decimal)|a|a b|a 1 b 2
	foo, "Bar Baz", serif|italic bold 12px/1.5 serif|bold 2em x|12px/1 a, b|underline dotted red|a 1s linear infinite
	a 1s ease-in 200ms both, b 2s|cubic-bezier(0.1, 0.2, 0.3, 1)|steps(3, jump-start)|linear(0, 0.5 20%, 1)|width 1s|all 0s
	opacity 200ms ease-out, color 1s|size layout|a / inline-size|inline-size|fit-content(10px)|max-content|2 "…"|3 auto
	var(--v)|var(--none, 2px)|var(--none)|calc(var(--v) + 1px)|anchor(bottom)|anchor(--a top, 2px)|anchor-size(width)
`
	.split(/[|\n]/)
	.map((v) => v.trim())
	.filter(Boolean);

const valuesOf = (name: string) => [...new Set([...keywordsOf(name), ...VALUES, table.get(name)!.initial])];

/** A seeded generator: integers below n, picks and chances. */
function rng(seed: number) {
	let s = seed >>> 0;
	const next = () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
	const int = (n: number) => Math.floor(next() * n);
	return { int, chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]) => xs[int(xs.length)]! };
}
type Rng = ReturnType<typeof rng>;

const TAGS = ['div', 'p', 'span', 'a', 'section', 'input', 'ul', 'li', 'h1'];
const CLASSES = ['a', 'b', 'c', 'x-y', 'x-z'];

/** A random tree under a fresh document's root, the same for every engine given the same seed. */
function randomTree(d: InstanceType<Document>, r: Rng) {
	const html = d.tree.createElement('html', HTML, []);
	d.tree.insert(0, html, null);
	const all = [html];
	const grow = (parent: number, depth: number) => {
		const n = depth > 3 ? 0 : 1 + r.int(4);
		for (let i = 0; i < n; i++) {
			const attrs = [];
			if (r.chance(0.6)) attrs.push(attr('class', Array.from({ length: 1 + r.int(2) }, () => r.pick(CLASSES)).join(' ')));
			if (r.chance(0.2)) attrs.push(attr('id', r.pick(['one', 'two'])));
			if (r.chance(0.2)) attrs.push(attr('lang', r.pick(['en', 'en-US', 'de'])));
			if (r.chance(0.2)) attrs.push(attr('data-k', r.pick(['v', 'v w', 'w-v'])));
			if (r.chance(0.15)) attrs.push(attr('style', randomDeclarations(r)));
			const el = d.tree.createElement(r.pick(TAGS), HTML, attrs);
			d.tree.insert(parent, el, null);
			all.push(el);
			grow(el, depth + 1);
		}
	};
	grow(html, 0);
	return all;
}

const SIMPLE = [
	'*', 'div', 'p', '.a', '.b', '#one', '[class]', '[data-k=v]', '[data-k~=v]', '[lang|=en]', '[class^=x]', '[class$=y]',
	'[class*=-]', ':first-child', ':last-child', ':only-child', ':empty', ':root', ':nth-child(2n+1)', ':nth-last-child(2)',
	':nth-of-type(odd)', ':first-of-type', ':last-of-type', ':only-of-type', ':is(p, .a)', ':where(div)', ':not(.b)',
	':has(> p)', ':has(.c)', ':checked', ':disabled', ':read-only', ':placeholder-shown', '.x-*', ':hover', ':focus',
];
const COMBINATORS = [' ', ' > ', ' + ', ' ~ '];
function randomSelector(r: Rng): string {
	const compound = () => Array.from({ length: 1 + r.int(2) }, () => r.pick(SIMPLE)).join('');
	let s = compound();
	for (let i = r.int(3); i > 0; i--) s += r.pick(COMBINATORS) + compound();
	return s;
}

const CUSTOMS = ['--a', '--b', '--c'];
function randomDeclarations(r: Rng): string {
	return Array.from({ length: 1 + r.int(4) }, () => {
		if (r.chance(0.2)) return `${r.pick(CUSTOMS)}: ${r.pick(['1px', 'red', 'var(--a)', 'var(--b, 2px)', '3', 'calc(1px + 1em)'])}`;
		const name = r.pick(PROPERTIES);
		const value = r.chance(0.15) ? r.pick(['var(--a)', 'var(--c, 1px)', 'var(--b)']) : r.pick(valuesOf(name));
		return `${name}: ${value}${r.chance(0.1) ? ' !important' : ''}`;
	}).join('; ');
}
function randomSheet(r: Rng): string {
	const rule = () => `${randomSelector(r)} { ${randomDeclarations(r)} }`;
	const rules = Array.from({ length: 2 + r.int(6) }, () => {
		const k = r.int(10);
		if (k === 0) return `@media (min-width: ${r.int(800)}px) { ${rule()} }`;
		if (k === 1) return `@media (width > ${r.int(800)}px) and (prefers-color-scheme: dark) { ${rule()} }`;
		if (k === 2) return `@supports (display: grid) { ${rule()} }`;
		if (k === 3) return `@layer l${r.int(2)} { ${rule()} }`;
		if (k === 4) return `@container (min-width: 10px) { ${rule()} }`;
		return rule();
	});
	return rules.join('\n');
}

const run = SHIPS ? describe : describe.skip;

run('two engines', () => {
	it('computes the same value for every property', () => {
		const wrong: string[] = [];
		let same = 0;
		for (const name of PROPERTIES) {
			const values = valuesOf(name);
			const css = `main { --v: 4px } ${values.map((v, i) => `.x${i} { ${name}: ${v} }`).join('\n')}`;
			const longhands = longhandsOf(name);
			const [ships, whole] = Object.values(ENGINES).map((Engine) => page(Engine, { css, count: values.length }));
			const text = (p: typeof ships, i: number) => {
				const style = p!.d.computedStyle(p!.els[i]!);
				return longhands.map((l) => style.getPropertyValue(l)).join(' | ');
			};
			values.forEach((value, i) => {
				const got = text(ships, i);
				const want = text(whole, i);
				if (got === want) same++;
				else wrong.push(`${name}: ${value}\n  ships ${got}\n  full  ${want}`);
			});
		}
		expect(wrong.slice(0, 20).join('\n')).toBe('');
		expect(same).toBeGreaterThan(20_000);
	}, 300_000);

	it('restyles random documents the same', () => {
		const names = [...LONGHANDS, ...CUSTOMS];
		for (let i = 0; i < 300; i++) {
			const styles = Object.values(ENGINES).map((Engine) => {
				const r = rng(4242 + i);
				const d = new Engine({
					environment: { width: 100 + r.int(900), colorScheme: r.chance(0.5) ? 'dark' : 'light' },
				});
				const css = [randomSheet(r), randomSheet(r)];
				d.addStyleSheet(css[0]!, { origin: 'user-agent' });
				d.addStyleSheet(css[1]!);
				const els = randomTree(d, r);
				return {
					css: css.join('\n'),
					out: els.flatMap((el) => {
						const style = d.computedStyle(el);
						return names.map((name) => `${el} ${name}: ${style.getPropertyValue(name)}`);
					}),
				};
			});
			const wrong = styles[0]!.out.flatMap((s, k) => (s === styles[1]!.out[k] ? [] : [`${s} | full ${styles[1]!.out[k]}`]));
			expect(wrong.slice(0, 5), `case ${i}\n${styles[0]!.css}`).toEqual([]);
		}
	}, 300_000);

	it('packs the same for tty, from any color space it takes', () => {
		const r = rng(91);
		const num = (lo: number, hi: number) => (lo + r.int(hi - lo + 1)).toString();
		const kept = (group: string) => !SUBSET_CUT.has(group);
		const color = () => {
			const a = r.chance(0.5) ? ` / ${num(0, 100)}%` : '';
			const forms = [
				kept('lab() and lch()') && `lab(${num(0, 100)} ${num(-125, 125)} ${num(-125, 125)}${a})`,
				kept('lab() and lch()') && `lch(${num(0, 100)} ${num(0, 150)} ${num(0, 360)}${a})`,
				kept('oklab() and oklch()') && `oklab(${num(0, 100)}% ${num(-100, 100)}% ${num(-100, 100)}%${a})`,
				kept('oklab() and oklch()') && `oklch(${num(0, 100)}% ${num(0, 100)}% ${num(0, 360)}${a})`,
				kept('hsl() and hwb()') && `hsl(${num(0, 360)} ${num(0, 100)}% ${num(0, 100)}%${a})`,
				`#${r.int(0x1000000).toString(16).padStart(6, '0')}`,
			].filter((f) => f !== false);
			return r.pick(forms);
		};
		const spaces = ['lab', 'lch', 'oklab', 'srgb'].filter((s) =>
			kept(s === 'srgb' ? '' : s.startsWith('ok') ? 'oklab() and oklch()' : 'lab() and lch()'),
		);
		const css = Array.from({ length: 300 }, (_, i) => {
			const mix = kept('color-mix()') ? `color-mix(in ${r.pick(spaces)}, ${color()} ${num(0, 100)}%, ${color()})` : color();
			return `.x${i} { color: ${color()}; background-color: ${mix}; border: 1px solid ${color()} }`;
		}).join('\n');
		const [ships, whole] = Object.values(ENGINES).map((Engine) => {
			const { d, els } = page(Engine, { css, count: 300 });
			return els.map((el) => Buffer.from(d.packedStyle(el)).toString('hex'));
		});
		expect(ships).toEqual(whole);
		expect(new Set(ships).size).toBeGreaterThan(290);
	});

	it('answers random selectors the same', () => {
		for (let i = 0; i < 60; i++) {
			const docs = Object.values(ENGINES).map((Engine) => {
				const d = new Engine();
				randomTree(d, rng(77 + i));
				return d;
			});
			const r = rng(7 + i);
			for (let k = 0; k < 40; k++) {
				const sel = Array.from({ length: 1 + r.int(2) }, () => randomSelector(r)).join(', ');
				const [ships, whole] = docs.map((d) => {
					try {
						return d.querySelectorAll(0, sel);
					} catch (error) {
						return (error as Error).name;
					}
				});
				expect(ships, sel).toEqual(whole);
			}
		}
	}, 120_000);

	it('matches form states the same', () => {
		const controls: [string, Record<string, string>, (string | null)?, number?][] = [
			['input', { placeholder: 'Name', required: '' }],
			['input', { placeholder: 'Name', required: '' }, 'Ada', State.UserInteracted],
			['input', { type: 'email' }, 'not an address', State.UserInteracted],
			['input', { type: 'number', min: '1', max: '5' }, '9'],
			['input', { type: 'number', min: '1', max: '5' }, '3'],
			['input', { type: 'checkbox', checked: '' }, null, State.Checked],
			['input', { type: 'checkbox' }, null, State.Indeterminate],
			['input', { readonly: '' }],
			['input', { disabled: '', required: '' }],
			['input', {}, 'x', State.ValidityFailed],
			['textarea', { placeholder: 'Notes' }],
			['button', { type: 'submit' }],
			['progress', {}],
		];
		const names =
			'read-only read-write placeholder-shown default indeterminate valid invalid in-range out-of-range required optional user-valid user-invalid'.split(
				' ',
			);
		const [ships, whole] = Object.values(ENGINES).map((Engine) => {
			const { d, parent } = page(Engine);
			const form = d.tree.createElement('form', HTML, []);
			d.tree.insert(parent, form, null);
			for (const [name, attrs, value = null, state = 0] of controls) {
				const el = d.tree.createElement(name, HTML, Object.entries(attrs).map(([k, v]) => attr(k, v)));
				d.tree.insert(form, el, null);
				if (value !== null) d.tree.setValue(el, value);
				if (state) d.tree.setState(el, state);
			}
			return names.map((n) => {
				try {
					return [n, d.querySelectorAll(0, `:${n}`)] as const;
				} catch (error) {
					return [n, (error as Error).name] as const;
				}
			});
		});
		expect(ships).toEqual(whole);
		const formsCut = SUBSET_CUT.has('form state pseudo-classes');
		for (const [name, found] of ships!) {
			if (formsCut) expect(found, name).toBe('SelectorError');
			else expect(found.length, name).toBeGreaterThan(0);
		}
	});

	it('animates the same', () => {
		const wrong: string[] = [];
		let same = 0;
		for (const name of LONGHANDS) {
			if (/^(?:animation|transition)/.test(name)) continue;
			const { d, els } = page(ENGINES.full, {
				css: VALUES.map((v, i) => `.x${i} { ${name}: ${v} }`).join('\n'),
				count: VALUES.length + 1,
			});
			const at = (i: number) => d.computedStyle(els[i]!).getPropertyValue(name);
			const none = at(VALUES.length);
			const valid = VALUES.filter((v, i) => !v.includes('var(') && at(i) !== none).slice(0, 24);
			const pairs = valid.flatMap((a, i) => [1, 2, 5].map((k) => [a, valid[(i + k) % valid.length]!] as const));
			if (pairs.length === 0) continue;
			for (const composite of ['replace', 'add', 'accumulate']) {
				const css = pairs
					.map(
						([a, b], i) =>
							`@keyframes k${i} { from { ${name}: ${a} } to { ${name}: ${b} } } .x${i} { ${composite === 'replace' ? '' : `${name}: ${a};`} animation: k${i} 1000ms linear both; animation-composition: ${composite} }`,
					)
					.join('\n');
				const frames = Object.values(ENGINES).map((Engine) => {
					const p = page(Engine, { css, count: pairs.length });
					p.d.setTime(0);
					p.d.update();
					return [0, 300, 700, 1000].map((t) => {
						p.d.setTime(t);
						p.d.update();
						return p.els.map((el) => p.d.computedStyle(el).getPropertyValue(name));
					});
				});
				pairs.forEach(([a, b], i) => {
					const [ships, whole] = frames.map((f) => f.map((s) => s[i]!));
					if (ships!.join() === whole!.join()) same++;
					else wrong.push(`${name}: ${a} -> ${b} (${composite})\n  ships ${ships!.join(' | ')}\n  full  ${whole!.join(' | ')}`);
				});
			}
		}
		expect(wrong.slice(0, 20).join('\n')).toBe('');
		expect(same).toBeGreaterThan(2000);
	}, 300_000);
});

// One case or more per group: css that uses the group, the property whose value tells, and its value without the
// group. Each case must give another value in the engine with nothing cut. `sized` gives the parent a 100px by 100px
// container size first.
type SystemCase = [css: string, property: string, without: string, sized?: boolean];
const SYSTEM_CASES: Record<keyof typeof GROUPS, SystemCase[]> = {
	'math functions': [
		['.x { width: 1px; width: calc(2px + 1em) }', 'width', '1px'],
		['.x { width: 1px; width: min(2px, 3px) }', 'width', '1px'],
		['.x { color: red; color: rgb(calc(1) 2 3) }', 'color', 'red'],
		['.x { width: 1px } @media (width > calc(1px)) { .x { width: 2px } }', 'width', '1px'],
	],
	'min(), max() and clamp()': [
		['.x { width: 1px; width: max(2px, 3px) }', 'width', '1px'],
		['.x { width: 1px; width: calc(clamp(1px, 2px, 3px) + 1px) }', 'width', '1px'],
		['.x { color: red; color: rgb(min(1, 2) 2 3) }', 'color', 'red'],
	],
	'round(), mod() and rem()': [
		['.x { width: 1px; width: round(up, 5px, 2px) }', 'width', '1px'],
		['.x { width: 1px; width: calc(mod(7px, 4px) + rem(7px, 4px)) }', 'width', '1px'],
	],
	'pow(), sqrt(), hypot(), log() and exp()': [
		['.x { width: 1px; width: calc(pow(2, 2) * 1px) }', 'width', '1px'],
		['.x { width: 1px; width: hypot(3px, 4px) }', 'width', '1px'],
		['.x { opacity: 0.5; opacity: calc(log(8, 2) + exp(0) + sqrt(4)) }', 'opacity', '0.5'],
	],
	'rgb() and rgba()': [
		['.x { color: red; color: rgb(0 0 255) }', 'color', 'red'],
		['.x { color: red; color: rgba(0, 0, 255, 0.5) }', 'color', 'red'],
	],
	'color space conversion': [
		['.x { color: red; color: lab(50 20 30) }', 'color', 'red'],
		['.x { color: red; color: hsl(240 100% 50%) }', 'color', 'red'],
	],
	'hsl() and hwb()': [
		['.x { color: red; color: hsl(240 100% 50%) }', 'color', 'red'],
		['.x { color: red; color: hwb(240 0% 0%) }', 'color', 'red'],
		['.x { color: red; color: color-mix(in hsl, blue, lime) }', 'color', 'red'],
	],
	'lab() and lch()': [
		['.x { color: red; color: lab(50 1 2) }', 'color', 'red'],
		['.x { color: red; color: lch(50 10 20) }', 'color', 'red'],
	],
	'oklab() and oklch()': [
		['.x { color: red; color: oklab(0.5 0.1 -0.1) }', 'color', 'red'],
		['.x { color: red; color: oklch(0.7 0.1 200) }', 'color', 'red'],
	],
	'color-mix()': [['.x { color: red; color: color-mix(in srgb, blue, lime) }', 'color', 'red']],
	'system colors': [['.x { color: red; color: canvastext }', 'color', 'red']],
	'light-dark()': [['.x { color: red; color: light-dark(blue, lime) }', 'color', 'red']],
	'@media': [
		['.x { width: 1px } @media all { .x { width: 2px } }', 'width', '1px'],
		['.x { width: 1px } @media (min-width: 1px) { .x { width: 2px } }', 'width', '1px'],
	],
	'user preference media features': [
		['.x { width: 1px } @media (prefers-color-scheme: light) { .x { width: 2px } }', 'width', '1px'],
	],
	'pointer and hover media features': [
		['.x { width: 1px } @media (hover) or (not (hover)) { .x { width: 2px } }', 'width', '1px'],
	],
	'display media features': [['.x { width: 1px } @media (color) or (not (color)) { .x { width: 2px } }', 'width', '1px']],
	'device and window media features': [
		['.x { width: 1px } @media (scripting) or (not (scripting)) { .x { width: 2px } }', 'width', '1px'],
	],
	'range syntax in queries': [['.x { width: 1px } @media (width > 1px) { .x { width: 2px } }', 'width', '1px']],
	'@supports': [['.x { width: 1px } @supports (width: 1px) { .x { width: 2px } }', 'width', '1px']],
	'@container': [
		['main { container-type: size } .x { width: 1px } @container (min-width: 0) { .x { width: 2px } }', 'width', '1px', true],
	],
	'container query units': [['.x { width: 1px; width: 2cqw }', 'width', '1px']],
	gradients: [['.x { background-image: url(a); background-image: linear-gradient(red, blue) }', 'background-image', 'url("a")']],
	'linear gradients': [
		['.x { background-image: url(a); background-image: linear-gradient(45deg, red, blue) }', 'background-image', 'url("a")'],
		['.x { background-image: url(a); background-image: repeating-linear-gradient(red, blue 2px) }', 'background-image', 'url("a")'],
	],
	'radial gradients': [
		['.x { background-image: url(a); background-image: radial-gradient(circle, red, blue) }', 'background-image', 'url("a")'],
	],
	'conic gradients': [
		['.x { background-image: url(a); background-image: conic-gradient(from 45deg, red, blue) }', 'background-image', 'url("a")'],
	],
	'repeating gradients': [
		['.x { background-image: url(a); background-image: repeating-radial-gradient(red, blue 2px) }', 'background-image', 'url("a")'],
	],
	'gradient interpolation methods': [
		['.x { background-image: url(a); background-image: linear-gradient(in srgb, red, blue) }', 'background-image', 'url("a")'],
	],
	// A property left out has no value at all.
	'grid track and placement longhands': [
		['.x { grid-template-columns: 1fr 2fr }', 'grid-template-columns', ''],
		['.x { grid-row-start: 2 }', 'grid-row-start', ''],
	],
	'grid template areas': [['.x { grid-template-areas: "a b" }', 'grid-template-areas', '']],
	'grid and grid-template shorthands': [['.x { grid-template-rows: 3px; grid-template: "a" 1px / 2px }', 'grid-template-rows', '3px']],
	'grid-area, grid-row and grid-column shorthands': [['.x { grid-row-start: 4; grid-row: 2 / 3 }', 'grid-row-start', '4']],
	// A shorthand left out is unknown: its longhands keep what they had.
	'margin and padding shorthands': [
		['.x { margin-top: 3px; margin: 1px }', 'margin-top', '3px'],
		['.x { padding-left: 3px; padding-inline: 1px }', 'padding-left', '3px'],
	],
	'inset shorthands': [['.x { top: 3px; inset: 1px }', 'top', '3px']],
	'border shorthands': [
		['.x { border-top-style: dotted; border: 1px solid }', 'border-top-style', 'dotted'],
		['.x { border-left-style: dotted; border-style: solid }', 'border-left-style', 'dotted'],
	],
	'border-radius shorthand': [['.x { border-top-left-radius: 3px; border-radius: 1px }', 'border-top-left-radius', '3px']],
	'border-image shorthand': [['.x { border-image-repeat: round; border-image: url(a) 1 stretch }', 'border-image-repeat', 'round']],
	'outline shorthand': [['.x { outline-style: dotted; outline: solid }', 'outline-style', 'dotted']],
	'gap shorthand': [['.x { row-gap: 3px; gap: 1px }', 'row-gap', '3px']],
	'overflow shorthand': [['.x { overflow-x: hidden; overflow: clip }', 'overflow-x', 'hidden']],
	'flex and flex-flow shorthands': [
		['.x { flex-grow: 3; flex: 1 }', 'flex-grow', '3'],
		['.x { flex-direction: column; flex-flow: row wrap }', 'flex-direction', 'column'],
	],
	'place-content, place-items and place-self shorthands': [
		['.x { align-content: end; place-content: center }', 'align-content', 'end'],
	],
	'columns shorthand': [['.x { column-count: 3; columns: 2 }', 'column-count', '3']],
	'container shorthand': [['.x { container-type: size; container: a / inline-size }', 'container-type', 'size']],
	'background shorthand': [['.x { background-repeat: no-repeat; background: url(a) }', 'background-repeat', 'no-repeat']],
	'background-position shorthand': [
		['.x { background-position-x: 3px; background-position: 1px 2px }', 'background-position-x', '3px'],
	],
	'animation shorthand': [['.x { animation-name: a; animation: b 1s }', 'animation-name', 'a']],
	'transition shorthand': [['.x { transition-property: width; transition: color 1s }', 'transition-property', 'width']],
	'font shorthand': [['.x { font-style: italic; font: 12px serif }', 'font-style', 'italic']],
	'white-space shorthand': [['.x { white-space-collapse: preserve; white-space: normal }', 'white-space-collapse', 'preserve']],
	'text-align shorthand': [['.x { text-align-last: right; text-align: center }', 'text-align-last', 'right']],
	'text-decoration shorthand': [
		['.x { text-decoration-line: underline; text-decoration: overline }', 'text-decoration-line', 'underline'],
	],
	'list-style shorthand': [['.x { list-style-type: square; list-style: none }', 'list-style-type', 'square']],
	'line-clamp shorthands': [['.x { max-lines: 3; line-clamp: 2 }', 'max-lines', '3']],
	'caret shorthand': [['.x { caret-shape: bar; caret: block }', 'caret-shape', 'bar']],
	transforms: [
		['.x { transform: scale(2) }', 'transform', ''],
		['.x { transform-origin: 1px 2px }', 'transform-origin', ''],
	],
	filters: [['.x { filter: blur(1px) }', 'filter', '']],
	'anchor positioning': [['.x { position-area: top }', 'position-area', '']],
	'clip-path and shape-outside': [['.x { clip-path: circle(1px) }', 'clip-path', '']],
	'generated content': [['.x { counter-reset: a 2 }', 'counter-reset', '']],
	'custom property declarations': [['.x { --a: 1 }', '--a', '']],
	'var()': [['.x { width: 1px; --a: 2px; width: var(--a) }', 'width', '1px']],
	'var() fallbacks': [['.x { width: 1px; --a: 2px; width: var(--a, 3px) }', 'width', '1px']],
	// A list holding a selector left out drops its rule.
	'attribute selectors': [
		['.x { width: 1px } [class] { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x, [lang=en] { width: 2px }', 'width', '1px'],
	],
	'attribute selector operators other than =': [
		['.x { width: 1px } [class~=x0] { width: 2px }', 'width', '1px'],
		['.x { width: 1px } [lang|=en] { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x, [class^=x], [class$=x0], [class*=x] { width: 2px }', 'width', '1px'],
	],
	'sibling combinators': [
		['.x { width: 1px } .x, .x + * { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x, .x ~ * { width: 2px }', 'width', '1px'],
	],
	'An+B pseudo-classes': [
		['.x { width: 1px } .x:nth-child(1) { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x:nth-last-of-type(n) { width: 2px }', 'width', '1px'],
	],
	':first-of-type, :last-of-type and :only-of-type': [
		['.x { width: 1px } .x:first-of-type { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x:only-of-type { width: 2px }', 'width', '1px'],
	],
	':is(), :where() and :not()': [
		['.x { width: 1px } .x:is(div) { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x:where(div) { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x:not(p) { width: 2px }', 'width', '1px'],
	],
	':has()': [['.x { width: 1px } main:has(.x) > .x { width: 2px }', 'width', '1px']],
	'form state pseudo-classes': [
		['.x { width: 1px } .x:read-only { width: 2px }', 'width', '1px'],
		['.x { width: 1px } .x, :checked { width: 2px }', 'width', '1px'],
	],
	'class prefix selectors': [['.x { width: 1px } .x, .y-* { width: 2px }', 'width', '1px']],
	animations: [['@keyframes k { from { width: 2px } to { width: 2px } } .x { width: 1px; animation: k 1s }', 'width', '1px']],
};

// A property a cut group leaves out has no value at all, whatever the case expects without its own group.
const CUT_PROPERTIES = new Set(
	Object.entries(GROUPS).flatMap(([name, spec]) =>
		SUBSET_CUT.has(name) && 'properties' in spec ? (spec.properties as string[]) : [],
	),
);
const cases = (keep: (group: string) => boolean) =>
	Object.entries(SYSTEM_CASES)
		.filter(([group]) => keep(group))
		.flatMap(([group, list]) => list.map((c) => [group, ...c] as const));
const valueIn = (Engine: Document, css: string, property: string, sized?: boolean) => {
	const { d, els, parent } = page(Engine, { css });
	if (sized) d.setContainerSize(parent, { width: 100, height: 100 });
	return d.computedStyle(els[0]!).getPropertyValue(property);
};

describe.skipIf(!SHIPS || SUBSET_CUT.size === 0)('stripped groups', () => {
	it.each(cases((g) => SUBSET_CUT.has(g)))('%s: %s', (_, css, property, without, sized) => {
		for (const Engine of Object.values(ENGINES)) {
			expect(valueIn(Engine, css, property, sized)).toBe(CUT_PROPERTIES.has(property) ? '' : without);
		}
	});
});

// The cases test something only when the engine with nothing cut answers otherwise.
describe.skipIf(!SHIPS || SUBSET_CUT.size > 0)('group cases', () => {
	it('names every group', () => {
		expect(Object.keys(GROUPS).filter((g) => !(g in SYSTEM_CASES))).toEqual([]);
	});
	it.each(cases(() => true))('%s: %s', (_, css, property, without, sized) => {
		expect(valueIn(ENGINES.ships, css, property, sized)).not.toBe(without);
	});
});
