// The public API over build/full.wasm: the shipped ABI with the features scripts/cuts.mjs removes from what ships.
import { rmSync } from 'node:fs';
import { engineAt } from '../scripts/engine-at.ts';
import type * as engine from '../src/engine.ts';
import type * as index from '../src/index.ts';

const src = engineAt({ wasm: 'build/full.wasm' });
export const full = (await import(`${src}/index.ts`)) as typeof index;
export const { instantiate } = (await import(`${src}/engine.ts`)) as typeof engine;
rmSync(new URL('../', `file://${src}/`), { recursive: true });
