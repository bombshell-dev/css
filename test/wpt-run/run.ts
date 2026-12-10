// Runs the upstream WPT CSS suites, as written, against this engine through `@bomb.sh/web-platform-tests`, and
// compares every subtest's result with the expected-failures manifest (expected-failures.json): a test that fails
// and isn't listed fails the run, a listed test that passes is reported as an improvement.
//
//   WPT_HARNESS=/path/to/ui/packages/web-platform-tests pnpm test:wpt [--update] [filter...]
//
// The harness is a private package of the ui repository, not on npm, so the run is opt-in: WPT_HARNESS points at a
// checkout of it with its dependencies installed, `dist` built and the `wpt` submodule checked out. `--update`
// rewrites the manifest from this run. Filters (substrings of upstream paths) narrow the run; a filtered run checks
// only the files it ran.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The suites and, for cssom and css-fonts, the files that exercise what this repository implements. */
const SUITES = [
	'css/css-syntax',
	'css/selectors',
	'css/css-nesting',
	'css/mediaqueries',
	'css/css-conditional',
	'css/css-cascade',
	'css/css-variables',
	'css/css-color',
	'css/css-values',
	'css/css-properties-values-api',
	'css/css-env',
	'css/css-shadow',
	'css/css-logical',
	'css/css-writing-modes',
	'css/css-fonts',
	'css/css-counter-styles',
	'css/css-page',
	'css/css-mixins',
	'css/cssom',
	'css/css-animations',
	'css/css-transitions',
	'css/css-easing',
	'css/css-transforms/animation',
	'web-animations',
	'css/css-backgrounds/animations',
	'css/css-text-decor/animations',
	'css/filter-effects/animation',
];
const CSSOM_SUBSET =
	/^css\/cssom\/(CSS-|CSSConditionRule|CSSContainerRule|CSSGroupingRule|CSSImportRule|CSSNamespaceRule|CSSRule-|CSSRuleList\.|CSSStyleDeclaration|CSSStyleRule|CSSStyleSheet|CSSCounterStyleRule|CSSFontFaceRule|CSSFontFeatureValuesRule|CSSKeyframe|cssom-fontfacerule|cssom-pagerule|page-descriptors|delete-namespace-rule|import-namespace-invalid|nested-import-namespace|MediaList|StyleSheet-properties|StyleSheetList\.|at-namespace|computed-style-|css-rule-selector-text|css-style-|cssom-(cssText|cssstyledeclaration|getPropertyValue|ruleTypeAndOrder|setProperty)|cssstyledeclaration-|escape|getComputedStyle-(basic|calc|live|mutations|root|style-element-updates|important|detached-subtree)|grouping-rule-|insertRule-|medialist-|mediaquery-|rule-restrictions|selectorSerialize|serializ|setproperty-|style-attr-|style-set-|style-sheet-interfaces-|style-cssText-mutations|style-element-|style-global-variable|adoptedstylesheets-)/;
// css-fonts: its parsing tests and the ones for the font at-rules' CSSOM.
const FONTS_SUBSET =
	/^css\/css-fonts\/(parsing\/|font-feature-values|font_feature_values|test_font_feature_values|variations\/at-font-face-descriptors|font-face-range-order|font-family-src-quoted)/;
/** Files outside the suites that test at-rule interfaces this repository implements. */
const EXTRA_FILES = [
	'css/css-anchor-position/at-position-try-cssom.html',
	'css/css-borders/corner-shape/corner-shape-interpolation.html',
	'css/css-overflow/overflow-no-interpolation.html',
	'css/css-view-transitions/navigation/at-rule-cssom.html',
	// Interpolation of the types with a rule of their own: sizes, display, content-visibility, visibility, font-style
	// and dynamic-range-limit.
	...[
		'height-composition',
		'height-interpolation',
		'height-no-interpolation',
		'max-height-composition',
		'max-height-interpolation',
		'max-width-composition',
		'max-width-interpolation',
		'min-height-composition',
		'min-height-interpolation',
		'min-width-composition',
		'min-width-interpolation',
		'width-composition',
		'width-interpolation',
	].map((f) => `css/css-sizing/animation/${f}.html`),
	'css/css-display/animations/display-interpolation-none.html',
	'css/css-display/animations/display-interpolation.html',
	'css/css-contain/content-visibility/content-visibility-interpolation.html',
	'css/css-fonts/animations/font-style-interpolation.html',
	'css/css-color-hdr/interpolation.html',
	'css/CSS2/visufx/animation/visibility-interpolation.html',
];
/** Other specs' animation tests (interpolation and composition of their properties), each walked as a suite. */
const ANIMATION_DIRS = [
	'css/css-masking/animations',
	'css/css-shapes/animation',
	'css/css-grid/animation',
	'css/css-masking/clip-path/animations',
	'css/motion/animation',
	'css/css-images/animation',
];
const SKIP_DIRS = new Set(['support', 'resources', 'reference', 'tools', 'crashtests']);

