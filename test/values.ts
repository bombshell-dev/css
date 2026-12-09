// Slice D's test helpers: the value probes and a decoder from R_VAL records to plain objects.
import { input, probe } from './probe.ts';
import type { Probe } from './probe.ts';

export interface ValueProbe extends Probe {
	probeNumber(len: number): number;
}

export function valueProbe(): ValueProbe {
	return probe() as ValueProbe;
}

/** Converts text as CSS number text with the engine's parseNumber. */
export function parseNumber(x: ValueProbe, text: string): number {
	return x.probeNumber(input(x, text));
}
