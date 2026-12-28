/**
 * Headings drawn from a WOFF2 file through tty's addAsset() and graphic(). Left and right move the end of a selection,
 * whose highlight is a rectangle behind the text placed by the font's cluster positions. q quits.
 *
 *   deno run -A --config ../tty/deno.json spikes/font/demo.ts FONT.woff2 [TEXT] [--tty ../tty/mod.ts]
 *
 * Needs a tty checkout with graphic() (main after 0.14.2), built with `make`, and a terminal with kitty graphics that
 * reports its cell size.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateSync } from 'node:zlib';
import { Font, type LineBitmap } from './font.ts';

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		tty: { type: 'string', default: new URL('../../../tty/mod.ts', import.meta.url).pathname },
	},
});
const [file, text = 'AVATAR Typography'] = positionals;
if (!file) {
	console.error(
		'usage: deno run -A --config ../tty/deno.json spikes/font/demo.ts FONT.woff2 [TEXT] [--tty ../tty/mod.ts]',
	);
	process.exit(1);
}

const tty = await import(pathToFileURL(values.tty).href);
const { close, createInput, createTerm, detectTerminal, fixed, graphic, grow, open } = tty;
const tail = tty.text;

const INK = 0xf5f5f5;
const HIGHLIGHT = 0x3b5bdb;
const font = await Font.load(readFileSync(file));

const { columns = 80, rows = 24 } = process.stdout;
const terminfo = await detectTerminal({ env: process.env });
const term = await createTerm({ width: columns, height: rows, terminfo });
const input = await createInput({ terminfo });

process.stdin.setRawMode?.(true);
process.stdout.write(terminfo.probe);
await new Promise<void>((done) => {
	const timer = setTimeout(finish, 1000);
	function onData(data: Buffer): void {
		const { events } = input.scan(data);
		term.update(events);
		if (events.some((e: { type: string }) => e.type === 'probe-complete')) finish();
	}
	function finish(): void {
		clearTimeout(timer);
		process.stdin.off('data', onData);
		done();
	}
	process.stdin.on('data', onData);
});
const { cellSize, kittyGraphics } = term.capabilities;
if (!cellSize || !kittyGraphics) {
	process.stdin.setRawMode?.(false);
	console.error('needs kitty graphics and a reported cell size, got', { cellSize, kittyGraphics });
	process.exit(1);
}

interface Heading {
	id: string;
	rows: number;
	baseline: number;
	line: LineBitmap;
	asset: unknown;
}

/** A heading whose line box is `rows` cells tall. The glyphs' size comes from the cell's height alone. */
function heading(id: string, rows: number): Heading {
	const { unitsPerEm, ascent, descent } = font.metrics;
	const size = (rows * cellSize.height * unitsPerEm) / (ascent - descent);
	const line = font.draw(text, { size, color: INK });
	const { width, height } = line;
	const pixels = new Uint8Array(deflateSync(line.pixels));
	return {
		id,
		rows,
		baseline: Math.round((ascent * size) / unitsPerEm),
		line,
		asset: term.addAsset({ width, height, pixels, encoding: 'deflate' }),
	};
}

const headings = [2, 3, 5].map((n) => heading(`h${n}`, n));

// graphic() doesn't scale, so the highlight is one screen-sized rectangle cropped to what each heading needs.
const block = { width: columns * cellSize.width, height: 5 * cellSize.height };
const blockPixels = new Uint8Array(block.width * block.height * 4);
new DataView(blockPixels.buffer).setUint32(0, ((HIGHLIGHT << 8) | 255) >>> 0);
blockPixels.copyWithin(4, 0, 4);
for (let n = 4; n < blockPixels.length; n *= 2) blockPixels.copyWithin(n, 0, n);
const highlight = term.addAsset({
	...block,
	pixels: new Uint8Array(deflateSync(blockPixels)),
	encoding: 'deflate',
});

const clusters = headings[0]!.line.clusters.length;
let selected = Math.ceil(clusters / 2);

/** Room for ink outside the line box, which graphic() would crop. */
const OVERHANG = 64;

function draw({ id, rows, baseline, line, asset }: Heading): unknown[] {
	const end = Math.round(line.clusters[selected]?.x ?? line.advance);
	return [
		open(id, {
			layout: { width: fixed(Math.ceil(line.advance / cellSize.width)), height: fixed(rows) },
		}),
		...(end > 0
			? [
					graphic({
						asset: highlight,
						source: {
							x: 0,
							y: 0,
							width: Math.min(end, block.width),
							height: rows * cellSize.height,
						},
					}),
				]
			: []),
		graphic({
			asset,
			outset: OVERHANG,
			x: OVERHANG + line.left,
			y: OVERHANG + baseline + line.top,
		}),
		close(),
	];
}

function render(): void {
	const { output, errors } = term.render([
		open('root', {
			layout: {
				width: grow(),
				height: grow(),
				direction: 'ttb',
				gap: 1,
				padding: { left: 2, top: 1 },
			},
		}),
		...headings.flatMap(draw),
		tail(`${selected} of ${clusters} clusters selected`),
		close(),
	]);
	process.stdout.write(output);
	if (errors.length) quit(errors);
}

function quit(errors?: unknown): void {
	process.stdout.write(term.render([]).output);
	process.stdout.write('\x1b[?25h\x1b[?1049l');
	process.stdin.setRawMode?.(false);
	if (errors) console.error(errors);
	process.exit(errors ? 1 : 0);
}

process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
render();
process.stdin.on('data', (data) => {
	const key = data.toString();
	if (key === 'q' || key === '\x03') quit();
	else if (key.endsWith('C') && selected < clusters) selected++;
	else if (key.endsWith('D') && selected > 0) selected--;
	else return;
	render();
});
