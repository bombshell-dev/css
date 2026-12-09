/* oxlint-disable bombshell-dev/max-params -- the oracle keeps plain positional helpers. */
// A reference for computed values, the step after the reference cascade (test/reference-cascade.ts): it turns each
// element's specified values into computed values, written from CSS Values 4 (§6 lengths, §10.10 simplification), CSS
// Fonts 4 (font-size), CSS Inline 3 (line-height) and CSS Backgrounds 3 (border widths), without reading engine/.
// It covers the values the cascade fuzz writes (test/cascade-fuzz.ts): lengths in px, em, rem, lh, vw, percentages, sums
// in calc(), font-size keywords, line-height and border widths. Values are parsed by the engine-backed `compile` (D's
// grammar), as the reference cascade does.
import { DEFAULT_ENV } from './conditions.ts';
import type { Env } from './conditions.ts';
import type { Probe } from './probe.ts';
import type { Value } from './values.ts';
import { compile, css } from './values.ts';
import { CascadeOracleError } from './reference-cascade.ts';
import type { RefComputed, RefValue } from './reference-cascade.ts';

/** What an element's children's values resolve against. */
export interface Metrics {
	/** The computed font size, px. */
	fs: number;
	/** The computed line-height: normal, a number, or px. */
	lh: { kind: 'normal' | 'number' | 'px'; value: number };
	/** The root element's font size and line height, px. */
	rfs: number;
	rlh: number;
}

const INITIAL_METRICS: Metrics = { fs: 16, lh: { kind: 'normal', value: 0 }, rfs: 16, rlh: 19.2 };

/** A line height in px; normal is taken as 1.2em (CSS 2's suggested range is 1.0 to 1.2). */
const lhPx = (lh: Metrics['lh'], fs: number) =>
	lh.kind === 'number' ? lh.value * fs : lh.kind === 'px' ? lh.value : fs * 1.2;

const ABSOLUTE: Record<string, number> = {
	px: 1,
	in: 96,
	pc: 16,
};

/** CSS Fonts 4's absolute-size scaling factors, medium 16px. */
const SIZES: Record<string, number> = {
	'xx-small': (16 * 3) / 5,
	'x-small': (16 * 3) / 4,
	small: (16 * 8) / 9,
	medium: 16,
	large: (16 * 6) / 5,
	'x-large': (16 * 3) / 2,
	'xx-large': 32,
	'xxx-large': 48,
};

const WIDTHS: Record<string, number> = { thin: 1, medium: 3, thick: 5 };

/** The style property that zeroes each width property when it is none or hidden. */
const WIDTH_STYLE: Record<string, string> = {};
for (const side of [
	'top',
	'right',
	'bottom',
	'left',
	'block-start',
	'block-end',
	'inline-start',
	'inline-end',
])
	WIDTH_STYLE[`border-${side}-width`] = `border-${side}-style`;
WIDTH_STYLE['column-rule-width'] = 'column-rule-style';

interface Context {
	/** px per vw and vh. */
	vw: number;
	vh: number;
	fs: number;
	rfs: number;
	lh: number;
	rlh: number;
	/** px per 100%, when percentages resolve now. */
	pct: number | null;
}

/** A length's px, or null when it isn't a length this resolves. */
function px(v: Value, c: Context): number | null {
	if (v.kind !== 'num') return null;
	if (v.unit === '%') return c.pct === null ? null : (v.value * c.pct) / 100;
	const abs = ABSOLUTE[v.unit];
	if (abs !== undefined) return abs === 1 ? v.value : v.value * abs;
	if (v.unit === 'em') return v.value * c.fs;
	if (v.unit === 'rem') return v.value * c.rfs;
	if (v.unit === 'lh') return v.value * c.lh;
	if (v.unit === 'rlh') return v.value * c.rlh;
	if (v.unit === 'vw') return v.value * c.vw;
	if (v.unit === 'vh') return v.value * c.vh;
	return null;
}

