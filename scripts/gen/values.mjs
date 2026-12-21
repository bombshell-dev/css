// Writes slice D's tables: engine/values-data.zena (the static tables at T_VALUES, engine/layout.zena),
// scripts/gen/values-props.txt (the property table as text, which tests read) and the generated section of
// docs/gaps.md (the grammars the engine can't match yet).
//
// The property table comes from @webref/css, the machine-readable extract of the CSS specs, with the local changes
// in values-overrides.txt. The word lists are below. A word list is its words, each followed by one space, then a 0
// byte (values-core.zena's wordIndex). Code indexes some lists by position, so their order is fixed: the comment on
// each names the constants that depend on it.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { GeneratorError, zenaTable } from './table.mjs';

const GENERATOR = 'values.mjs';

const LISTS = {
	// values-core.zena's U_*: ids from 2, grouped by type (lengths, angles, times, frequencies, resolutions, flex).
	UNITS:
		'px cm mm q in pt pc em rem ex rex cap rcap ch rch ic ric lh rlh vw vh vi vb vmin vmax svw svh svi svb svmin ' +
		'svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax cqw cqh cqi cqb cqmin cqmax deg grad rad turn s ' +
		'ms hz khz dpi dpcm dppx x fr',
	// values-color.zena's CS_*; `xyz` is an alias the code maps to xyz-d65.
	SPACES:
		'srgb hsl hwb lab lch oklab oklch srgb-linear display-p3 a98-rgb prophoto-rgb rec2020 xyz-d50 xyz-d65 xyz',
	// color-mix's hue interpolation methods, in values-color.zena's order.
	HUES: 'shorter longer increasing decreasing',
	SYSTEM:
		'canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext ' +
		'highlight highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext ' +
		'activeborder activecaption appworkspace background buttonhighlight buttonshadow captiontext inactiveborder ' +
		'inactivecaption inactivecaptiontext infobackground infotext menu menutext scrollbar threeddarkshadow ' +
		'threedface threedhighlight threedlightshadow threedshadow window windowframe windowtext ' +
		// tty's terminal palette (its renderer spec's system colors), an extension with a `-ansi-` prefix.
		'-ansi-black -ansi-red -ansi-green -ansi-yellow -ansi-blue -ansi-magenta -ansi-cyan -ansi-white ' +
		'-ansi-bright-black -ansi-bright-red -ansi-bright-green -ansi-bright-yellow -ansi-bright-blue ' +
		'-ansi-bright-magenta -ansi-bright-cyan -ansi-bright-white',
	// values-grammar.zena's TY_*: the types the engine matches itself. A grammar's reference to one of these never
	// reads the spec's definition of it.
	TYPES:
		'length length-percentage percentage number integer angle time resolution flex color string url ' +
		'custom-ident ident dashed-ident any function frequency angle-percentage time-percentage ' +
		'frequency-percentage zero dimension declaration-value any-value hash-token opentype-tag opentype-language-tag grid-area-string ' +
		// values-image.zena's types.
		'image url-set position bg-position object-fit-value',
	// Properties and types (without the angle brackets) whose `||` and `&&` components keep their written order.
	// Anchor Positioning 1 applies a <try-tactic>'s flips in order, so reordering them would change the value.
	// WPT expects the other three, whose specs say nothing about the order, as written.
	SOURCE_ORDER: 'hanging-punctuation image-resolution word-space-transform try-tactic',
	// Keywords <custom-ident> never is (Cascade 6 adds revert-rule to the CSS-wide keywords).
	RESERVED: 'initial inherit unset revert revert-layer revert-rule default',
	// values-math.zena's M_* from M_CALC.
	FNS: 'calc min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp',
	// Math constants, in NUMF_CONST's aux order from 1.
	CONSTS: 'e pi infinity -infinity nan',
	// round()'s strategies, in values-math.zena's order.
	ROUNDING: 'nearest up down to-zero',
	// values.zena's W_*: the CSS-wide keywords.
	WIDE: 'initial inherit unset revert revert-layer revert-rule',
	// Functions substituted at computed-value time, which leave a value unparsed until then. A <dashed-function>
	// (CSS Functions and Mixins) is one too; its name is any `--` ident, so code checks for it apart from this list.
	SUBSTITUTIONS: 'var env attr inherit if random-item ident',
	// The substitution functions whose first argument must be a custom property name.
	NAMED_SUBSTITUTIONS: 'var inherit',
};

// Spec types the engine reads as one of its own (TYPES): token productions, which the grammar engine matches by
// token kind.
const TYPE_ALIASES = {
	'ident-token': 'ident',
	'string-token': 'string',
	'url-token': 'url',
	'number-token': 'number',
	'dimension-token': 'dimension',
};

