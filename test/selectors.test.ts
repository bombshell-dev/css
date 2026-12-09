import { describe, expect, it } from 'vitest';
import { input, probe } from './probe.ts';
import { refCompile } from './reference-selectors.ts';
import { compile, compileNested, decode, serialize, spec, specificities } from './selectors.ts';
import type { SelectorProbe, Simple } from './selectors.ts';

const engine = () => probe() as SelectorProbe;

/** The canonical serialization of css compiled in a fresh engine, or null when invalid. */
function text(css: string, { nested = false, implied = false } = {}): string | null {
	const x = engine();
	const list = nested ? compileNested(x, css) : compile(x, css);
	expect(list).toBeGreaterThanOrEqual(-1);
	return list < 0 ? null : serialize(decode(x, list), { implied });
}

function specs(css: string): number[] | null {
	const x = engine();
	const list = compile(x, css);
	return list < 0 ? null : specificities(x, list);
}

/** The simple selectors of css's first compound. */
function simples(css: string): Simple[] {
	const x = engine();
	const list = compile(x, css);
	expect(list).toBeGreaterThanOrEqual(0);
	return decode(x, list).selectors[0]!.compounds[0]!.simples;
}

describe('records', () => {
	it('link compounds right to left with their combinators', () => {
		const x = engine();
		const list = compile(x, 'DIV > p.Foo#Bar ~ [x] + * a, .c');
		const d = decode(x, list);
		expect(d.selectors.length).toBe(2);
		const [first, second] = d.selectors;
		expect(first!.compounds.map((c) => c.combinator)).toEqual(['', '>', '~', '+', ' ']);
		expect(first!.compounds[1]!.simples).toEqual([
			{ kind: 'type', name: 'p', exact: 'p', ns: 'default' },
			{ kind: 'class', name: 'Foo' },
			{ kind: 'id', name: 'Bar' },
		]);
		// Type and attribute names keep their written spelling too, for elements outside the HTML namespace.
		expect(first!.compounds[0]!.simples).toEqual([
			{ kind: 'type', name: 'div', exact: 'DIV', ns: 'default' },
		]);
		expect(second!.compounds).toEqual([
			{ combinator: '', pseudoElement: false, simples: [{ kind: 'class', name: 'c' }] },
		]);
		expect(x.probeSelNext(second!.index)).toBe(-1);
	});

	it('keep attribute matchers, modifiers and namespaces', () => {
		const attr = (css: string) => simples(css)[0];
		expect(attr('[a]')).toEqual({
			kind: 'attr',
			name: 'a',
			exact: 'a',
			ns: 'default',
			op: '',
			value: null,
			modifier: '',
		});
		const ops = ['=', '~=', '|=', '^=', '$=', '*='];
		for (const op of ops) expect(attr(`[a${op}"B"]`)).toMatchObject({ op, value: 'B' });
		expect(attr('[HREF = x i]')).toMatchObject({
			name: 'href',
			exact: 'HREF',
			value: 'x',
			modifier: 'i',
		});
		expect(attr('[a=x S]')).toMatchObject({ modifier: 's' });
		expect(attr('[*|a]')).toMatchObject({ ns: 'any' });
		expect(attr('[|a]')).toMatchObject({ ns: 'none' });
		expect(attr('[a|=x]')).toMatchObject({ ns: 'default', op: '|=' });
		expect(attr('[a="\\"q\\\\"]')).toMatchObject({ value: '"q\\' });
	});

	it('keep type and universal namespaces', () => {
		expect(simples('*|a')).toEqual([{ kind: 'type', name: 'a', exact: 'a', ns: 'any' }]);
		expect(simples('|A')).toEqual([{ kind: 'type', name: 'a', exact: 'A', ns: 'none' }]);
		expect(simples('*|*')).toEqual([{ kind: 'universal', ns: 'any' }]);
		expect(simples('|*')).toEqual([{ kind: 'universal', ns: 'none' }]);
		expect(simples('*')).toEqual([{ kind: 'universal', ns: 'default' }]);
	});

	it('decode An+B to A and B', () => {
		const nth = (arg: string) => {
			const s = simples(`:nth-child(${arg})`)[0]!;
			return s.kind === 'nth' ? [s.a, s.b] : null;
		};
		const cases: [string, number, number][] = [
			['odd', 2, 1],
			['EVEN', 2, 0],
			['7', 0, 7],
			['-3', 0, -3],
			['+3', 0, 3],
			['n', 1, 0],
			['-n', -1, 0],
			['+n', 1, 0],
			['N', 1, 0],
			['2n', 2, 0],
			['-2n', -2, 0],
			['0n', 0, 0],
			['2n+1', 2, 1],
			['2n-1', 2, -1],
			['2n- 1', 2, -1],
			['2n + 1', 2, 1],
			['2n - 1', 2, -1],
			['n-1', 1, -1],
			['-n-1', -1, -1],
			['+n-1', 1, -1],
			['-n+3', -1, 3],
			['n- 3', 1, -3],
			['-n- 3', -1, -3],
			['+n- 3', 1, -3],
			['3N-2', 3, -2],
			['\\6e', 1, 0],
			['99999999999n+99999999999', 2147483647, 2147483647],
			['-99999999999', 0, -2147483647],
		];
		for (const [arg, a, b] of cases) expect(nth(arg), arg).toEqual([a, b]);
		const bad = [
			'',
			'n+',
			'+ n',
			'1.5',
			'2.0n',
			'n 1',
			'2n 1',
			'n+-1',
			'n--1',
			'm',
			'odd+1',
			'+odd',
			'+-n',
			'2 n',
		];
		for (const arg of bad) expect(text(`:nth-child(${arg})`), arg).toBeNull();
	});

	it('keep pseudo-class and pseudo-element arguments as atoms and integers', () => {
		expect(simples(':lang(en, "fr-CA", \\*-CH)')[0]).toMatchObject({
			arg: ['en', 'fr-CA', '*-CH'],
		});
		expect(simples(':dir(RTL)')[0]).toMatchObject({ arg: ['rtl'] });
		expect(simples(':state(--Open)')[0]).toMatchObject({ arg: ['--Open'] });
		expect(simples(':heading(1, -2, 99999999999)')[0]).toMatchObject({ arg: [1, -2, 2147483647] });
		expect(simples('::part(a  B)')[0]).toMatchObject({ kind: 'pseudo-element', arg: ['a', 'B'] });
		expect(simples('::view-transition-old(*)')[0]).toMatchObject({ arg: ['*'] });
		expect(simples(':hover')[0]).toMatchObject({ kind: 'pseudo', name: 'hover', arg: null });
		expect(simples(':First-Child')[0]).toMatchObject({ kind: 'pseudo', name: 'first-child' });
		expect(simples(':before')[0]).toMatchObject({ kind: 'pseudo-element', name: 'before' });
	});

	it('give every known name its own id', () => {
		const ids = new Map<number, string>();
		for (const name of PSEUDO_CLASSES) {
			const s = simples(`:${name}`)[0]!;
			expect(s.kind, name).toBe('pseudo');
			if (s.kind !== 'pseudo') continue;
			expect(s.name).toBe(name);
			expect(ids.get(s.id), name).toBeUndefined();
			ids.set(s.id, name);
		}
		for (const name of PSEUDO_ELEMENTS) {
			const s = simples(`::${name}`)[0]!;
			expect(s.kind, name).toBe('pseudo-element');
			if (s.kind !== 'pseudo-element') continue;
			expect(s.name).toBe(name);
			expect(ids.get(s.id), name).toBeUndefined();
			ids.set(s.id, name);
		}
	});

	it('are self-contained: they outlive the tokens they came from', () => {
		const x = engine();
		const list = compile(x, '.a:is(#b, [c=d]):nth-child(2n of e) ::part(f)');
		const before = serialize(decode(x, list));
		// New input overwrites the token buffer and arena, and a long one moves every region.
		expect(x.tokenize(input(x, '.zz '.repeat(50_000)))).toBeGreaterThan(0);
		expect(serialize(decode(x, list))).toBe(before);
		expect(before).toBe('.a:is(#b, [c="d"]):nth-child(2n of e) ::part(f)');
	});

	it('grow R_SEL for long lists', () => {
		const x = engine();
		const css = Array.from({ length: 5000 }, (_, i) => `.c${i} > #i${i}`).join(', ');
		const list = compile(x, css);
		const d = decode(x, list);
		expect(d.selectors.length).toBe(5000);
		expect(serialize(d)).toBe(css);
	});

	it('mark compounds holding a pseudo-element', () => {
		const x = engine();
		const d = decode(x, compile(x, 'a b::before'));
		expect(d.selectors[0]!.compounds.map((c) => c.pseudoElement)).toEqual([false, true]);
	});
});

