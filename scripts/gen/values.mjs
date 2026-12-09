// Writes engine/values-data.zena: slice D's static tables at T_VALUES (engine/layout.zena). The property table comes
// from values-props.txt; the word lists are below. A word list is its words, each followed by one space, then a 0
// byte (values-core.zena's wordIndex). Code indexes some lists by position, so their order is fixed: the comment on
// each names the constants that depend on it.
import { readFileSync, writeFileSync } from 'node:fs';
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
	// values-grammar.zena's TY_*.
	TYPES:
		'length length-percentage percentage number integer angle time resolution flex color string url image ' +
		'custom-ident ident dashed-ident any function',
	// Functions <image> accepts.
	IMAGES:
		'linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient ' +
		'repeating-conic-gradient image image-set cross-fade element paint',
	// Keywords <custom-ident> never is.
	RESERVED: 'initial inherit unset revert revert-layer default',
	// values-math.zena's M_* from M_CALC.
	FNS: 'calc min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp',
	// Math constants, in NUMF_CONST's aux order from 1.
	CONSTS: 'e pi infinity -infinity nan',
	// round()'s strategies, in values-math.zena's order.
	ROUNDING: 'nearest up down to-zero',
	// values.zena's W_*: the CSS-wide keywords.
	WIDE: 'initial inherit unset revert revert-layer',
	// Functions substituted at computed-value time, which leave a value unparsed until then.
	SUBSTITUTIONS: 'var env attr inherit if',
	// The substitution functions whose first argument must be a custom property name.
	NAMED_SUBSTITUTIONS: 'var inherit',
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

/** The area values-data.zena's tables must fit in, read from engine/layout.zena. */
function area(layout) {
	const at = (name) => {
		const m = layout.match(new RegExp(`export let ${name}: i32 = (\\d+);`));
		if (!m) throw new GeneratorError(GENERATOR, `engine/layout.zena has no ${name}`);
		return Number(m[1]);
	};
	return { base: at('T_VALUES'), limit: at('T_ATOMS') };
}

/** values-props.txt without its comment lines, each line ending in a newline. */
function properties(text) {
	const lines = text.split('\n').filter((l) => l !== '' && !l.startsWith('#'));
	const names = new Set();
	for (const line of lines) {
		const fields = line.split(';');
		if (fields.length < 4)
			throw new GeneratorError(GENERATOR, `values-props.txt: too few fields: ${line}`);
		if (names.has(fields[0]))
			throw new GeneratorError(GENERATOR, `values-props.txt: ${fields[0]} twice`);
		names.add(fields[0]);
	}
	if (lines[0] !== '--;-;;')
		throw new GeneratorError(GENERATOR, 'values-props.txt: the first line must be `--;-;;`');
	return `${lines.join('\n')}\n`;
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

/** engine/values-data.zena's source. */
export function generate() {
	const { base, limit } = area(
		readFileSync(new URL('../../engine/layout.zena', import.meta.url), 'utf8'),
	);
	const props = properties(readFileSync(new URL('values-props.txt', import.meta.url), 'utf8'));
	const parts = [
		[
			'PROPS',
			'The property table (values-props.txt without comments), then a 0 byte.',
			Buffer.from(`${props}\0`),
		],
		...Object.entries(LISTS).map(([name, words]) => [name, null, wordList(name, words)]),
		['NAMED', 'The named colors, a word list.', wordList('NAMED', Object.keys(NAMED).join(' '))],
		[
			'NAMED_RGB',
			"The named colors' red, green and blue bytes, 3 per color in NAMED's order.",
			Buffer.from(
				Object.values(NAMED).flatMap((rgb) => [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff]),
			),
		],
	];
	let out = `// GENERATED by scripts/gen/values.mjs. Do not edit by hand.
import { loadBytes } from './mem.zena';

// Addresses of slice D's tables. A word list is its words, each followed by one space, then a 0 byte.
`;
	let at = base;
	for (const [name, doc, bytes] of parts) {
		if (doc) out += `// ${doc}\n`;
		out += `export let ${name}: i32 = ${at};\n`;
		at += bytes.length;
	}
	out += zenaTable({
		generator: GENERATOR,
		name: 'ValueTables',
		base,
		bytes: Buffer.concat(parts.map((p) => p[2])),
		limit,
	});
	return out;
}

export const OUTPUT = new URL('../../engine/values-data.zena', import.meta.url);

// Run directly, writes engine/values-data.zena.
if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
	writeFileSync(OUTPUT, generate());
}
