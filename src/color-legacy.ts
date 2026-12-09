// hsl() and hwb() to sRGB, CSS Color 4's sample code (§7.1, §8.1), for serializing their legacy forms as rgb().

/** hsl() (hue in degrees, saturation and lightness 0 to 100) or hwb() channels as sRGB, 0 to 1. */
export function legacySrgb(
	space: string,
	[h, a, b]: readonly [number, number, number],
): [number, number, number] {
	if (space === 'hwb') {
		const w = a / 100;
		const k = b / 100;
		if (w + k >= 1) {
			const g = w / (w + k);
			return [g, g, g];
		}
		const [r, g, bl] = legacySrgb('hsl', [h, 100, 50]);
		return [r * (1 - w - k) + w, g * (1 - w - k) + w, bl * (1 - w - k) + w];
	}
	if (space !== 'hsl') return [h, a, b];
	const s = a / 100;
	const l = b / 100;
	const hue = (((h % 360) + 360) % 360) / 30;
	const f = (n: number) => {
		const k = (n + hue) % 12;
		return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return [f(0), f(8), f(4)];
}
