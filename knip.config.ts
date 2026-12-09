export default {
	// test/wpt-run/config.ts is loaded by @bomb.sh/web-platform-tests, which run.ts starts.
	entry: [
		'scripts/**/*.{ts,mjs}',
		'test/**/*.test.ts',
		'test/wpt-run/run.ts',
		'test/wpt-run/config.ts',
	],
	// scripts/build.sh runs binaryen's wasm-opt and wasm-dis.
	ignoreDependencies: ['binaryen'],
};
