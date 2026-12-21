// The engine that ships (build/css.wasm, without what scripts/cuts.mjs lists) against the full one (build/full.wasm),
// both through the public API. What ships must give the full engine's result or, where the input uses a feature it
// leaves out, the result of input without that declaration: never a third answer.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { type FEATURES, SYSTEMS } from '../scripts/cuts.mjs';
import { SelectorError, State, StoreError, StyleDocument } from '../src/index.ts';
import { loadTree } from '../src/tree-source.ts';
import { randomCase } from './cascade-fuzz.ts';
import { engineAt } from '../scripts/engine-at.ts';
import { full } from './full.ts';
import { rng, selector } from './match-fuzz.ts';
import { refSource } from './match.ts';

const HTML = 'http://www.w3.org/1999/xhtml';
const ENVIRONMENT = { width: 800, height: 600 };
type Document = typeof StyleDocument;
// Spike: SUBSET_SHIPS and SUBSET_FULL run two other wasm files against each other, and SUBSET_STRICT=1 wants the same
// answer everywhere: for a stripped engine against the one compiled with the same cut.
const STRICT = process.env.SUBSET_STRICT === '1';
// SUBSET_CUT names the scripts/cuts.mjs SYSTEMS both engines leave out.
const SUBSET_CUT = new Set((process.env.SUBSET_CUT ?? '').split('|').filter(Boolean));
const engineOf = async (wasm: string) =>
	((await import(`${engineAt({ wasm })}/index.ts`)) as typeof import('../src/index.ts')).StyleDocument;
const ENGINES = {
	ships: process.env.SUBSET_SHIPS ? await engineOf(process.env.SUBSET_SHIPS) : StyleDocument,
	full: process.env.SUBSET_FULL
		? await engineOf(process.env.SUBSET_FULL)
		: (full.StyleDocument as Document),
};

const attr = (localName: string, value: string) => ({
	name: localName,
	namespace: null,
	prefix: null,
	localName,
	value,
});

/** html > parent > count elements with classes `x` and `x0`, `x1`, ... */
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

/** The property table a values-data.zena stores, by name: a longhand's initial value, a shorthand's longhands. */
function readTable(path: string) {
	const data = readFileSync(new URL(path, import.meta.url), 'utf8');
	// PROPS is the section at its address, one character per byte from the table's lowest address.
	const addresses = [...data.matchAll(/^export let (?!PID_)(\w+): i32 = (\d+);/gm)].map((m) => [m[1]!, Number(m[2])] as const);
	const base = Math.min(...addresses.map((a) => a[1]));
	const props = addresses.find((a) => a[0] === 'PROPS')![1] - base;
	const stored = data.slice(data.indexOf("let TABLE = '") + 13 + props);
	const lines = Array.from(stored.slice(0, stored.indexOf('\u0100')), (c) =>
		String.fromCharCode(c.charCodeAt(0) & 0xff),
	)
		.join('')
		.split('\n')
		.filter(Boolean);
	return new Map(
		lines.map((line) => {
			const [name, , initial, expansion, ...grammar] = line.split(';');
			const longhands = expansion!.split(' ').slice(1);
			return [name!, { initial: initial!, longhands, grammar: grammar.join(';') }];
		}),
	);
}
const table = readTable('../engine/values-data.zena');
const PROPERTIES = [
	...readTable(STRICT ? '../engine/values-data.zena' : '../build/trimmed/values-data.zena').keys(),
].filter(
	(name) => !name.startsWith('<') && name !== '--' && name !== 'all',
);
const LONGHANDS = PROPERTIES.filter((name) => table.get(name)!.longhands.length === 0);
const isLonghand = new Set(LONGHANDS);

/** The longhands that ship which setting a property sets. */
function longhandsOf(name: string): string[] {
	if (isLonghand.has(name)) return [name];
	return (table.get(name)?.longhands ?? []).flatMap(longhandsOf);
}

