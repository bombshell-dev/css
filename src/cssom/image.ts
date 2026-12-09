// CSS Images 4 §8's serialization of gradients: each function per its grammar, in grammar order, "omitting components
// when possible without changing the meaning". The engine (engine/values-image.zena) already writes the prelude in
// grammar order, with <position>s canonical and `xyz` as `xyz-d65`; what is left is dropping the defaults:
//
// - a <color-interpolation-method> that is the default for the stops (CSS Color 4 §12.1: srgb when every stop color is
//   sRGB-interpolating, oklab otherwise), and `shorter hue`;
// - linear-gradient()'s `to bottom` and 180deg; conic-gradient()'s `from 0deg`;
// - radial-gradient()'s `farthest-corner`, and a shape the size implies (`ellipse` with no size, an extent or two
//   components; `circle` with one length);
// - `at` a centered <position>.
//
// Both value models (cssom/values.ts and values.ts) serialize through this, describing the prelude as parts.

/** One prelude component: its text, the keyword it is (if any), and for a <position> whether it is the center. */
export interface PreludePart {
	text: string;
	keyword?: string;
	center?: boolean;
}

export const GRADIENT = /^(?:repeating-)?(?:linear|radial|conic)-gradient$/;

/**
 * A gradient's parts: its prelude (null when it has none), its stops serialized, and whether every stop color is
 * sRGB-interpolating, which decides the default interpolation method.
 */
export interface Gradient {
	name: string;
	prelude: PreludePart[] | null;
	stops: string[];
	srgb: boolean;
}

/** The gradient as text. */
export function gradientText(g: Gradient): string {
	const parts = g.prelude ? preludeParts(g) : [];
	const head = parts.length ? `${parts.map((p) => p.text).join(' ')}, ` : '';
	return `${g.name}(${head}${g.stops.join(', ')})`;
}

function preludeParts({ name, prelude, srgb }: Gradient): PreludePart[] {
	const all = prelude ?? [];
	const split = all.findIndex((p) => p.keyword === 'in');
	const geometry = split < 0 ? all : all.slice(0, split);
	let method = split < 0 ? [] : all.slice(split);
	if (method[2]?.keyword === 'shorter') method = method.slice(0, 2);
	if (method.length === 2 && method[1]!.keyword === (srgb ? 'srgb' : 'oklab')) method = [];
	return [...shortGeometry(name, geometry), ...method];
}

function shortGeometry(name: string, geometry: PreludePart[]): PreludePart[] {
	const kw = (i: number) => geometry[i]?.keyword;
	if (name.endsWith('linear-gradient')) {
		if (geometry.length === 2 && kw(0) === 'to' && kw(1) === 'bottom') return [];
		if (geometry.length === 1 && geometry[0]!.text === '180deg') return [];
		return geometry;
	}
	let parts = geometry;
	const at = parts.findIndex((p) => p.keyword === 'at');
	if (at >= 0 && parts[at + 1]?.center) parts = parts.slice(0, at);
	if (name.endsWith('conic-gradient')) {
		if (kw(0) === 'from' && geometry[1]!.text === '0deg') parts = parts.slice(2);
		return parts;
	}
	const end = parts.findIndex((p) => p.keyword === 'at');
	const shape = kw(0) === 'circle' || kw(0) === 'ellipse' ? kw(0) : undefined;
	let size = parts.slice(shape ? 1 : 0, end < 0 ? parts.length : end);
	const rest = end < 0 ? [] : parts.slice(end);
	if (size.length === 1 && size[0]!.keyword === 'farthest-corner') size = [];
	// An ellipse is the shape whenever a circle isn't implied (one length is invalid with it).
	const keepShape = shape === 'circle' && !(size.length === 1 && size[0]!.keyword === undefined);
	return [...(keepShape ? [parts[0]!] : []), ...size, ...rest];
}
