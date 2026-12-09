// Cases read from Web Platform Tests (wpt/css/mediaqueries and wpt/css/css-conditional in ../ui's
// @bomb.sh/web-platform-tests checkout). Those tests drive a browser through CSSOM, so they are transcribed here as
// case lists. Reftests run in an 800x600 viewport at dppx 1 on screen media.
//
// Edits after transcription: CSS.supports's bare-declaration form (`color: red`) is dropped, because only CSSOM
// accepts it; negation-002's mixed `not`/`and`/`or` inside parentheses and at-supports-016/025's mixed operators
// inside parentheses are <general-enclosed> (valid, unknown or false) rather than invalid; and an author's own
// `not all` is left out of mediaParse, which can't tell it from an invalid query.
import type { Env } from './conditions.ts';

// A media query list and whether it is valid, per comma-separated query in order (false = becomes `not all`).
export const mediaParse: Array<{ q: string; parse: boolean[] }> = [
	// mediaqueries/match-media-parsing.html
	{ q: 'all', parse: [true] },
	{ q: 'all,all', parse: [true, true] },
	{ q: '(color)', parse: [true] },
	{ q: '(color', parse: [true] },
	{ q: ' ( color  )  ', parse: [true] },
	{ q: ' ( color   ', parse: [true] },
	{ q: 'color)', parse: [false] },
	{ q: '  color ), ( color', parse: [false, true] },
	{ q: ' foo ', parse: [true] },
	{ q: ',', parse: [false, false] },
	{ q: ' , ', parse: [false, false] },
	{ q: ',,', parse: [false, false, false] },
	{ q: '  ,  ,  ', parse: [false, false, false] },
	{ q: ' foo,', parse: [true, false] },
	{ q: '(min-resolution: 1x)', parse: [true] },
	{ q: '(resolution: 2x)', parse: [true] },
	{ q: '(max-resolution: 7x)', parse: [true] },
	{ q: '(resolution: 2dppx)', parse: [true] },
	{ q: '(resolution: 600dpi)', parse: [true] },
	{ q: '(resolution: 77dpcm)', parse: [true] },
	// mediaqueries/mq-range-001.html
	{ q: '(width 500px) or (min-width: 0)', parse: [true] },
	// mediaqueries/mq-negative-range-001.html
	{
		q: '(min-width: -100px) and (min-height: -100px) and (min-color: -10) and (min-color-index: -10) and (min-monochrome: -10) and (min-device-width: -100px) and (min-device-height: -100px)',
		parse: [true],
	},
	{ q: '(min-width: -100px)', parse: [true] },
	{ q: '(min-height: -100px)', parse: [true] },
	// mediaqueries/mq-negative-range-002.html
	{
		q: '(not (max-width: -100px)) and (not (max-height: -100px)) and (not (max-color: -10)) and (not (max-color-index: -10)) and (not (max-monochrome: -10)) and (not (max-device-width: -100px)) and (not (max-device-height: -100px))',
		parse: [true],
	},
	{ q: '(not (max-width: -100px))', parse: [true] },
	{ q: '(not (max-height: -100px))', parse: [true] },
	// mediaqueries/mq-invalid-media-type-001..005.html, mq-invalid-media-type-layer-001/002.html
	{ q: 'not and', parse: [false] },
	{ q: 'and', parse: [false] },
	{ q: 'not or', parse: [false] },
	{ q: 'or', parse: [false] },
	{ q: 'not not', parse: [false] },
	{ q: 'not', parse: [false] },
	{ q: 'not only', parse: [false] },
	{ q: 'only', parse: [false] },
	{ q: 'not layer', parse: [false] },
	{ q: 'layer', parse: [false] },
	// mediaqueries/mq-invalid-media-type-006.html
	{ q: 'screen and (min-width: 480px), screen and (device-width: 768px)', parse: [true, true] },
	{ q: 'screen', parse: [true] },
	{ q: 'screen and (min-width: 480px) screen and (device-width: 768px)', parse: [false] },
	// mediaqueries/mq-case-insensitive-001.html
	{ q: 'all and (Height) and (mIN-Width:0cM) and (orienTAtion:LandScape)', parse: [true] },
	// mediaqueries/aspect-ratio-001..006.html
	{ q: 'screen and (min-aspect-ratio: 59/79)', parse: [true] },
	{ q: 'screen and (min-aspect-ratio: 0/0)', parse: [true] },
	{ q: 'screen and (max-aspect-ratio: 1280/720)', parse: [true] },
	{ q: 'screen and (max-aspect-ratio: 0/0)', parse: [true] },
	{ q: 'screen and (max-aspect-ratio: 1280.1/720.01)', parse: [true] },
	{ q: 'screen and (min-aspect-ratio: 0.2)', parse: [true] },
	// mediaqueries/relative-units-001.html, relative-units-002.html
	{ q: '(min-width: 1rem)', parse: [true] },
	{ q: '(min-width: 1em)', parse: [true] },
	// mediaqueries/negation-001.html
	{ q: 'not print', parse: [true] },
	{ q: 'not (monochrome)', parse: [true] },
	{ q: '(not (monochrome))', parse: [true] },
	{ q: 'not (not (color))', parse: [true] },
	{ q: 'not ((unknown) or (monochrome))', parse: [true] },
	// mediaqueries/negation-002.html
	{ q: '((color) and (color))', parse: [true] },
	{ q: '(not (monochrome) and (color))', parse: [true] },
	{ q: '(not (monochrome) or (color))', parse: [true] },
	{ q: '((color) and not (monochrome))', parse: [true] },
	{ q: '((color) or not (monochrome))', parse: [true] },
	// mediaqueries/mq-unknown-feature-custom-property.html
	{ q: '(--FOO: bar)', parse: [true] },
	// mediaqueries/prefers-color-scheme.html
	{ q: '(prefers-color-scheme)', parse: [true] },
	{ q: '(prefers-color-scheme: light)', parse: [true] },
	{ q: '(prefers-color-scheme: dark)', parse: [true] },
	{ q: '(prefers-color-scheme: 0)', parse: [true] },
	{ q: '(prefers-color-scheme: none)', parse: [true] },
	{ q: '(prefers-color-scheme: 10px)', parse: [true] },
	{ q: '(prefers-color-scheme: dark 0)', parse: [true] },
	{ q: '(prefers-color-scheme: dark light)', parse: [true] },
	{ q: '(prefers-color-scheme: light/dark)', parse: [true] },
	{ q: '(prefers-color-scheme: no-preference)', parse: [true] },
	// mediaqueries/prefers-reduced-motion.html
	{ q: '(prefers-reduced-motion)', parse: [true] },
	{ q: '(prefers-reduced-motion: no-preference)', parse: [true] },
	{ q: '(prefers-reduced-motion: reduce)', parse: [true] },
	{ q: '(prefers-reduced-motion: 0)', parse: [true] },
	{ q: '(prefers-reduced-motion: none)', parse: [true] },
	{ q: '(prefers-reduced-motion: 10px)', parse: [true] },
	{ q: '(prefers-reduced-motion: no-preference reduce)', parse: [true] },
	{ q: '(prefers-reduced-motion: reduced)', parse: [true] },
	{ q: '(prefers-reduced-motion: no-preference/reduce)', parse: [true] },
	// mediaqueries/media-queries-001.xht
	{ q: 'only screen', parse: [true] },
	{ q: 'not only screen', parse: [false] },
	// mediaqueries/media-queries-002.xht
	{ q: 'screen and (width)', parse: [true] },
	{ q: 'screen and (min-width: 1em)', parse: [true] },
	{ q: 'screen and (max-width: 1000000em)', parse: [true] },
	// mediaqueries/media-queries-003.xht
	{ q: 'screen and (color)', parse: [true] },
	{ q: 'screen and (min-color: 1)', parse: [true] },
	{ q: 'screen and (max-color: 4096)', parse: [true] },
	// mediaqueries/min-width-001.xht
	{ q: '(min-width: 9999999999px)', parse: [true] },
	// css-conditional/at-media-001.html
	{ q: 'not unknown', parse: [true] },
	// css-conditional/at-media-002.html
	{ q: 'unknown', parse: [true] },
	{ q: '(unknown)', parse: [true] },
	{ q: 'not (unknown)', parse: [true] },
	// css-conditional/at-media-whitespace-optional-002.html
	{ q: '(min-width:0px)', parse: [true] },
];