interface Terms {
	number: number | null;
	pct: number | null;
	px: number | null;
}

/** A calc() sum of numbers, percentages and lengths, as one total per unit; null for anything else. */
function terms(v: Value, c: Context): Terms | null {
	if (v.kind === 'num') {
		if (v.unit === '') return { number: v.value, pct: null, px: null };
		const p = px(v, c);
		if (p !== null) return { number: null, pct: null, px: p };
		if (v.unit === '%') return { number: null, pct: v.value, px: null };
		return null;
	}
	if (v.kind !== 'math') return null;
	const args = v.args.map((a) => (a === null ? null : terms(a, c)));
	if (args.some((a) => a === null)) return null;
	const ts = args as Terms[];
	const add = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : a + b);
	if (v.op === 'calc') return ts[0]!;
	if (v.op === 'sum')
		return ts.reduce((a, b) => ({
			number: add(a.number, b.number),
			pct: add(a.pct, b.pct),
			px: add(a.px, b.px),
		}));
	if (v.op === 'negate') {
		const t = ts[0]!;
		const neg = (x: number | null) => (x === null ? null : 0 - x);
		return { number: neg(t.number), pct: neg(t.pct), px: neg(t.px) };
	}
	return null;
}

/** A computed numeric value: the value, or a calc() of the kept terms. */
function fromTerms(t: Terms): Value {
	const items: Value[] = [];
	if (t.number !== null) items.push(num(t.number, ''));
	if (t.pct !== null) items.push(num(t.pct, '%'));
	if (t.px !== null) items.push(num(t.px, 'px'));
	if (items.length === 1) return items[0]!;
	// §10.10: what can't combine stays a sum in calc(), numbers first, then percentages, then dimensions by unit.
	const sum: Value = { kind: 'math', op: 'sum', type: 0, strategy: 0, args: items };
	return { kind: 'math', op: 'calc', type: 0, strategy: 0, args: [sum] };
}

function num(value: number, unit: string): Value {
	return { kind: 'num', value, unit, int: Number.isInteger(value) };
}

/** A specified value's computed value for a property without rules of its own. */
function generic(v: Value, c: Context): Value {
	switch (v.kind) {
		case 'num': {
			const p = px(v, c);
			return p === null ? v : num(p, 'px');
		}
		case 'math': {
			const t = terms(v, c);
			return t ? fromTerms(t) : v;
		}
		case 'list':
			return { ...v, items: v.items.map((i) => generic(i, c)) };
	}
	return v;
}

function textOf(v: Value): RefValue {
	return { kind: 'value', text: css(v) };
}

/**
 * The element's computed values from its specified ones (`spec`), its parent's computed values and metrics. Returns
 * the computed values and the element's metrics.
 */
