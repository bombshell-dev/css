/* oxlint-disable bombshell-dev/no-generic-error -- a malformed document throws the SyntaxError DOMParser throws. */
// A small XML parser for the test DOM: elements with namespaces (xmlns and its prefixes), attributes, text, CDATA,
// comments, processing instructions and a doctype, with the predefined and numeric character references. It builds
// into a Document through the DOM's own calls. It is not validating, doesn't read external entities or internal
// subsets, and throws on malformed input (the DOM's `parseFromString` turns that into a parsererror document).
import type { Document, Element, Node } from './dom.ts';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
	return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, ref: string) => {
		if (ref.startsWith('#x') || ref.startsWith('#X'))
			return String.fromCodePoint(Number.parseInt(ref.slice(2), 16));
		if (ref.startsWith('#')) return String.fromCodePoint(Number.parseInt(ref.slice(1), 10));
		const known = ENTITIES[ref];
		if (known === undefined) throw new SyntaxError(`Undefined entity &${ref};`);
		return known;
	});
}

/** Parses XML text into doc (an XML document), under its existing children, which it leaves alone. */
export function parseXml(text: string, doc: Document): void {
	let i = 0;
	const stack: { node: Node; scope: Map<string, string | null>; name: string }[] = [
		{ node: doc, scope: new Map([['xml', XML_NS]]), name: '' },
	];
	const fail = (message: string): never => {
		throw new SyntaxError(`XML parse error at ${i}: ${message}`);
	};
	const top = () => stack[stack.length - 1]!;
	while (i < text.length) {
		if (text[i] !== '<') {
			const end = text.indexOf('<', i);
			const run = text.slice(i, end < 0 ? text.length : end);
			i = end < 0 ? text.length : end;
			if (top().node === doc) {
				if (run.trim() !== '') fail('text outside the root element');
			} else top().node.appendChild(doc.createTextNode(decode(run)));
			continue;
		}
		if (text.startsWith('<!--', i)) {
			const end = text.indexOf('-->', i);
			if (end < 0) fail('unterminated comment');
			top().node.appendChild(doc.createComment(text.slice(i + 4, end)));
			i = end + 3;
		} else if (text.startsWith('<![CDATA[', i)) {
			const end = text.indexOf(']]>', i);
			if (end < 0) fail('unterminated CDATA');
			top().node.appendChild(doc.createTextNode(text.slice(i + 9, end)));
			i = end + 3;
		} else if (text.startsWith('<?', i)) {
			const end = text.indexOf('?>', i);
			if (end < 0) fail('unterminated processing instruction');
			const body = text.slice(i + 2, end);
			const space = body.search(/\s/);
			const target = space < 0 ? body : body.slice(0, space);
			if (target.toLowerCase() !== 'xml')
				top().node.appendChild(
					doc.createProcessingInstruction(target, space < 0 ? '' : body.slice(space).trim()),
				);
			i = end + 2;
		} else if (text.startsWith('<!DOCTYPE', i)) {
			const m =
				/^<!DOCTYPE\s+([^\s>[]+)(?:\s+PUBLIC\s+"([^"]*)"\s+"([^"]*)"|\s+SYSTEM\s+"([^"]*)")?[^>]*>/.exec(
					text.slice(i),
				);
			if (!m) fail('malformed doctype');
			const [whole, name, pub, sys, sysOnly] = m!;
			doc.appendChild(
				doc.implementation.createDocumentType(name!, pub ?? '', sys ?? sysOnly ?? ''),
			);
			i += whole!.length;
		} else if (text.startsWith('</', i)) {
			const end = text.indexOf('>', i);
			const name = text.slice(i + 2, end).trim();
			if (end < 0 || top().name !== name) fail(`mismatched end tag </${name}>`);
			stack.pop();
			i = end + 1;
		} else {
			const m = /^<([^\s/>]+)/.exec(text.slice(i));
			if (!m) fail('malformed tag');
			const name = m![1]!;
			i += m![0].length;
			const attrs: [string, string][] = [];
			const scope = new Map(top().scope);
			for (;;) {
				const ws = /^\s*/.exec(text.slice(i))![0];
				i += ws.length;
				if (text[i] === '/' || text[i] === '>') break;
				const a = /^([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(text.slice(i));
				if (!a) fail('malformed attribute');
				const value = decode(a![2] ?? a![3] ?? '');
				i += a![0].length;
				if (a![1] === 'xmlns') scope.set('', value || null);
				else if (a![1]!.startsWith('xmlns:')) scope.set(a![1]!.slice(6), value);
				attrs.push([a![1]!, value]);
			}
			const empty = text[i] === '/';
			i += empty ? 2 : 1;
			const colon = name.indexOf(':');
			const prefix = colon < 0 ? '' : name.slice(0, colon);
			const uri = scope.get(prefix) ?? null;
			if (prefix !== '' && !scope.has(prefix)) fail(`unbound prefix ${prefix}`);
			const el: Element = doc.createElementNS(uri, name);
			for (const [aname, value] of attrs) {
				const c = aname.indexOf(':');
				if (aname === 'xmlns' || aname.startsWith('xmlns:'))
					el.setAttributeNS(XMLNS_NS, aname, value);
				else if (c < 0) el.setAttributeNS(null, aname, value);
				else {
					const ns = scope.get(aname.slice(0, c));
					if (ns === undefined) fail(`unbound prefix ${aname.slice(0, c)}`);
					el.setAttributeNS(ns ?? null, aname, value);
				}
			}
			top().node.appendChild(el);
			if (!empty) stack.push({ node: el, scope, name });
		}
	}
	if (stack.length !== 1) fail('unclosed element');
	if (!doc.documentElement) fail('no root element');
}
