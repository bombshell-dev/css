import { describe, expect, it } from 'vitest';
import { CascadeEngine } from './cascade.ts';
import { doc, el } from './match.ts';

interface AnimProbe {
	memory: WebAssembly.Memory;
	inbuf(cap: number): number;
	animTime(): number;
	animLogOn(on: number): number;
	animLog(): number;
}

/** How many events the log holds after a CSS animation starts and ends. */
function events(logOn: boolean): number {
	const e = new CascadeEngine();
	const x = e.x as unknown as AnimProbe;
	if (logOn) x.animLogOn(1);
	e.env({});
	e.sheet('author', '@keyframes fade { to { opacity: 0 } } p { animation: fade 100ms }');
	e.load(doc(el('body', {}, el('p'))));
	for (const ms of [0, 16, 200]) {
		new DataView(x.memory.buffer, x.inbuf(8)).setFloat64(0, ms, true);
		expect(x.animTime()).toBeGreaterThanOrEqual(0);
		e.full();
	}
	return x.animLog();
}

// The log grows until a host drains it. StyleDocument never does, and css.wasm doesn't export the calls that turn the
// log on and read it, so the default is what keeps a long-running TUI from growing.
describe('the animation event log', () => {
	it('records nothing until a host turns it on', () => {
		expect(events(false)).toBe(0);
		expect(events(true)).toBeGreaterThan(0);
	});
});