describe('validity', () => {
	it('accepts', () => {
		const cases: [string, string][] = [
			['a', 'a'],
			['  a  ,  b  ', 'a, b'],
			['a/* c */ b', 'a b'],
			['[a |= b]', '[a|="b"]'],
			['a\n>\tb', 'a > b'],
			['a>b+c~d', 'a > b + c ~ d'],
			['A', 'a'],
			['.A#B', '.A#B'],
			['\\31 a', '\\31 a'],
			['.\\31', '.\\31 '],
			['#-a', '#-a'],
			['#\\30', '#\\30 '],
			['a[b', 'a[b]'],
			['a[b="c', 'a[b="c"]'],
			[':is(a', ':is(a)'],
			[':not(a', ':not(a)'],
			[':nth-child(2n', ':nth-child(2n)'],
			['::part(a', '::part(a)'],
			[':is()', ':is()'],
			[':is( )', ':is()'],
			[':where(,a,,)', ':where(, a, , )'],
			[':is(:not(), a)', ':is(:not(), a)'],
			[':is(a b, c > d)', ':is(a b, c > d)'],
			[':not(a b, c)', ':not(a b, c)'],
			[':has(> a, + b, ~ c, d)', ':has(> a, + b, ~ c, d)'],
			[':has(a > b)', ':has(a > b)'],
			[':is(:has(a))', ':is(:has(a))'],
			[':has(:is(:has(a), b))', ':has(:is(:has(a), b))'],
			[':nth-child(1 of a, b c)', ':nth-child(1 of a, b c)'],
			[':nth-last-child(odd OF .a)', ':nth-last-child(2n+1 of .a)'],
			[':nth-of-type(3n+1)', ':nth-of-type(3n+1)'],
			['&', '&'],
			['&&.a&', '&&.a&'],
			['a&', 'a&'],
			[':is(&)', ':is(&)'],
			// Compatibility: unknown `::-webkit-` pseudo-elements are valid.
			['::-WebKit-Scrollbar', '::-webkit-scrollbar'],
			['.a-*', '.a-*'],
			['.a- *', '.a- *'],
			['a::before', 'a::before'],
			['a:hover::before', 'a:hover::before'],
			['::before:hover', '::before:hover'],
			['::after:focus-within', '::after:focus-within'],
			['::before::marker', '::before::marker'],
			['::before:is(:hover)', '::before:is(:hover)'],
			['::part(a):is(:hover, :focus)', '::part(a):is(:hover, :focus)'],
			['::part(a):not(:hover)', '::part(a):not(:hover)'],
			['::part(a):is(.b)', '::part(a):is(.b)'],
			['::part(a)::placeholder:hover', '::part(a)::placeholder:hover'],
			['::slotted(a)::before', '::slotted(a)::before'],
			['::slotted(:is(a b))', '::slotted(:is(a b))'],
			['::slotted(:has(> a b))', '::slotted(:has(> a b))'],
			[':host(:is(a, b c))', ':host(:is(a, b c))'],
			[':host-context(.a)', ':host-context(.a)'],
			['::cue', '::cue'],
			['::cue(a, b.c)', '::cue(a, b.c)'],
			['::highlight(x)', '::highlight(x)'],
			['::picker(select)', '::picker(select)'],
			['::view-transition-group( root )', '::view-transition-group(root)'],
			[':lang(en,fr)', ':lang(en, fr)'],
			[':dir( ltr )', ':dir(ltr)'],
			['[a=b i]', '[a="b" i]'],
			['[ a = "b" ]', '[a="b"]'],
			['[a="b"i]', '[a="b" i]'],
			['[a|="b"]', '[a|="b"]'],
		];
		for (const [css, want] of cases) expect(text(css), css).toBe(want);
	});

	it('rejects', () => {
		const cases = [
			'',
			' ',
			',',
			'a,',
			',a',
			'a,,b',
			'>a',
			'a>',
			'a >',
			'a > > b',
			'a || b',
			'a | b',
			'ns|a',
			'a|',
			'*|',
			'[ns|a]',
			'a/* c */b',
			'[a| =b]',
			'[*| a]',
			'[a=b c]',
			'[a=1]',
			'[a=b x]',
			'[a=b i i]',
			'[a~b]',
			'[]',
			'[=b]',
			'a[b]]',
			'a)',
			'a]',
			'a}',
			'a{',
			':is(a))',
			':is(a])',
			':is([)',
			':is(a, "b\n")',
			':is(a, url(b c))',
			'#1',
			'#',
			'.',
			'.1',
			'. a',
			'a.',
			': hover',
			':hover ()',
			':hover()',
			':unknown',
			'::unknown',
			':-webkit-autofill',
			':-webkit-scrollbar',
			'::-webkit-scrollbar()',
			':not',
			':is',
			':has',
			':nth-child',
			':lang',
			'::part',
			':has()',
			':not()',
			':not( )',
			':lang()',
			':dir(ltr, rtl)',
			':dir("ltr")',
			':state(a b)',
			'::part(a, b)',
			'::part("a")',
			'::highlight(a b)',
			'::view-transition-old(a b)',
			':heading(1.0)',
			':heading(2n)',
			':heading(1,)',
			':lang(en,)',
			'::first-line()',
			'::before()',
			':before()',
			'&div',
			'[a]div',
			'a*',
			'a::before b',
			'a::before + b',
			'::before.a',
			'::before#a',
			'::before[a]',
			'::before&',
			'::before*',
			'::before::after',
			'::before:first-child',
			'::selection:active',
			'::before:not(.a)',
			'::before:hover()',
			'::marker::before',
			'::selection::marker',
			'::part(a)::part(b)',
			'::part(a)::slotted(b)',
			'::part(a):has(b)',
			'::part(a).b',
			'::slotted(a):hover',
			'::slotted(a)::selection',
			'::slotted(a b)',
			'::slotted(a, b)',
			':host(a b)',
			':host(a, b)',
			':host(::before)',
			':host(:not(a b))',
			':not(::before)',
			':not(:before)',
			':is(a):has(:not(:has(b)))',
			':has(:has(a))',
			':has(:not(:has(a)))',
			':has(::before)',
			':has(> )',
			':has(a,)',
			':nth-child(2n of)',
			':nth-child(2n of )',
			':nth-child(2n of ::before)',
			':nth-child(2n of a,)',
			':nth-of-type(2n of a)',
			':nth-child(2n odd)',
			'a:has(b) > c::before d',
		];
		for (const css of cases) expect(text(css), css).toBeNull();
	});

	it('rejects nesting deeper than the limit without trapping', () => {
		const deep = (n: number) => `${':is('.repeat(n)}a${')'.repeat(n)}`;
		expect(text(deep(100))).toBe(deep(100));
		expect(text(deep(1000))).toBeNull();
		expect(text(':is('.repeat(100_000))).toBeNull();
		expect(text('['.repeat(100_000))).toBeNull();
	});
});