// A media query list and whether it matches in the given environment.
export const mediaApply: Array<{ q: string; env: Env; applies: boolean }> = [
	// mediaqueries/mq-range-001.html
	{
		q: '(width 500px) or (min-width: 0)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/mq-negative-range-001.html
	{
		q: '(min-width: -100px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: '(min-height: -100px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/mq-negative-range-002.html
	{
		q: '(not (max-width: -100px))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: '(not (max-height: -100px))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/mq-invalid-media-type-001..005.html, mq-invalid-media-type-layer-001/002.html
	{ q: 'not and', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'and', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'not or', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'or', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'not not', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'not', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'not only', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'only', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'not layer', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'layer', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	// mediaqueries/mq-invalid-media-type-006.html
	{
		q: 'screen and (min-width: 480px), screen and (device-width: 768px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{ q: 'screen', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	{ q: '', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	{
		q: 'screen and (min-width: 480px) screen and (device-width: 768px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// mediaqueries/mq-deprecated-001.html
	{
		q: 'tty, tv, projection, handheld, braille, embossed, aural, speech',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	{ q: 'tty', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'tv', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'projection', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'handheld', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'braille', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'embossed', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'aural', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'speech', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	// mediaqueries/mq-case-insensitive-001.html
	{
		q: 'all and (Height) and (mIN-Width:0cM) and (orienTAtion:LandScape)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'all and (heİght)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// mediaqueries/aspect-ratio-001..006.html
	{
		q: 'screen and (min-aspect-ratio: 59/79)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (min-aspect-ratio: 0/0)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	{
		q: 'screen and (max-aspect-ratio: 1280/720)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (max-aspect-ratio: 0/0)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (max-aspect-ratio: 1280.1/720.01)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (min-aspect-ratio: 0.2)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/relative-units-001.html, relative-units-002.html
	{
		q: '(min-width: 1rem)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: '(min-width: 1em)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/negation-001.html
	{ q: 'not print', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	{
		q: 'not ((unknown) or (monochrome))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// mediaqueries/negation-002.html
	{
		q: '(not (monochrome) and (color))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	{
		q: '(not (monochrome) or (color))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	{
		q: '((color) and not (monochrome))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	{
		q: '((color) or not (monochrome))',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// mediaqueries/prefers-color-scheme.html
	{
		q: '(prefers-color-scheme), not all and (prefers-color-scheme)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme), not all and (prefers-color-scheme)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'dark', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme: light), not all and (prefers-color-scheme: light)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme: light), not all and (prefers-color-scheme: light)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'dark', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme: dark), not all and (prefers-color-scheme: dark)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme: dark), not all and (prefers-color-scheme: dark)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'dark', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme: 0), not all and (prefers-color-scheme: 0)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: 0)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: none), not all and (prefers-color-scheme: none)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: none)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: 10px), not all and (prefers-color-scheme: 10px)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: 10px)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: dark 0), not all and (prefers-color-scheme: dark 0)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: dark 0)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: dark light), not all and (prefers-color-scheme: dark light)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: dark light)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: light/dark), not all and (prefers-color-scheme: light/dark)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: light/dark)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: no-preference), not all and (prefers-color-scheme: no-preference)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme: no-preference)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-color-scheme)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'light', media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-color-scheme)',
		env: { width: 800, height: 600, dppx: 1, scheme: 'dark', media: 'screen' },
		applies: true,
	},
	// mediaqueries/prefers-reduced-motion.html
	{
		q: '(prefers-reduced-motion), not all and (prefers-reduced-motion)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion), not all and (prefers-reduced-motion)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: true, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: no-preference), not all and (prefers-reduced-motion: no-preference)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: no-preference), not all and (prefers-reduced-motion: no-preference)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: true, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: reduce), not all and (prefers-reduced-motion: reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: reduce), not all and (prefers-reduced-motion: reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: true, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: 0), not all and (prefers-reduced-motion: 0)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: 0)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: none), not all and (prefers-reduced-motion: none)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: none)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: 10px), not all and (prefers-reduced-motion: 10px)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: 10px)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: no-preference reduce), not all and (prefers-reduced-motion: no-preference reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: no-preference reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: reduced), not all and (prefers-reduced-motion: reduced)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: reduced)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: no-preference/reduce), not all and (prefers-reduced-motion: no-preference/reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: no-preference/reduce)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: false,
	},
	{
		q: '(prefers-reduced-motion: no-preference)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: false, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: true, media: 'screen' },
		applies: true,
	},
	{
		q: '(prefers-reduced-motion: no-preference)',
		env: { width: 800, height: 600, dppx: 1, reducedMotion: true, media: 'screen' },
		applies: false,
	},
	// mediaqueries/media-queries-001.xht
	{ q: 'only screen', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	{
		q: 'not only screen',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// mediaqueries/media-queries-002.xht
	{
		q: 'screen and (width)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (min-width: 1em)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	{
		q: 'screen and (max-width: 1000000em)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
	// mediaqueries/min-width-001.xht
	{
		q: '(min-width: 9999999999px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// css-conditional/at-media-001.html
	{ q: 'all', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	{ q: 'not unknown', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: true },
	// css-conditional/at-media-002.html
	{ q: 'not all', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: 'unknown', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{ q: '(unknown)', env: { width: 800, height: 600, dppx: 1, media: 'screen' }, applies: false },
	{
		q: 'not (unknown)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: false,
	},
	// css-conditional/at-media-whitespace-optional-001.html, at-media-whitespace-optional-002.html
	{
		q: '(min-width:0px)',
		env: { width: 800, height: 600, dppx: 1, media: 'screen' },
		applies: true,
	},
];

// An @container prelude (text between `@container` and `{`), whether it parses, and its name (null for none).
// Name omitted where the prelude is a list with differing names. Condition tests in the WPT harness are wrapped as `name <condition>`.
export const containerParse: Array<{ prelude: string; valid: boolean; name?: string | null }> = [
	// container-queries/at-container-parsing.html
	{ prelude: 'name (width)', valid: true, name: 'name' },
	{ prelude: 'name (min-width: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (max-width: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (height)', valid: true, name: 'name' },
	{ prelude: 'name (min-height: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (max-height: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (aspect-ratio)', valid: true, name: 'name' },
	{ prelude: 'name (min-aspect-ratio: 1/2)', valid: true, name: 'name' },
	{ prelude: 'name (max-aspect-ratio: 1/2)', valid: true, name: 'name' },
	{ prelude: 'name (orientation: portrait)', valid: true, name: 'name' },
	{ prelude: 'name (inline-size)', valid: true, name: 'name' },
	{ prelude: 'name (min-inline-size: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (max-inline-size: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (block-size)', valid: true, name: 'name' },
	{ prelude: 'name (min-block-size: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (max-block-size: 0px)', valid: true, name: 'name' },
	{ prelude: 'name (width: 100px)', valid: true, name: 'name' },
	{ prelude: 'name ((width: 100px))', valid: true, name: 'name' },
	{ prelude: 'name (not (width: 100px))', valid: true, name: 'name' },
	{ prelude: 'name ((width: 100px) and (height: 100px))', valid: true, name: 'name' },
	{
		prelude: 'name (((width: 40px) or (width: 50px)) and (height: 100px))',
		valid: true,
		name: 'name',
	},
	{
		prelude: 'name ((width: 100px) and ((height: 40px) or (height: 50px)))',
		valid: true,
		name: 'name',
	},
	{
		prelude: 'name (((width: 40px) and (height: 50px)) or (height: 100px))',
		valid: true,
		name: 'name',
	},
	{
		prelude: 'name ((width: 50px) or ((width: 40px) and (height: 50px)))',
		valid: true,
		name: 'name',
	},
	{ prelude: 'name ((width: 100px) and (not (height: 100px)))', valid: true, name: 'name' },
	{ prelude: 'name (width < 100px)', valid: true, name: 'name' },
	{ prelude: 'name (width <= 100px)', valid: true, name: 'name' },
	{ prelude: 'name (width = 100px)', valid: true, name: 'name' },
	{ prelude: 'name (width > 100px)', valid: true, name: 'name' },
	{ prelude: 'name (width >= 100px)', valid: true, name: 'name' },
	{ prelude: 'name (100px < width)', valid: true, name: 'name' },
	{ prelude: 'name (100px <= width)', valid: true, name: 'name' },
	{ prelude: 'name (100px = width)', valid: true, name: 'name' },
	{ prelude: 'name (100px > width)', valid: true, name: 'name' },
	{ prelude: 'name (100px >= width)', valid: true, name: 'name' },
	{ prelude: 'name (100px < width < 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px < width <= 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px <= width < 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px > width > 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px > width >= 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px >= width > 200px)', valid: true, name: 'name' },
	{ prelude: 'name (width: 100px) and (height: 100px)', valid: true, name: 'name' },
	{ prelude: 'name (width: 100px) or (height: 100px)', valid: true, name: 'name' },
	{ prelude: 'name not (width: 100px)', valid: true, name: 'name' },
	{ prelude: 'name foo(width)', valid: true, name: 'name' },
	{ prelude: 'name size(width)', valid: true, name: 'name' },
	{ prelude: 'name (asdf)', valid: true, name: 'name' },
	{ prelude: 'name (resolution > 100dpi)', valid: true, name: 'name' },
	{ prelude: 'name (resolution: 150dpi)', valid: true, name: 'name' },
	{ prelude: 'name (color)', valid: true, name: 'name' },
	{ prelude: 'name (min-color: 1)', valid: true, name: 'name' },
	{ prelude: 'name (color-index >= 1)', valid: true, name: 'name' },
	{ prelude: 'name size(grid)', valid: true, name: 'name' },
	{ prelude: 'name (grid)', valid: true, name: 'name' },
	{ prelude: 'name (width == 100px)', valid: true, name: 'name' },
	{ prelude: 'name (100px == width)', valid: true, name: 'name' },
	{ prelude: 'name (100px = width = 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px < width > 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px <= width >= 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px <= width > 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px < width >= 200px)', valid: true, name: 'name' },
	{ prelude: 'name (100px : width : 200px)', valid: true, name: 'name' },
	{ prelude: 'name screen', valid: false, name: null },
	{ prelude: 'name print', valid: false, name: null },
	{ prelude: 'name not print', valid: false, name: null },
	{ prelude: 'name only print', valid: false, name: null },
	{ prelude: 'name screen and (width: 100px)', valid: false, name: null },
	{ prelude: 'name screen or (width: 100px)', valid: false, name: null },
	{ prelude: 'name not screen and (width: 100px)', valid: false, name: null },
	{ prelude: 'name not screen or (width: 100px)', valid: false, name: null },
	{ prelude: 'name foo (width: 100px)', valid: false, name: null },
	// container-queries/at-container-parsing.html
	{ prelude: 'name not (width <= 500px)', valid: true, name: 'name' },
	{ prelude: 'not (width <= 500px)', valid: true, name: null },
	{ prelude: '(width: 100px), (height: 100px)', valid: true, name: null },
	{ prelude: '(width),(height)  , (inline-size > 20px)', valid: true, name: null },
	{ prelude: '(width), name (height)', valid: true },
	{ prelude: '--foo', valid: true, name: '--foo' },
	{ prelude: 'container', valid: true, name: 'container' },
	{ prelude: 'container, container2', valid: true },
	{ prelude: '', valid: false, name: null },
	{ prelude: '(width),', valid: false, name: null },
	{ prelude: ',(width)', valid: false, name: null },
	{ prelude: '(width),,(height)', valid: false, name: null },
	// container-queries/at-container-parsing.html
	{ prelude: 'foo not (width)', valid: true, name: 'foo' },
	{ prelude: ' foo not (width)', valid: true, name: 'foo' },
	{ prelude: ' foo  not (width)', valid: true, name: 'foo' },
	{ prelude: 'normal not (width)', valid: true, name: 'normal' },
	{ prelude: 'Normal not (width)', valid: true, name: 'Normal' },
	{ prelude: 'auto not (width)', valid: true, name: 'auto' },
	{ prelude: 'Auto not (width)', valid: true, name: 'Auto' },
	{ prelude: 'foo foo not (width)', valid: false, name: null },
	{ prelude: '1px not (width)', valid: false, name: null },
	{ prelude: '50gil not (width)', valid: false, name: null },
	{ prelude: 'name(foo) not (width)', valid: false, name: null },
	{ prelude: 'type(inline-size) not (width)', valid: false, name: null },
	{ prelude: '"foo" not (width)', valid: false, name: null },
	{ prelude: '"inherit" not (width)', valid: false, name: null },
	{ prelude: 'inherit not (width)', valid: false, name: null },
	{ prelude: 'INITIAL not (width)', valid: false, name: null },
	{ prelude: 'Unset not (width)', valid: false, name: null },
	{ prelude: 'deFAULT not (width)', valid: false, name: null },
	{ prelude: 'none not (width)', valid: false, name: null },
	{ prelude: 'None not (width)', valid: false, name: null },
	{ prelude: 'and not (width)', valid: false, name: null },
	{ prelude: 'or not (width)', valid: false, name: null },
	{ prelude: 'not not (width)', valid: false, name: null },
	{ prelude: 'And not (width)', valid: false, name: null },
	{ prelude: 'oR not (width)', valid: false, name: null },
	{ prelude: 'nOt not (width)', valid: false, name: null },
	// css-conditional/container-rule-malformed-prelude.html
	{ prelude: ')', valid: false, name: null },
	// container-queries/container-selection-unknown-features.html
	{ prelude: '(width > 0px)', valid: true, name: null },
	{ prelude: '(width > 0px) or (foo: bar)', valid: true, name: null },
	{ prelude: '(width > 0px) or foo(bar)', valid: true, name: null },
];

// An @container prelude evaluated against a container of width w and height h (px); true/false, or 'unknown'
// when the test shows neither the query nor its negation matching. Plain `false` on queries that contain an unknown
// feature means only that the test observed no match (see notes at the bottom).
export const containerEval: Array<{
	prelude: string;
	w: number;
	h: number;
	result: boolean | 'unknown';
}> = [
	// container-queries/at-container-parsing.html (container: width 100px, height 100px, name "name"; "unknown" = neither the query nor its negation matches)
	{ prelude: 'name foo(width)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name size(width)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (asdf)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (resolution > 100dpi)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (resolution: 150dpi)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (color)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (min-color: 1)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (color-index >= 1)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name size(grid)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (grid)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (width == 100px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px == width)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px = width = 200px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px < width > 200px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px <= width >= 200px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px <= width > 200px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px < width >= 200px)', w: 100, h: 100, result: 'unknown' },
	{ prelude: 'name (100px : width : 200px)', w: 100, h: 100, result: 'unknown' },
	// container-queries/size-feature-evaluation.html (.horizontal: width 100px, height 200px, container-type size)
	{ prelude: '(width < 100px)', w: 100, h: 200, result: false },
	{ prelude: '(width >= 100px)', w: 100, h: 200, result: true },
	{ prelude: '(min-width: 100px)', w: 100, h: 200, result: true },
	{ prelude: '(min-width: 101px)', w: 100, h: 200, result: false },
	{ prelude: '(max-width: 100px)', w: 100, h: 200, result: true },
	{ prelude: '(max-width: 99px)', w: 100, h: 200, result: false },
	{ prelude: '(height < 200px)', w: 100, h: 200, result: false },
	{ prelude: '(height >= 200px)', w: 100, h: 200, result: true },
	{ prelude: '(min-height: 200px)', w: 100, h: 200, result: true },
	{ prelude: '(min-height: 201px)', w: 100, h: 200, result: false },
	{ prelude: '(max-height: 200px)', w: 100, h: 200, result: true },
	{ prelude: '(max-height: 199px)', w: 100, h: 200, result: false },
	{ prelude: '(inline-size < 100px)', w: 100, h: 200, result: false },
	{ prelude: '(inline-size >= 100px)', w: 100, h: 200, result: true },
	{ prelude: '(min-inline-size: 100px)', w: 100, h: 200, result: true },
	{ prelude: '(min-inline-size: 101px)', w: 100, h: 200, result: false },
	{ prelude: '(max-inline-size: 100px)', w: 100, h: 200, result: true },
	{ prelude: '(max-inline-size: 99px)', w: 100, h: 200, result: false },
	{ prelude: '(block-size < 200px)', w: 100, h: 200, result: false },
	{ prelude: '(block-size >= 200px)', w: 100, h: 200, result: true },
	{ prelude: '(min-block-size: 200px)', w: 100, h: 200, result: true },
	{ prelude: '(min-block-size: 201px)', w: 100, h: 200, result: false },
	{ prelude: '(max-block-size: 200px)', w: 100, h: 200, result: true },
	{ prelude: '(max-block-size: 199px)', w: 100, h: 200, result: false },
	{ prelude: '(orientation: landscape)', w: 100, h: 200, result: false },
	{ prelude: '(orientation: portrait)', w: 100, h: 200, result: true },
	{ prelude: '(aspect-ratio: 1/2)', w: 100, h: 200, result: true },
	{ prelude: '(aspect-ratio: 2/1)', w: 100, h: 200, result: false },
	// container-queries/aspect-ratio-feature-evaluation.html (#size container: 100x100, then 200x100)
	{ prelude: '(min-aspect-ratio: 1 / 1000)', w: 100, h: 100, result: true },
	{ prelude: '(min-aspect-ratio: 2 / 1)', w: 100, h: 100, result: false },
	{ prelude: '(min-aspect-ratio: 2 / 1)', w: 200, h: 100, result: true },
	// container-queries/query-evaluation.html (container: width 1px, height 0px; (width)=true, (height)=false)
	{ prelude: '(width)', w: 1, h: 0, result: true },
	{ prelude: '(height)', w: 1, h: 0, result: false },
	{ prelude: '(unknown)', w: 1, h: 0, result: 'unknown' },
	{ prelude: 'unknown(width)', w: 1, h: 0, result: 'unknown' },
	{ prelude: '((width))', w: 1, h: 0, result: true },
	{ prelude: '((height))', w: 1, h: 0, result: false },
	{ prelude: '((unknown))', w: 1, h: 0, result: false },
	{ prelude: '((((width))))', w: 1, h: 0, result: true },
	{ prelude: '((((height))))', w: 1, h: 0, result: false },
	{ prelude: '((((unknown))))', w: 1, h: 0, result: false },
	{ prelude: '(not (width))', w: 1, h: 0, result: false },
	{ prelude: '(not (height))', w: 1, h: 0, result: true },
	{ prelude: '(not (unknown))', w: 1, h: 0, result: false },
	{ prelude: '(not unknown(width))', w: 1, h: 0, result: false },
	{ prelude: '((width) and (width))', w: 1, h: 0, result: true },
	{ prelude: '((width) and (width) and (width))', w: 1, h: 0, result: true },
	{ prelude: '((height) and (height))', w: 1, h: 0, result: false },
	{ prelude: '((height) and (width) and (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) and (height) and (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) and (width) and (height))', w: 1, h: 0, result: false },
	{ prelude: '((unknown) and (width) and (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) and (unknown) and (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) and (width) and (unknown))', w: 1, h: 0, result: false },
	{ prelude: '((width) or (width))', w: 1, h: 0, result: true },
	{ prelude: '((width) or (width) or (width))', w: 1, h: 0, result: true },
	{ prelude: '((height) or (height))', w: 1, h: 0, result: false },
	{ prelude: '((height) or (width) or (width))', w: 1, h: 0, result: true },
	{ prelude: '((width) or (height) or (width))', w: 1, h: 0, result: true },
	{ prelude: '((width) or (width) or (height))', w: 1, h: 0, result: true },
	{ prelude: '((unknown) or (width) or (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) or (unknown) or (width))', w: 1, h: 0, result: false },
	{ prelude: '((width) or (width) or (unknown))', w: 1, h: 0, result: false },
	{ prelude: '((unknown) or (height) or (width))', w: 1, h: 0, result: false },
	{ prelude: '(not ((width) and (width)))', w: 1, h: 0, result: false },
	{ prelude: '(not ((width) and (height)))', w: 1, h: 0, result: true },
	{ prelude: '((width) and (not ((height) or (width))))', w: 1, h: 0, result: false },
	{ prelude: '((height) or (not ((height) and (width))))', w: 1, h: 0, result: true },
	{ prelude: '((height) or ((height) and (width)))', w: 1, h: 0, result: false },
	// container-queries/container-selection-unknown-features.html (#container: width 200px, size container, height unspecified so 0)
	{ prelude: '(width > 0px)', w: 200, h: 0, result: true },
	{ prelude: '(width > 0px) or (foo: bar)', w: 200, h: 0, result: false },
	{ prelude: '(width > 0px) or foo(bar)', w: 200, h: 0, result: false },
];

// An @supports condition (or CSS.supports's single argument).
export const supportsCases: Array<{
	cond: string;
	valid: boolean;
	browser: boolean;
	uses: Array<'decl' | 'selector' | 'font' | 'at-rule' | 'enclosed'>;
}> = [
	// css-conditional/at-supports-001..005.html
	{ cond: '(margin: 0)', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-006.html
	{ cond: '((margin: 0))', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-007.html
	{
		cond: '((margin: 0) and (display:inline-block !important))',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	// css-conditional/at-supports-008.html
	{ cond: '((margin: 0) or (foo: 15em))', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-009.html
	{ cond: '(not (yadayada: x, calc( 2/3 )))', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-010.html
	{
		cond: '((yada: 2kg !trivial) or ((not (foo:bar)) and (((visibility:hidden)))))',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	// css-conditional/at-supports-011.html
	{ cond: 'margin: 0', valid: false, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-012.html
	{
		cond: '((margin: 0) and (background: blue) and (padding:inherit))',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	// css-conditional/at-supports-013.html
	{
		cond: '((yoyo: yaya) or (margin: 0) or (answer: 42))',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	// css-conditional/at-supports-014.html
	{ cond: 'not(foo: baz)', valid: true, browser: false, uses: ['enclosed'] },
	// css-conditional/at-supports-015.html
	{ cond: '(not (foo: baz !unrelated $ ,/[&]))', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-016.html
	{
		cond: '((margin: 0) and (display: inline) or (width:1em))',
		valid: true,
		browser: false,
		uses: ['decl'],
	},
	// css-conditional/at-supports-017.html
	{
		cond: '(background: url("http://www.example.com/foo.jpg"))',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	// css-conditional/at-supports-018.html
	{ cond: '(not (width:compute( 2px + 2px )))', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-019.html
	{ cond: '(margin: )', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-020.html
	{ cond: '(margin: 2px) )', valid: false, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-022.html
	{ cond: '[margin: 0]', valid: false, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-025.html
	{ cond: '((margin:0) and [padding:0])', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-034/035.html
	{ cond: '(margin: 0 or padding: 0)', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-036/037.html
	{ cond: '(margin: 0 and padding: 0)', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-038/039.html
	{ cond: '(margin: 0;)', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-043.html
	{
		cond: '( ( background-color: red ) or( background-color: green ) )',
		valid: true,
		browser: false,
		uses: ['enclosed'],
	},
	// css-conditional/at-supports-044.html
	{ cond: '(--foo: whatever)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(--foo: whatever !important)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(--foo: whatever !bogus)', valid: true, browser: false, uses: ['decl'] },
	{ cond: '(color: var(--anything) invalid-value)', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-046.html
	{ cond: 'not unknown()', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '(not (unknown()))', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: 'not unknown(with stuff)', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '(not (unknown(with stuff)))', valid: true, browser: true, uses: ['enclosed'] },
	{
		cond: 'not unknown(!@#% { ... } more() @stuff [ ])',
		valid: true,
		browser: true,
		uses: ['enclosed'],
	},
	{
		cond: '(not (unknown(!@#% { ... } more() @stuff [ ])))',
		valid: true,
		browser: true,
		uses: ['enclosed'],
	},
	{ cond: 'unknown()', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(unknown())', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: 'unknown(with stuff)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(unknown(with stuff))', valid: true, browser: false, uses: ['enclosed'] },
	// css-conditional/at-supports-048.html
	{ cond: '(background-color: red)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(invalid-declaration: foobar)', valid: true, browser: false, uses: ['decl'] },
	{ cond: '(color: red)', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/at-supports-at-rule-001..006.html
	{ cond: 'at-rule(@supports)', valid: true, browser: true, uses: ['at-rule'] },
	{
		cond: 'at-rule(@supports) and at-rule( @media )',
		valid: true,
		browser: true,
		uses: ['at-rule'],
	},
	{
		cond: 'at-rule(@supports) and (background: green)',
		valid: true,
		browser: true,
		uses: ['at-rule', 'decl'],
	},
	{ cond: 'at-rule(@doesnotexist)', valid: true, browser: false, uses: ['at-rule'] },
	{ cond: 'not at-rule(@doesnotexist)', valid: true, browser: true, uses: ['at-rule'] },
	{ cond: 'at-rule(@support\\73)', valid: true, browser: true, uses: ['at-rule'] },
	// css-conditional/at-supports-content-001..003.html
	{ cond: '(background: blue)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: blue)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (color: blue)', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-font-format-001.html
	{ cond: 'font-format(opentype)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'font-format(TrueType)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'font-format(Woff)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format()', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format(xyzzy)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format("opentype")', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format("truetype")', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format("woff")', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format(truetype opentype)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-format(truetype, opentype)', valid: true, browser: true, uses: ['font'] },
	// css-conditional/at-supports-font-tech-001.html
	{ cond: 'font-tech(features-opentype)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'font-tech(color-COLRv0)', valid: true, browser: true, uses: ['font'] },
	{
		cond: 'not font-tech(features-opentype color-COLRv1)',
		valid: true,
		browser: true,
		uses: ['font'],
	},
	{
		cond: 'not font-tech(features-opentype, color-COLRv0)',
		valid: true,
		browser: true,
		uses: ['font'],
	},
	{
		cond: 'not font-tech(features-opentype, features-opentype)',
		valid: true,
		browser: true,
		uses: ['font'],
	},
	{ cond: 'not font-tech()', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-tech(xyzzy)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-tech("features-opentype")', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-tech(feature-opentype)', valid: true, browser: true, uses: ['font'] },
	{ cond: 'not font-tech(colors-COLRv0)', valid: true, browser: true, uses: ['font'] },
	// css-conditional/at-supports-matches.html
	{ cond: '(color: green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(invalid: value)', valid: true, browser: false, uses: ['decl'] },
	// css-conditional/at-supports-named-feature-001.html
	{
		cond: 'named-feature(  foo   anchor-position-follows-transforms  )',
		valid: true,
		browser: false,
		uses: ['enclosed'],
	},
	{
		cond: 'named-feature(  anchor-position-follows-transforms  bar)',
		valid: true,
		browser: false,
		uses: ['enclosed'],
	},
	{
		cond: 'named-feature(anchor-position-follows-transforms single-axis-scroll-container)',
		valid: true,
		browser: false,
		uses: ['enclosed'],
	},
	{ cond: 'named-feature(unknown-feature)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: 'named-feature(named-feature)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: 'named-feature(color)', valid: true, browser: false, uses: ['enclosed'] },
	// css-conditional/at-supports-whitespace.html
	{ cond: '((a))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '((a) )', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a) )', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(not (a))', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '(not (a) )', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '( not (a))', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '( not (a) )', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '((a) and (b))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '((a) and (b) )', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a) and (b))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a) and (b) )', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '((a) or (b))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '((a) or (b) )', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a) or (b))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '( (a) or (b) )', valid: true, browser: false, uses: ['enclosed'] },
	// css-conditional/at-supports-selector-001..004.html, at-supports-selector-*.html
	{ cond: 'selector(a:link.class#ident)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(::before)', valid: true, browser: true, uses: ['selector'] },
	{
		cond: 'not selector(::-webkit-unknown-pseudo)',
		valid: true,
		browser: true,
		uses: ['selector'],
	},
	{ cond: 'selector(div, div)', valid: true, browser: false, uses: ['selector'] },
	{
		cond: 'selector(input::details-content::before)',
		valid: true,
		browser: true,
		uses: ['selector'],
	},
	{ cond: 'selector(input::details-content)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(:is(.a))', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(:where(.a))', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(:has(.a))', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(:not(.a))', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(:is(:foo, .a))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:where(:foo, .a))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:has(:foo, .a))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:not(:foo, .a))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(input::file-selector-button)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(select::picker-icon)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(select::picker(select))', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(input::placeholder)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(input::-webkit-asdf)', valid: true, browser: false, uses: ['selector'] },
	// css-conditional/css-supports-001..046.xht
	{ cond: 'color: green', valid: false, browser: false, uses: ['decl'] },
	{ cond: '((color: green))', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: green !important)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: rainbow)', valid: true, browser: false, uses: ['decl'] },
	{ cond: '(color: rainbow) or (color: green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: green) or (color: rainbow)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: green) and (color: blue)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(color: rainbow) and (color: blue)', valid: true, browser: false, uses: ['decl'] },
	{ cond: '(color: blue) and (color: rainbow)', valid: true, browser: false, uses: ['decl'] },
	{
		cond: '(color: rainbow) or (color: iridescent) or (color: green)',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	{
		cond: '(color: red) and (color: green) and (color: blue)',
		valid: true,
		browser: true,
		uses: ['decl'],
	},
	{
		cond: '(color: green) and (color: green) or (color: green)',
		valid: false,
		browser: false,
		uses: ['decl'],
	},
	{
		cond: '(color: green) or (color: green) and (color: green)',
		valid: false,
		browser: false,
		uses: ['decl'],
	},
	{ cond: '(color:green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (color: rainbow)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not not (color: green)', valid: false, browser: false, uses: ['decl'] },
	{ cond: 'not (not (color: green))', valid: true, browser: true, uses: ['decl'] },
	{
		cond: 'not (color: rainbow) and not (color: iridescent)',
		valid: false,
		browser: false,
		uses: ['decl'],
	},
	{ cond: '(unknown: green)', valid: true, browser: false, uses: ['decl'] },
	{ cond: '(unknown: green) or (color: green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(unknown:) or (color: green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: '(unknown) or (color: green)', valid: true, browser: true, uses: ['decl', 'enclosed'] },
	{ cond: '(font: 16px serif)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (color: rainbow) or (color: green)', valid: false, browser: false, uses: ['decl'] },
	{
		cond: '(not (color: rainbow) or (color: green))',
		valid: true,
		browser: false,
		uses: ['enclosed'],
	},
	{ cond: '(color:) or (color: green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (@page)', valid: true, browser: true, uses: ['enclosed'] },
	{
		cond: 'not ({ something @with [ balanced ] parens })',
		valid: true,
		browser: true,
		uses: ['enclosed'],
	},
	{
		cond: 'not ({ something @with (unbalanced parens })',
		valid: false,
		browser: false,
		uses: ['enclosed'],
	},
	{
		cond: 'an-extension(of some kind) or (color: green)',
		valid: true,
		browser: true,
		uses: ['enclosed', 'decl'],
	},
	{
		cond: '(color: green) or an-extension(that is [unbalanced)',
		valid: false,
		browser: false,
		uses: ['enclosed', 'decl'],
	},
	{ cond: 'not(unknown: unknown)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(color: green) or(color: blue)', valid: false, browser: false, uses: ['decl'] },
	{ cond: 'not ()', valid: true, browser: true, uses: ['enclosed'] },
	{ cond: '() or (color: green)', valid: true, browser: true, uses: ['enclosed', 'decl'] },
	{
		cond: '((color: green) bad) or (color: green)',
		valid: true,
		browser: true,
		uses: ['enclosed', 'decl'],
	},
	{ cond: 'not (color: green !bogus)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (color: green !important green)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (color: green !important !important)', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/supports-basic.html
	{ cond: '(text-decoration-style: solid)', valid: true, browser: true, uses: ['decl'] },
	// css-conditional/js/CSS-supports-L3.html (CSS.supports; two-argument forms written as "(property: value)")
	{ cond: '(color: red) and (color: blue)', valid: true, browser: true, uses: ['decl'] },
	{ cond: 'not (foobar)', valid: true, browser: true, uses: ['enclosed'] },
	// css-conditional/js/CSS-supports-L4.html (CSS.supports)
	{ cond: 'selector(div)', valid: true, browser: true, uses: ['selector'] },
	{
		cond: 'selector(::-webkit-unknown-pseudo-element)',
		valid: true,
		browser: false,
		uses: ['selector'],
	},
	{ cond: 'selector(div + .c)', valid: true, browser: true, uses: ['selector'] },
	{ cond: 'selector(div | .c)', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:is(:foo))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:is(:foo, div))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:where(:foo))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:where(:foo, div))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:has(:foo))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:has(:foo, div))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:nth-child(2n + 3 of :foo))', valid: true, browser: false, uses: ['selector'] },
	{
		cond: 'selector(:nth-last-child(2n + 3 of :foo))',
		valid: true,
		browser: false,
		uses: ['selector'],
	},
	{
		cond: 'selector(:nth-child(2n + 3 of :foo, div))',
		valid: true,
		browser: false,
		uses: ['selector'],
	},
	{
		cond: 'selector(:nth-last-child(2n + 3 of :foo, div))',
		valid: true,
		browser: false,
		uses: ['selector'],
	},
	{ cond: 'selector(:nth-child(2n 4))', valid: true, browser: false, uses: ['selector'] },
	{ cond: 'selector(:nth-last-child(2n 4))', valid: true, browser: false, uses: ['selector'] },
	// css-conditional/js/CSS-supports-L5.html (CSS.supports)
	{ cond: 'font-format(xyzzy)', valid: true, browser: false, uses: ['font'] },
	{ cond: 'font-format(opentype, truetype)', valid: true, browser: false, uses: ['font'] },
	{ cond: "font-format('opentype')", valid: true, browser: false, uses: ['font'] },
	{ cond: 'font-tech(feature-opentype)', valid: true, browser: false, uses: ['font'] },
	{ cond: 'font-tech(foobar)', valid: true, browser: false, uses: ['font'] },
	{
		cond: 'font-tech(features-opentype, color-COLRv0)',
		valid: true,
		browser: false,
		uses: ['font'],
	},
	{ cond: "font-tech('features-opentype')", valid: true, browser: false, uses: ['font'] },
	// css-conditional/js/supports-conditionText.html
	{ cond: '(color : red) or ( color:blue )', valid: true, browser: true, uses: ['decl'] },
	{ cond: '()', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: 'func()', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '([])', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '({})', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(())', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(func())', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(x)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: 'func(x)', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '([x])', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '({x})', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '((x))', valid: true, browser: false, uses: ['enclosed'] },
	{ cond: '(func(x))', valid: true, browser: false, uses: ['enclosed'] },
];

// UNSURE: (left out because the test does not pin the expectation)
// - mediaqueries/match-media-parsing.html: "" and " " (empty list): no per-query parse result defined.
// - mediaqueries/mq-case-insensitive-001.html: `all and (Height) and (mIN-Width:0cM)... (Orientation:porTrait)` only asserts green wins in an 800x600 run, where the portrait variant is not individually pinned.
// - mediaqueries/mq-invalid-media-type-006.html: `screen and (min-width: 480px) and (device-width: 768px)` must not apply, but that follows from device-width (skipped), not from syntax.
// - css-conditional/at-supports-021, 023, 024, 028..033: bad @supports statements with no block or empty block; the tests only check recovery of the following rule, not the prelude.
// - css-conditional/at-supports-026.html: `(margin: 0])` is not applied, but whether it is "valid" (decl with bad value vs invalid) is not distinguishable.
// - css-conditional/at-supports-044.html: `not (--goodcolor: green)` (test5) is ambiguous because later rule also yields green.
// - css-conditional/at-supports-045.html, at-supports-namespace-001/002.html: depend on stylesheet ordering/@namespace context (selector(x|y) true, selector(y|x) false; attr(x|href) skipped for attr()).
// - css-conditional/at-supports-named-feature-001.html: `named-feature(anchor-position-follows-transforms)` depends on browser support.
// - css-conditional/at-supports-selector-webkit-slider-thumb.tentative.html: `selector(input::-webkit-slider-thumb)` is browser-dependent/tentative.
// - container-selection-unknown-features.html: `style(--foo: bar) or (foo: bar)` (style() evaluation skipped).
// - container-queries/aspect-ratio-feature-evaluation.html: inline-size container case (aspect-ratio never matches there) not representable with w/h only.
// - container-queries/at-container-parsing.html: known-feature conditions are only asserted "known" (not true/false), so no containerEval rows; calc()/max() cases skipped.