const build = new URL('../../build/', import.meta.url);
const manifestURL = new URL('expected-failures.json', import.meta.url);
const logURL = new URL('wpt.log', build);
const failuresURL = new URL('wpt-failures.txt', build);

type Manifest = Record<string, string[]>;

interface TaskLike {
	type: string;
	name: string;
	tasks?: TaskLike[];
	result?: { state?: string; errors?: { message?: string }[] };
	filepath?: string;
}

/** The harness checkout, as a directory URL. */
function harnessDir(): URL {
	const dir = process.env.WPT_HARNESS;
	if (!dir) {
		console.error(
			'test:wpt: set WPT_HARNESS to a checkout of @bomb.sh/web-platform-tests (ui/packages/web-platform-tests) with dist built and the wpt submodule checked out.',
		);
		process.exit(2);
	}
	const url = pathToFileURL(dir.endsWith('/') ? dir : `${dir}/`);
	for (const need of ['dist/vitest.mjs', 'wpt/resources/testharness.js']) {
		if (!existsSync(new URL(need, url))) {
			console.error(`test:wpt: ${fileURLToPath(new URL(need, url))} is missing.`);
			process.exit(2);
		}
	}
	return url;
}

/** `css/<spec>/parsing` for every spec outside SUITES that has one. */
function propertySuites(wpt: URL): string[] {
	return readdirSync(new URL('css/', wpt), { withFileTypes: true })
		.filter((e) => e.isDirectory() && !SUITES.includes(`css/${e.name}`))
		.map((e) => `css/${e.name}/parsing`)
		.filter((dir) => existsSync(new URL(`${dir}/`, wpt)));
}

/** The suite a file is counted under: one of SUITES, or `properties` for the other specs' parsing tests. */
function suiteOf(file: string): string {
	return SUITES.find((s) => file.startsWith(`${s}/`))?.replace(/^css\//, '') ?? 'properties';
}

/** Upstream testharness files in the suites, as paths from the checkout's root. */
function select(wpt: URL): string[] {
	const out: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(new URL(`${dir}/`, wpt), { withFileTypes: true })) {
			const rel = `${dir}/${entry.name}`;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name)) walk(rel);
				continue;
			}
			if (!/(?:\.html|\.any\.js|\.window\.js)$/.test(entry.name)) continue;
			if (/-(?:ref|notref)\.html$|-manual\.|\.sub\./.test(entry.name)) continue;
			if (rel.startsWith('css/cssom/') && !CSSOM_SUBSET.test(rel)) continue;
			if (rel.startsWith('css/css-fonts/') && !FONTS_SUBSET.test(rel)) continue;
			const text = readFileSync(new URL(rel, wpt), 'utf8');
			if (entry.name.endsWith('.js') || text.includes('/resources/testharness.js')) out.push(rel);
		}
	};
	for (const s of SUITES) walk(s);
	for (const s of ANIMATION_DIRS) if (existsSync(new URL(`${s}/`, wpt))) walk(s);
	// Every other spec's per-property parsing tests (valid, invalid, computed and shorthand values).
	for (const dir of propertySuites(wpt)) walk(dir);
	for (const f of EXTRA_FILES) if (existsSync(new URL(f, wpt))) out.push(f);
	return out.sort();
}

/** A file's subtests by name (suites' names prefixed, as Vitest nests them), each with its first error line. */
function collect(tasks: TaskLike[], prefix = ''): Map<string, string | null> {
	const out = new Map<string, string | null>();
	for (const t of tasks) {
		if (t.type === 'suite' && t.tasks) {
			for (const [name, error] of collect(t.tasks, `${prefix}${t.name} > `)) out.set(name, error);
		} else if (t.type === 'test') {
			const error = (t.result?.errors?.[0]?.message ?? '').trim().split('\n')[0]!;
			out.set(`${prefix}${t.name}`, t.result?.state === 'pass' ? null : error);
		}
	}
	return out;
}

