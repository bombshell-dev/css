// @custom-media (Media Queries 5 §custom-mq) for the CSSOM: a rule's prelude parsed as the engine's flatten does
// (engine/conditions.zena's compileCustomMedia). rules.ts's CSSCustomMediaRule holds the result.
import { K } from './syntax.ts';
import type { Token } from './syntax.ts';

/** An @custom-media prelude: its name and query (true, false, or a media query list's text). */
export interface CustomMedia {
	name: string;
	query: boolean | string;
}

/** An @custom-media prelude parsed, or null when the rule is invalid. */
export function parseCustomMedia(prelude: Token[]): CustomMedia | null {
	const t = prelude.filter((x) => x.kind !== K.EOF);
	let i = 0;
	while (t[i]?.kind === K.Whitespace) i++;
	const name = t[i];
	if (name?.kind !== K.Ident || !name.value.startsWith('--')) return null;
	i++;
	let e = t.length;
	while (i < e && t[i]!.kind === K.Whitespace) i++;
	while (e > i && t[e - 1]!.kind === K.Whitespace) e--;
	const first = t[i];
	if (first?.kind === K.Ident) {
		const word = first.value.toLowerCase();
		if (word === 'true' || word === 'false')
			return e === i + 1 ? { name: name.value, query: word === 'true' } : null;
	}
	return {
		name: name.value,
		query: t
			.slice(i, e)
			.map((x) => x.raw)
			.join(''),
	};
}