// CSS Color 4's named colors and their sRGB values. NAMED is the names as a word list; NAMED_RGB is 3 bytes per name,
// in the same order.
const NAMED = {
	aliceblue: 0xf0f8ff,
	antiquewhite: 0xfaebd7,
	aqua: 0x00ffff,
	aquamarine: 0x7fffd4,
	azure: 0xf0ffff,
	beige: 0xf5f5dc,
	bisque: 0xffe4c4,
	black: 0x000000,
	blanchedalmond: 0xffebcd,
	blue: 0x0000ff,
	blueviolet: 0x8a2be2,
	brown: 0xa52a2a,
	burlywood: 0xdeb887,
	cadetblue: 0x5f9ea0,
	chartreuse: 0x7fff00,
	chocolate: 0xd2691e,
	coral: 0xff7f50,
	cornflowerblue: 0x6495ed,
	cornsilk: 0xfff8dc,
	crimson: 0xdc143c,
	cyan: 0x00ffff,
	darkblue: 0x00008b,
	darkcyan: 0x008b8b,
	darkgoldenrod: 0xb8860b,
	darkgray: 0xa9a9a9,
	darkgreen: 0x006400,
	darkgrey: 0xa9a9a9,
	darkkhaki: 0xbdb76b,
	darkmagenta: 0x8b008b,
	darkolivegreen: 0x556b2f,
	darkorange: 0xff8c00,
	darkorchid: 0x9932cc,
	darkred: 0x8b0000,
	darksalmon: 0xe9967a,
	darkseagreen: 0x8fbc8f,
	darkslateblue: 0x483d8b,
	darkslategray: 0x2f4f4f,
	darkslategrey: 0x2f4f4f,
	darkturquoise: 0x00ced1,
	darkviolet: 0x9400d3,
	deeppink: 0xff1493,
	deepskyblue: 0x00bfff,
	dimgray: 0x696969,
	dimgrey: 0x696969,
	dodgerblue: 0x1e90ff,
	firebrick: 0xb22222,
	floralwhite: 0xfffaf0,
	forestgreen: 0x228b22,
	fuchsia: 0xff00ff,
	gainsboro: 0xdcdcdc,
	ghostwhite: 0xf8f8ff,
	gold: 0xffd700,
	goldenrod: 0xdaa520,
	gray: 0x808080,
	green: 0x008000,
	greenyellow: 0xadff2f,
	grey: 0x808080,
	honeydew: 0xf0fff0,
	hotpink: 0xff69b4,
	indianred: 0xcd5c5c,
	indigo: 0x4b0082,
	ivory: 0xfffff0,
	khaki: 0xf0e68c,
	lavender: 0xe6e6fa,
	lavenderblush: 0xfff0f5,
	lawngreen: 0x7cfc00,
	lemonchiffon: 0xfffacd,
	lightblue: 0xadd8e6,
	lightcoral: 0xf08080,
	lightcyan: 0xe0ffff,
	lightgoldenrodyellow: 0xfafad2,
	lightgray: 0xd3d3d3,
	lightgreen: 0x90ee90,
	lightgrey: 0xd3d3d3,
	lightpink: 0xffb6c1,
	lightsalmon: 0xffa07a,
	lightseagreen: 0x20b2aa,
	lightskyblue: 0x87cefa,
	lightslategray: 0x778899,
	lightslategrey: 0x778899,
	lightsteelblue: 0xb0c4de,
	lightyellow: 0xffffe0,
	lime: 0x00ff00,
	limegreen: 0x32cd32,
	linen: 0xfaf0e6,
	magenta: 0xff00ff,
	maroon: 0x800000,
	mediumaquamarine: 0x66cdaa,
	mediumblue: 0x0000cd,
	mediumorchid: 0xba55d3,
	mediumpurple: 0x9370db,
	mediumseagreen: 0x3cb371,
	mediumslateblue: 0x7b68ee,
	mediumspringgreen: 0x00fa9a,
	mediumturquoise: 0x48d1cc,
	mediumvioletred: 0xc71585,
	midnightblue: 0x191970,
	mintcream: 0xf5fffa,
	mistyrose: 0xffe4e1,
	moccasin: 0xffe4b5,
	navajowhite: 0xffdead,
	navy: 0x000080,
	oldlace: 0xfdf5e6,
	olive: 0x808000,
	olivedrab: 0x6b8e23,
	orange: 0xffa500,
	orangered: 0xff4500,
	orchid: 0xda70d6,
	palegoldenrod: 0xeee8aa,
	palegreen: 0x98fb98,
	paleturquoise: 0xafeeee,
	palevioletred: 0xdb7093,
	papayawhip: 0xffefd5,
	peachpuff: 0xffdab9,
	peru: 0xcd853f,
	pink: 0xffc0cb,
	plum: 0xdda0dd,
	powderblue: 0xb0e0e6,
	purple: 0x800080,
	rebeccapurple: 0x663399,
	red: 0xff0000,
	rosybrown: 0xbc8f8f,
	royalblue: 0x4169e1,
	saddlebrown: 0x8b4513,
	salmon: 0xfa8072,
	sandybrown: 0xf4a460,
	seagreen: 0x2e8b57,
	seashell: 0xfff5ee,
	sienna: 0xa0522d,
	silver: 0xc0c0c0,
	skyblue: 0x87ceeb,
	slateblue: 0x6a5acd,
	slategray: 0x708090,
	slategrey: 0x708090,
	snow: 0xfffafa,
	springgreen: 0x00ff7f,
	steelblue: 0x4682b4,
	tan: 0xd2b48c,
	teal: 0x008080,
	thistle: 0xd8bfd8,
	tomato: 0xff6347,
	turquoise: 0x40e0d0,
	violet: 0xee82ee,
	wheat: 0xf5deb3,
	white: 0xffffff,
	whitesmoke: 0xf5f5f5,
	yellow: 0xffff00,
	yellowgreen: 0x9acd32,
};

// ---- Value definition syntax (CSS Values 4 §2) ----

/**
 * Parses a value definition into a tree: { t: 'kw' | 'type' | 'prop' | 'lit' | 'num' | 'block' | 'func' | 'seq' |
 * 'all' | 'any' | 'alt' | 'mult' | 'req' }. Throws on text it can't read.
 */
