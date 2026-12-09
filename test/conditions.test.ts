import { describe, expect, it } from 'vitest';
import {
	applies,
	container,
	containerResult,
	media,
	mediaParses,
	mediaText,
	supports,
} from './conditions.ts';
import type { Env } from './conditions.ts';
import {
	containerEval,
	containerParse,
	mediaApply,
	mediaParse,
	supportsCases,
} from './conditions-wpt.ts';
import { input, probe } from './probe.ts';

describe('media query compilation', () => {
	it.each([
		['', ''],
		['  ', ''],
		['screen', 'screen'],
		['SCREEN', 'screen'],
		['Foo', 'foo'],
		['all, print', 'all, print'],
		['not print', 'not print'],
		['only screen', 'only screen'],
		['screen and (width)', 'screen and (width)'],
		['screen and (color)', 'screen and (color)'],
		['screen and (colour)', 'screen and <unknown>'],
		['screen and not (width)', 'screen and not (width)'],
		['not screen and (width) and (height)', 'not screen and (width) and (height)'],
		['(min-width: 600px)', '(width >= 600px)'],
		['(max-height: 100px)', '(height <= 100px)'],
		['(width: 0)', '(width = 0px)'],
		['(width > 10px)', '(width > 10px)'],
		['(10px < width)', '(width > 10px)'],
		['(10px >= width)', '(width <= 10px)'],
		['(10px < width <= 20px)', '(10px < width <= 20px)'],
		['(20px > width >= 10px)', '(20px > width >= 10px)'],
		['(width</**/=10px)', '(width <= 10px)'],
		['(orientation: Portrait)', '(orientation: portrait)'],
		['(orientation)', '(orientation)'],
		['(aspect-ratio: 16 / 9)', '(aspect-ratio = 16/9)'],
		['(aspect-ratio: 2)', '(aspect-ratio = 2/1)'],
		['(min-aspect-ratio: 0/0)', '(aspect-ratio >= 1/0)'],
		['(resolution: 2x)', '(resolution = 2dppx)'],
		['(resolution: 192dpi)', '(resolution = 2dppx)'],
		['(resolution: infinite)', '(resolution = infinite)'],
		['(prefers-color-scheme: dark)', '(prefers-color-scheme: dark)'],
		['(prefers-reduced-motion)', '(prefers-reduced-motion)'],
		['(width) and (height) and (orientation)', '(width) and (height) and (orientation)'],
		[
			'(width) or ((height) and (not (orientation)))',
			'(width) or ((height) and (not (orientation)))',
		],
		['not (width)', 'not (width)'],
		['((width))', '(width)'],
		['(width', '(width)'],
	])('%j compiles to %j', (q, text) => {
		expect(mediaText(q)).toBe(text);
	});

	it.each([
		['1in', '96px'],
		['2.54cm', '96px'],
		['25.4mm', '96px'],
		['101.6q', '96px'],
		['72pt', '96px'],
		['6pc', '96px'],
		['6em', '96px'],
		['6REM', '96px'],
		['1e2px', '100px'],
		['+1.5E1px', '15px'],
		['calc(1in - 10%)', 'unknown'],
		['calc(2em + 64px)', '96px'],
		['max(1in, 10px)', '96px'],
		['calc(100vh - 500px)', '100px'],
	])('resolves %s to %s', (len, px) => {
		if (px === 'unknown') {
			expect(media(`(width >= ${len})`, { width: 96, height: 600 })).toBe('unknown');
			return;
		}
		const width = Number.parseFloat(px);
		expect(media(`(width >= ${len})`, { width: width + 1e-6, height: 600 })).toBe(true);
		expect(media(`(width >= ${len})`, { width: width - 1e-6, height: 600 })).toBe(false);
	});

	it('resolves viewport units against the viewport', () => {
		expect(media('(height: 12.5vw)', { width: 800, height: 100 })).toBe(true);
		expect(media('(width > 100vh)', { width: 800, height: 100 })).toBe(true);
	});

	it.each([
		['1e2px', '100px'],
		['+1.5E1px', '15px'],
		['-0.25px', '-0.25px'],
		['6REM', '6rem'],
		['10vw', '10vw'],
	])('keeps %s as %s', (len, text) => {
		expect(mediaText(`(width: ${len})`)).toBe(`(width = ${text})`);
	});

	it.each([
		['(width: 10%)'],
		['(width: 10)'],
		['(width: calc(10))'],
		['(width: auto)'],
		['(min-width)'],
		['(min-width > 10px)'],
		['(min-orientation: portrait)'],
		['(orientation > portrait)'],
		['(orientation: up)'],
		['(resolution: -1x)'],
		['(resolution: 2)'],
		['(aspect-ratio: -1/2)'],
		['(aspect-ratio: 1/x)'],
		['(10px = width = 20px)'],
		['(10px < width > 20px)'],
		['(width < = 10px)'],
		['(width == 10px)'],
		['(--custom: 1)'],
		['(prefers-color-scheme: no-preference)'],
		['()'],
		['(  )'],
		['(width 500px)'],
		['((width) and (height) or (orientation))'],
		['unknown(width)'],
		['([a] {b} (c))'],
		['(width > random(10px, 30px))'],
		['(width > calc(random(--foo, 10px, 30px) + 1px))'],
	])('%j is <general-enclosed> or an unknown feature', (q) => {
		expect(mediaText(q)).toBe('<unknown>');
		expect(media(q)).toBe('unknown');
	});

	it.each([
		['and'],
		['only'],
		['not'],
		['layer'],
		['not not (width)'],
		['only (width)'],
		['screen or (width)'],
		['screen and (width) or (height)'],
		['(width) and (height) or (width)'],
		['(width) and not (height)'],
		['not (width) and (height)'],
		['screen and'],
		['screen and(width)'],
		['screen print'],
		['all and color :'],
		['[width]'],
		['width)'],
		['(width))'],
		['(width] )'],
		['(width: "a\n)'],
		['(width: url(a b))'],
		['{}'],
		['1px'],
	])('%j is invalid, so it compiles to not all', (q) => {
		expect(mediaText(q)).toBe('not all');
		expect(media(q)).toBe(false);
	});

	it('keeps each query of a list apart', () => {
		expect(mediaText('screen, (width) junk, print')).toBe('screen, not all, print');
		expect(mediaText('(a,b), c')).toBe('<unknown>, c');
	});

	it('nests up to the depth limit and rejects deeper nesting', () => {
		expect(mediaText(`${'('.repeat(200)}width${')'.repeat(200)}`)).toBe('(width)');
		expect(mediaText(`${'('.repeat(100_000)}width${')'.repeat(100_000)}`)).toBe('not all');
		expect(mediaText(`${'('.repeat(100_000)}, screen`)).toBe('not all');
	});

	it('evaluates long and/or chains without deep recursion', () => {
		const n = 50_000;
		expect(media(Array(n).fill('(width)').join(' and '))).toBe(true);
		expect(media(`${Array(n).fill('(height < 0px)').join(' or ')} or (width)`)).toBe(true);
		expect(media(Array(n).fill('screen').join(','))).toBe(true);
	});

	it('keeps compiled records valid after the token buffer is reused', () => {
		const x = probe() as ReturnType<typeof probe> & {
			probeMediaList(n: number): number;
			probeEvalMedia(m: number): number;
		};
		const m = x.probeMediaList(
			input(x, 'screen and (min-width: 600px) and (orientation: landscape)'),
		);
		x.tokenize(input(x, `a { b: c } ${'x '.repeat(20_000)}`));
		const v = new DataView(x.memory.buffer, x.env(), 64);
		v.setFloat64(0, 800, true);
		v.setFloat64(8, 600, true);
		expect(x.probeEvalMedia(m)).toBe(1);
		v.setFloat64(0, 500, true);
		expect(x.probeEvalMedia(m)).toBe(0);
	});
});

