/* oxlint-disable bombshell-dev/max-params -- the flow helpers pass the layout state they share positionally. */
// A stand-in for layout, enough for testdriver's pointer input and CSSOM View's geometry methods to find elements: a
// block flow with inline runs, where an element's box comes from its specified px sizes (else the available width and
// its content) and a text node is 8px a character by 16px a line. It is not CSS layout: floats, flex, grid, tables,
// margin collapsing, wrapping and scrolling are not modelled, and nothing reads it for styles. Hit testing orders boxes
// by the top layer, positioned z-index, then tree order.
import type { Document, Element, Node } from './dom.ts';
import { State } from '../../src/tree-source.ts';

export interface Rect {
	left: number;
	top: number;
	width: number;
	height: number;
}

const LINE = 16;
const CHAR = 8;

/** The default size of replaced and form control elements, by tag (and input type). */
function intrinsic(el: Element): [number, number] | null {
	switch (el.localName) {
		case 'input': {
			const type = (el.getAttribute('type') ?? 'text').toLowerCase();
			if (type === 'hidden') return [0, 0];
			if (type === 'checkbox' || type === 'radio') return [13, 13];
			if (type === 'range') return [129, 16];
			return [type === 'button' || type === 'submit' || type === 'reset' ? 60 : 150, 21];
		}
		case 'textarea':
			return [180, 40];
		case 'select':
			return [100, 20];
		case 'img':
		case 'canvas':
		case 'video':
		case 'embed':
		case 'object':
		case 'iframe': {
			const size = (name: string, fallback: number) => {
				const n = Number.parseInt(el.getAttribute(name) ?? '', 10);
				return Number.isNaN(n) ? fallback : n;
			};
			const framed =
				el.localName === 'iframe' || el.localName === 'video' || el.localName === 'canvas';
			return [size('width', framed ? 300 : 0), size('height', framed ? 150 : 0)];
		}
		default:
			return null;
	}
}

/** The children a box lays out: the flat tree's. */
export function flatChildren(el: Element): Node[] {
	if (el._shadow) return el._shadow._children();
	if (el.localName === 'slot' && 'assignedNodes' in el) {
		const assigned = (el as unknown as { assignedNodes(): Node[] }).assignedNodes();
		if (assigned.length > 0) return assigned;
	}
	return el._children();
}

type Style = { get(name: string): string };

function px(value: string): number {
	return /^-?[\d.]+(e[+-]?\d+)?px$/i.test(value.trim()) ? Number.parseFloat(value) : Number.NaN;
}

/** The boxes of every rendered element of a document, in tree order, as of the call. */
export class Layout {
	readonly rects = new Map<Element, Rect[]>();
	/** Elements in tree order. */
	readonly order: Element[] = [];
	readonly #doc: Document;
	readonly #styles = new Map<Element, Style>();
	readonly width: number;
	readonly height: number;
	/** The document's scroll offset the boxes are reported against. */
	readonly scrollY: number;

	constructor(doc: Document) {
		this.#doc = doc;
		const size = doc._viewportSize();
		this.width = size.width;
		this.height = size.height;
		this.scrollY = doc._scrollY;
		const root = doc.documentElement;
		if (root) this.#block(root, 0, 0, this.width, false);
	}

	style(el: Element): Style {
		let s = this.#styles.get(el);
		if (!s) {
			const cs = this.#doc.defaultView!.getComputedStyle(el);
			s = { get: (n) => cs.getPropertyValue(n).trim() };
			this.#styles.set(el, s);
		}
		return s;
	}

