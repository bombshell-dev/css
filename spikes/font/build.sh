#!/bin/sh
# Builds font.wasm with the same compiler and flags as ../../scripts/build.sh, minus the ones that only suit an engine
# its size. Run `pnpm install` at the repo root first, for wasm-opt.
set -e
cd "$(dirname "$0")"
ZENA=${ZENA:-$(command -v zena || ../../scripts/zena.sh)}
BIN=../../node_modules/.bin
FEATURES="--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int"
OUT=../../build/font
mkdir -p "$OUT"
"$ZENA" -O s build engine/main.zena -o "$OUT/font.zena.wasm" --target core
"$BIN/wasm-opt" "$OUT/font.zena.wasm" $FEATURES --remove-exports "--pass-arg=remove-exports@\$string*,__zena_exception" -o "$OUT/font.exports.wasm"
"$BIN/wasm-opt" "$OUT/font.exports.wasm" $FEATURES --low-memory-unused --closed-world --gufa-optimizing -Oz --converge --generate-global-effects -Oz --converge -o font.wasm
if "$BIN/wasm-dis" font.wasm | grep -q '(import '; then
  echo "build: font.wasm has imports" >&2
  exit 1
fi
node -e '
const z = require("node:zlib"), b = require("node:fs").readFileSync("font.wasm");
console.log(`font.wasm ${b.length} bytes, gzip -9 ${z.gzipSync(b, { level: 9 }).length}, brotli -11 ${z.brotliCompressSync(b).length}`);'