describe('media query evaluation', () => {
	const env: Env = { width: 800, height: 600, dppx: 2 };

	it.each([
		['', true],
		['all', true],
		['screen', true],
		['print', false],
		['tv', false],
		['not print', true],
		['not screen', false],
		['only screen', true],
		['print, screen', true],
		['(width: 800px)', true],
		['(width = 50em)', true],
		['(800px <= width < 801px)', true],
		['(800px < width)', false],
		['(min-width: 801px)', false],
		['(max-width: 799px)', false],
		['(aspect-ratio: 4/3)', true],
		['(aspect-ratio: 1.33)', false],
		['(aspect-ratio > 1)', true],
		['(16/9 > aspect-ratio)', true],
		['(max-aspect-ratio: 0/0)', true],
		['(min-aspect-ratio: 0/0)', false],
		['(orientation: landscape)', true],
		['(orientation: portrait)', false],
		['(resolution: 2dppx)', true],
		['(resolution: 192dpi)', true],
		['(min-resolution: 2.1x)', false],
		['(resolution < infinite)', true],
		['(resolution)', true],
		['(prefers-color-scheme: light)', true],
		['(prefers-color-scheme: dark)', false],
		['(prefers-color-scheme)', true],
		['(prefers-reduced-motion: no-preference)', true],
		['(prefers-reduced-motion)', false],
		['(width) and (height)', true],
		['(width) and (height < 0px)', false],
		['not ((width) and (height < 0px))', true],
		['(unknown) or (width)', true],
		['(unknown) and (width)', 'unknown'],
		['(unknown) and (height < 0px)', false],
		['not (unknown)', 'unknown'],
		['not all and (unknown)', 'unknown'],
		['not all and (height < 0px)', true],
		['print and (unknown)', false],
		['not print and (unknown)', true],
		['(unknown), print', 'unknown'],
		['(unknown), screen', true],
	] as const)('%j is %j', (q, result) => {
		expect(media(q, env)).toBe(result);
	});

	it('reads the dark scheme, reduced motion and print media', () => {
		expect(media('(prefers-color-scheme: dark)', { scheme: 'dark' })).toBe(true);
		expect(media('(prefers-reduced-motion: reduce)', { reducedMotion: true })).toBe(true);
		expect(media('(prefers-reduced-motion)', { reducedMotion: true })).toBe(true);
		expect(media('print and (width)', { media: 'print' })).toBe(true);
		expect(media('screen', { media: 'print' })).toBe(false);
		expect(media('not screen', { media: 'print' })).toBe(true);
	});

	it('evaluates features of an unknown environment to unknown', () => {
		const unknown: Env = { width: NaN, height: NaN, dppx: NaN };
		expect(media('(width)', unknown)).toBe('unknown');
		expect(media('(min-width: 1px)', unknown)).toBe('unknown');
		expect(media('(orientation)', unknown)).toBe('unknown');
		expect(media('(aspect-ratio > 1)', unknown)).toBe('unknown');
		expect(media('(resolution)', unknown)).toBe('unknown');
		expect(media('(width) or (prefers-color-scheme: light)', unknown)).toBe(true);
		expect(media('print and (width)', unknown)).toBe(false);
	});

	it('treats zero-sized dimensions as false in boolean context', () => {
		expect(media('(width)', { width: 0 })).toBe(false);
		expect(media('(aspect-ratio)', { width: 0 })).toBe(false);
		expect(media('(height)', { height: 0 })).toBe(false);
		expect(media('(orientation)', { width: 0, height: 0 })).toBe(true);
		expect(media('(resolution)', { dppx: 0 })).toBe(false);
	});
});