/** The keywords a property's grammar names, through the rules and properties it refers to. */
function keywordsOf(name: string, seen = new Set<string>()): Set<string> {
	const out = new Set<string>();
	if (seen.has(name)) return out;
	seen.add(name);
	const grammar = table.get(name)?.grammar ?? '';
	for (const [, quoted, rule] of grammar.matchAll(/<(?:'([\w-]+)'|([\w-]+(?:\(\))?))[^>]*>/g)) {
		for (const k of keywordsOf(quoted ?? `<${rule}>`, seen)) out.add(k);
	}
	for (const [word] of grammar
		.replaceAll(/<[^>]*>/g, ' ')
		.matchAll(/(?<![\w(-])[a-z][a-z-]*(?![\w(-])/g))
		out.add(word);
	return out;
}

const VALUES = `
	0|1|2.5|-1|1px|0.5em|2rem|10%|-3px|calc(1px + 2em)|calc(10% - 1px)|min(10%, 3px)|clamp(1px, 2em, 9px)|50cqw|2vw
	round(up, 5.2px, 2px)|mod(7px, 4px)|calc(pow(2, 3) * 1px)|hypot(3px, 4px)|calc(sqrt(16))|calc(log(8, 2))|abs(-2px)
	90deg|0.25turn|200ms|1s|1px 2px|1px 2px 3px|1px 2px 3px 4px|10% 20%|auto 1px|1 2|1 1 0|2 1 10px|1 / 3|span 2|a / b
	red|#0f08|rgb(1 2 3 / 50%)|rgb(10%, 20%, 30%)|hsl(120 50% 50%)|hwb(40 10% 20%)|oklch(0.7 0.1 200)|oklab(0.5 0.1 -0.1)
	color-mix(in srgb, red, blue)|color-mix(in oklab, red 20%, blue)|color-mix(in oklch longer hue, red, blue)
	color-mix(in hsl, red, lime)|color-mix(in xyz, red, blue)|color-mix(in srgb-linear, red, blue)|light-dark(red, blue)
	-ansi-cyan|canvastext|currentcolor|red blue|1px solid red|thin dotted|solid|2px dashed -ansi-red|medium none
	url(a.png)|linear-gradient(red, blue)|linear-gradient(in oklab, red 10%, blue)|linear-gradient(45deg, red, blue 50%)
	radial-gradient(circle at top, red, blue)|conic-gradient(from 45deg, red, blue)|repeating-linear-gradient(red, blue 2px)
	linear-gradient(in hsl longer hue, red, blue)|url(a.png) no-repeat center / cover|red url(a.png)|top left|center 10px
	1px 2px red|1px 2px 3px 4px blue, inset 0 0 1px|blur(2px)|brightness(50%) blur(1px)|drop-shadow(1px 1px red)
	translate(1px, 50%)|rotate(45deg) scale(2)|rotate3d(1, 1, 0, 45deg)|matrix(1, 0, 0, 1, 2, 3)|translateX(1px)|x 45deg|1 2 3
	perspective(10px) rotateY(20deg)|matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)|scale(2) translate(1px)|0.5 2
	circle(50%)|inset(1px round 2px)|polygon(0 0, 100% 0, 50% 50%)|ellipse(1px 2px at center)|path("M0 0L1 1")|squircle
	superellipse(2)|round bevel|1fr 2fr|repeat(3, 1fr)|minmax(1px, 1fr) auto|[a] 1px [b] 2px|repeat(auto-fill, 10px)|"a b" "c d"
	"a b" 1px "c d" 2px / 1fr 1fr|auto-flow / 1fr|1px / 2px|row dense|"x"|"x" counter(a)|counter(a, decimal)|a|a b|a 1 b 2
	foo, "Bar Baz", serif|italic bold 12px/1.5 serif|bold 2em x|12px/1 a, b|underline dotted red|a 1s linear infinite
	a 1s ease-in 200ms both, b 2s|cubic-bezier(0.1, 0.2, 0.3, 1)|steps(3, jump-start)|linear(0, 0.5 20%, 1)|width 1s|all 0s
	opacity 200ms ease-out, color 1s|size layout|a / inline-size|inline-size|fit-content(10px)|max-content|2 "…"|3 auto
	var(--v)|var(--none, 2px)|var(--none)|calc(var(--v) + 1px)
	env(a, 3px)|env(safe-area-inset-top)|attr(title)|attr(lang, 1px)|inherit(--v)|if(else: 1px)|ident(a)|random-item(a, 1px)
	anchor(bottom)|anchor(--a top, 2px)|anchor-size(width)|sin(1)|calc(cos(0) * 3px)|atan2(1px, 2px)|calc(1px * sibling-index())|calc(1px * progress(1, 0, 2))|random(1px, 3px)
	calc-mix(1px 50%, 3px)|calc-size(auto, size)|calc-size(min-content, size + 1px)|color(srgb 1 0 0)|color(display-p3 1 0 0)
	lab(50 1 2)|lch(50 10 20)|rgb(from red r g b)|oklch(from red l c h)|alpha(from red / 50%)|contrast-color(red)
	color-mix(in lab, red, blue)|color-mix(in lch longer hue, red, blue)|color-mix(in a98-rgb, red, blue)
	color-mix(in display-p3, red, blue)|color-mix(in display-p3-linear, red, blue)|color-mix(in xyz-d50, red, blue)|color-mix(in srgb, lab(50 1 2), red)|linear-gradient(in lab, red, blue)
	linear-gradient(in display-p3, red, blue)|linear-gradient(in lch, red, blue)|image(red)|image-set("a.png" 1x)
	cross-fade(url(a.png), red)|element(#a)|light-dark(url(a.png), none)|--f(1px)|calc(--f() * 2)
`
	.split(/[|\n]/)
	.map((v) => v.trim())
	.filter(Boolean);

/** The functions, color spaces and syntax in values that scripts/cuts.mjs leaves out. */
// random() and random-item() draw differently in two engine instances, so strict mode leaves them out.
const RANDOM = /(?<![\w-])random(?:-item)?\(/;
const CUT = STRICT ? /$^/ : new RegExp(
	[
		'(?<![\\w-])(?:env|attr|inherit|if|ident|random-item|sin|cos|tan|asin|acos|atan|atan2|sibling-index|sibling-count|progress|calc-mix|random|calc-size|color|alpha|contrast-color|color-layers|image|(?:-webkit-)?image-set|(?:-webkit-)?cross-fade|element|--[\\w-]*)\\(',
		'\\(\\s*from\\s+(?!-?[\\d.])',
		'\\bin (?:a98-rgb|display-p3|display-p3-linear|prophoto-rgb|rec2020|xyz-d50)\\b',
		'light-dark\\((?:url|none)',
	].join('|'),
	'i',
);

const wpt = new Map<string, Set<string>>();
for (const [, property, value] of JSON.parse(
	readFileSync(new URL('values-wpt.json', import.meta.url), 'utf8'),
) as [string, string, string][]) {
	// src/values.ts has no text for color-layers().
	if (/[{};]|color-layers/.test(value)) continue;
	if (!wpt.has(property)) wpt.set(property, new Set());
	wpt.get(property)!.add(value);
}

const valuesOf = (name: string) =>
	[
		...new Set([...keywordsOf(name), ...VALUES, ...(wpt.get(name) ?? []), table.get(name)!.initial]),
	].filter((v) => !STRICT || !RANDOM.test(v));

describe('what ships against the full engine', () => {
	it.skipIf(STRICT)('has most of the CSS a terminal renders', () => {
		expect(LONGHANDS.length).toBeGreaterThan(200);
		for (const name of [
			'display',
			'color',
			'grid-template-columns',
			'box-shadow',
			'transform',
			'corner-top-left-shape',
			'position-anchor',
			'line-clamp',
		])
			expect(PROPERTIES, name).toContain(name);
	});

	it('computes the same value, or ignores a declaration that uses a cut feature', () => {
		const wrong: string[] = [];
		let same = 0;
		let ignored = 0;
		for (const name of PROPERTIES) {
			const values = valuesOf(name);
			const css = `main { --v: 4px } ${values.map((v, i) => `.x${i} { ${name}: ${v} }`).join('\n')}`;
			const longhands = longhandsOf(name);
			const ships = page(ENGINES.ships, { css, count: values.length + 1 });
			const whole = page(ENGINES.full, { css, count: values.length + 1 });
			const text = (p: typeof ships, i: number) => {
				const style = p.d.computedStyle(p.els[i]!);
				return longhands.map((l) => style.getPropertyValue(l)).join(' | ');
			};
			const without = text(ships, values.length);
			values.forEach((value, i) => {
				const got = text(ships, i);
				const want = text(whole, i);
				if (got === want) same++;
				else if (CUT.test(value) && got === without) ignored++;
				else wrong.push(`${name}: ${value}\n  ships ${got}\n  full  ${want}`);
			});
		}
		expect(
			Object.values(Object.groupBy(wrong, (w) => w.split(':')[0]!))
				.flatMap((g) => g!.slice(0, 3))
				.join('\n'),
		).toBe('');
		expect(same).toBeGreaterThan(50_000);
		if (!STRICT) expect(ignored).toBeGreaterThan(500);
	}, 300_000);

	it('restyles random documents the same', () => {
		const r = rng(4242);
		const names = [...LONGHANDS, '--a', '--b', '--c', '--d'];
		for (let i = 0; i < 300; i++) {
			const c = randomCase(r);
			// The cut properties the fuzz also sets.
			const strip = (css: string) =>
				css.replaceAll(/(?<![\w-])(?:writing-mode|direction|text-orientation):/g, 'x-cut:');
			const walk = (n: typeof c.root | (typeof c.root)['children'][number]) => {
				if ('attrs' in n) for (const a of n.attrs) if (a.name === 'style') a.value = strip(a.value);
				if ('children' in n) for (const child of n.children) walk(child);
			};
			walk(c.root);
			const styles = Object.values(ENGINES).map((Engine) => {
				const d = new Engine({
					environment: {
						width: c.env.width ?? 400,
						colorScheme: c.env.scheme ?? 'light',
						media: c.env.media === 'print' ? 'print' : 'screen',
						inherited: [...c.resolved],
					},
				});
				for (const s of c.sheets) d.addStyleSheet(strip(s.css), { origin: s.origin });
				loadTree(d.tree, { source: refSource(c.quirks), root: c.root });
				return d.querySelectorAll(0, '*').flatMap((el) => {
					const style = d.computedStyle(el);
					return names.map((name) => `${el} ${name}: ${style.getPropertyValue(name)}`);
				});
			});
			const wrong = styles[0]!.flatMap((s, k) =>
				s === styles[1]![k] ? [] : [`${s} | full ${styles[1]![k]}`],
			);
			expect(
				wrong.slice(0, 5),
				`case ${i}\n${c.sheets.map((s) => strip(s.css)).join('\n')}`,
			).toEqual([]);
		}
	}, 300_000);

	it('packs the same for tty, from any color space it takes', () => {
		const r = rng(91);
		const num = (lo: number, hi: number) => (lo + r.int(hi - lo + 1)).toString();
		// Spike: forms a stripped engine left out (SUBSET_CUT) aren't drawn; hex colors are, once anything is cut.
		const kept = (group: string) => !SUBSET_CUT.has(group);
		const color = () => {
			const a = r.chance(0.5) ? ` / ${num(0, 100)}%` : '';
			const forms = [
				kept('lab() and lch()') && `lab(${num(0, 100)} ${num(-125, 125)} ${num(-125, 125)}${a})`,
				kept('lab() and lch()') && `lch(${num(0, 100)} ${num(0, 150)} ${num(0, 360)}${a})`,
				kept('oklab() and oklch()') && `oklab(${num(0, 100)}% ${num(-100, 100)}% ${num(-100, 100)}%${a})`,
				kept('oklab() and oklch()') && `oklch(${num(0, 100)}% ${num(0, 100)}% ${num(0, 360)}${a})`,
				kept('hsl() and hwb()') && `hsl(${num(0, 360)} ${num(0, 100)}% ${num(0, 100)}%${a})`,
				SUBSET_CUT.size > 0 && `#${r.int(0x1000000).toString(16).padStart(6, '0')}`,
			].filter((f) => f !== false);
			return r.pick(forms);
		};
		const spaces = ['lab', 'lch', 'oklab', 'srgb'].filter((s) =>
			kept(s === 'srgb' ? '' : s.startsWith('ok') ? 'oklab() and oklch()' : 'lab() and lch()'),
		);
		const css = Array.from({ length: 300 }, (_, i) => {
			const mix = kept('color-mix()')
				? `color-mix(in ${r.pick(spaces)}, ${color()} ${num(0, 100)}%, ${color()})`
				: color();
			return `.x${i} { color: ${color()}; background-color: ${mix}; border: 1px solid ${color()} }`;
		}).join('\n');
		const [ships, whole] = Object.values(ENGINES).map((Engine) => {
			const { d, els } = page(Engine, { css, count: 300 });
			return els.map((el) => Buffer.from(d.packedStyle(el)).toString('hex'));
		});
		expect(ships).toEqual(whole);
		expect(new Set(ships).size).toBeGreaterThan(290);
	});

	it('answers random selectors the same, or rejects one that uses a cut pseudo-class', () => {
		const r = rng(77);
		let rejected = 0;
		for (let i = 0; i < 60; i++) {
			const c = randomCase(r);
			const docs = Object.values(ENGINES).map((Engine) => {
				const d = new Engine();
				loadTree(d.tree, { source: refSource(c.quirks), root: c.root });
				return d;
			});
			for (let k = 0; k < 40; k++) {
				const cut = r.pick([':lang(en)', ':dir(ltr)', ':heading']);
				const sel = r.chance(0.8) ? selector(r) : `${selector(r)}, p:not(${cut})`;
				const [ships, whole] = docs.map((d) => {
					try {
						return d.querySelectorAll(0, sel);
					} catch (error) {
						return (error as Error).name;
					}
				});
				if (typeof ships === 'string' && Array.isArray(whole)) {
					expect(sel).toMatch(/:(?:lang|dir|heading)/);
					rejected++;
				} else expect(ships, sel).toEqual(whole);
			}
		}
		if (!STRICT) expect(rejected).toBeGreaterThan(0);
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
				const list = Object.entries(attrs).map(([k, v]) => attr(k, v));
				const el = d.tree.createElement(name, HTML, list);
				d.tree.insert(form, el, null);
				if (value !== null) d.tree.setValue(el, value);
				if (state) d.tree.setState(el, state);
			}
			// Spike: with the form state pseudo-classes stripped, each selector is invalid in both engines.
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

	it.skipIf(process.env.SUBSET_NO_ANIMATIONS === '1')('animates the same, or flips at the midpoint where it cannot interpolate', () => {
		const wrong: string[] = [];
		const flips = new Set<string>();
		let same = 0;
		for (const name of LONGHANDS) {
			if (/^(?:animation|transition)/.test(name)) continue;
			const { d, els } = page(ENGINES.ships, {
				css: VALUES.map((v, i) => `.x${i} { ${name}: ${v} }`).join('\n'),
				count: VALUES.length + 1,
			});
			const at = (i: number) => d.computedStyle(els[i]!).getPropertyValue(name);
			const none = at(VALUES.length);
			const valid = VALUES.filter(
				(v, i) => !CUT.test(v) && !(STRICT && RANDOM.test(v)) && !v.includes('var(') && at(i) !== none,
			).slice(0, 24);
			const computed = new Map(VALUES.map((v, i) => [v, at(i)]));
			const pairs = valid.flatMap((a, i) =>
				[1, 2, 5].map((k) => [a, valid[(i + k) % valid.length]!] as const),
			);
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
					const sample = () => p.els.map((el) => p.d.computedStyle(el).getPropertyValue(name));
					p.d.setTime(0);
					p.d.update();
					return [0, 300, 700, 1000].map((t) => {
						p.d.setTime(t);
						p.d.update();
						return sample();
					});
				});
				pairs.forEach(([a, b], i) => {
					const [ships, whole] = frames.map((f) => f.map((s) => s[i]!));
					if (ships!.join() === whole!.join()) same++;
					else if (
						ships![0] === ships![1] &&
						ships![2] === ships![3] &&
						(composite !== 'replace' ||
							(ships![0] === computed.get(a) && ships![3] === computed.get(b)))
					)
						flips.add(name);
					else
						wrong.push(
							`${name}: ${a} -> ${b} (${composite})\n  ships ${ships!.join(' | ')}\n  full  ${whole!.join(' | ')}`,
						);
				});
			}
		}
		expect(wrong.slice(0, 20).join('\n')).toBe('');
		expect(same).toBeGreaterThan(2000);
		if (STRICT) expect([...flips]).toEqual([]);
		else expect([...flips].toSorted()).toMatchInlineSnapshot(`
			[
			  "backdrop-filter",
			  "box-shadow",
			  "clip-path",
			  "corner-bottom-left-shape",
			  "corner-bottom-right-shape",
			  "corner-top-left-shape",
			  "corner-top-right-shape",
			  "filter",
			  "grid-auto-columns",
			  "grid-auto-rows",
			  "grid-template-columns",
			  "grid-template-rows",
			  "object-view-box",
			  "rotate",
			  "shape-outside",
			  "text-shadow",
			  "transform",
			]
		`);
	}, 300_000);
});

// One case or more per feature: css with the feature, then the property whose value tells, its value in what ships
// (the same as without the feature) and in the full engine.
type Case = [css: string, property: string, ships: string, full: string];
const CASES: Record<keyof typeof FEATURES, Case[]> = {
	'custom functions': [
		['@function --f() { result: 2px } .x { width: 1px; width: --f() }', 'width', '1px', '2px'],
	],
	'substitution functions other than var()': [
		['.x { width: 1px; width: env(a, 2px) }', 'width', '1px', '2px'],
		['.x { width: 1px; width: if(else: 2px) }', 'width', '1px', '2px'],
		['.x { width: 1px; width: attr(title, 2px) }', 'width', '1px', '2px'],
		['main { --v: 2px } .x { width: 1px; width: inherit(--v) }', 'width', '1px', '2px'],
		['.x { content: "a"; content: attr(lang) }', 'content', '"a"', '"en"'],
		['.x { --w: env(a, 2px); width: var(--w, 3px) }', 'width', 'auto', '2px'],
	],
	'trigonometric functions': [
		['.x { width: 1px; width: calc(cos(0) * 2px) }', 'width', '1px', '2px'],
		['.x { rotate: 1deg; rotate: atan2(1, 1) }', 'rotate', '1deg', '45deg'],
	],
	'progress(), calc-mix(), random() and the sibling functions': [
		['.x { width: 1px; width: calc(2px * sibling-index()) }', 'width', '1px', '2px'],
		['.x { width: 1px; width: calc(progress(1, 0, 2) * 4px) }', 'width', '1px', '2px'],
		['.x { width: 1px; width: calc-mix(1px 50%, 3px) }', 'width', '1px', '2px'],
		['.x { width: 1px; width: random(2px, 2px) }', 'width', '1px', '2px'],
	],
	'calc-size()': [
		['.x { width: 1px; width: calc-size(any, 2px) }', 'width', '1px', 'calc-size(any, 2px)'],
	],
	'relative colors, color(), alpha(), contrast-color() and color-layers()': [
		['.x { color: red; color: rgb(from blue r g b) }', 'color', 'red', 'color(srgb 0 0 1)'],
		['.x { color: red; color: color(srgb 0 0 1) }', 'color', 'red', 'color(srgb 0 0 1)'],
	],
	'color spaces other than srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch and xyz': [
		[
			'.x { color: red; color: color-mix(in xyz-d50, blue, blue) }',
			'color',
			'red',
			'color(xyz-d50 0.143078 0.06062 0.714099)',
		],
	],
	'images other than url() and gradients': [
		[
			'.x { background-image: url(a); background-image: image-set("b" 1x) }',
			'background-image',
			'url("a")',
			'image-set(url("b") 1dppx)',
		],
	],
	'@property': [
		[
			'@property --p { syntax: "<length>"; inherits: false; initial-value: 2px } .x { width: var(--p, 1px) }',
			'width',
			'1px',
			'2px',
		],
	],
	'@scope': [
		['.x { width: 1px } @scope (main) { .x { width: 2px } }', 'width', '1px', '2px'],
		['.x { width: 1px } @scope { .x { width: 2px } }', 'width', '1px', '2px'],
	],
	'@custom-media': [
		[
			'@custom-media --m all; .x { width: 1px } @media (--m) { .x { width: 2px } }',
			'width',
			'1px',
			'2px',
		],
	],
	'@namespace': [
		[
			`@namespace h url(${HTML}); .x { width: 1px } h|div { width: 2px !important }`,
			'width',
			'1px',
			'2px',
		],
	],
	'style() and scroll-state() container queries': [
		[
			'main { --v: 1 } .x { width: 1px } @container style(--v: 1) { .x { width: 2px } }',
			'width',
			'1px',
			'2px',
		],
		['.x { width: 1px } @container not style(--v: 1) { .x { width: 2px } }', 'width', '1px', '2px'],
	],
	'@supports functions': [
		['.x { width: 1px } @supports selector(p > a) { .x { width: 2px } }', 'width', '1px', '2px'],
	],
	'language, direction and heading pseudo-classes': [
		['.x { width: 1px } div:lang(en) { width: 2px !important }', 'width', '1px', '2px'],
		['.x { width: 1px } .x:not(:lang(de)) { width: 2px }', 'width', '1px', '2px'],
		['.x { width: 1px } .x:dir(ltr) { width: 2px }', 'width', '1px', '2px'],
	],
	'shadow trees and custom states': [],
	'pseudo-elements': [],
	'SVG presentation attributes': [],
	'writing modes and direction': [
		['.x { writing-mode: vertical-rl; inline-size: 2px }', 'height', 'auto', '2px'],
	],
	'shorthands whose longhands are all gone': [],
	'interpolation of shapes, shadows, filters, images and grid tracks': [],
	'interpolation of transforms that need a matrix decomposed': [],
};

// Spike: the systems a strip can remove (scripts/cuts.mjs SYSTEMS). SUBSET_CUT names the ones both engines leave out,
// and each case's css then gives the property the value it has without the feature.
// `sized` gives the parent a 100px by 100px container size first.
type SystemCase = [css: string, property: string, without: string, sized?: boolean];
const SYSTEM_CASES: Record<keyof typeof SYSTEMS, SystemCase[]> = {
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
	'linear gradients': [['.x { background-image: url(a); background-image: linear-gradient(45deg, red, blue) }', 'background-image', 'url("a")'], ['.x { background-image: url(a); background-image: repeating-linear-gradient(red, blue 2px) }', 'background-image', 'url("a")']],
	'radial gradients': [['.x { background-image: url(a); background-image: radial-gradient(circle, red, blue) }', 'background-image', 'url("a")']],
	'conic gradients': [['.x { background-image: url(a); background-image: conic-gradient(from 45deg, red, blue) }', 'background-image', 'url("a")']],
	'repeating gradients': [['.x { background-image: url(a); background-image: repeating-radial-gradient(red, blue 2px) }', 'background-image', 'url("a")']],
	// A property left out has no value at all.
	'grid track and placement longhands': [
		['.x { grid-template-columns: 1fr 2fr }', 'grid-template-columns', ''],
		['.x { grid-row-start: 2 }', 'grid-row-start', ''],
	],
	'grid template areas': [['.x { grid-template-areas: "a b" }', 'grid-template-areas', '']],
	'grid and grid-template shorthands': [['.x { grid-template-rows: 3px; grid-template: "a" 1px / 2px }', 'grid-template-rows', '3px']],
	'grid-area, grid-row and grid-column shorthands': [['.x { grid-row-start: 4; grid-row: 2 / 3 }', 'grid-row-start', '4']],
	'gradient interpolation methods': [['.x { background-image: url(a); background-image: linear-gradient(in srgb, red, blue) }', 'background-image', 'url("a")']],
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
	'color space conversion': [
		['.x { color: red; color: lab(50 20 30) }', 'color', 'red'],
		['.x { color: red; color: hsl(240 100% 50%) }', 'color', 'red'],
	],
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
};

// A property a cut system leaves out has no value at all, whatever the case expects without its own system.
const CUT_PROPERTIES = new Set(
	Object.entries(SYSTEMS).flatMap(([name, spec]) =>
		SUBSET_CUT.has(name) && 'properties' in spec ? (spec.properties as string[]) : [],
	),
);
describe.skipIf(SUBSET_CUT.size === 0)('stripped systems', () => {
	it.each(
		Object.entries(SYSTEM_CASES)
			.filter(([system]) => SUBSET_CUT.has(system))
			.flatMap(([system, cases]) => cases.map((c) => [system, ...c] as const)),
	)('%s: %s', (_, css, property, without, sized) => {
		for (const Engine of Object.values(ENGINES)) {
			const { d, els, parent } = page(Engine, { css });
			if (sized) d.setContainerSize(parent, { width: 100, height: 100 });
			const expected = CUT_PROPERTIES.has(property) ? '' : without;
			expect(d.computedStyle(els[0]!).getPropertyValue(property)).toBe(expected);
		}
	});
});

describe.skipIf(STRICT)('cut features', () => {
	it.each(
		Object.entries(CASES).flatMap(([feature, cases]) => cases.map((c) => [feature, ...c] as const)),
	)('%s: %s', (_, css, property, ships, whole) => {
		for (const [Engine, want] of [
			[ENGINES.ships, ships],
			[ENGINES.full, whole],
		] as const) {
			const { d, els } = page(Engine, { css });
			expect(d.computedStyle(els[0]!).getPropertyValue(property)).toBe(want);
		}
	});

	it('keeps selectors that name pseudo-elements and shadow trees valid, and matches nothing with them', () => {
		const css = `
			.x, .x::before, ::slotted(p), ::part(a), :host { width: 2px }
			.x::before { width: 3px } .x::marker { height: 3px }
			:host(.x), .x:state(a), .x:has-slotted { width: 4px }
		`;
		const { d, els } = page(ENGINES.ships, { css });
		const style = d.computedStyle(els[0]!);
		expect(style.getPropertyValue('width')).toBe('2px');
		expect(style.getPropertyValue('height')).toBe('auto');
	});

	it('answers @supports for what ships', () => {
		const css = `
			@supports (color: color(srgb 1 0 0)) or (width: env(a)) or (speak: auto) { .x { width: 1px } }
			@supports (color: lab(50 1 2)) and (top: anchor(top)) and (display: grid) and (width: calc(1px * pow(2, 2))) { .x { height: 1px } }
		`;
		const { d, els } = page(ENGINES.ships, { css });
		const style = d.computedStyle(els[0]!);
		expect(style.getPropertyValue('width')).toBe('auto');
		expect(style.getPropertyValue('height')).toBe('1px');
	});

	it('applies an inlined @import under its layer and conditions, and drops a scoped one', () => {
		const css = `
			@import "a.css" layer(a) supports(display: grid) screen { .x { width: 1px; height: 1px } }
			@import "b.css" supports(color: color(srgb 1 0 0)) { .x { height: 2px !important } }
			@import "c.css" scope(main) { .x { height: 3px !important } }
			.x { width: 4px }
		`;
		const { d, els } = page(ENGINES.ships, { css });
		const style = d.computedStyle(els[0]!);
		expect(style.getPropertyValue('width')).toBe('4px');
		expect(style.getPropertyValue('height')).toBe('1px');
	});

	it('names the missing feature when asked for a shadow tree', () => {
		const { d, els } = page(ENGINES.ships);
		expect(() => d.tree.attachShadow(els[0]!)).toThrow(StoreError);
		expect(() => d.tree.attachShadow(els[0]!)).toThrow('no shadow trees or custom states');
		expect(() => d.tree.setCustomStates(els[0]!, ['a'])).toThrow(
			'no shadow trees or custom states',
		);
		expect(d.tree.shadowRoot(els[0]!)).toBe(-1);
	});

	it('ignores SVG presentation attributes', () => {
		const color = Object.values(ENGINES).map((Engine) => {
			const { d, parent } = page(Engine);
			const g = d.tree.createElement('g', 'http://www.w3.org/2000/svg', [attr('opacity', '0.5')]);
			d.tree.insert(parent, g, null);
			return d.computedStyle(g).getPropertyValue('opacity');
		});
		expect(color).toEqual(['1', '0.5']);
	});

	it('rejects a cut pseudo-class in a query', () => {
		const { d } = page(ENGINES.ships);
		for (const s of [':lang(en)', ':dir(ltr)', ':heading', 'p:not(:heading)'])
			expect(() => d.querySelector(0, s), s).toThrow(SelectorError);
	});
});