export function parseSyntax(text, where) {
	const toks = lex(text, where);
	let i = 0;
	const peek = () => toks[i];
	const fail = (msg) => {
		throw new GeneratorError(GENERATOR, `${where}: ${msg} in ${JSON.stringify(text)}`);
	};
	const combine = ({ t, sep, next }) => {
		const kids = [next()];
		while (peek() === sep) {
			i++;
			kids.push(next());
		}
		return kids.length === 1 ? kids[0] : { t, kids };
	};
	const alt = () => combine({ t: 'alt', sep: '|', next: any });
	const any = () => combine({ t: 'any', sep: '||', next: all });
	const all = () => combine({ t: 'all', sep: '&&', next: seq });
	const seq = () => {
		const kids = [];
		while (i < toks.length && !['|', '||', '&&', ']', ')', "']'"].includes(peek()))
			kids.push(term());
		if (kids.length === 0) fail('an empty group');
		return kids.length === 1 ? kids[0] : { t: 'seq', kids };
	};
	const term = () => {
		let a = atom();
		for (;;) {
			const m = peek();
			if (m === '?') a = { t: 'mult', child: a, min: 0, max: 1 };
			else if (m === '*') a = { t: 'mult', child: a, min: 0, max: Infinity };
			else if (m === '+') a = { t: 'mult', child: a, min: 1, max: Infinity };
			else if (m === '#') a = { t: 'mult', child: a, min: 1, max: Infinity, hash: true };
			else if (typeof m === 'object' && m.range) {
				if (a.t === 'mult' && a.hash && a.min === 1 && a.max === Infinity && toks[i - 1] === '#') {
					a.min = m.range[0];
					a.max = m.range[1];
				} else a = { t: 'mult', child: a, min: m.range[0], max: m.range[1] };
			} else break;
			i++;
		}
		return a;
	};
	const atom = () => {
		const tok = toks[i++];
		if (tok === '[') {
			const r = alt();
			if (toks[i++] !== ']') fail('no `]`');
			if (peek() === '!') {
				i++;
				return { t: 'req', child: r };
			}
			return r;
		}
		if (tok === "'['") {
			const r = peek() === "']'" ? null : alt();
			if (toks[i++] !== "']'") fail("no `']'`");
			return { t: 'block', c: '[', child: r };
		}
		if (tok === '(') {
			const r = peek() === ')' ? null : alt();
			if (toks[i++] !== ')') fail('no `)`');
			return { t: 'block', c: '(', child: r };
		}
		if (typeof tok !== 'object') fail(`unexpected ${JSON.stringify(tok)}`);
		if (tok.func) {
			const r = peek() === ')' ? null : alt();
			if (toks[i++] !== ')') fail('no `)`');
			return { t: 'func', name: tok.func, child: r };
		}
		return tok.node;
	};
	const r = alt();
	if (i !== toks.length) fail(`unexpected ${JSON.stringify(toks[i])}`);
	return r;
}

function lex(text, where) {
	const out = [];
	let i = 0;
	const fail = (msg) => {
		throw new GeneratorError(GENERATOR, `${where}: ${msg} at ${i} in ${JSON.stringify(text)}`);
	};
	while (i < text.length) {
		const c = text[i];
		if (/\s/.test(c)) {
			i++;
		} else if (c === '<') {
			// A type, `<'prop'>`, or a generic type such as `<boolean-expr[ <if-test> ]>`.
			let depth = 0;
			let j = i;
			for (; j < text.length; j++) {
				if (text[j] === '<') depth++;
				else if (text[j] === '>' && --depth === 0) break;
			}
			if (j === text.length) fail('no `>`');
			out.push({ node: typeNode(text.slice(i + 1, j).trim(), where) });
			i = j + 1;
		} else if (c === "'") {
			const j = text.indexOf("'", i + 1);
			if (j < 0) fail("no closing `'`");
			const s = text.slice(i + 1, j);
			if (s === '[' || s === ']') out.push(`'${s}'`);
			else if (s.length === 1) out.push({ node: { t: 'lit', c: s } });
			else out.push({ node: { t: 'kw', v: s.toLowerCase() } });
			i = j + 1;
		} else if (text.startsWith('||', i) || text.startsWith('&&', i)) {
			out.push(text.slice(i, i + 2));
			i += 2;
		} else if ('|[]()?*+#!'.includes(c)) {
			out.push(c);
			i++;
		} else if (c === '{') {
			const m = /^\{\s*(\d+)\s*(,\s*(\d*)\s*)?\}/.exec(text.slice(i));
			if (!m) {
				out.push({ node: { t: 'lit', c } });
				i++;
				continue;
			}
			const lo = Number(m[1]);
			const hi = m[2] === undefined ? lo : m[3] === '' ? Infinity : Number(m[3]);
			out.push({ range: [lo, hi] });
			i += m[0].length;
		} else if (',/:;}@'.includes(c)) {
			out.push({ node: { t: 'lit', c } });
			i++;
		} else {
			const m = /^(-?[0-9.]+[a-zA-Z%]*|[a-zA-Z_-][a-zA-Z0-9_-]*\(?)/.exec(text.slice(i));
			if (!m) fail(`unexpected ${JSON.stringify(c)}`);
			const w = m[0];
			if (w.endsWith('(')) out.push({ func: w.slice(0, -1).toLowerCase() });
			else if (/^-?[0-9.]/.test(w)) out.push({ node: { t: 'num', v: w.toLowerCase() } });
			else out.push({ node: { t: 'kw', v: w.toLowerCase() } });
			i += w.length;
		}
	}
	return out;
}

function typeNode(inner, where) {
	if (inner.startsWith("'")) {
		const m = /^'\s*([a-zA-Z-]+)\s*'$/.exec(inner);
		if (!m) return { t: 'type', name: inner, bad: true };
		return { t: 'prop', name: m[1].toLowerCase() };
	}
	const m = /^([a-zA-Z0-9-]+(?:\(\))?)\s*(.*)$/.exec(inner);
	if (!m) throw new GeneratorError(GENERATOR, `${where}: bad type <${inner}>`);
	const name = m[1].toLowerCase();
	const rest = m[2].trim();
	if (rest === '') return { t: 'type', name };
	const range = /^\[\s*([^,\]]+)\s*,\s*([^\]]+)\s*\]$/.exec(rest);
	if (range) {
		const bound = (s) => {
			if (s === '∞' || s === 'inf') return Infinity;
			if (s === '-∞' || s === '-inf') return -Infinity;
			const v = Number(/^-?[0-9.]+/.exec(s)?.[0]);
			if (Number.isNaN(v)) throw new GeneratorError(GENERATOR, `${where}: bad bound in <${inner}>`);
			return v;
		};
		return { t: 'type', name, range: [bound(range[1]), bound(range[2])] };
	}
	if (/^(!\s*[a-z-]+\s*)+$/.test(rest)) {
		return {
			t: 'type',
			name,
			not: rest
				.split('!')
				.map((s) => s.trim())
				.filter(Boolean),
		};
	}
	// A generic type such as `<boolean-expr[ <if-test> ]>`, which the engine can't match.
	return { t: 'type', name: `${name}[]`, bad: true };
}