// wpt/css/mediaqueries/test_media_queries.html, ported. It drives a 117x76 iframe through query_applies; here the
// environment is set directly. Features the environment doesn't cover (device-*, color, monochrome, color-index, scan,
// grid, overflow-*, update, hover, pointer) evaluate to unknown in this engine, so their known/applies checks are
// left out; their parse checks stay.
describe('test_media_queries.html', () => {
	const width = 117;
	const height = 76;
	let env: Env = { width, height, dppx: 1 };
	const parseable = (q: string) => mediaParses(`screen, ${q}`)[1] === true;
	// https://drafts.csswg.org/mediaqueries-4/#evaluating: known when it or its negation matches.
	const known = (e: string, at: Env) => applies(`(${e}), not all and (${e})`, at);
	const cases: Array<[string, () => void]> = [];
	const parseOk = (q: string) =>
		cases.push([`parseable: ${q}`, () => expect(parseable(q)).toBe(true)]);
	const parseBad = (q: string) =>
		cases.push([`not parseable: ${q}`, () => expect(parseable(q)).toBe(false)]);
	const isKnown = (e: string) => {
		const at = { ...env };
		cases.push([`known: ${e}`, () => expect(known(e, at)).toBe(true)]);
	};
	const isUnknown = (e: string) => {
		const at = { ...env };
		parseOk(`(${e})`);
		cases.push([`unknown: ${e}`, () => expect(known(e, at)).toBe(false)]);
	};
	const yes = (q: string) => {
		const at = { ...env };
		cases.push([
			`applies in ${at.width}x${at.height}: ${q}`,
			() => expect(applies(q, at)).toBe(true),
		]);
	};
	const no = (q: string) => {
		const at = { ...env };
		cases.push([
			`doesn't apply in ${at.width}x${at.height}: ${q}`,
			() => expect(applies(q, at)).toBe(false),
		]);
	};

	parseOk('(orientation)');
	parseOk('not (orientation)');
	isKnown('(orientation)');
	isKnown('not (orientation)');
	parseBad('only (orientation)');
	parseOk('all and (orientation)');
	parseOk('not all and (orientation)');
	parseOk('only all and (orientation)');
	parseBad('not not (orientation)');
	parseOk('(orientation) and (orientation)');
	parseOk('(orientation) or (orientation)');
	parseOk(
		'(orientation) or ((orientation) and ((orientation) or (orientation) or (not (orientation))))',
	);
	isKnown('(orientation) and (orientation)');
	isKnown('(orientation) or (orientation)');
	isKnown(
		'(orientation) or ((orientation) and ((orientation) or (orientation) or (not (orientation))))',
	);
	parseBad('all and (orientation) or (orientation)');
	parseOk('all and (orientation) and (orientation)');
	parseBad('(orientation) and (orientation) or (orientation)');
	parseBad('(orientation) and not (orientation)');

	const separators = [':', '>', '>=', '=', '<=', '<'];
	for (const feature of ['width', 'height']) {
		isKnown(feature);
		isUnknown(`min-${feature}`);
		isUnknown(`max-${feature}`);
		for (const sep of separators) {
			for (const v of [
				'0',
				'0px',
				'0em',
				'-0',
				'-0cm',
				'1px',
				'0.001mm',
				'100000px',
				'-1px',
				'-0.00001mm',
				'-100000em',
			]) {
				isKnown(`${feature} ${sep} ${v}`);
			}
			if (sep === ':') {
				isKnown(`min-${feature} ${sep} -0`);
				isKnown(`max-${feature} ${sep} -0`);
				isKnown(`min-${feature} ${sep} -1px`);
				isKnown(`max-${feature} ${sep} -1px`);
			} else {
				isUnknown(`min-${feature} ${sep} -0`);
				isUnknown(`max-${feature} ${sep} -0`);
				isUnknown(`min-${feature} ${sep} -1px`);
				isUnknown(`max-${feature} ${sep} -1px`);
				const multi = `0px ${sep} ${feature} ${sep} 100000px`;
				if (sep === '=') isUnknown(multi);
				else isKnown(multi);
			}
			if (sep === '>=') isUnknown(`${feature} > = 0px`);
			if (sep === '<=') isUnknown(`${feature} < = 0px`);
			for (const sep2 of separators) {
				const e = `0px ${sep} ${feature} ${sep2} 0px`;
				if (sep[0] === sep2[0] && (sep[0] === '<' || sep[0] === '>')) isKnown(e);
				else isUnknown(e);
			}
		}
	}

	const em = 16;
	for (const [feature, value] of [
		['width', width],
		['height', height],
	] as const) {
		yes(`all and (${feature}: ${value}px)`);
		yes(`all and (${feature} = ${value}px)`);
		no(`all and (${feature}: ${value + 1}px)`);
		no(`all and (${feature}: ${value - 1}px)`);
		no(`all and (${feature} = ${value + 1}px)`);
		no(`all and (${feature} = ${value - 1}px)`);
		yes(`all and (min-${feature}: ${value}px)`);
		no(`all and (min-${feature}: ${value + 1}px)`);
		yes(`all and (min-${feature}: ${value - 1}px)`);
		yes(`all and (max-${feature}: ${value}px)`);
		yes(`all and (max-${feature}: ${value + 1}px)`);
		no(`all and (max-${feature}: ${value - 1}px)`);
		no(`all and (min-${feature}: ${Math.ceil(value / em) + 1}em)`);
		yes(`all and (min-${feature}: ${Math.floor(value / em) - 1}em)`);
		yes(`all and (max-${feature}: ${Math.ceil(value / em) + 1}em)`);
		no(`all and (max-${feature}: ${Math.floor(value / em) - 1}em)`);
		yes(`(${feature} <= ${value}px)`);
		yes(`(${feature} >= ${value}px)`);
		yes(`(0px < ${feature} <= ${value}px)`);
		yes(`(${value}px >= ${feature} > 0px)`);
		no(`(0px < ${feature} < ${value}px)`);
		no(`(${value}px > ${feature} > 0px)`);
		no(`(${feature} < ${value}px)`);
		no(`(${feature} > ${value}px)`);
		yes(`(${feature} < ${value + 1}px)`);
		yes(`(${feature} <= ${value + 1}px)`);
		no(`(${feature} > ${value + 1}px)`);
		no(`(${feature} >= ${value + 1}px)`);
		yes(`(${feature} > ${value - 1}px)`);
		yes(`(${feature} >= ${value - 1}px)`);
		no(`(${feature} < ${value - 1}px)`);
		no(`(${feature} <= ${value - 1}px)`);
		yes(`(${value - 1}px < ${feature})`);
		yes(`(${value - 1}px <= ${feature})`);
		no(`(${value - 1}px > ${feature})`);
		no(`(${value - 1}px >= ${feature})`);
		yes(`(${value - 1}px < ${feature} < ${value + 1}px)`);
		yes(`(${value - 1}px < ${feature} <= ${value}px)`);
		yes(`(${value}px <= ${feature} < ${value + 1}px)`);
		yes(`(${value + 1}px > ${feature} > ${value - 1}px)`);
		yes(`(${value + 1}px > ${feature} >= ${value}px)`);
		yes(`(${value}px >= ${feature} > ${value - 1}px)`);
		no(`(${value}px > ${feature} > ${value - 1}px)`);
		no(`(${value + 1}px > ${feature} > ${value}px)`);
	}

	env = { width: 0, height };
	yes('all and (height)');
	no('all and (width)');
	env = { width: 0, height: 0 };
	no('all and (height)');
	no('all and (width)');
	env = { width, height: 0 };
	no('all and (height)');
	yes('all and (width)');
	env = { width, height };
	yes('all and (height)');
	yes('all and (width)');

	// A ratio that reduces to 59/40.
	env = { width: 236, height: 160 };
	isKnown('orientation');
	isKnown('orientation: portrait');
	isKnown('orientation: landscape');
	for (const e of [
		'min-orientation',
		'min-orientation: portrait',
		'min-orientation: landscape',
		'max-orientation',
		'max-orientation: portrait',
		'max-orientation: landscape',
	]) {
		isUnknown(e);
	}
	yes('(orientation)');
	yes('(orientation: landscape)');
	no('(orientation: portrait)');
	yes('not all and (orientation: portrait)');
	// A ratio that reduces to 59/80.
	env = { width: 236, height: 320 };
	yes('(orientation)');
	no('(orientation: landscape)');
	yes('not all and (orientation: landscape)');
	yes('(orientation: portrait)');
	yes('(aspect-ratio: 59/80)');
	for (const r of [
		'58/80',
		'59/81',
		'60/80',
		'59/79',
		'5901/8000',
		'5899/8000',
		'5900/8001',
		'5900/7999',
	])
		no(`(aspect-ratio: ${r})`);
	for (const r of ['177/240', '413/560', '5900/8000']) yes(`(aspect-ratio: ${r})`);
	yes('(aspect-ratio)');
	yes('(min-aspect-ratio: 59/80)');
	yes('(min-aspect-ratio: 58/80)');
	yes('(min-aspect-ratio: 59/81)');
	no('(min-aspect-ratio: 60/80)');
	no('(min-aspect-ratio: 59/79)');
	isUnknown('min-aspect-ratio');
	yes('(max-aspect-ratio: 59/80)');
	no('(max-aspect-ratio: 58/80)');
	no('(max-aspect-ratio: 59/81)');
	yes('(max-aspect-ratio: 60/80)');
	yes('(max-aspect-ratio: 59/79)');
	isUnknown('max-aspect-ratio');
	for (const v of [
		'1/1',
		'1  /1',
		'1  / \t\n1',
		'1/\r1',
		'1',
		'0.5',
		'1.0/1',
		'1/1.0',
		'1.0/1.0',
		'0/1',
		'1/0',
		'0/0',
	]) {
		isKnown(`max-aspect-ratio: ${v}`);
	}
	for (const v of ['-1/1', '1/-1', '-1/-1', 'invalid', '1 / invalid', '1 invalid'])
		isUnknown(`max-aspect-ratio: ${v}`);

	env = { width, height, dppx: 1 };
	for (const feature of ['resolution', 'min-resolution', 'max-resolution']) {
		for (const v of [
			': 3dpi',
			':3dpi',
			': 3.0dpi',
			': 3.4dpi',
			'\t: 120dpcm',
			': 1dppx',
			': 1x',
			': 1.5dppx',
			': 1.5x',
			': 2.0dppx',
			': 0dpi',
			': 0dppx',
			': 0x',
		]) {
			isKnown(`${feature}${v}`);
		}
		isUnknown(`${feature}: -3dpi`);
	}
	// Exactly 96dpi.
	yes('(resolution: 96dpi)');
	yes('(resolution: 1dppx)');
	yes('(resolution: 1x)');
	no('(resolution: 97dpi)');
	no('(resolution: 95dpi)');
	yes('(min-resolution: 95dpi)');
	no('not all and (min-resolution: 95dpi)');
	yes('not all and (min-resolution: 97dpi)');
	no('all and (min-resolution: 97dpi)');
	yes(`(min-resolution: ${Math.floor(95 / 2.54)}dpcm)`);
	yes(`(max-resolution: ${Math.ceil(97 / 2.54)}dpcm)`);
	no(`(max-resolution: ${Math.floor(95 / 2.54)}dpcm)`);
	yes(`not all and (min-resolution: ${Math.ceil(97 / 2.54)}dpcm)`);

	for (const e of [
		'min-scan:interlace',
		'scan: 1',
		'max-scan',
		'max-scan: progressive',
		'min-grid',
		'min-grid:0',
		'max-grid: 1',
		'grid: 2',
		'grid: -1',
		'max-color',
		'min-color',
		'max-monochrome',
		'min-monochrome',
	]) {
		isUnknown(e);
	}

	// Parsing tests (bug 454227, bug 454226, Acid3).
	yes('(orientation');
	no('not all and (orientation');
	no('(orientation:');
	no('(orientation:)');
	no('(orientation:  )');
	yes('all,(orientation:');
	no('(orientation:,all');
	yes(',all');
	yes('all,');
	yes(',all,');
	yes('all,badmedium');
	yes('badmedium,all');
	no(',badmedium,');
	yes('all,(badexpression)');
	yes('(badexpression),all');
	no('(badexpression),badmedium');
	no('badmedium,(badexpression)');
	yes('all,[badsyntax]');
	yes('[badsyntax],all');
	no('badmedium,[badsyntax]');
	no('[badsyntax],badmedium');
	parseBad('all and color :');
	parseBad('all and color : 1');
	no('all and min-color : 1');
	no('(bogus)');
	no('not all and (bogus)');
	no('only all and (bogus)');
	for (const e of [
		'overflow-block: optional-paged',
		'overflow-block: some-random-invalid-thing',
		'overflow-block = scroll',
		'overflow-block < scroll',
		'overflow-inline: some-random-invalid-thing',
		'update: some-random-invalid-thing',
	]) {
		isUnknown(e);
	}

	env = { width: 100, height: 0 };
	// 'or' keyword
	no('(height) or (height)');
	yes('(width) or (height)');
	yes('(height) or (width)');
	yes('(height) or (width) or (height)');
	parseBad('screen or (width)');
	parseBad('screen and (width) or (height)');
	// nesting
	no('((height))');
	yes('((width))');
	yes('(((((width)))))');
	yes('(((((width');
	// 'not' keyword
	no('not (width)');
	yes('not (height)');
	yes('not ((width) and (height))');
	no('not ((width) or (height))');
	no('not ((width) and (not (height)))');
	parseBad('not (width) and not (height)');
	parseBad('not not (width)');
	parseOk('not unknown(width) ');
	// three-valued logic
	no('(unknown)');
	no('not (unknown)');
	no('((unknown) and (width))');
	no('not ((unknown) and (width))');
	no('((unknown) and (height))');
	yes('not ((unknown) and (height))');
	yes('((unknown) or (width))');
	no('not ((unknown) or (width))');
	no('((unknown) or (height))');
	no('not ((unknown) or (height))');
	yes('(width) or (not ((unknown) and (width)))');
	no('(width) and (not ((unknown) and (width)))');
	yes('(width) or (not ((unknown) or (width)))');
	no('(width) and (not ((unknown) or (width)))');
	yes('(width) or (not ((unknown) and (height)))');
	yes('(width) and (not ((unknown) and (height)))');
	yes('(width) or (not ((unknown) or (height)))');
	no('(width) and (not ((unknown) or (height)))');
	no('unknown(width)');
	no('not unknown(width)');
	yes('not (unknown(width) and (height))');
	no('not (unknown(width) or (height))');

	it.each(cases)('%s', (_name, run) => run());
});