describe('specificity', () => {
	it('counts ids, classes and types', () => {
		const cases: [string, number][] = [
			['*', spec([0, 0, 0])],
			['a', spec([0, 0, 1])],
			['a b', spec([0, 0, 2])],
			['.a', spec([0, 1, 0])],
			['[a]', spec([0, 1, 0])],
			[':hover', spec([0, 1, 0])],
			['#a', spec([1, 0, 0])],
			['::before', spec([0, 0, 1])],
			[':before', spec([0, 0, 1])],
			['a.b#c:hover::before', spec([1, 2, 2])],
			['*|* > |a ~ *.b', spec([0, 1, 1])],
			[':is(a, #b, .c)', spec([1, 0, 0])],
			[':where(#a, .b)', spec([0, 0, 0])],
			[':not(a, .b)', spec([0, 1, 0])],
			[':has(> #a b, .c)', spec([1, 0, 1])],
			[':has(span + span)', spec([0, 0, 2])],
			[':is()', spec([0, 0, 0])],
			[':nth-child(2n)', spec([0, 1, 0])],
			[':nth-child(2n of #a, b)', spec([1, 1, 0])],
			[':nth-last-of-type(1)', spec([0, 1, 0])],
			[':host', spec([0, 1, 0])],
			[':host(#a)', spec([1, 1, 0])],
			[':host-context(.a.b)', spec([0, 3, 0])],
			['::slotted(.a)', spec([0, 1, 1])],
			['::part(a b)', spec([0, 0, 1])],
			['::cue(#a)', spec([0, 0, 1])],
			[':lang(en)', spec([0, 1, 0])],
			['&', spec([0, 0, 0])],
			['&.a', spec([0, 1, 0])],
			[':where(&)', spec([0, 0, 0])],
		];
		for (const [css, want] of cases) expect(specs(css), css).toEqual([want]);
	});

	it('scores each complex selector of a list', () => {
		expect(specs('a, .b, #c')).toEqual([spec([0, 0, 1]), spec([0, 1, 0]), spec([1, 0, 0])]);
	});

	it('saturates each field at 1023', () => {
		expect(specs('.a'.repeat(1500))).toEqual([spec([0, 1023, 0])]);
		expect(specs(`${'#a'.repeat(1100)}${'a '.repeat(1100)}a`)).toEqual([spec([1023, 0, 1023])]);
		expect(specs(`:is(${'.a'.repeat(1100)})${'.b'.repeat(5)}`)).toEqual([spec([0, 1023, 0])]);
	});

	// The rules of wpt/css/selectors/{has,is,not,nth-child,nth-last-child}-specificity*.html, which assert
	// that one rule beats another; here the exact values.
	it('matches the WPT specificity tests', () => {
		const cases: [string, number][] = [
			['main :has(#foo)', spec([1, 0, 1])],
			['main :has(.foo)', spec([0, 1, 1])],
			['main :has(span#foo)', spec([1, 0, 2])],
			['main :has(.bar, #foo)', spec([1, 0, 1])],
			['main :has(#foo, .bar)', spec([1, 0, 1])],
			['main :has(.foo, .bar)', spec([0, 1, 1])],
			['main :has(span + span)', spec([0, 0, 3])],
			['main :has(span, li, p)', spec([0, 0, 2])],
			['main div:has(.foo)', spec([0, 1, 2])],
			['main div.baz', spec([0, 1, 2])],
			['main :not(#foo)', spec([1, 0, 1])],
			['main :not(div#foo)', spec([1, 0, 2])],
			['main :not(span, :not(:not(.a#foo)), p)', spec([1, 1, 1])],
			['main :not(span, :where(.a#foo), p)', spec([0, 0, 2])],
			['.b.c + .d + .q.r + .s + #target', spec([1, 6, 0])],
			// Ties with the rule above: both apply, in order.
			[':is(.a, .b.c + .d, .q) + :is(* + .p, .q.r + .s, * + .t) + #target', spec([1, 6, 0])],
			['.foo.bar', spec([0, 2, 0])],
			[':is(.qux)', spec([0, 1, 0])],
			[':where(.foo.bar.qux)', spec([0, 0, 0])],
			[':nth-child(3n of foo, bar, target)', spec([0, 1, 1])],
			['foo:nth-child(n)', spec([0, 1, 1])],
			[':nth-child(even of target.foo, .foo#bar, target.foo#bar, target#bar)', spec([1, 2, 1])],
			[':nth-child(even of .foo, #bar, target)', spec([1, 1, 0])],
			[':nth-last-child(3n of foo, bar, target)', spec([0, 1, 1])],
		];
		for (const [css, want] of cases) expect(specs(css), css).toEqual([want]);
	});
});