const PRECEDENCE = { seq: 4, all: 3, any: 2, alt: 1 };

/** The tree as the engine's grammar text (values-grammar.zena's compiler reads it). */
function emit(n) {
	const group = (k, parent) => {
		const s = emit(k);
		const p = PRECEDENCE[k.t];
		return p && p <= parent ? `[${s}]` : s;
	};
	switch (n.t) {
		case 'kw':
			return n.v;
		case 'num':
			return n.v;
		case 'lit':
			return n.c === ',' || n.c === '/' ? n.c : `'${n.c}'`;
		case 'prop':
			return `<'${n.name}'>`;
		case 'type': {
			if (n.range) {
				const b = (v) => (v === Infinity ? 'inf' : v === -Infinity ? '-inf' : String(v));
				return `<${n.name} [${b(n.range[0])},${b(n.range[1])}]>`;
			}
			if (n.not) return `<${n.name} ${n.not.map((w) => `!${w}`).join(' ')}>`;
			return `<${n.name}>`;
		}
		case 'block': {
			const close = n.c === '[' ? ']' : ')';
			return n.child ? `'${n.c}' ${emit(n.child)} '${close}'` : `'${n.c}' '${close}'`;
		}
		case 'func':
			return n.child ? `${n.name}(${emit(n.child)})` : `${n.name}()`;
		case 'req':
			return `[${emit(n.child)}]!`;
		case 'mult': {
			const inner = PRECEDENCE[n.child.t] ? `[${emit(n.child)}]` : emit(n.child);
			const hi = n.max === Infinity ? '' : String(n.max);
			let suffix;
			if (n.hash) suffix = n.min === 1 && n.max === Infinity ? '#' : `#{${n.min},${hi}}`;
			else if (n.min === 0 && n.max === 1) suffix = '?';
			else if (n.min === 0 && n.max === Infinity) suffix = '*';
			else if (n.min === 1 && n.max === Infinity) suffix = '+';
			else if (n.min === n.max) suffix = `{${n.min}}`;
			else suffix = `{${n.min},${hi}}`;
			return inner + suffix;
		}
		default: {
			const sep = { seq: ' ', all: '&&', any: '||', alt: '|' }[n.t];
			return n.kids.map((k) => group(k, PRECEDENCE[n.t])).join(sep);
		}
	}
}

/** Calls f on every node of the tree. */
function walk(n, f) {
	f(n);
	if (n.kids) for (const k of n.kids) walk(k, f);
	if (n.child) walk(n.child, f);
}

/** Replaces token-production types with the engine's equivalents. */
function aliasTypes(n) {
	walk(n, (k) => {
		if (k.t === 'type' && TYPE_ALIASES[k.name]) k.name = TYPE_ALIASES[k.name];
	});
	return n;
}

// ---- Overrides ----

/**
 * values-overrides.txt: `name;field;value` lines, each after a comment saying why. A name is a property, or a type
 * as `<name>`. Fields: `syntax` (a property's or type's grammar), `initial`, `inherited` (`yes` or `no`),
 * `longhand` (the value is empty: the engine keeps a shorthand as a longhand of its own) and `expand` (`none`: the
 * engine doesn't expand the shorthand from its grammar).
 */
function overrides(text) {
	const out = new Map();
	let why = false;
	for (const [n, line] of text.split('\n').entries()) {
		if (line.startsWith('#')) {
			why = line.slice(1).trim() !== '' || why;
			continue;
		}
		if (line.trim() === '') {
			why = false;
			continue;
		}
		const m = /^([^;]+);(syntax|initial|inherited|longhand|longhands|expand);(.*)$/.exec(line);
		if (!m) throw new GeneratorError(GENERATOR, `values-overrides.txt:${n + 1}: bad line`);
		if (!why) {
			throw new GeneratorError(
				GENERATOR,
				`values-overrides.txt:${n + 1}: an override needs a comment saying why`,
			);
		}
		const [, name, field, value] = m;
		if (!out.has(name)) out.set(name, {});
		if (field in out.get(name)) {
			throw new GeneratorError(GENERATOR, `values-overrides.txt:${n + 1}: ${name} ${field} twice`);
		}
		out.get(name)[field] = value;
	}
	return out;
}

// ---- The table ----

/** Whether a webref initial value is prose rather than a value. */
const proseInitial = (s) =>
	s === undefined ||
	/\b(see|depends|defined|n\/a|individual|specified|user agent|tbd|implementation-dependent)\b/i.test(
		s,
	);