describe('media queries from WPT', () => {
	it.each(mediaParse)('parses $q per query as $parse', ({ q, parse }) => {
		expect(mediaParses(q)).toEqual(parse);
	});

	it.each(mediaApply)('$q applies: $applies in $env', ({ q, env, applies: want }) => {
		expect(applies(q, env)).toBe(want);
	});
});

describe('container queries', () => {
	it.each([
		['(width > 100px)', [[null, '(width > 100px)']]],
		['sidebar (inline-size >= 30em)', [['sidebar', 'sidebar (inline-size >= 30em)']]],
		['Card not (block-size)', [['Card', 'Card not (block-size)']]],
		['card', [['card', 'card']]],
		[
			'normal, auto',
			[
				['normal', 'normal'],
				['auto', 'auto'],
			],
		],
		[
			'a (width), (height), b',
			[
				['a', 'a (width)'],
				[null, '(height)'],
				['b', 'b'],
			],
		],
		[
			'--x (min-width: 10px) and (max-height: 20px)',
			[['--x', '--x (width >= 10px) and (height <= 20px)']],
		],
		['name (width', [['name', 'name (width)']]],
		[
			'(orientation: portrait) or (aspect-ratio < 1)',
			[[null, '(orientation: portrait) or (aspect-ratio < 1/1)']],
		],
		['(resolution > 1x)', [[null, '<unknown>']]],
		['style(--a: b)', [[null, 'style(--a: b)']]],
		[
			'scroll-state(stuck: top) or scroll-state((scrollable) and (not (snapped: x)))',
			[[null, '(stuck: top) or ((scrollable) and (not (snapped: x)))']],
		],
	] as const)('%j compiles', (prelude, want) => {
		const got = container(prelude);
		expect(got?.map((c) => [c.name, c.text])).toEqual(want);
	});

	it.each([
		[''],
		['(width),'],
		[',(width)'],
		['(width),,(height)'],
		['none (width)'],
		['and (width)'],
		['OR'],
		['not'],
		['inherit (width)'],
		['revert-layer'],
		['a b'],
		['a b (width)'],
		['screen and (width)'],
		['(width) and (height) or (width)'],
		['(width) (height)'],
		['1px'],
		['"name" (width)'],
	])('%j is invalid', (prelude) => {
		expect(container(prelude)).toBeNull();
	});

	it.each([
		['(width: 300px)', 300, 200, true],
		['(width > 300px)', 300, 200, false],
		['(min-inline-size: 300px) and (max-block-size: 200px)', 300, 200, true],
		['(orientation: landscape)', 300, 200, true],
		['(aspect-ratio: 3/2)', 300, 200, true],
		['(100px < width < 400px)', 300, 200, true],
		['not (height)', 300, 0, true],
		['(width) or (height < 0px)', 300, 200, true],
		['(width)', NaN, 200, 'unknown'],
		['(height)', NaN, 200, true],
		['name', NaN, NaN, true],
		['(width) or (unknown)', 300, 200, 'unknown'],
		['(width) or foo(bar)', 300, 200, 'unknown'],
		['(not (unknown))', 300, 200, 'unknown'],
		['(width) or style(--a: b)', 300, 200, true],
		['(height < 0px) or style(--a: b)', 300, 200, 'unknown'],
	] as const)('%j against %s x %s is %j', (prelude, w, h, want) => {
		expect(containerResult(prelude, { w, h })).toBe(want);
	});
});