export function referenceCompute(
	x: Probe,
	env: Env,
	spec: RefComputed,
	parent: { computed: RefComputed; metrics: Metrics } | null,
): { computed: RefComputed; metrics: Metrics } {
	const pm = parent?.metrics ?? INITIAL_METRICS;
	const { width, height } = { ...DEFAULT_ENV, ...env };
	const vw = width / 100;
	const vh = height / 100;
	const top = parent === null;
	const parse = (property: string, text: string): Value => {
		const v = compile(x, `${property}: ${text}`);
		if (v === null)
			throw new CascadeOracleError(`reference-compute: ${property}: ${text} does not parse`);
		return v;
	};
	const props = new Map(spec.props);
	// A value taken from the parent (inherit, or inheritance by value) is already computed: as text it would lose the
	// parent's precision, so font-size and line-height take the parent's metrics, and the rest are left as they are.
	const fromParent = (property: string) => {
		const v = spec.props.get(property);
		return v !== undefined && v === parent?.computed.props.get(property);
	};

	// font-size: against the parent's font size (CSS Fonts 4).
	let fs = pm.fs;
	const fsSpec = spec.props.get('font-size');
	if (fsSpec?.kind === 'initial') fs = 16;
	else if (fsSpec?.kind === 'value' && !fromParent('font-size')) {
		const v = parse('font-size', fsSpec.text);
		const c: Context = {
			vw,
			vh,
			fs: pm.fs,
			rfs: pm.rfs,
			lh: lhPx(pm.lh, pm.fs),
			rlh: pm.rlh,
			pct: pm.fs,
		};
		if (v.kind === 'keyword') {
			fs =
				SIZES[v.name] ??
				(v.name === 'larger' ? pm.fs * 1.2 : v.name === 'smaller' ? pm.fs / 1.2 : pm.fs);
		} else {
			const t = terms(v, c);
			if (t?.px == null || t.number !== null || t.pct !== null)
				throw new CascadeOracleError(`font-size ${fsSpec.text}`);
			fs = Math.max(0, t.px);
		}
		props.set('font-size', textOf(num(fs, 'px')));
	}
	const rfs = top ? fs : pm.rfs;

	// line-height: a number stays, lengths and percentages become px of the element's font size (CSS Inline 3).
	let lh = pm.lh;
	const lhSpec = spec.props.get('line-height');
	if (lhSpec?.kind === 'initial') lh = { kind: 'normal', value: 0 };
	else if (lhSpec?.kind === 'value' && !fromParent('line-height')) {
		const v = parse('line-height', lhSpec.text);
		const c: Context = {
			vw,
			vh,
			fs,
			rfs,
			lh: lhPx(pm.lh, pm.fs),
			rlh: top ? fs * 1.2 : pm.rlh,
			pct: fs,
		};
		if (v.kind === 'keyword') lh = { kind: 'normal', value: 0 };
		else if (v.kind === 'num' && v.unit === '') lh = { kind: 'number', value: v.value };
		else {
			const t = terms(v, c);
			if (t?.px == null || t.number !== null || t.pct !== null)
				throw new CascadeOracleError(`line-height ${lhSpec.text}`);
			lh = { kind: 'px', value: Math.max(0, t.px) };
		}
		props.set(
			'line-height',
			textOf(lh.kind === 'normal' ? v : num(lh.value, lh.kind === 'px' ? 'px' : '')),
		);
	}
	const lhNow = lhPx(lh, fs);
	const rlh = top ? lhNow : pm.rlh;
	const c: Context = { vw, vh, fs, rfs, lh: lhNow, rlh, pct: null };

	for (const [property, value] of spec.props) {
		if (property === 'font-size' || property === 'line-height' || value.kind !== 'value') continue;
		if (fromParent(property)) continue;
		if (property === 'color' || property.endsWith('-color')) continue;
		if (WIDTH_STYLE[property]) continue;
		props.set(property, textOf(generic(parse(property, value.text), c)));
	}

	// Widths: 0 (the initial value's computed form) when the style is none or hidden; thin, medium, thick in px.
	const styleOf = (style: string): string => {
		const s = spec.props.get(style);
		if (s?.kind === 'value') return s.text;
		if (s?.kind === 'inherit')
			throw new CascadeOracleError('an inherited style marker for a non-inherited property');
		return 'none';
	};
	for (const [width, style] of Object.entries(WIDTH_STYLE)) {
		const w = spec.props.get(width);
		if (!w) continue;
		const s = styleOf(style);
		if (s === 'none' || s === 'hidden') {
			props.set(width, { kind: 'initial' });
			continue;
		}
		if (fromParent(width)) continue;
		if (w.kind === 'value') {
			const v = parse(width, w.text);
			props.set(width, textOf(v.kind === 'keyword' ? num(WIDTHS[v.name]!, 'px') : generic(v, c)));
		} else if (w.kind === 'initial' && !w.inherited) props.set(width, textOf(num(3, 'px')));
	}
	return { computed: { props, custom: spec.custom }, metrics: { fs, lh, rfs, rlh } };
}
