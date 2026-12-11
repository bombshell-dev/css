// Frame cost for a terminal UI: what one 60 fps frame spends in the engine. A tree shaped like a TUI (header with a
// spinner, sidebar list, a table of rows of cells, status bar with a progress bar) under a TUI-ish stylesheet, then
// scenarios a renderer runs each frame: setTime, mutate, update(), packedStyle() for every element update() returned.
// The budget at 60 fps is 16.7 ms for the whole stack (layout, html, tty and the app too), so the engine's share must
// stay small.
//
// Each run is a fresh process, so JIT state from one engine never helps the other; runs of head and base alternate.
//
//   node scripts/frame.ts                     the working tree's engine (src/), 200 rows (~1,030 elements)
//   node scripts/frame.ts --rows 800          a bigger tree (~4,030 elements); restyle cost should not track this
//   node scripts/frame.ts --base main         and the engine committed at main, alternating runs
//   node scripts/frame.ts --base-wasm x.wasm  and a wasm file under the working tree's src/
//   node scripts/frame.ts --only select       one scenario (names below); with --cpu-prof for a profile
//   node scripts/frame.ts --json              one JSON object per engine instead of the table
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { engineAt } from './engine-at.ts';

const { values: args } = parseArgs({
	options: {
		rows: { type: 'string', default: '200' },
		runs: { type: 'string', default: '3' },
		base: { type: 'string' },
		'base-wasm': { type: 'string' },
		only: { type: 'string' },
		json: { type: 'boolean', default: false },
		'cpu-prof': { type: 'boolean', default: false },
		worker: { type: 'string' },
	},
});

const ROWS = Number(args.rows);
const HTML = 'http://www.w3.org/1999/xhtml';

const CSS = `
:root { --fg: rgb(220 220 220); --accent: rgb(80 160 255); --pad: 1px; color: var(--fg) }
.app { display: flex; flex-direction: column; width: 100%; height: 100% }
.header, .status { display: flex; padding: 0 var(--pad); background-color: rgb(30 30 40); font-weight: bold }
.main { display: flex; flex: 1 }
.sidebar { width: 20%; border-right: 1px solid rgb(60 60 60) }
.sidebar .item { padding-left: 1px; color: color-mix(in srgb, var(--fg) 70%, black) }
.sidebar .item.active { color: var(--accent); font-weight: bold }
.sidebar .item:focus-visible { outline: 1px solid var(--accent) }
.table { flex: 1; display: grid; grid-template-columns: 8ch 1fr 10ch 6ch }
.row { display: contents }
.row:nth-child(even) > .cell { background-color: rgb(25 25 30) }
.row.selected > .cell { background-color: var(--accent); color: black; transition: background-color 150ms ease-out }
.row.hover > .cell { text-decoration: underline }
.row:hover > .cell { color: var(--accent) }
.cell { padding: 0 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.cell.num { text-align: right; font-variant-numeric: tabular-nums }
.cell.ok { color: rgb(80 200 120) }
.cell.bad { color: rgb(230 80 80) }
.spinner { animation: spin 800ms linear infinite }
@keyframes spin { from { opacity: 0.3 } to { opacity: 1 } }
.progress { width: calc(var(--p, 0) * 1%); background-color: var(--accent); transition: width 200ms }
@media (width < 60px) { .sidebar { display: none } }
`;

interface Result {
	elements: number;
	importMs: number;
	coldMs: number;
	scenarios: Record<string, { p50: number; p95: number; max: number; rebuilt: number }>;
}