describe('container queries from WPT', () => {
	it.each(containerParse)('$prelude: valid $valid', ({ prelude, valid, name }) => {
		const got = container(prelude);
		expect(got !== null).toBe(valid);
		if (got && name !== undefined) expect(got[0]!.name).toBe(name);
	});

	// A WPT `false` on a query with an unknown feature only says it didn't match; this engine says unknown.
	it.each(containerEval)('$prelude in $w x $h: $result', ({ prelude, w, h, result }) => {
		const got = containerResult(prelude, { w, h });
		if (result === false) expect(got).not.toBe(true);
		else expect(got).toBe(result);
	});
});

describe('@supports', () => {
	it.each([
		['(display: flex)', true],
		['not (display: flex)', false],
		['(display: flex) or (display: grid)', true],
		['(display: flex) and (display: grid)', true],
		['not (display: flex !important)', false],
		['(--x:)', true],
		['selector(a > b)', true],
		['not selector(a)', false],
		['(foo)', false],
		['not (foo)', true],
		['foo(bar)', false],
		['not foo(bar)', true],
		['not(display: flex)', false],
		['((display: flex) and (display: grid) or (color: red))', false],
		['not ((display: flex) and (display: grid) or (color: red))', true],
		['(not (foo)) and (not (bar))', true],
		['(not (foo)) or (bar)', true],
		['((((((not (foo)))))))', true],
		['NOT (foo)', true],
		['()', false],
		['font-tech(color-colrv1)', false],
	] as const)('%j is %j', (cond, want) => {
		expect(supports(cond)).toBe(want);
	});

	it.each([
		[''],
		['display: flex'],
		['foo'],
		['not'],
		['not not (a)'],
		['(a) and (b) or (c)'],
		['(a) or (b) and (c)'],
		['not (a) and (b)'],
		['(a) (b)'],
		['(a) and'],
		['(a) or(b)'],
		['(a))'],
		['(a] )'],
		['("x\n)'],
		[`${'('.repeat(10_000)}a: b${')'.repeat(10_000)}`],
	])('%j is invalid', (cond) => {
		expect(supports(cond)).toBe('invalid');
	});
});

