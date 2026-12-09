/* oxlint-disable bombshell-dev/no-generic-error -- MediaList's TypeError is WebIDL's. */
// MediaList (https://drafts.csswg.org/cssom/#the-medialist-interface): a media query list kept as its serialized
// queries.
import { mediaQueries, serializeMedia } from './compile.ts';
import { indexed } from './indexed.ts';

interface State {
	queries: string[];
	changed: () => void;
}

const states = new WeakMap<object, State>();

function state(m: object): State {
	const s = states.get(m);
	if (!s) throw new TypeError('Illegal invocation');
	return s;
}

export class MediaList {
	readonly [index: number]: string;

	/** @internal */
	constructor(text: string, changed: () => void = () => {}) {
		const proxy: MediaList = indexed(this, {
			length: () => state(proxy).queries.length,
			item: (i) => state(proxy).queries[i],
		});
		states.set(proxy, { queries: mediaQueries(text), changed });
		return proxy;
	}

	get mediaText(): string {
		return state(this).queries.join(', ');
	}

	set mediaText(text: string) {
		const s = state(this);
		s.queries = text === null ? [] : mediaQueries(String(text));
		s.changed();
	}

	get length(): number {
		return state(this).queries.length;
	}

	item(index: number): string | null {
		return state(this).queries[index >>> 0] ?? null;
	}

	appendMedium(medium: string): void {
		const s = state(this);
		const q = serializeMedia(String(medium));
		if (q === '' || q.includes(',') || s.queries.includes(q)) return;
		s.queries.push(q);
		s.changed();
	}

	deleteMedium(...args: [medium: string]): void {
		if (args.length === 0)
			throw new TypeError('deleteMedium: 1 argument required, but only 0 present');
		const s = state(this);
		const q = serializeMedia(String(args[0]));
		// CSSOM's delete a medium: every query that compares equal goes.
		const kept = s.queries.filter((x) => x !== q);
		if (kept.length === s.queries.length)
			throw new DOMException(`${args[0]} is not in the list`, 'NotFoundError');
		s.queries.splice(0, s.queries.length, ...kept);
		s.changed();
	}

	toString(): string {
		return this.mediaText;
	}
}