	/** Puts el in tree order before its children are laid out; its box is set once they are. */
	#reserve(el: Element): void {
		this.rects.set(el, [{ left: 0, top: 0, width: 0, height: 0 }]);
		this.order.push(el);
	}

	#isBlock(el: Element): boolean {
		const display = this.style(el).get('display');
		if (display === 'none') return false;
		if (this.style(el).get('position') === 'absolute' || this.style(el).get('position') === 'fixed')
			return true;
		return !display.startsWith('inline') && display !== 'contents' ? true : this.#hasBlockChild(el);
	}

	#hasBlockChild(el: Element): boolean {
		if (!/^inline$|^contents$/.test(this.style(el).get('display'))) return false;
		return flatChildren(el).some((c) => 'localName' in c && this.#isBlock(c as Element));
	}

	/** Lays out el as a block at (x, y) in available width w; returns its outer height. */
	#block(el: Element, x: number, y: number, w: number, inline: boolean): number {
		const s = this.style(el);
		const display = s.get('display');
		if (display === 'none') return 0;
		if (display !== 'contents') this.#reserve(el);
		const out = s.get('position') === 'absolute' || s.get('position') === 'fixed';
		const top = out ? px(s.get('top')) : Number.NaN;
		const left = out ? px(s.get('left')) : Number.NaN;
		const num = (n: string) => px(s.get(n)) || 0;
		const mt = out ? 0 : num('margin-top');
		const mb = out ? 0 : num('margin-bottom');
		const ml = out ? 0 : num('margin-left');
		const mr = out ? 0 : num('margin-right');
		const frame = (a: string, b: string) => num(a) + num(b);
		const padX =
			frame('padding-left', 'padding-right') + frame('border-left-width', 'border-right-width');
		const padY =
			frame('padding-top', 'padding-bottom') + frame('border-top-width', 'border-bottom-width');
		const borderBox = s.get('box-sizing') === 'border-box';
		const atomic = intrinsic(el);
		const specified = (prop: string, extra: number) => {
			const v = px(s.get(prop));
			if (!Number.isNaN(v)) return borderBox ? v : v + extra;
			const pct = /^(-?[\d.]+)%$/.exec(s.get(prop));
			if (pct && prop.endsWith('width') && !inline) return ((w - ml - mr) * Number(pct[1])) / 100;
			return Number.NaN;
		};
		let width = specified('width', padX);
		const minWidth = specified('min-width', padX);
		const maxWidth = specified('max-width', padX);
		let height = specified('height', padY);
		const minHeight = specified('min-height', padY);
		const maxHeight = specified('max-height', padY);
		const topLayer = (this.#doc._x.nodeState(el._id) & (State.Modal | State.PopoverOpen)) !== 0;
		const left0 = x + ml + (Number.isNaN(left) ? 0 : left);
		const top0 = y + mt + (Number.isNaN(top) ? 0 : top);
		if (Number.isNaN(width)) {
			if (atomic) width = atomic[0] + padX;
			else if (inline || display.startsWith('inline-') || out || topLayer) width = Number.NaN;
			else width = w - ml - mr;
		}
		if (Number.isNaN(height) && atomic) height = atomic[1] + padY;
		// Lay out the content: block children stack, inline ones share lines.
		let content = 0;
		let natural = 0;
		if (!atomic) {
			const innerW = Number.isNaN(width) ? w : Math.max(0, width - padX);
			const r = this.#flow(
				el,
				left0 + num('border-left-width') + num('padding-left'),
				top0 + padY / 2,
				innerW,
			);
			content = r.height;
			natural = r.width;
		}
		if (Number.isNaN(width)) width = Math.min(natural + padX, w);
		if (!Number.isNaN(minWidth)) width = Math.max(width, minWidth);
		if (!Number.isNaN(maxWidth)) width = Math.min(width, maxWidth);
		if (Number.isNaN(height)) height = content + padY;
		if (!Number.isNaN(minHeight)) height = Math.max(height, minHeight);
		if (!Number.isNaN(maxHeight)) height = Math.min(height, maxHeight);
		let rx = left0;
		let ry = top0;
		if (topLayer) {
			rx = (this.width - width) / 2;
			ry = (this.height - height) / 2;
		}
		if (display !== 'contents') this.rects.set(el, [{ left: rx, top: ry, width, height }]);
		return out || topLayer ? 0 : height + mt + mb;
	}

	/** Lays out el's children in a content box starting at (x, y) with width w. */
	#flow(el: Element, x: number, y: number, w: number): { height: number; width: number } {
		let cursor = 0;
		let natural = 0;
		let line: { width: number } | null = null;
		const flush = () => {
			if (!line) return;
			cursor += LINE;
			natural = Math.max(natural, line.width);
			line = null;
		};
		for (const child of flatChildren(el)) {
			if (child.nodeType === 3) {
				const text = (child as unknown as { data: string }).data;
				if (text.trim() === '') continue;
				line ??= { width: 0 };
				line.width += Math.min(text.length * CHAR, w);
				continue;
			}
			if (child.nodeType !== 1) continue;
			const c = child as Element;
			const display = this.style(c).get('display');
			if (display === 'none') continue;
			if (display === 'contents') {
				// No box: its children flow in its place.
				const inner = this.#flow(c, x, y + cursor, w);
				cursor += inner.height;
				natural = Math.max(natural, inner.width);
				continue;
			}
			if (this.#isBlock(c)) {
				flush();
				const h = this.#block(c, x, y + cursor, w, false);
				cursor += h;
				natural = Math.max(natural, w);
				continue;
			}
			// An inline-level box: sized now, placed on the line it ends up on.
			line ??= { width: 0 };
			const at = line;
			const startX = at.width;
			const lineTop = y + cursor;
			const fixed = intrinsic(c) !== null || display !== 'inline';
			const bx = x + startX;
			const used = fixed
				? this.#block(c, bx, lineTop, w - startX, true)
				: this.#inlineBox(c, bx, lineTop, w);
			const rect = this.rects.get(c)?.[0];
			at.width += rect ? rect.width + (rect.left - bx) : used;
		}
		flush();
		return { height: cursor, width: natural };
	}

	/** A `display: inline` element: as wide as its inline content, one line tall. */
	#inlineBox(el: Element, x: number, y: number, w: number): number {
		let width = 0;
		const s = this.style(el);
		const num = (n: string) => px(s.get(n)) || 0;
		const edge = num('margin-left') + num('padding-left') + num('border-left-width');
		const edgeEnd = num('margin-right') + num('padding-right') + num('border-right-width');
		const at = x + edge;
		this.#reserve(el);
		for (const child of flatChildren(el)) {
			if (child.nodeType === 3) {
				const text = (child as unknown as { data: string }).data;
				if (text.trim() !== '') width += Math.min(text.length * CHAR, w);
			} else if (child.nodeType === 1) {
				const c = child as Element;
				const display = this.style(c).get('display');
				if (display === 'none') continue;
				const fixed = intrinsic(c) !== null || display !== 'inline';
				if (fixed) {
					this.#block(c, at + width, y, w, true);
					const r = this.rects.get(c)?.[0];
					if (r) width += r.width;
				} else width += this.#inlineBox(c, at + width, y, w);
			}
		}
		const total = edge + width + edgeEnd;
		this.rects.get(el)![0] = { left: x, top: y, width: total, height: LINE };
		return total;
	}

	/** Every element whose box contains the point (viewport coordinates), topmost first. */
	elementsFromPoint(x: number, y: number): Element[] {
		const py = y + this.scrollY;
		const hit: { el: Element; layer: number; z: number; index: number }[] = [];
		const layers = new Map<Element, number>();
		this.order.forEach((el, index) => {
			const s = this.style(el);
			const parent = el.parentElement ?? (el._parentIncl() as Element | null);
			const inherited = parent ? (layers.get(parent) ?? 0) : 0;
			const state = this.#doc._x.nodeState(el._id);
			let layer =
				(state & (State.Modal | State.PopoverOpen)) !== 0
					? 1000
					: inherited >= 1000
						? inherited
						: 0;
			let z = 0;
			if (layer < 1000 && s.get('position') !== 'static') {
				const zi = Number.parseInt(s.get('z-index'), 10);
				z = Number.isNaN(zi) ? 0 : zi;
				layer = z < 0 ? -1 : z === 0 ? 1 : 2;
			}
			layers.set(el, layer);
			if (s.get('visibility') !== 'visible' || s.get('pointer-events') === 'none') return;
			const inside = this.rects
				.get(el)!
				.some((r) => x >= r.left && x < r.left + r.width && py >= r.top && py < r.top + r.height);
			if (inside) hit.push({ el, layer, z, index });
		});
		hit.sort((a, b) => b.layer - a.layer || b.z - a.z || b.index - a.index);
		return hit.map((h) => h.el);
	}
}