describe('nesting', () => {
	// wpt/css/css-nesting/parsing.html: [nested selector, CSSOM serialization (implied & printed)].
	const WPT_NESTED: [string, string][] = [
		['&', '&'],
		['&.bar', '&.bar'],
		['& .bar', '& .bar'],
		['& > .bar', '& > .bar'],
		['> .bar', '& > .bar'],
		['> & .bar', '& > & .bar'],
		['+ .bar &', '& + .bar &'],
		['+ .bar, .foo, > .baz', '& + .bar, & .foo, & > .baz'],
		['.foo', '& .foo'],
		['.test > & .bar', '.test > & .bar'],
		['.foo, .foo &', '& .foo, .foo &'],
		['.foo, .bar', '& .foo, & .bar'],
		[':is(.bar, .baz)', '& :is(.bar, .baz)'],
		['&:is(.bar, .baz)', '&:is(.bar, .baz)'],
		[':is(.bar, &.baz)', ':is(.bar, &.baz)'],
		['&:is(.bar, &.baz)', '&:is(.bar, &.baz)'],
		['div&', 'div&'],
		['.class&', '.class&'],
		['&.class', '&.class'],
		['[attr]&', '[attr]&'],
		['&[attr]', '&[attr]'],
		['#id&', '#id&'],
		['&#id', '&#id'],
		[':hover&', ':hover&'],
		['&:hover', '&:hover'],
		[':is(div)&', ':is(div)&'],
		['&:is(div)', '&:is(div)'],
		['& .bar & .baz & .qux', '& .bar & .baz & .qux'],
		['&&', '&&'],
		['& > section, & > article', '& > section, & > article'],
		['& + .baz, &.qux', '& + .baz, &.qux'],
	];

	it('parses the WPT nesting cases', () => {
		for (const [css, want] of WPT_NESTED)
			expect(text(css, { nested: true, implied: true }), css).toBe(want);
		expect(text('&div', { nested: true })).toBeNull();
	});

	it('implies `&` before relative selectors', () => {
		expect(text('> .a', { nested: true })).toBe('> .a');
		expect(text('.a', { nested: true })).toBe('.a');
		expect(text('div', { nested: true, implied: true })).toBe('& div');
		expect(text('~ a &', { nested: true, implied: true })).toBe('& ~ a &');
		expect(text(':not(&) a', { nested: true, implied: true })).toBe(':not(&) a');
		expect(text('> ', { nested: true })).toBeNull();
		expect(text('a,', { nested: true })).toBeNull();
		expect(text('> > a', { nested: true })).toBeNull();
		const x = engine();
		const d = decode(x, compileNested(x, '> .a'));
		expect(d.selectors[0]!.compounds[0]).toEqual({
			combinator: '',
			pseudoElement: false,
			simples: [{ kind: 'nest', implied: true, parent: -1 }],
		});
		expect(d.selectors[0]!.compounds[1]!.combinator).toBe('>');
	});

	it('resolves `&` to the parent list, at any depth', () => {
		const x = engine();
		const parent = compile(x, '.p, #q');
		const child = compileNested(x, '.a, :is(&) > b, :nth-child(1 of &), :has(+ &)');
		x.probeResolve(child, parent);
		const nests: number[] = [];
		const walk = (v: unknown): void => {
			if (Array.isArray(v)) v.forEach(walk);
			else if (v && typeof v === 'object') {
				const o = v as Record<string, unknown>;
				if (o.kind === 'nest') nests.push(o.parent as number);
				Object.values(o).forEach(walk);
			}
		};
		walk(decode(x, child));
		expect(nests).toEqual([parent, parent, parent, parent]);
		// & counts as the parent's most specific selector, #q; only `.a` gets an implied `&`.
		expect(specificities(x, child)).toEqual([
			spec([1, 1, 0]),
			spec([1, 0, 1]),
			spec([1, 1, 0]),
			spec([1, 0, 0]),
		]);
	});

	it('chains through grandparents', () => {
		const x = engine();
		const a = compile(x, '#a');
		const b = compileNested(x, '.b');
		const c = compileNested(x, '& c, .d');
		x.probeResolve(b, a);
		x.probeResolve(c, b);
		expect(specificities(x, b)).toEqual([spec([1, 1, 0])]);
		expect(specificities(x, c)).toEqual([spec([1, 1, 1]), spec([1, 2, 0])]);
	});

	it('resolving again recomputes specificity', () => {
		const x = engine();
		const p1 = compile(x, '.p');
		const p2 = compile(x, '#p');
		const c = compileNested(x, ':is(&)');
		x.probeResolve(c, p1);
		expect(specificities(x, c)).toEqual([spec([0, 1, 0])]);
		x.probeResolve(c, p2);
		expect(specificities(x, c)).toEqual([spec([1, 0, 0])]);
		x.probeResolve(c, -1);
		expect(specificities(x, c)).toEqual([spec([0, 0, 0])]);
	});

	// wpt/css/css-nesting/contextually-invalid-selectors-001.html: in `*, ::before { & * {} }`, `&` is
	// :is(*, ::before), where ::before is invalid and adds nothing.
	it('ignores parent selectors with pseudo-elements', () => {
		const x = engine();
		const parent = compile(x, '*, ::before, #a::after');
		const child = compileNested(x, '& *');
		x.probeResolve(child, parent);
		expect(specificities(x, child)).toEqual([spec([0, 0, 0])]);
	});

	// wpt/css/css-nesting/top-level-parent-pseudo-specificity.html
	it('gives top-level `&` no specificity', () => {
		expect(specs('&')).toEqual([0]);
		expect(specs(':where(&)')).toEqual([0]);
	});
});

