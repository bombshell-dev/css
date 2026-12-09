import { it } from 'vitest';
import { CSSStyleSheet } from '../src/cssom/rules.ts';
it('probe', () => {
	const run = (text: string) => {
		const s = new CSSStyleSheet();
		s.replaceSync(text);
		console.log(JSON.stringify(text), '=>', s.cssRules.length, JSON.stringify(s.cssRules[0]?.cssText));
	};
	run(`.a { color: rgb(2,2,2); color:var(--x) { }; background-color:rgb(1,1,1); }`);
	run(`.a { color: rgb(2,2,2); color:{ } var(--x); background-color:rgb(1,1,1); }`);
	run(`.a { color: rgb(2,2,2); color:{ var(--x) }; background-color:rgb(1,1,1); }`);
});
