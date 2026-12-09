/* oxlint-disable bombshell-dev/max-params -- fixture builders mirror the DOM's (name, id, namespace) shape. */
// Web Platform Tests' selectors-API suite (wpt/dom/nodes, vendored in test/wpt/, see test/wpt/README.md) as a case
// list: the test document read into a plain tree, the setup its harness does, and the selectors with their expected
// matches. The harness drives a browser's DOM, so this file stands in for both.
import { readFileSync } from 'node:fs';
import { MatchTestError } from './match.ts';
import type { RefElement, RefNode, RefParent } from './reference-match.ts';

const VOID = new Set([
	'area',
	'base',
	'br',
	'col',
	'embed',
	'hr',
	'img',
	'input',
	'link',
	'meta',
	'source',
	'track',
	'wbr',
]);
const RAW = new Set(['style', 'script', 'title', 'textarea']);

function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot);/gi, (_, e: string) => {
		if (e[0] === '#')
			return String.fromCodePoint(
				e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10),
			);
		return { amp: '&', lt: '<', gt: '>', quot: '"' }[e.toLowerCase()]!;
	});
}

/**
 * Reads the suite's test document: well-formed HTML whose only implied element is a table's tbody. Not an HTML
 * parser: it knows exactly what this one document needs (tag and attribute names lowercased, void elements, raw text,
 * comments, character references).
 */