describe('WPT css/selectors/parsing', () => {
	it('accepts the valid selectors and serializes them as CSSOM does', () => {
		for (const [css, want] of WPT_VALID) {
			const got = text(css);
			if (Array.isArray(want)) expect(want, css).toContain(got);
			else expect(got, css).toBe(want);
		}
	});

	it('accepts the forgiving selectors', () => {
		for (const css of WPT_FORGIVING) expect(text(css), css).not.toBeNull();
	});

	it('rejects the invalid selectors', () => {
		for (const css of WPT_INVALID) expect(text(css), css).toBeNull();
	});

	// parse-is-where.html generates its cases for both pseudo-classes.
	it('passes parse-is-where', () => {
		const cases: [string, string | null][] = [
			['{}(div )', '{}(div)'],
			['{}(div + bar, div ~ .baz)', null],
			['{}(:is(div))', null],
			['{}(:where(div))', null],
			[':host({}(div))', null],
			[':host({}(div ))', ':host({}(div))'],
			[':host({}(div .foo))', null],
			['{}(:hover, :active)', null],
			['{}(div):hover', null],
			['{}(div)::before', null],
			['{}(::before)', null],
			['{}(div) + bar', null],
			['::part(foo){}(:hover)', null],
			["::part(foo){}([attr='value'])", null],
			[':not({}(div))', null],
			[':not({}(div .foo))', null],
			['{}(,,,)', '{}(, , , )'],
			[':host({}(,,,))', ':host({}(, , , ))'],
			[':host({}(.a, .b+.c, .d))', null],
			['{}(::before:HOVER, .a)', null],
			[':has({}(:has(.a+.b)))', null],
			['{}(::before:HOVER  )', '{}(::before:HOVER)'],
		];
		for (const pseudo of [':is', ':where']) {
			for (const [pattern, expected] of cases) {
				const css = pattern.replace('{}', pseudo);
				const want = (expected ?? pattern).replace('{}', pseudo);
				expect(text(css), css).toBe(want);
			}
		}
	});

	// parse-anplusb.html, run for each nth pseudo-class.
	it('passes parse-anplusb', () => {
		const valid: [string, string][] = [
			['1n+0', 'n'],
			['n+0', 'n'],
			['n', 'n'],
			['-n+0', '-n'],
			['-n', '-n'],
			['N', 'n'],
			['+n+3', 'n+3'],
			[' +n + 7 ', 'n+7'],
			['  N- 123', 'n-123'],
			['n- 10', 'n-10'],
			['-n\n- 1', '-n-1'],
			[' 23n\n\n+\n\n123 ', '23n+123'],
		];
		const invalid = [
			'n- 1 2',
			'n-b1',
			'n-+1',
			'n-1n',
			'-n -b1',
			'-1n- b1',
			'-n-13b1',
			'-n-+1',
			'-n+n',
			'+ 1n',
			'  n +12 3',
			'  12 n ',
			'+12n-0+1',
			'+12N -- 1',
			'+12 N ',
			'+ n + 7',
		];
		for (const name of [':nth-child', ':nth-last-child', ':nth-of-type', ':nth-last-of-type']) {
			for (const [arg, want] of valid)
				expect(text(`${name}(${arg})`), arg).toBe(`${name}(${want})`);
			for (const arg of invalid) expect(text(`${name}(${arg})`), arg).toBeNull();
		}
	});
});

// ---- Differential fuzz against test/reference-selectors.ts, a reference written from the specs alone ----

type Rand = () => number;

