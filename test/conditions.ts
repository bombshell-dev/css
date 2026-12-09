// Slice C's test helpers: drives the condition probes in build/probe.wasm and decodes condition records (the layout
// at the top of engine/conditions.zena) into text.
import { atomText, input, probe, R_COND } from './probe.ts';
import type { Probe } from './probe.ts';
import { css, decode } from './values.ts';

export interface CondProbe extends Probe {
	probeMediaList(len: number): number;
	probeEvalMedia(m: number): number;
	probeContainer(len: number): number;
	probeContainerName(c: number): number;
	probeContainerNext(c: number): number;
	probeEvalContainer(c: number, scroll: number): number;
	probeContainerNeeds(c: number): number;
	probeSupports(len: number): number;
}

/** A Kleene result: engine/layout.zena's K3_FALSE, K3_TRUE and K3_UNKNOWN. */
export type K3 = boolean | 'unknown';

/** The environment record at env() (layout.zena's ENV_*). Missing fields take DEFAULT_ENV's. */
export interface Env {
	width?: number;
	height?: number;
	dppx?: number;
	scheme?: 'light' | 'dark';
	reducedMotion?: boolean;
	media?: 'screen' | 'print';
	/** Other i32 fields, by byte offset in the record (layout.zena's ENV_*). */
	ints?: Record<number, number>;
}

export const DEFAULT_ENV: Required<Env> = {
	width: 1024,
	height: 768,
	dppx: 1,
	scheme: 'light',
	reducedMotion: false,
	media: 'screen',
	ints: {},
};

/** engine/conditions.zena's envDefaults for the i32 fields after ENV_MEDIA. */
const INT_DEFAULTS: Record<number, number> = { 64: 0, 68: 8, 100: 1, 136: 1, 140: 1, 148: 1 };

/** A probe returned a negative status (engine/region.zena's ST_*). */
export class EngineStatusError extends Error {
	readonly status: number;
	constructor(status: number) {
		super(`conditions: the engine failed with status ${status}`);
		this.status = status;
	}
}

/** R_COND holds a record kind the decoder doesn't know: the layout and the decoder disagree. */
export class RecordKindError extends Error {
	readonly kind: number;
	readonly offset: number;
	constructor(kind: number, offset: number) {
		super(`conditions: unknown record kind ${kind} at ${offset}`);
		this.kind = kind;
		this.offset = offset;
	}
}

let shared: CondProbe | undefined;

/** One engine for every helper call. Compiled records accumulate in R_COND, which is fine for tests. */
function engine(): CondProbe {
	shared ??= probe() as CondProbe;
	return shared;
}

function k3(r: number): K3 {
	if (r === 0) return false;
	if (r === 1) return true;
	if (r === 2) return 'unknown';
	throw new EngineStatusError(r);
}

function setEnv(x: CondProbe, env: Env) {
	const e = { ...DEFAULT_ENV, ...env };
	const v = new DataView(x.memory.buffer, x.env(), 168);
	for (let off = 36; off < 152; off += 4) v.setInt32(off, INT_DEFAULTS[off] ?? 0, true);
	v.setFloat64(152, NaN, true);
	v.setFloat64(160, NaN, true);
	for (const [off, val] of Object.entries(e.ints)) v.setInt32(Number(off), val, true);
	v.setFloat64(0, e.width, true);
	v.setFloat64(8, e.height, true);
	v.setFloat64(16, e.dppx, true);
	v.setInt32(24, e.scheme === 'dark' ? 1 : 0, true);
	v.setInt32(28, e.reducedMotion ? 1 : 0, true);
	v.setInt32(32, e.media === 'print' ? 1 : 0, true);
}

function compileMedia(x: CondProbe, q: string): number {
	const m = x.probeMediaList(input(x, q));
	if (m < 0) throw new EngineStatusError(m);
	return m;
}

/** Evaluates media query list q in env. */
export function media(q: string, env: Env = {}): K3 {
	const x = engine();
	const m = compileMedia(x, q);
	setEnv(x, env);
	return k3(x.probeEvalMedia(m));
}

/** Whether media query list q matches in env: true only for K3_TRUE. */
export function applies(q: string, env: Env = {}): boolean {
	return media(q, env) === true;
}