export function readDocument(html: string): RefParent {
	const root: RefParent = { kind: 'document', parent: null, children: [] };
	const stack: (RefParent | RefElement)[] = [root];
	const top = () => stack[stack.length - 1]!;
	const append = (n: RefNode) => {
		const p = top();
		n.parent = p;
		p.children.push(n);
	};
	let i = 0;
	const tag =
		/^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/;
	const attr = /([^\s=>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
	while (i < html.length) {
		if (html.startsWith('<!--', i)) {
			const end = html.indexOf('-->', i + 4);
			append({ kind: 'other', parent: null });
			i = end + 3;
			continue;
		}
		if (html.startsWith('<!', i)) {
			append({ kind: 'other', parent: null });
			i = html.indexOf('>', i) + 1;
			continue;
		}
		const m = html[i] === '<' ? tag.exec(html.slice(i)) : null;
		if (!m) {
			let end = html.indexOf('<', i + 1);
			if (end < 0) end = html.length;
			append({ kind: 'text', data: decodeEntities(html.slice(i, end)), parent: null });
			i = end;
			continue;
		}
		i += m[0].length;
		const name = m[2]!.toLowerCase();
		if (m[1]) {
			while (stack.length > 1) {
				const e = stack.pop() as RefElement;
				if (e.name === name) break;
			}
			continue;
		}
		const e: RefElement = {
			kind: 'element',
			ns: 'html',
			name,
			attrs: [],
			state: 0,
			parent: null,
			children: [],
		};
		for (const a of m[3]!.matchAll(attr)) {
			const raw = a[2] ?? '';
			const value = raw[0] === '"' || raw[0] === "'" ? raw.slice(1, -1) : raw;
			const local = a[1]!.toLowerCase();
			if (!e.attrs.some((x) => x.name === local))
				e.attrs.push({ ns: 'none', name: local, value: decodeEntities(value) });
		}
		if (name === 'tr' && (top() as RefElement).name === 'table') {
			const tbody: RefElement = {
				kind: 'element',
				ns: 'html',
				name: 'tbody',
				attrs: [],
				state: 0,
				parent: null,
				children: [],
			};
			append(tbody);
			stack.push(tbody);
		}
		append(e);
		if (VOID.has(name)) continue;
		if (RAW.has(name)) {
			const end = html.toLowerCase().indexOf(`</${name}`, i);
			if (end > i) append({ kind: 'text', data: html.slice(i, end), parent: null });
			i = html.indexOf('>', end) + 1;
			continue;
		}
		stack.push(e);
	}
	return root;
}

/** A deep copy of a subtree, detached. */
export function clone<T extends RefNode>(n: T): T {
	if (n.kind === 'text') return { ...n, parent: null };
	if (n.kind === 'other') return { ...n, parent: null };
	const copy = { ...n, parent: null, children: [] as RefNode[] } as T & { children: RefNode[] };
	if (n.kind === 'element') (copy as RefElement).attrs = n.attrs.map((a) => ({ ...a }));
	for (const c of (n as RefParent | RefElement).children) {
		const k = clone(c);
		k.parent = copy as RefElement;
		copy.children.push(k);
	}
	return copy;
}

export function byId(root: RefNode, id: string): RefElement {
	const walk = (n: RefNode): RefElement | null => {
		if (n.kind === 'element' && n.attrs.some((a) => a.name === 'id' && a.value === id)) return n;
		if (n.kind === 'text' || n.kind === 'other') return null;
		for (const c of n.children) {
			const f = walk(c);
			if (f) return f;
		}
		return null;
	};
	const found = walk(root);
	if (!found) throw new MatchTestError(`no #${id}`);
	return found;
}

function appendTo(parent: RefParent | RefElement, child: RefNode) {
	child.parent = parent;
	parent.children.push(child);
}

const element = (name: string, id: string | null, ns: RefElement['ns'] = 'html'): RefElement => ({
	kind: 'element',
	ns,
	name,
	attrs: id === null ? [] : [{ ns: 'none', name: 'id', value: id }],
	state: 0,
	parent: null,
	children: [],
});

/**
 * ParentNode-querySelector-All.js's setupSpecialElements: elements markup can't make. createElementNS("", ...) has no
 * namespace ('null'), createElementNS("http://www.example.org/ns", ...) another one ('other'). The attribute it sets in the example.org namespace has no counterpart in the plain tree (its
 * namespaces are html's four), so it is left out, with the one case it affects.
 */
export function setupSpecialElements(parent: RefElement): void {
	appendTo(parent, element('null', null));
	appendTo(parent, element('undefined', null));
	for (const which of ['any-namespace', 'no-namespace']) {
		const holder = element('div', which);
		appendTo(holder, element('div', `${which}-div1`));
		appendTo(holder, element('div', `${which}-div2`));
		appendTo(holder, element('div', `${which}-div3`, 'null'));
		appendTo(holder, element('div', `${which}-div4`, 'other'));
		appendTo(parent, holder);
	}
}

export interface WptSelector {
	name: string;
	selector: string;
	expect?: string[];
	exclude?: string[];
	level: number;
	testType: number;
}

const DIR = new URL('./wpt/', import.meta.url);

export function loadSuite(): {
	doc: RefParent;
	valid: WptSelector[];
	invalid: { name: string; selector: string }[];
	TEST_QSA: number;
	TEST_MATCH: number;
} {
	const doc = readDocument(
		readFileSync(new URL('ParentNode-querySelector-All-content.html', DIR), 'utf8'),
	);
	const src = readFileSync(new URL('selectors.js', DIR), 'utf8');
	const vars = new Function(
		`${src}; return { valid: validSelectors, invalid: invalidSelectors, TEST_QSA, TEST_MATCH };`,
	)() as {
		valid: WptSelector[];
		invalid: { name: string; selector: string }[];
		TEST_QSA: number;
		TEST_MATCH: number;
	};
	return { doc, ...vars };
}

export type ScriptCase =
	| { kind: 'all'; selector: string; expect: string[] }
	| { kind: 'first'; selector: string; expect: string | null }
	| { kind: 'closest'; from: string; selector: string; expect: string | null }
	| { kind: 'matches'; at: string; selector: string; expect: boolean };

/**
 * A css/selectors script test (has-basic.html and the like): its document, and the cases its
 * test_selector_all / test_selector / test_closest / test_matches calls make, all against #main. A bare identifier
 * names the element with that id.
 */
export function loadScriptTest(file: string): { doc: RefParent; cases: ScriptCase[] } {
	const html = readFileSync(new URL(file, DIR), 'utf8');
	const doc = readDocument(html.slice(0, html.indexOf('<script>', html.indexOf('<main'))));
	const ids = (s: string) =>
		s
			.split(',')
			.map((t) => t.trim())
			.filter((t) => t !== '');
	const ref = (s: string) => (s.trim() === 'null' ? null : s.trim());
	const cases: ScriptCase[] = [];
	const call = /^[ \t]*test_(selector_all|selector|closest|matches)\((.*'.*)\);?[ \t]*$/gm;
	for (const m of html.matchAll(call)) {
		const args = m[2]!;
		const sel = /'((?:[^'\\]|\\.)*)'/.exec(args)![1]!;
		const after = args.slice(args.indexOf(`'${sel}'`) + sel.length + 2).replace(/^\s*,\s*/, '');
		const before = args.slice(0, args.indexOf(`'${sel}'`)).replace(/,\s*$/, '');
		if (m[1] === 'selector_all')
			cases.push({
				kind: 'all',
				selector: sel,
				expect: ids(after.replace(/^\[|\]\)?$/g, '').replace(/\]$/, '')),
			});
		else if (m[1] === 'selector') {
			const a = after.trim();
			if (a.startsWith('['))
				cases.push({ kind: 'all', selector: sel, expect: ids(a.replace(/^\[|\]$/g, '')) });
			else cases.push({ kind: 'first', selector: sel, expect: ref(a) });
		} else if (m[1] === 'closest')
			cases.push({ kind: 'closest', from: before.trim(), selector: sel, expect: ref(after) });
		else
			cases.push({
				kind: 'matches',
				at: before.trim(),
				selector: sel,
				expect: after.trim() === 'true',
			});
	}
	return { doc, cases };
}