/** The webref data and the overrides, resolved into the engine's property table. */
export function table(css, over) {
	const used = new Set();
	const ov = (name) => {
		const o = over.get(name);
		if (o) used.add(name);
		return o ?? {};
	};
	const byName = new Map(css.properties.map((p) => [p.name, p]));
	const aliases = css.properties
		.filter((p) => p.legacyAliasOf)
		.map((p) => [p.name, p.legacyAliasOf])
		.sort((a, b) => (a[0] < b[0] ? -1 : 1));
	for (const [alias, target] of aliases) {
		if (!byName.has(target) || byName.get(target).legacyAliasOf) {
			throw new GeneratorError(
				GENERATOR,
				`${alias} is an alias of ${target}, which isn't a property`,
			);
		}
	}
	const props = css.properties
		.filter((p) => !p.legacyAliasOf)
		.map((p) => ({ webref: p, name: p.name, o: ov(p.name) }))
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

	// Types: the spec's named types and functions with a grammar, preferring a definition that isn't scoped to one
	// feature (`for`), then the overrides' types.
	const types = new Map();
	for (const t of [...css.types, ...css.functions]) {
		if (!t.syntax) continue;
		const name = t.name.toLowerCase();
		if (types.has(name) && t.for) continue;
		types.set(name, t.syntax);
	}
	for (const [name, o] of over) {
		if (!name.startsWith('<')) continue;
		used.add(name);
		if (o.syntax === undefined)
			throw new GeneratorError(GENERATOR, `override ${name}: only syntax`);
		types.set(name.slice(1, -1), o.syntax);
	}
	const builtin = new Set(LISTS.TYPES.split(' '));

	// Every property the overrides must settle, reported together.
	const unsettled = [];
	const rows = [];
	for (const p of props) {
		const { webref: w, o } = p;
		const syntax = o.syntax ?? w.syntax;
		if (syntax === undefined) {
			unsettled.push(`${p.name} has no syntax`);
			continue;
		}
		// An override's empty initial value makes a shorthand without longhands, and its `longhands` one with them.
		const shorthand =
			(w.longhands !== undefined && o.longhand === undefined) ||
			o.initial === '' ||
			o.longhands !== undefined;
		const longhands = o.longhands === undefined ? w.longhands : o.longhands.split(' ');
		let initial = '';
		if (!shorthand && p.name !== 'all') {
			initial = o.initial ?? w.initial;
			if (o.initial === undefined && proseInitial(initial)) {
				unsettled.push(`${p.name}'s initial value is ${JSON.stringify(initial)}`);
			}
		}
		let inherited = o.inherited ?? w.inherited;
		if (!['yes', 'no'].includes(inherited)) {
			if (!shorthand && p.name !== 'all')
				unsettled.push(`${p.name}: inherited is ${JSON.stringify(inherited)}`);
			inherited = 'no';
		}
		rows.push({
			name: p.name,
			inherited: inherited === 'yes',
			initial: (initial ?? '').trim().replace(/\s+/g, ' '),
			tree: aliasTypes(parseSyntax(syntax, p.name)),
			shorthand,
			longhands: shorthand ? (longhands ?? []) : [],
			resets: shorthand ? (w.resetLonghands ?? []) : [],
			expand: o.expand,
		});
	}
	for (const name of over.keys())
		if (!used.has(name)) unsettled.push(`override ${name}: no such property`);
	if (unsettled.length) {
		throw new GeneratorError(
			GENERATOR,
			`values-overrides.txt must settle:\n  ${unsettled.join('\n  ')}`,
		);
	}
	const rowOf = new Map(rows.map((r) => [r.name, r]));
	// A grammar's or a shorthand's reference to a legacy alias means the property it names.
	const aliasOf = new Map(aliases);
	const real = (name) => aliasOf.get(name) ?? name;
	for (const r of rows) {
		walk(r.tree, (n) => {
			if (n.t === 'prop') n.name = real(n.name);
		});
		r.longhands = r.longhands.map(real);
		r.resets = r.resets.map(real);
	}

	// The longhands a shorthand sets, with any longhand that is itself a shorthand replaced by its own.
	const leaves = (name, seen = new Set()) => {
		const r = rowOf.get(name);
		if (!r) throw new GeneratorError(GENERATOR, `${name} isn't a property`);
		if (!r.shorthand) return [name];
		if (seen.has(name)) throw new GeneratorError(GENERATOR, `${name}'s longhands loop`);
		seen.add(name);
		return [...new Set([...r.longhands, ...r.resets].flatMap((l) => leaves(l, seen)))];
	};

	// Types reachable from property grammars, in order of first reference; the ones the engine can't match.
	const reached = new Map();
	const missing = new Map();
	const visit = (tree) => {
		walk(tree, (n) => {
			if (n.t === 'prop' && !rowOf.has(n.name)) n.bad = true;
			if (n.t !== 'type' || builtin.has(n.name) || reached.has(n.name)) return;
			if (n.bad || !types.has(n.name)) {
				if (!missing.has(n.name))
					missing.set(n.name, n.bad ? 'generic type' : 'no grammar in the specs');
				return;
			}
			const t = aliasTypes(parseSyntax(types.get(n.name), `<${n.name}>`));
			walk(t, (k) => {
				if (k.t === 'prop') k.name = real(k.name);
			});
			reached.set(n.name, t);
			visit(t);
		});
	};
	for (const r of rows) visit(r.tree);

	// What each property's grammar needs that the engine lacks, through the types it reaches.
	const needs = new Map();
	const lacks = (tree, stack = new Set()) => {
		const out = new Set();
		walk(tree, (n) => {
			if (n.t === 'num') out.add(`number literal ${n.v}`);
			if (n.t === 'prop' && n.bad) out.add(`<'${n.name}'>`);
			if (n.t !== 'type' || builtin.has(n.name)) return;
			if (missing.has(n.name)) {
				out.add(`<${n.name}>`);
				return;
			}
			if (stack.has(n.name)) return;
			if (!needs.has(n.name)) {
				stack.add(n.name);
				needs.set(n.name, lacks(reached.get(n.name), stack));
				stack.delete(n.name);
			}
			for (const x of needs.get(n.name)) out.add(x);
		});
		return out;
	};
	const unmatched = [];
	for (const r of rows) {
		const l = new Set(lacks(r.tree));
		walk(r.tree, (n) => {
			if (n.t === 'prop' && !n.bad) for (const x of lacks(rowOf.get(n.name).tree)) l.add(x);
		});
		if (l.size) unmatched.push([r.name, [...l].sort()]);
	}

	// Whether every value a grammar node matches is one component value (no sequences or repetition).
	const single = (n, seen = new Set()) => {
		if (n.t === 'kw' || n.t === 'func' || n.t === 'block') return true;
		if (n.t === 'alt') return n.kids.every((k) => single(k, seen));
		if (n.t === 'type') {
			if (builtin.has(n.name)) return !['declaration-value', 'any-value'].includes(n.name);
			if (!reached.has(n.name) || seen.has(n.name)) return false;
			seen.add(n.name);
			return single(reached.get(n.name), seen);
		}
		if (n.t === 'prop') {
			const p = rowOf.get(n.name);
			if (!p || seen.has(`'${n.name}`)) return false;
			seen.add(`'${n.name}`);
			return single(p.tree, seen);
		}
		return false;
	};

	// Shorthand expansion from the grammar, for the engine's generic expansion (cascade-expand.zena).
	for (const r of rows) if (r.shorthand) r.leaves = leaves(r.name);
	for (const r of rows) {
		if (r.shorthand) r.kind = r.expand === 'none' ? '-' : expansionKind(r, { rowOf, single });
	}
	return { rows, aliases, reached, missing, unmatched };
}