function mulberry32(seed: number): Rand {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const pick = <T>(r: Rand, a: readonly T[]) => a[Math.floor(r() * a.length)]!;

const TYPES = ['a', 'DIV', '*', '*|*', '|a', '*|b', '|*', '\\31 x', 'ns|a'];
const SUBCLASSES = [
	'.c',
	'.C',
	'#d',
	'#1',
	'[e]',
	'[f=g]',
	'[h|="i" i]',
	'[j ~= k s]',
	'[*|l]',
	'[|m^=n]',
	'[o$="p"]',
	'[q*=r I]',
	'[s=t x]',
	':hover',
	':HOVER',
	':focus-visible',
	':first-child',
	':empty',
	':unknown',
	':hover()',
	':lang(en, "fr")',
	':dir(ltr)',
	':state(--x)',
	':heading(1, 2)',
	':heading',
	':host',
	'&',
	'.\\@',
	'#-x',
];
const PSEUDO_ELEMENT_TAILS = [
	'::before',
	':before',
	'::after',
	'::marker',
	'::placeholder',
	'::selection',
	'::part(p q)',
	'::part(p)::before',
	'::part(p):hover',
	'::cue',
	'::view-transition-old(*)',
	'::highlight(h)',
	'::before:hover',
	'::before:first-child',
	'::slotted(x)',
	'::slotted(.y)::after',
	'::part(z):is(:focus, .no)',
];
const AN_B = [
	'odd',
	'even',
	'2n+1',
	'-n+3',
	'n',
	'+n',
	'3',
	'-2',
	'2n- 1',
	'n-1',
	'-n-1',
	'N',
	'0n',
	' 5n + 2 ',
	'+ n',
	'1.5',
];
const COMBINATORS = [' ', ' > ', '>', ' + ', '+', ' ~ ', '~', '  ', ' || '];
const FUNCTIONS = [
	':is',
	':where',
	':not',
	':has',
	':nth-child',
	':nth-last-child',
	':nth-of-type',
	':host',
	':IS',
	'::slotted',
];
const NOISE = [
	')',
	'(',
	']',
	'[',
	'"',
	'{',
	'}',
	',',
	' ',
	':',
	'.',
	'#',
	'*',
	'|',
	'&',
	'>',
	'+',
	'~',
	'\\',
	'1',
	'n',
];

/** A random selector list, mostly well-formed; rare picks and mutations make some invalid. */
function generate(r: Rand, { depth, relative }: { depth: number; relative: boolean }): string {
	const complexes = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
		let s = relative && r() < 0.4 ? pick(r, ['> ', '+ ', '~ ', '>']) : '';
		const n = 1 + Math.floor(r() * 3);
		for (let i = 0; i < n; i++) {
			if (i) s += pick(r, COMBINATORS);
			let compound = r() < 0.5 ? pick(r, TYPES) : '';
			const subclasses = (compound ? 0 : 1) + Math.floor(r() * 2);
			for (let k = 0; k < subclasses; k++) {
				if (depth < 3 && r() < 0.3) {
					const f = pick(r, FUNCTIONS);
					if (f.startsWith(':nth')) {
						const of = r() < 0.4 ? ` of ${generate(r, { depth: depth + 1, relative: false })}` : '';
						compound += `${f}(${pick(r, AN_B)}${of})`;
					} else compound += `${f}(${generate(r, { depth: depth + 1, relative: f === ':has' })})`;
				} else compound += pick(r, SUBCLASSES);
			}
			if (i === n - 1 && r() < 0.2) compound += pick(r, PSEUDO_ELEMENT_TAILS);
			s += compound;
		}
		return s;
	});
	return complexes.join(pick(r, [', ', ',', ' , ']));
}

function mutate(r: Rand, css: string): string {
	let s = css;
	for (let i = 0; i < 1 + Math.floor(r() * 2); i++) {
		const p = Math.floor(r() * (s.length + 1));
		const m = r();
		if (m < 0.4) s = s.slice(0, p) + s.slice(p + 1);
		else if (m < 0.8) s = s.slice(0, p) + pick(r, NOISE) + s.slice(p);
		else s = s.slice(0, p);
	}
	return s;
}

describe('differential', () => {
	const PARENT_SPEC = spec([1, 1, 0]);

	function check(css: string, nested: boolean) {
		const x = engine();
		const parent = compile(x, '#p.q');
		const list = nested ? compileNested(x, css) : compile(x, css);
		if (list >= 0) x.probeResolve(list, nested ? parent : -1);
		const got =
			list < 0 ? null : { text: serialize(decode(x, list)), specificity: specificities(x, list) };
		const want = refCompile(css, nested ? { nested, parentSpecificity: PARENT_SPEC } : undefined);
		expect(got, `${nested ? 'nested ' : ''}${JSON.stringify(css)}`).toEqual(want);
		return got !== null;
	}

	it('agrees with the reference on generated selectors', () => {
		const r = mulberry32(1);
		let valid = 0;
		for (let i = 0; i < 8000; i++) {
			const nested = r() < 0.3;
			let css = generate(r, { depth: 0, relative: nested });
			if (r() < 0.25) css = mutate(r, css);
			if (check(css, nested)) valid++;
		}
		// Most cases must be valid, or the comparison says little about records and specificity.
		expect(valid).toBeGreaterThan(1600);
	});

	it('agrees with the reference on random token soup', () => {
		const r = mulberry32(2);
		const pieces = [
			...NOISE,
			'a',
			'b',
			'n',
			'i',
			'-',
			'_',
			'0',
			'=',
			'^',
			'$',
			'::',
			'\n',
			'/**/',
			'is(',
			'not(',
			'has(',
			'nth-child(',
			'of ',
			'odd',
			'é',
			'%',
			'!',
			'@',
			'part(',
			'host(',
			'before',
			'hover',
			'lang(',
			"'",
		];
		for (let i = 0; i < 4000; i++) {
			const n = 1 + Math.floor(r() * 14);
			let css = '';
			for (let k = 0; k < n; k++) css += pick(r, pieces);
			check(css, r() < 0.3);
		}
	});
});

const PSEUDO_CLASSES = [
	'hover',
	'active',
	'focus',
	'focus-visible',
	'focus-within',
	'any-link',
	'link',
	'visited',
	'local-link',
	'target',
	'target-within',
	'scope',
	'current',
	'past',
	'future',
	'playing',
	'paused',
	'seeking',
	'buffering',
	'stalled',
	'muted',
	'volume-locked',
	'open',
	'closed',
	'modal',
	'fullscreen',
	'picture-in-picture',
	'popover-open',
	'enabled',
	'disabled',
	'read-only',
	'read-write',
	'placeholder-shown',
	'autofill',
	'default',
	'checked',
	'indeterminate',
	'blank',
	'valid',
	'invalid',
	'in-range',
	'out-of-range',
	'required',
	'optional',
	'user-valid',
	'user-invalid',
	'root',
	'empty',
	'first-child',
	'last-child',
	'only-child',
	'first-of-type',
	'last-of-type',
	'only-of-type',
	'defined',
	'host',
	'heading',
];

const PSEUDO_ELEMENTS = [
	'before',
	'after',
	'first-line',
	'first-letter',
	'marker',
	'placeholder',
	'selection',
	'backdrop',
	'file-selector-button',
	'grammar-error',
	'spelling-error',
	'target-text',
	'view-transition',
	'details-content',
	'checkmark',
	'picker-icon',
	'scroll-marker',
	'scroll-marker-group',
	'cue',
];

