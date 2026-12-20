import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['test/**/*.test.ts'],
		experimental: { viteModuleRunner: false },
		maxWorkers: 1,
		isolate: false,
		// The differential fuzzes run thousands of cases each and pass 5 s on a loaded machine.
		testTimeout: 30_000,
	},
});