describe('@supports from WPT', () => {
	// font-tech(), font-format() and at-rule() aren't implemented: they are <general-enclosed> here (false), so only
	// their validity is checked.
	// Selectors slice B rejects that browsers accept: pseudo-elements after ::details-content.
	const gaps = new Set(['selector(input::details-content::before)']);
	const evaluated = supportsCases.filter((c) =>
		c.uses.every((u) => u === 'decl' || u === 'selector' || u === 'enclosed'),
	);
	const unimplemented = supportsCases.filter((c) => !evaluated.includes(c));

	it.each(evaluated.filter((c) => !gaps.has(c.cond)))(
		'$cond is $browser',
		({ cond, valid, browser }) => {
			expect(supports(cond)).toBe(valid ? browser : 'invalid');
		},
	);

	it.fails.each(evaluated.filter((c) => gaps.has(c.cond)))(
		'$cond is $browser (known gap)',
		({ cond, valid, browser }) => {
			expect(supports(cond)).toBe(valid ? browser : 'invalid');
		},
	);

	it.each(unimplemented)('$cond parses: $valid', ({ cond, valid }) => {
		expect(supports(cond) !== 'invalid').toBe(valid);
	});
});

describe('media features (Media Queries 5)', () => {
	it.each([
		['(color)', {}, true],
		['(color: 8)', {}, true],
		['(min-color: 9)', {}, false],
		['(monochrome)', {}, false],
		['(monochrome: 0)', {}, true],
		['(color-index)', {}, false],
		['(grid)', {}, false],
		['(grid: 0)', {}, true],
		['(grid: 2)', {}, 'unknown'],
		['(update)', {}, true],
		['(update: fast)', {}, true],
		['(update: none)', { ints: { 84: 2 } }, true],
		['(update)', { ints: { 84: 2 } }, false],
		['(overflow-block: scroll)', {}, true],
		['(overflow-inline: paged)', {}, 'unknown'],
		['(pointer: fine)', {}, true],
		['(any-pointer: coarse)', { ints: { 100: 3 } }, true],
		['(any-pointer: none)', { ints: { 100: 0 } }, true],
		['(any-pointer)', { ints: { 100: 0 } }, false],
		['(hover)', {}, true],
		['(any-hover: hover)', {}, false],
		['(any-hover: none)', {}, true],
		['(color-gamut: srgb)', {}, true],
		['(color-gamut: p3)', {}, false],
		['(color-gamut: srgb)', { ints: { 64: 2 } }, true],
		['(dynamic-range: standard)', {}, true],
		['(dynamic-range: high)', { ints: { 56: 1 } }, true],
		['(prefers-contrast)', {}, false],
		['(prefers-contrast: more)', { ints: { 36: 1 } }, true],
		['(prefers-contrast)', { ints: { 36: 3 } }, true],
		['(prefers-reduced-transparency: reduce)', { ints: { 40: 1 } }, true],
		['(prefers-reduced-data)', {}, false],
		['(forced-colors: none)', {}, true],
		['(inverted-colors)', {}, false],
		['(scripting: enabled)', {}, true],
		['(display-mode: browser)', {}, true],
		['(display-mode: standalone)', { ints: { 116: 2 } }, true],
		['(device-width: 1024px)', {}, true],
		['(device-aspect-ratio: 4/3)', {}, true],
		['(horizontal-viewport-segments: 1)', {}, true],
		['(resizable: true)', {}, true],
		['(inline-size)', {}, 'unknown'],
	] as const)('%j in %j is %j', (q, env, want) => {
		expect(media(q, env as Env)).toBe(want);
	});
});