// Mined from wpt/css/selectors/parsing/ in ../ui's @bomb.sh/web-platform-tests checkout, tentative files left out:
// [selector, expected serialization or the serializations accepted].
const WPT_VALID: [string, string | string[]][] = [
	['[att]', '[att]'],
	['[att=val]', '[att="val"]'],
	['[att~=val]', '[att~="val"]'],
	['[att|=val]', '[att|="val"]'],
	['h1[title]', 'h1[title]'],
	["span[class='example']", 'span[class="example"]'],
	['a[hreflang=fr]', 'a[hreflang="fr"]'],
	["a[hreflang|='en']", 'a[hreflang|="en"]'],
	['[att^=val]', '[att^="val"]'],
	['[att$=val]', '[att$="val"]'],
	['[att*=val]', '[att*="val"]'],
	['object[type^="image/"]', 'object[type^="image/"]'],
	['a[href$=".html"]', 'a[href$=".html"]'],
	['p[title*="hello"]', 'p[title*="hello"]'],
	['[*|att]', '[*|att]'],
	['[|att]', '[att]'],
	['body > p', 'body > p'],
	['div ol>li p', 'div ol > li p'],
	['*.pastoral', ['*.pastoral', '.pastoral']],
	['.pastoral', ['*.pastoral', '.pastoral']],
	['h1.pastoral', 'h1.pastoral'],
	['p.pastoral.marine', 'p.pastoral.marine'],
	['h1 em', 'h1 em'],
	['div * p', 'div * p'],
	['div p *[href]', ['div p *[href]', 'div p [href]']],
	[':focus-visible', ':focus-visible'],
	['a:focus-visible', 'a:focus-visible'],
	[':focus:not(:focus-visible)', ':focus:not(:focus-visible)'],
	[':has(a)', ':has(a)'],
	[':has(#a)', ':has(#a)'],
	[':has(.a)', ':has(.a)'],
	[':has([a])', ':has([a])'],
	[':has([a="b"])', ':has([a="b"])'],
	[':has([a|="b"])', ':has([a|="b"])'],
	[':has(:hover)', ':has(:hover)'],
	['*:has(.a)', ['*:has(.a)', ':has(.a)']],
	['.a:has(.b)', '.a:has(.b)'],
	['.a:has(> .b)', '.a:has(> .b)'],
	['.a:has(~ .b)', '.a:has(~ .b)'],
	['.a:has(+ .b)', '.a:has(+ .b)'],
	['.a:has(.b) .c', '.a:has(.b) .c'],
	['.a .b:has(.c)', '.a .b:has(.c)'],
	['.a .b:has(.c .d)', '.a .b:has(.c .d)'],
	['.a .b:has(.c .d) .e', '.a .b:has(.c .d) .e'],
	['.a:has(.b:is(.c .d))', '.a:has(.b:is(.c .d))'],
	['.a:is(.b:has(.c) .d)', '.a:is(.b:has(.c) .d)'],
	['.a:not(:has(.b))', '.a:not(:has(.b))'],
	['.a:has(:not(.b))', '.a:has(:not(.b))'],
	['.a:has(.b):has(.c)', '.a:has(.b):has(.c)'],
	['*|*:has(*)', ':has(*)'],
	[':has(*|*)', ':has(*)'],
	[':heading', ':heading'],
	[':heading(2)', ':heading(2)'],
	[':heading(99999)', ':heading(99999)'],
	[':heading(0)', ':heading(0)'],
	[':heading(0, 1, 2)', ':heading(0, 1, 2)'],
	[':heading(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)', ':heading(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)'],
	[':heading(-1)', ':heading(-1)'],
	['h1:heading', 'h1:heading'],
	['h1:heading(1)', 'h1:heading(1)'],
	['h1:heading(2)', 'h1:heading(2)'],
	['h1#chapter1', 'h1#chapter1'],
	['#chapter1', '#chapter1'],
	['*#z98y', ['*#z98y', '#z98y']],
	[':is(ul,ol,.list) > [hidden]', ':is(ul, ol, .list) > [hidden]'],
	[':is(:hover,:focus)', ':is(:hover, :focus)'],
	['a:is(:not(:hover))', 'a:is(:not(:hover))'],
	[':is(#a)', ':is(#a)'],
	['.a.b ~ :is(.c.d ~ .e.f)', '.a.b ~ :is(.c.d ~ .e.f)'],
	['.a.b ~ .c.d:is(span.e + .f, .g.h > .i.j .k)', '.a.b ~ .c.d:is(span.e + .f, .g.h > .i.j .k)'],
	['button:not([disabled])', 'button:not([disabled])'],
	['*:not(foo)', ['*:not(foo)', ':not(foo)']],
	[':not(:link):not(:visited)', ':not(:link):not(:visited)'],
	['*|*:not(*)', ':not(*)'],
	[':not(:hover)', ':not(:hover)'],
	[':not(*|*)', ':not(*)'],
	['foo:not(bar)', 'foo:not(bar)'],
	[':not(:not(foo))', ':not(:not(foo))'],
	[':not(.a .b)', ':not(.a .b)'],
	[':not(.a + .b)', ':not(.a + .b)'],
	[':not(.a .b ~ c)', ':not(.a .b ~ c)'],
	[':not(span.a, div.b)', ':not(span.a, div.b)'],
	[':not(.a .b ~ c, .d .e)', ':not(.a .b ~ c, .d .e)'],
	[':not(:host)', ':not(:host)'],
	[':not(:host(.a))', ':not(:host(.a))'],
	[':host(:not(.a))', ':host(:not(.a))'],
	[':not(:host(:not(.a)))', ':not(:host(:not(.a)))'],
	[':not([disabled][selected])', ':not([disabled][selected])'],
	[':not([disabled],[selected])', ':not([disabled], [selected])'],
	['::part(--foo)', '::part(--foo)'],
	['::part(bar)', '::part(bar)'],
	['::part(--)', '::part(--)'],
	['::part(--0)', '::part(--0)'],
	['::part(foo bar)', '::part(foo bar)'],
	['::part(-foo bar)', '::part(-foo bar)'],
	['::part(foo):focus', '::part(foo):focus'],
	['::part(foo):hover', '::part(foo):hover'],
	['::part(foo):focus-within', '::part(foo):focus-within'],
	['::part(foo)::before', '::part(foo)::before'],
	['::part(foo)::after', '::part(foo)::after'],
	['::part(foo)::placeholder', '::part(foo)::placeholder'],
	['::part(foo)::first-line', '::part(foo)::first-line'],
	['::part(foo)::first-letter', '::part(foo)::first-letter'],
	['::part(foo)::file-selector-button', '::part(foo)::file-selector-button'],
	['::part(foo):is(:focus)', '::part(foo):is(:focus)'],
	[':lang(en)::part(foo)', ':lang(en)::part(foo)'],
	[':dir(ltr)::part(foo)', ':dir(ltr)::part(foo)'],
	['::part(foo):lang(en)', '::part(foo):lang(en)'],
	['::part(foo):dir(ltr)', '::part(foo):dir(ltr)'],
	['::part(foo):disabled', '::part(foo):disabled'],
	['::part(foo):checked', '::part(foo):checked'],
	['math + p', 'math + p'],
	['h1.opener + h2', 'h1.opener + h2'],
	['h1 ~ pre', 'h1 ~ pre'],
	['::slotted(bar)', '::slotted(bar)'],
	['::slotted([attr="foo"])', '::slotted([attr="foo"])'],
	['::slotted(*)', '::slotted(*)'],
	['::slotted(.class)', '::slotted(.class)'],
	['::slotted(:not(foo))', '::slotted(:not(foo))'],
	[
		'::slotted(:not(:nth-last-of-type(2)):not([slot="foo"]))',
		'::slotted(:not(:nth-last-of-type(2)):not([slot="foo"]))',
	],
	['::slotted(:first-child)', '::slotted(:first-child)'],
	['::slotted(:hover)', '::slotted(:hover)'],
	['::slotted(:has(:first-child:last-child))', '::slotted(:has(:first-child:last-child))'],
	[':state(--foo)', ':state(--foo)'],
	[':state(bar)', ':state(bar)'],
	[':state(--)', ':state(--)'],
	[':state(--0)', ':state(--0)'],
	[':host(:state(--foo))', ':host(:state(--foo))'],
	['my-input[type="foo"]:state(checked)', 'my-input[type="foo"]:state(checked)'],
	['my-input[type="foo"]:state(--0)::before', 'my-input[type="foo"]:state(--0)::before'],
	['my-input[type="foo"]:state(--0)::part(inner)', 'my-input[type="foo"]:state(--0)::part(inner)'],
	[
		'my-input[type="foo"]:state(--0)::part(inner):state(bar)',
		'my-input[type="foo"]:state(--0)::part(inner):state(bar)',
	],
	['::part(inner):state(bar)::before', '::part(inner):state(bar)::before'],
	['::part(inner):state(bar)::after', '::part(inner):state(bar)::after'],
	['*', '*'],
	['div :first-child', ['div *:first-child', 'div :first-child']],
	['div *:first-child', ['div *:first-child', 'div :first-child']],
	[':where(ul,ol,.list) > [hidden]', ':where(ul, ol, .list) > [hidden]'],
	[':where(:hover,:focus)', ':where(:hover, :focus)'],
	['a:where(:not(:hover))', 'a:where(:not(:hover))'],
	[':where(#a)', ':where(#a)'],
	['.a.b ~ :where(.c.d ~ .e.f)', '.a.b ~ :where(.c.d ~ .e.f)'],
	[
		'.a.b ~ .c.d:where(span.e + .f, .g.h > .i.j .k)',
		'.a.b ~ .c.d:where(span.e + .f, .g.h > .i.j .k)',
	],
];

