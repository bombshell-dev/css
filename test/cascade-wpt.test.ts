// Runs the WPT css-cascade and css-variables cases (test/cascade-wpt.ts) through the engine. A color matches when it
// is the same sRGB color however it is written (`green` and `rgb(0, 128, 0)`); a custom property matches token for
// token; anything else matches as CSS text, or when the expected value computes, on the same element, to what the
// engine has (`2em` and `32px`). Cases the engine does not pass are listed in KNOWN, each with its reason.
import { describe, expect, it } from 'vitest';
import { CascadeEngine, tokenText } from './cascade.ts';
import { CASES } from './cascade-wpt.ts';
import type { CascadeWptCase, WptEl } from './cascade-wpt.ts';
import { doc, el, sourceAttr } from './match.ts';
import type { RefElement } from './reference-match.ts';
import { compile, css } from './values.ts';
import type { Value } from './values.ts';

/** `file: name` of the cases the engine fails, with why. */
const LAYER_IN_MEDIA =
	'layer order counts an @layer block inside @media that does not apply: slice F records a layer where it first appears, not per condition';
const KNOWN: Record<string, string> = {
	'css-cascade/layer-media-query.html: C1 Reordering (500px wide)': LAYER_IN_MEDIA,
	'css-cascade/layer-media-query.html: C2 Reordering (500px wide)': LAYER_IN_MEDIA,
	"css-cascade/revert-layer-005.html: important 'revert-layer'":
		"an important revert-layer rolls back to the next entry in cascade order (the later layer's important red), as CSS Cascade 5 words it; WPT expects the earlier layers' normal value",
	'css-variables/vars-background-shorthand-001.html: variables in background shorthand':
		'the background shorthand sets background-color only; its other longhands take their initial values',
};

function build(w: WptEl, ids: Map<string, RefElement>): RefElement {
	const e = el(w.name, w.attrs ?? {}, ...(w.children ?? []).map((c) => build(c, ids)));
	if (w.attrs?.id) ids.set(w.attrs.id, e);
	return e;
}

function rgba(v: Value | null): string | null {
	if (!v || v.kind !== 'color' || v.space !== 'srgb') return null;
	return [...v.channels, v.alpha].map((c) => Math.round(c * 255)).join(',');
}

/** What the target computes value to: its record's text after adding `property: value !important` to its style. */
function computeAs(
	e: CascadeEngine,
	at: { target: RefElement; node: number; property: string; value: string },
): string {
	const { target, node, property, value } = at;
	const style = target.attrs.find((a) => a.name === 'style')?.value ?? '';
	const set = (v: string) => {
		e.tree.setAttribute(node, sourceAttr({ ns: 'none', name: 'style', value: v }));
		e.update();
	};
	set(`${style}; ${property}: ${value} !important`);
	const v = e.value(e.record(node), property);
	const text = v ? css(v) : e.initial[e.id(property)]!;
	set(style);
	return text;
}

/** The failures of one case, empty when it passes. */
function run(c: CascadeWptCase): string[] {
	const e = new CascadeEngine();
	e.env({ width: c.viewport?.width ?? 800, height: c.viewport?.height ?? 600 });
	for (const s of c.sheets) e.sheet(s.origin, s.css);
	for (const k of c.checks)
		if (!k.property.startsWith('--') && e.inherited[e.id(k.property)]) e.resolve(k.property);
	const ids = new Map<string, RefElement>();
	const root = doc(el('html', {}, build(c.tree, ids)));
	const { id } = e.load(root);
	e.full();
	const failures: string[] = [];
	for (const k of c.checks) {
		const target = ids.get(k.target);
		if (!target) {
			failures.push(`no element #${k.target}`);
			continue;
		}
		const rec = e.record(id.get(target)!);
		if (k.property.startsWith('--')) {
			const got = e.customs(rec).get(k.property) ?? '';
			if (tokenText(got) !== tokenText(k.expected))
				failures.push(
					`#${k.target} ${k.property}: ${JSON.stringify(got)}, expected ${JSON.stringify(k.expected)}`,
				);
			continue;
		}
		const v = e.value(rec, k.property);
		const got = v ? css(v) : e.initial[e.id(k.property)]!;
		if (got === k.expected) continue;
		const want = compile(e.x, `${k.property}: ${k.expected}`);
		const mine = v ?? compile(e.x, `${k.property}: ${got}`);
		if (want && css(want) === got) continue;
		const a = rgba(mine);
		if (a !== null && a === rgba(want)) continue;
		if (
			want &&
			computeAs(e, { target, node: id.get(target)!, property: k.property, value: k.expected }) ===
				got
		)
			continue;
		failures.push(`#${k.target} ${k.property}: ${got}, expected ${k.expected}`);
	}
	return failures;
}

describe('cascade WPT cases', () => {
	it(`passes ${CASES.length} transcribed cases, except the known ones`, () => {
		const failed: string[] = [];
		const passedKnown: string[] = [];
		for (const c of CASES) {
			const key = `${c.file}: ${c.name}`;
			const f = run(c);
			if (f.length && !(key in KNOWN)) failed.push(`${key}\n  ${f.join('\n  ')}`);
			if (!f.length && key in KNOWN) passedKnown.push(key);
		}
		expect(failed, failed.join('\n')).toEqual([]);
		expect(passedKnown).toEqual([]);
	});
});