/**
 * How the engine can expand shorthand r from its grammar alone (cascade-expand.zena's generic expansion):
 *   `c`  the grammar is made of its longhands' grammars (`<'a'> || <'b'>`, optionally with `/` between), or of
 *        shorthands of some of them (`corner: <'corner-shape'> || <'border-radius'>`), and names each longhand that
 *        isn't reset-only; each longhand takes the components its grammar matched, through the shorthand's own
 *        expansion for one of a shorthand's.
 *   `4`  one single-component value repeated 1-4 times for four longhands, or `2`: 1-2 times for two, or the second
 *        longhand's grammar optional after the first's (`<'a'> <'b'>?`); CSS Box 4's rule, an omitted value copying
 *        another.
 *   `=`  one longhand's grammar, which every longhand takes the whole value of (`rule-color: <'column-rule-color'>`).
 *   `-`  none of those: only CSS-wide keywords and substitutions expand.
 */
function expansionKind(r, { rowOf, single }) {
	const t = r.tree;
	const isLeaf = (name) => rowOf.get(name) && !rowOf.get(name).shorthand;
	const plain = r.longhands.every(isLeaf) && r.resets.length === 0;
	if (plain && t.t === 'mult' && !t.hash && t.min === 1 && single(t.child)) {
		if (t.max === 4 && r.longhands.length === 4) return '4';
		if (t.max === 2 && r.longhands.length === 2) return '2';
	}
	const [first, second] = t.t === 'seq' && t.kids.length === 2 ? t.kids : [];
	if (
		plain &&
		r.longhands.length === 2 &&
		first?.t === 'prop' &&
		first.name === r.longhands[0] &&
		second.t === 'mult' &&
		second.min === 0 &&
		second.max === 1 &&
		second.child.t === 'prop' &&
		second.child.name === r.longhands[1] &&
		single(first) &&
		single(second.child)
	) {
		return '2';
	}
	if (plain && t.t === 'prop' && r.longhands.includes(t.name)) return '=';
	let ok = true;
	const refs = new Set();
	const own = new Set(r.leaves);
	const leavesOf = (name) => {
		const p = rowOf.get(name);
		return p && p.shorthand ? (p.leaves ?? []) : [name];
	};
	const check = (n) => {
		if (n.t === 'prop' && rowOf.get(n.name) && leavesOf(n.name).every((l) => own.has(l))) {
			for (const l of leavesOf(n.name)) refs.add(l);
		} else if (n.t === 'lit' && n.c === '/') {
			// a separator
		} else if (n.t === 'any' || n.t === 'all' || n.t === 'seq' || n.t === 'alt')
			n.kids.forEach(check);
		else if (n.t === 'mult' && n.min === 0 && n.max === 1) check(n.child);
		else if (n.t === 'req') check(n.child);
		else ok = false;
	};
	check(t);
	return ok && r.longhands.flatMap(leavesOf).every((l) => refs.has(l)) ? 'c' : '-';
}

/**
 * The shorthands whose expansion the engine writes by hand, by the SK_* kind cascade-expand.zena gives them (a
 * shorthand missing here expands as its expansion tag says). The property table carries the kind as the byte after
 * the tag, `64 + SK_*`.
 */
const SHORTHAND_KINDS = {
	SK_BOX4: ['inset'],
	SK_BOX2: ['column', 'row'].flatMap((d) => [`${d}-rule-inset-cap`, `${d}-rule-inset-junction`]),
	SK_LINE: [
		'border',
		...['top', 'right', 'bottom', 'left', 'block', 'inline', 'block-start', 'block-end'].map(
			(s) => `border-${s}`,
		),
		'border-inline-start',
		'border-inline-end',
	],
	SK_RADIUS: ['border-radius'],
	SK_RADIUS2: [
		'top',
		'right',
		'bottom',
		'left',
		'block-start',
		'block-end',
		'inline-start',
		'inline-end',
	].map((s) => `border-${s}-radius`),
	SK_PLACE: ['place-content', 'place-items', 'place-self'],
	SK_FLEX: ['flex'],
	SK_BG: ['background'],
	SK_FONT: ['font'],
	SK_TRANS: ['transition'],
	SK_MASK: ['mask'],
	SK_ANIM: ['animation'],
	SK_TIMELINE: ['scroll-timeline', 'view-timeline', 'pointer-timeline'],
	SK_RANGE: [
		'animation-range',
		'timeline-trigger-activation-range',
		'timeline-trigger-active-range',
	],
	SK_TRIGGER_RANGE: ['timeline-trigger-range'],
	SK_TRIGGER: ['timeline-trigger'],
	SK_FVARIANT: ['font-variant'],
	SK_SYNTH: ['font-synthesis'],
	SK_WS: ['white-space'],
	SK_TALIGN: ['text-align'],
	SK_VALIGN: ['vertical-align'],
	SK_TEXTBOX: ['text-box'],
	SK_DECOSKIP: ['text-decoration-skip'],
	SK_TSPACING: ['text-spacing'],
	SK_CLAMP: ['line-clamp', '-webkit-line-clamp'],
	SK_STROKE: ['-webkit-text-stroke'],
	SK_CIS: ['contain-intrinsic-size'],
	SK_RULE: ['column-rule', 'row-rule'],
	SK_RULE_INSET: ['column-rule-inset', 'row-rule-inset'],
	SK_GRID_LINE: ['grid-row', 'grid-column'],
	SK_GRID_AREA: ['grid-area'],
	SK_GRID_TEMPLATE: ['grid-template'],
	SK_GRID: ['grid'],
	SK_BGPOS: ['background-position'],
	SK_LIST: ['list-style'],
	SK_ENV: ['environment'],
	SK_SAME: [
		...['column', 'row'].flatMap((d) => [`${d}-rule-inset-start`, `${d}-rule-inset-end`]),
		'overflow-clip-margin',
		'overflow-clip-margin-block',
		'overflow-clip-margin-inline',
		'marker',
		'border-block-clip',
		'border-inline-clip',
	],
};