/** Media query list q compiled and decoded back to text, each invalid query as `not all`. */
export function mediaText(q: string): string {
	const x = engine();
	const m = compileMedia(x, q);
	return new Decoder(x).list(m);
}

/** Per query in list q, whether it parsed (false: it compiled to `not all`). An author's own `not all` reads false. */
export function mediaParses(q: string): boolean[] {
	const text = mediaText(q);
	return text === '' ? [] : text.split(', ').map((s) => s !== 'not all');
}

export interface ContainerCondition {
	name: string | null;
	text: string;
	result: K3;
}

/** A container's size in CSS px; NaN when unknown. */
export interface Size {
	w: number;
	h: number;
	/** The container's scroll state bits (engine/conditions.zena's containerContext). */
	scroll?: number;
}

/** @container prelude compiled and evaluated against a container of the given size, or null when it is invalid. */
export function container(
	prelude: string,
	{ w, h, scroll = 0 }: Size = { w: NaN, h: NaN },
): ContainerCondition[] | null {
	const x = engine();
	let c = x.probeContainer(input(x, prelude));
	if (c === -1) return null;
	if (c < 0) throw new EngineStatusError(c);
	setEnv(x, { width: w, height: h });
	const d = new Decoder(x);
	const out: ContainerCondition[] = [];
	while (c >= 0) {
		const name = x.probeContainerName(c);
		out.push({
			name: name < 0 ? null : atomText(x, name),
			text: d.container(c),
			result: k3(x.probeEvalContainer(c, scroll)),
		});
		c = x.probeContainerNext(c);
	}
	return out;
}

/** A container query list's result: true when any condition is, false when all are, else unknown. */
export function containerResult(prelude: string, size: Size): K3 | null {
	const list = container(prelude, size);
	if (list === null) return null;
	if (list.some((c) => c.result === true)) return true;
	if (list.every((c) => c.result === false)) return false;
	return 'unknown';
}

/** Evaluates cond as a <supports-condition>: 'invalid' when it doesn't parse, which drops the rule. */
export function supports(cond: string): boolean | 'invalid' {
	const x = engine();
	const r = k3(x.probeSupports(input(x, cond)));
	return r === 'unknown' ? 'invalid' : r;
}

const FEATURES = [
	'',
	...'width height aspect-ratio orientation resolution prefers-color-scheme prefers-reduced-motion inline-size block-size device-width device-height device-aspect-ratio color color-index monochrome grid scan update overflow-block overflow-inline color-gamut dynamic-range video-dynamic-range inverted-colors pointer any-pointer hover any-hover prefers-reduced-transparency prefers-contrast prefers-reduced-data forced-colors scripting display-mode environment-blending navigation-controls device-posture horizontal-viewport-segments vertical-viewport-segments display-state resizable'.split(
		' ',
	),
];
/** A discrete feature's keywords (engine/conditions.zena's valuesOf), by feature name. */
const VALUES: Record<string, string> = {
	orientation: 'portrait landscape',
	'prefers-color-scheme': 'light dark',
	'prefers-reduced-motion': 'no-preference reduce',
	'prefers-reduced-transparency': 'no-preference reduce',
	'prefers-reduced-data': 'no-preference reduce',
	scan: 'progressive interlace',
	update: 'fast slow none',
	'overflow-block': 'scroll paged none',
	'overflow-inline': 'scroll none',
	'color-gamut': 'srgb p3 rec2020',
	'dynamic-range': 'standard high',
	'video-dynamic-range': 'standard high',
	'inverted-colors': 'none inverted',
	pointer: 'fine coarse none',
	'any-pointer': 'fine coarse none',
	hover: 'hover none',
	'any-hover': 'hover none',
	'prefers-contrast': 'no-preference more less custom',
	'forced-colors': 'none active',
	scripting: 'enabled initial-only none',
	'display-mode':
		'browser minimal-ui standalone fullscreen picture-in-picture unframed window-controls-overlay',
	'environment-blending': 'opaque additive subtractive',
	'navigation-controls': 'none back-button',
	'device-posture': 'continuous folded',
	'display-state': 'normal fullscreen minimized maximized',
	resizable: 'false true',
};
const SCROLL = ['', 'stuck', 'snapped', 'scrollable', 'scrolled'];
const EDGES =
	'none top right bottom left block-start inline-start block-end inline-end x y block inline'.split(
		' ',
	);