async function worker(dir: string): Promise<Result> {
	const t0 = performance.now();
	const { StyleDocument, Dirty, State } = await import(`${dir}/index.ts`);
	const importMs = performance.now() - t0;
	const attr = (localName: string, value: string) => ({
		name: localName,
		namespace: null,
		prefix: null,
		localName,
		value,
	});

	const tb = performance.now();
	const doc = new StyleDocument({ environment: { width: 120, height: 40 } });
	doc.addStyleSheet(CSS);
	let elements = 0;
	const el = (parent: number, cls: string) => {
		const e = doc.tree.createElement('div', HTML, cls ? [attr('class', cls)] : []);
		doc.tree.insert(parent, e, null);
		elements++;
		return e;
	};
	const html = el(0, '');
	const app = el(html, 'app');
	const header = el(app, 'header');
	el(header, 'spinner');
	const main = el(app, 'main');
	const side = el(main, 'sidebar');
	const items: number[] = [];
	for (let i = 0; i < 20; i++) items.push(el(side, i === 0 ? 'item active' : 'item'));
	const table = el(main, 'table');
	const rows: number[] = [];
	for (let i = 0; i < ROWS; i++) {
		const r = el(table, 'row');
		rows.push(r);
		el(r, 'cell num');
		el(r, 'cell');
		el(r, i % 7 ? 'cell ok' : 'cell bad');
		el(r, 'cell num');
	}
	const status = el(app, 'status');
	const progress = el(status, 'progress');

	const frame = (now: number) => {
		doc.setTime(now);
		const changed: number[] = doc.update();
		for (const n of changed) {
			doc.packedStyle(n);
			doc.tree.clearDirty(n, Dirty.Build);
		}
		return changed.length;
	};
	frame(0);
	const coldMs = performance.now() - tb;

	const scenarios: Result['scenarios'] = {};
	let now = 0;
	const run = (
		name: string,
		{ frames = 120, step }: { frames?: number; step: (i: number) => void },
	) => {
		if (args.only && args.only !== name) return;
		now += 10_000; // past every transition the previous scenario started
		const times: number[] = [];
		let rebuilt = 0;
		for (let i = 0; i < frames; i++) {
			now += 16;
			const t = performance.now();
			step(i);
			rebuilt += frame(now);
			times.push(performance.now() - t);
		}
		const sorted = times.toSorted((a, b) => a - b);
		const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
		scenarios[name] = {
			p50: at(0.5),
			p95: at(0.95),
			max: sorted.at(-1)!,
			rebuilt: rebuilt / frames,
		};
	};
	const swap = (i: number, cls: string) => {
		doc.tree.setAttribute(rows[(i + ROWS - 1) % ROWS]!, attr('class', 'row'));
		doc.tree.setAttribute(rows[i % ROWS]!, attr('class', `row ${cls}`));
	};
	// Nothing changes but the clock: the spinner's animation.
	run('idle', { step: () => {} });
	// Selection moves one row: two class changes, and a transition starts on four cells.
	run('select', { step: (i) => swap(i, 'selected') });
	// Hover moves one row: two class changes, no transition.
	run('hover', { step: (i) => swap(i, 'hover') });
	// The pointer moves one row, as a host sets :hover: the row and its ancestors, of which only the rows change. The
	// pointer entering (the ancestors' hover) restyles the table under .row:hover > .cell, before the timed frames.
	for (const a of [html, app, main, table]) doc.tree.setState(a, State.Hover);
	frame((now += 16));
	run('pointer', {
		step: (i) => {
			doc.tree.setState(rows[(i + ROWS - 1) % ROWS]!, 0);
			doc.tree.setState(rows[i % ROWS]!, State.Hover);
		},
	});
	// Keyboard focus moves one sidebar item: :focus and :focus-visible on the item, :focus-within on its ancestors.
	for (const a of [html, app, main]) doc.tree.setState(a, State.Hover | State.FocusWithin);
	doc.tree.setState(side, State.FocusWithin);
	frame((now += 16));
	run('focus', {
		step: (i) => {
			doc.tree.setState(items[(i + 19) % 20]!, 0);
			doc.tree.setState(items[i % 20]!, State.Focus | State.FocusVisible | State.FocusWithin);
		},
	});
	// One inline custom property changes, which a calc() and a transition read.
	run('progress', {
		step: (i) => doc.tree.setAttribute(progress, attr('style', `--p: ${i % 100}`)),
	});
	// The terminal resizes by a column, crossing no media query.
	run('widen', { frames: 30, step: (i) => doc.setEnvironment({ width: 120 + (i % 2) }) });
	// The terminal resizes across a media query: every element restyles.
	run('resize', { frames: 30, step: (i) => doc.setEnvironment({ width: i % 2 ? 50 : 120 }) });
	// One row's selection toggles every frame for 1,000 frames: each toggle starts or cancels a transition on four
	// cells. Last, so the transitions it ends can't slow another scenario.
	run('toggle', {
		frames: 1000,
		step: (i) => doc.tree.setAttribute(rows[0]!, attr('class', i % 2 ? 'row' : 'row selected')),
	});
	return { elements, importMs, coldMs, scenarios };
}

if (args.worker) {
	console.info(JSON.stringify(await worker(args.worker)));
} else {
	const engines: [string, string][] = [['head', engineAt()]];
	if (args.base) engines.push([args.base, engineAt({ ref: args.base })]);
	else if (args['base-wasm'])
		engines.push([args['base-wasm'], engineAt({ wasm: args['base-wasm'] })]);

	const results = new Map<string, Result[]>(engines.map(([name]) => [name, []]));
	const forward = ['--rows', args.rows!, ...(args.only ? ['--only', args.only] : [])];
	for (let r = 0; r < Number(args.runs); r++) {
		for (const [name, dir] of engines) {
			const flags = args['cpu-prof'] ? ['--cpu-prof', '--cpu-prof-dir', `build/prof/${name}`] : [];
			const out = execFileSync(
				process.execPath,
				[...flags, import.meta.filename, '--worker', dir, ...forward],
				{
					encoding: 'utf8',
					maxBuffer: 1 << 24,
				},
			);
			results.get(name)!.push(JSON.parse(out.trim().split('\n').at(-1)!) as Result);
		}
	}

	// The median over runs of each figure.
	const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!;
	const summary = new Map<string, Result>();
	for (const [name, rs] of results) {
		const scenarios: Result['scenarios'] = {};
		for (const s of Object.keys(rs[0]!.scenarios)) {
			const pick = (k: 'p50' | 'p95' | 'max' | 'rebuilt') =>
				median(rs.map((r) => r.scenarios[s]![k]));
			scenarios[s] = {
				p50: pick('p50'),
				p95: pick('p95'),
				max: pick('max'),
				rebuilt: pick('rebuilt'),
			};
		}
		summary.set(name, {
			elements: rs[0]!.elements,
			importMs: median(rs.map((r) => r.importMs)),
			coldMs: median(rs.map((r) => r.coldMs)),
			scenarios,
		});
	}

	if (args.json) {
		for (const [name, s] of summary)
			console.info(JSON.stringify({ engine: name, rows: ROWS, ...s }));
	} else {
		const ms = (x: number) => x.toFixed(2).padStart(7);
		for (const [name, s] of summary) {
			console.info(
				`${name}: ${s.elements} elements, import ${s.importMs.toFixed(1)} ms, build + first frame ${s.coldMs.toFixed(1)} ms (median of ${args.runs} runs)`,
			);
			console.info('  scenario      p50 ms  p95 ms  max ms  rebuilt/frame');
			for (const [k, v] of Object.entries(s.scenarios)) {
				console.info(
					`  ${k.padEnd(10)}${ms(v.p50)} ${ms(v.p95)} ${ms(v.max)}  ${v.rebuilt.toFixed(1).padStart(8)}`,
				);
			}
		}
	}
}