describe('scroll-state() container queries', () => {
	// Bits: stuck top 1, right 2, bottom 4, left 8; snapped x 16, y 32; scrollable << 8; scrolled << 12.
	it.each([
		['scroll-state(stuck)', 0, false],
		['scroll-state(stuck: none)', 0, true],
		['scroll-state(stuck: top)', 1, true],
		['scroll-state(stuck: block-start)', 1, true],
		['scroll-state(stuck: inline-end)', 2, true],
		['scroll-state(snapped: x)', 16, true],
		['scroll-state(snapped: block)', 32, true],
		['scroll-state(snapped: both)', 16, false],
		['scroll-state(scrollable: y)', 4 << 8, true],
		['scroll-state(scrollable: x)', 4 << 8, false],
		['scroll-state(scrolled: bottom)', 4 << 12, true],
		['scroll-state((stuck) or (snapped))', 0, false],
		['scroll-state(not (scrollable))', 0, true],
		['scroll-state(width)', 0, 'unknown'],
	] as const)('%j with bits %s is %j', (prelude, bits, want) => {
		expect(containerResult(prelude, { w: 100, h: 100, scroll: bits })).toBe(want);
	});

	it.each([
		['(width: 10px)', 2],
		['(inline-size)', 8],
		['(orientation: portrait)', 6],
		['scroll-state(stuck)', 32],
		['style(--a)', 0],
		['(foo)', -1],
	] as const)('%j needs %s', (prelude, needs) => {
		const x = probe() as unknown as {
			probeContainer(n: number): number;
			probeContainerNeeds(c: number): number;
		};
		const c = x.probeContainer(input(x as never, prelude));
		expect(x.probeContainerNeeds(c)).toBe(needs);
	});
});
