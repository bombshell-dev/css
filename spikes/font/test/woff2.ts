/** Where the glyf entry and the Brotli stream are in a WOFF2 file. */
export function directory(font: Uint8Array): { glyf: number; stream: number } {
	let at = 48;
	let glyf = 0;
	const base128 = () => {
		while (font[at++]! & 128);
	};
	for (let i = new DataView(font.buffer, font.byteOffset).getUint16(12); i > 0; i--) {
		const flags = font[at]!;
		const tag = flags & 63;
		if (tag === 10) glyf = at;
		at += tag === 63 ? 5 : 1;
		base128();
		if (tag === 10 || tag === 11 ? flags >> 6 === 0 : flags >> 6 !== 0) base128();
	}
	return { glyf, stream: at };
}

export function streamOf(font: Uint8Array): Uint8Array {
	const { stream } = directory(font);
	return font.subarray(stream, stream + new DataView(font.buffer, font.byteOffset).getUint32(20));
}