// Valid only because :is()/:where() forgive; CSSOM serializes the dropped parts as written, the engine drops them.
const WPT_FORGIVING: string[] = [
	':has(:is(:has(*)))',
	':has(:where(:has(*)))',
	':has(:is(.a, 123))',
	'::part(foo):is(ul)',
	'::part(foo):is(nav ul)',
	'::part(foo):where(ul)',
	'::part(foo):where(nav ul)',
];

const WPT_INVALID: string[] = [
	':-internal-animating-full-screen-transition',
	':-internal-fullscreen-document',
	':-internal-html-document',
	':-internal-media-document',
	':-khtml-drag',
	':-webkit-animating-full-screen-transition',
	':-webkit-full-page-media',
	':-webkit-full-screen-ancestor',
	':-webkit-full-screen-controls-hidden',
	':-webkit-full-screen-document',
	'::-apple-attachment-controls-container',
	'::-internal-loading-auto-fill-button',
	'.a:has(.b:has(.c))',
	':has',
	'.a:has',
	'.a:has b',
	':has()',
	':has(123)',
	':has(.a, 123)',
	':heading()',
	':heading(1.0)',
	':heading(1.4)',
	':heading(n)',
	':heading(odd)',
	':heading(even)',
	':heading(2n)',
	':heading(2n+1)',
	':heading(2n+2)',
	':heading(-n+3)',
	':heading(2n, 3n)',
	':heading(2, 3n)',
	':heading(2 of .foo)',
	':heading(2n of .foo)',
	':heading(calc(1))',
	':heading(max(1, 2))',
	':heading(min(1, 2)',
	':heading(var(--level))',
	':not()',
	':not(:not())',
	':not(::before)',
	':not(:unknownpseudo)',
	':not(.a, :unknownpseudo)',
	':not(:unknownpseudo, .a)',
	':host(:not(.a .b))',
	':part()',
	':part(0)',
	":part('foo')",
	':part([foo])',
	'::part(foo) + ::part(bar)',
	'::part(foo):has(li)',
	'::slotted',
	'::slotted()',
	'::slotted(0)',
	':slotted(foo)',
	'::slotted(foo):first-child',
	'::slotted(foo):hover',
	'::slotted(foo):focus',
	'::slotted(foo):lang(en)',
	'::slotted(foo):dir(ltr)',
	'::slotted(foo) + ::slotted(bar)',
	':state',
	':state(',
	':state()',
	':state(0)',
	':state(0rem)',
	':state(url())',
	':state(foo(1))',
	':state(:host)',
	'my-input::after:state(foo)',
	'::part(inner):state(bar)::before:state(foo)',
	'::part(inner):state(bar)::after:state(foo)',
	'my-input::first-letter:state(foo)',
	'::slotted(foo):state(foo)',
];