const SNAPS = 'none x y block inline both'.split(' ');
const OPS = ['=', '<', '<=', '>', '>='];
const FLIPPED = ['=', '>', '>=', '<', '<='];
const TYPES = ['', 'all', 'screen', 'print'];

/** Decodes condition records to text in the media query syntax, normalized the way the engine stores them. */
export class Decoder {
	private readonly x: CondProbe;
	private readonly w: Int32Array;
	private readonly f: DataView;

	constructor(x: CondProbe) {
		this.x = x;
		this.w = new Int32Array(x.memory.buffer, x.region(R_COND), x.regionLen(R_COND) >> 2);
		this.f = new DataView(x.memory.buffer, x.region(R_COND), x.regionLen(R_COND));
	}

	private at(off: number, word: number): number {
		return this.w[(off >> 2) + word]!;
	}

	private cells(first: number): number[] {
		const out: number[] = [];
		for (let c = first; c >= 0; c = this.at(c, 1)) out.push(this.at(c, 0));
		return out;
	}

	list(m: number): string {
		return this.cells(this.at(m, 1))
			.map((q) => this.query(q))
			.join(', ');
	}

	private query(q: number): string {
		const flags = this.at(q, 1);
		const type = flags >> 8;
		const cond = this.at(q, 3);
		if (type === 0) return this.node(cond, true);
		const parts: string[] = [];
		if (flags & 1) parts.push('not');
		if (flags & 2) parts.push('only');
		parts.push(type === 4 ? atomText(this.x, this.at(q, 2)) : TYPES[type]!);
		if (cond >= 0) parts.push('and', this.node(cond, true));
		return parts.join(' ');
	}

	container(c: number): string {
		const name = this.at(c, 1);
		const cond = this.at(c, 2);
		const parts: string[] = [];
		if (name >= 0) parts.push(atomText(this.x, name));
		if (cond >= 0) parts.push(this.node(cond, true));
		return parts.join(' ');
	}

	private value(feature: number, { off, r }: { off: number; r: number }): string {
		if (r >= 0) return css(decode(this.x, r));
		const v = this.f.getFloat64(off, true);
		const d = this.f.getFloat64(off + 8, true);
		const n = (x: number) => String(Number(x.toPrecision(12)));
		if (feature === 3 || feature === 12) return `${n(v)}/${n(d)}`;
		if (feature === 5) return v === Infinity ? 'infinite' : `${n(v)}dppx`;
		return n(v);
	}

	private node(n: number, top: boolean): string {
		const kind = this.at(n, 0);
		const wrap = (s: string) => (top ? s : `(${s})`);
		switch (kind) {
			case 3:
			case 4:
				return wrap(
					this.cells(this.at(n, 1))
						.map((c) => this.node(c, false))
						.join(kind === 3 ? ' and ' : ' or '),
				);
			case 5:
				return wrap(`not ${this.node(this.at(n, 1), false)}`);
			case 6:
				return this.at(n, 1) === 0 ? '<unknown>' : '<unevaluated>';
			case 7: {
				const f = this.at(n, 1);
				const name = FEATURES[f]!;
				const op = this.at(n, 2);
				const op2 = this.at(n, 3);
				const v = this.value(f, { off: n + 16, r: this.at(n, 12) });
				if (op2 < 0) return `(${name} ${OPS[op]} ${v})`;
				return `(${v} ${FLIPPED[op]} ${name} ${OPS[op2]} ${this.value(f, { off: n + 32, r: this.at(n, 13) })})`;
			}
			case 8:
				return `(${FEATURES[this.at(n, 1)]})`;
			case 9: {
				const name = FEATURES[this.at(n, 1)]!;
				const words = VALUES[name];
				return `(${name}: ${words ? words.split(' ')[this.at(n, 2)] : this.at(n, 2)})`;
			}
			case 11:
				return `style(${atomText(this.x, this.at(n, 1))})`;
			case 12: {
				const f = this.at(n, 1);
				const v = this.at(n, 2);
				if (v < 0) return `(${SCROLL[f]})`;
				return `(${SCROLL[f]}: ${(f === 2 ? SNAPS : EDGES)[v]})`;
			}
			case 13:
				return `(${atomText(this.x, this.at(n, 1))})`;
			default:
				throw new RecordKindError(kind, n);
		}
	}
}