/**
 * The kind byte of each shorthand in SHORTHAND_KINDS, by name, from the SK_* numbers cascade-expand.zena declares.
 * The corner-* shorthands for one or two corners that expand by hand (tag `-`) are SK_CORNER.
 */
function kindBytes(expand) {
	const num = (sk) => {
		const m = expand.match(new RegExp(`let ${sk}: i32 = (\\d+);`));
		if (!m) throw new GeneratorError(GENERATOR, `engine/cascade-expand.zena has no ${sk}`);
		return Number(m[1]);
	};
	const byName = new Map();
	for (const [sk, names] of Object.entries(SHORTHAND_KINDS)) {
		for (const name of names) byName.set(name, 64 + num(sk));
	}
	return (r) =>
		byName.get(r.name) ??
		(r.name.startsWith('corner-') && r.kind === '-' ? 64 + num('SK_CORNER') : 0);
}

/**
 * The types a table line can do without: each one that exactly one grammar refers to, with no bounds or exclusions,
 * is written where it is used. The engine looks up `calc-size()` by name, and a SOURCE_ORDER type keeps its written
 * order through its line, so those keep one. Name to tree.
 */
function inlinedTypes(t) {
	const uses = new Map();
	const keep = new Set(['calc-size()', ...LISTS.SOURCE_ORDER.split(' ')]);
	const count = (tree) =>
		walk(tree, (n) => {
			if (n.t !== 'type' || !t.reached.has(n.name)) return;
			uses.set(n.name, (uses.get(n.name) ?? 0) + 1);
			if (n.range || n.not) keep.add(n.name);
		});
	for (const r of t.rows) count(r.tree);
	for (const tree of t.reached.values()) count(tree);
	const out = new Map();
	for (const [name, tree] of t.reached) {
		if (uses.get(name) === 1 && !keep.has(name)) out.set(name, tree);
	}
	return out;
}

/** values-props.txt's text: the header, then one line per property and per type. */
function propsText(t, kindByte) {
	const lines = [
		'# GENERATED by scripts/gen/values.mjs from @webref/css and values-overrides.txt. Do not edit by hand.',
		'#',
		'# The property table, which values.mjs copies into engine/values-data.zena (lines starting with `#` are dropped).',
		"# One line per property: `name;inherited;initial;expansion;grammar`. A property's id is its index among the",
		'# property lines, so `--` (custom properties) is P_CUSTOM, 0. Lines starting with `<` define the named types',
		"# grammars refer to. The grammar is CSS's value definition syntax (CSS Values 4 §2) as values-grammar.zena",
		'# reads it:',
		'#',
		'#   a b       both, in order         a|b      one of them (the longer match wins)',
		'#   a||b      one or more, any order a&&b     all, any order',
		'#   [a]       group                  a? a* a+ a{m,n} a# a#{m,n}   multipliers (`#`: comma-separated)',
		'#   [a]!      a group that must match at least one token',
		'#   <type>    a built-in type or a `<name>` line; `<type [min,max]>` bounds a number (`inf` for none), and',
		'#             `<custom-ident !a !b>` excludes keywords',
		"#   <'prop'>  another property's grammar",
		"#   name(a)   a function with arguments a     ',' '/' 'c'   a comma, slash or other delimiter",
		"#   '[' a ']' a `[]` block holding a",
		'#',
		'# Only a sequence needs a blank, between its parts; the other operators and brackets sit against their operands.',
		'# A `<name>` line exists only for a type that more than one grammar uses (or that code looks up); a type used once is',
		'# written where it is used.',
		'#',
		'# Built-in types are TYPES in values.mjs. The initial value is empty for shorthands, which list how the engine',
		'# expands them from the grammar (`c`, `4`, `2` or `-`, see expansionKind in values.mjs) and the longhands they',
		"# set. A shorthand's grammar accepts what it accepts; cascade-expand.zena expands it into longhands. Right after",
		'# the tag, a shorthand the engine expands by hand has one more byte, `64 + SK_*` (SHORTHAND_KINDS in values.mjs).',
		'--;-;;;',
	];
	const inline = inlinedTypes(t);
	const subst = (n) => {
		if (n.t === 'type' && inline.has(n.name) && !n.range && !n.not)
			return subst(inline.get(n.name));
		const c = { ...n };
		if (n.kids) c.kids = n.kids.map(subst);
		if (n.child) c.child = subst(n.child);
		return c;
	};
	for (const r of t.rows) {
		const k = r.shorthand ? kindByte(r) : 0;
		const exp = r.shorthand
			? `${r.kind}${k ? String.fromCharCode(k) : ''} ${r.leaves.join(' ')}`
			: '';
		lines.push(`${r.name};${r.inherited ? 'i' : '-'};${r.initial};${exp};${emit(subst(r.tree))}`);
	}
	for (const [name, tree] of t.reached)
		if (!inline.has(name)) lines.push(`<${name}>;;;;${emit(subst(tree))}`);
	for (const name of t.missing.keys()) if (!name.endsWith('[]')) lines.push(`<${name}>;;;;`);
	return `${lines.join('\n')}\n`;
}