const args = process.argv.slice(2);
const update = args.includes('--update');
const filters = args.filter((a) => !a.startsWith('--'));
const harness = harnessDir();
const wpt = new URL('wpt/', harness);
let files = select(wpt);
if (filters.length > 0) files = files.filter((f) => filters.some((x) => f.includes(x)));
const selectionPath = fileURLToPath(
	new URL(`css-wpt-selection-${process.pid}.json`, pathToFileURL(`${tmpdir()}/`)),
);
writeFileSync(selectionPath, JSON.stringify(files));
process.env.WPT_SELECTION = selectionPath;

const { runWPT } = (await import(new URL('dist/vitest.mjs', harness).href)) as {
	runWPT(options: { config: string; files?: string[] }): Promise<{
		state: { getFiles(): TaskLike[] };
		close(): Promise<void>;
	}>;
};

// The harness's Vitest reporter prints every failure; keep that in a log and print a summary instead.
mkdirSync(build, { recursive: true });
const log: string[] = [];
const write = {
	out: process.stdout.write.bind(process.stdout),
	err: process.stderr.write.bind(process.stderr),
};
const capture = (chunk: string | Uint8Array) => {
	log.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
	return true;
};
process.stdout.write = capture as typeof process.stdout.write;
process.stderr.write = capture as typeof process.stderr.write;
const started = performance.now();
const results = new Map<string, Map<string, string | null>>();
try {
	const vitest = await runWPT({ config: fileURLToPath(new URL('config.ts', import.meta.url)) });
	for (const file of vitest.state.getFiles()) {
		const href = pathToFileURL(file.filepath ?? file.name).href;
		results.set(
			href.startsWith(wpt.href) ? decodeURIComponent(href.slice(wpt.href.length)) : file.name,
			collect(file.tasks ?? []),
		);
	}
	await vitest.close();
} finally {
	process.stdout.write = write.out;
	process.stderr.write = write.err;
	writeFileSync(logURL, log.join(''));
	const why = [...results].flatMap(([file, tests]) =>
		[...tests]
			.filter(([, error]) => error !== null)
			.map(([name, error]) => `${file} :: ${name}\n    ${error}`),
	);
	writeFileSync(failuresURL, `${why.join('\n')}\n`);
}
const seconds = ((performance.now() - started) / 1000).toFixed(1);

const manifest: Manifest = existsSync(manifestURL)
	? (JSON.parse(readFileSync(manifestURL, 'utf8')) as Manifest)
	: {};
const regressions: string[] = [];
const improvements: string[] = [];
const suites = new Map<string, { pass: number; total: number; files: number }>();
const next: Manifest = filters.length > 0 ? { ...manifest } : {};
for (const file of files) {
	const tests = results.get(file) ?? new Map([['WPT file did not run', 'no results']]);
	const expected = new Set(manifest[file] ?? []);
	const failing: string[] = [];
	const suite = suiteOf(file);
	const tally = suites.get(suite) ?? { pass: 0, total: 0, files: 0 };
	tally.files++;
	for (const [name, error] of tests) {
		tally.total++;
		if (error === null) {
			tally.pass++;
			if (expected.has(name)) improvements.push(`${file} :: ${name}`);
		} else {
			failing.push(name);
			if (!expected.has(name)) regressions.push(`${file} :: ${name}`);
		}
	}
	suites.set(suite, tally);
	if (failing.length > 0) next[file] = failing.sort();
	else delete next[file];
}

let pass = 0;
let total = 0;
for (const [suite, t] of suites) {
	pass += t.pass;
	total += t.total;
	console.log(
		`${suite.padEnd(16)} ${String(t.pass).padStart(5)} / ${String(t.total).padEnd(5)} (${t.files} files)`,
	);
}
console.log(
	`${'total'.padEnd(16)} ${String(pass).padStart(5)} / ${total}   ${seconds}s, log in build/wpt.log, failures in build/wpt-failures.txt`,
);

if (update) {
	const sorted = Object.fromEntries(
		Object.keys(next)
			.sort()
			.map((k) => [k, next[k]!]),
	);
	writeFileSync(manifestURL, `${JSON.stringify(sorted, null, '\t')}\n`);
	console.log('updated test/wpt-run/expected-failures.json');
} else {
	if (improvements.length > 0) {
		console.log(
			`\n${improvements.length} expected failures now pass (run with --update to record):`,
		);
		for (const i of improvements.slice(0, 50)) console.log(`  + ${i}`);
	}
	if (regressions.length > 0) {
		console.log(`\n${regressions.length} unexpected failures:`);
		for (const r of regressions.slice(0, 100)) console.log(`  - ${r}`);
	}
}
// Vitest sets a failing exit code for any failed subtest; the manifest decides here.
process.exitCode = !update && regressions.length > 0 ? 1 : 0;