/** The generated section of docs/gaps.md. */
function gapsText(t) {
	const types = [...t.missing].map(([name, why]) => {
		const users = t.unmatched.filter(([, l]) => l.includes(`<${name}>`)).length;
		return `| \`<${name.replace(/\[\]$/, '[…]')}>\` | ${why} | ${users} |`;
	});
	const other = new Set(
		t.unmatched.flatMap(([, l]) => l.filter((x) => !x.startsWith('<') || x.startsWith("<'"))),
	);
	const lines = [
		`${t.rows.length} properties and ${t.aliases.length} legacy aliases come from \`@webref/css\`. ` +
			`${t.rows.length - t.unmatched.length} grammars reach only types the engine matches; the ` +
			`${t.unmatched.length} below reach a type it can't, so the branch holding it never matches. The list is ` +
			'written by `scripts/gen/values.mjs`.',
		'',
		'| Type | Why | Properties |',
		'| --- | --- | --- |',
		...types,
		...[...other]
			.sort()
			.map(
				(x) =>
					`| ${x} | not in the engine's grammar syntax | ${t.unmatched.filter(([, l]) => l.includes(x)).length} |`,
			),
		'',
		'Properties whose grammar reaches one of them:',
		'',
		...t.unmatched.map(([name, l]) => `- \`${name}\`: ${l.map((x) => `\`${x}\``).join(', ')}`),
	];
	return lines.join('\n');
}

const GAPS_START = '<!-- generated by scripts/gen/values.mjs: start -->';
const GAPS_END = '<!-- generated by scripts/gen/values.mjs: end -->';

/** docs/gaps.md with its generated section replaced. */
function gapsDoc(doc, section) {
	const a = doc.indexOf(GAPS_START);
	const b = doc.indexOf(GAPS_END);
	if (a < 0 || b < a)
		throw new GeneratorError(GENERATOR, 'docs/gaps.md has no generated section markers');
	return `${doc.slice(0, a + GAPS_START.length)}\n\n${section}\n\n${doc.slice(b)}`;
}

/**
 * One `PID_<NAME>` constant per property (`animation-name` is PID_ANIMATION_NAME, `-webkit-line-clamp`
 * PID_WEBKIT_LINE_CLAMP), its id in the table. Engine code names the properties it handles by these instead of looking
 * their names up at run time.
 */
function idConstants(t) {
	return t.rows
		.map(
			(r, i) =>
				`export let PID_${r.name.replace(/^-/, '').replaceAll('-', '_').toUpperCase()}: i32 = ${i + 1};\n`,
		)
		.join('');
}

/** The area values-data.zena's tables must fit in, read from engine/layout.zena. */
function area(layout) {
	const at = (name) => {
		const m = layout.match(new RegExp(`export let ${name}: i32 = (\\d+);`));
		if (!m) throw new GeneratorError(GENERATOR, `engine/layout.zena has no ${name}`);
		return Number(m[1]);
	};
	return { base: at('T_VALUES'), limit: at('T_ATOMS') };
}

function wordList(name, words) {
	const list = words.split(' ');
	for (const w of list) {
		if (!/^[a-z0-9-]+$/.test(w))
			throw new GeneratorError(GENERATOR, `${name}: bad word ${JSON.stringify(w)}`);
	}
	if (new Set(list).size !== list.length)
		throw new GeneratorError(GENERATOR, `${name}: a word twice`);
	return Buffer.from(`${list.join(' ')} \0`, 'latin1');
}

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The resolved table, from the pinned @webref/css and the overrides. */
function load() {
	const css = JSON.parse(
		readFileSync(createRequire(import.meta.url).resolve('@webref/css/css.json'), 'utf8'),
	);
	return table(css, overrides(read('values-overrides.txt')));
}

/** Every generated file: [URL, text]. */
export function generate() {
	const t = load();
	const props = propsText(t, kindBytes(read('../../engine/cascade-expand.zena')));
	const { base, limit } = area(read('../../engine/layout.zena'));
	const body = props
		.split('\n')
		.filter((l) => l !== '' && !l.startsWith('#'))
		.join('\n');
	const parts = [
		...Object.entries(LISTS).map(([name, words]) => [name, null, wordList(name, words)]),
		[
			'ALIASES',
			'Legacy aliases, a word list of pairs: an alias, then the property it names.',
			wordList('ALIASES', t.aliases.flat().join(' ')),
		],
		['NAMED', 'The named colors, a word list.', wordList('NAMED', Object.keys(NAMED).join(' '))],
		[
			'NAMED_RGB',
			"The named colors' red, green and blue bytes, 3 per color in NAMED's order.",
			Buffer.from(
				Object.values(NAMED).flatMap((rgb) => [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff]),
			),
		],
		// Last, so a strip step (scripts/strip) can shorten it without moving the other tables.
		[
			'PROPS',
			'The property table (values-props.txt without comments), then a 0 byte.',
			Buffer.from(`${body}\n\0`, 'latin1'),
		],
	];
	if (parts.at(-1)[2].some((b) => b >= 0x80))
		throw new GeneratorError(GENERATOR, "the property table isn't ASCII");
	let zena = `// GENERATED by scripts/gen/values.mjs. Do not edit by hand.
import { loadBytes } from './mem.zena';
import { reserve } from './region.zena';
import { T_END } from './layout.zena';

// Addresses of slice D's tables. A word list is its words, each followed by one space, then a 0 byte.
`;
	let at = base;
	for (const [name, doc, bytes] of parts) {
		if (doc) zena += `// ${doc}\n`;
		zena += `export let ${name}: i32 = ${at};\n`;
		at += bytes.length;
	}
	zena += `\n// Property ids, in the order of values-props.txt.\n${idConstants(t)}`;
	zena += zenaTable({
		generator: GENERATOR,
		name: 'ValueBytes',
		base,
		bytes: Buffer.concat(parts.map((p) => p[2])),
		limit,
	});
	zena += `
// The static tables reach past the first memory page, so memory grows to hold all of them first.
export function loadValueTables(): void {
  reserve(T_END);
  loadValueBytes();
}
`;
	return [
		[OUTPUT, zena],
		[PROPS_TXT, props],
		[GAPS, gapsDoc(read('../../docs/gaps.md'), gapsText(t))],
	];
}

export const OUTPUT = new URL('../../engine/values-data.zena', import.meta.url);
const PROPS_TXT = new URL('values-props.txt', import.meta.url);
const GAPS = new URL('../../docs/gaps.md', import.meta.url);

// Run directly, writes every generated file.
if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
	for (const [url, text] of generate()) writeFileSync(url, text);
}
