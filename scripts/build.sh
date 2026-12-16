#!/bin/sh
set -e
cd "$(dirname "$0")/.."
ZENA=${ZENA:-$(command -v zena || true)}
if [ ! -x "$ZENA" ]; then
  echo "build: no Zena compiler. Put zena on PATH or set ZENA; scripts/zena.sh downloads the pinned release." >&2
  exit 1
fi
BIN=./node_modules/.bin
# The features @bomb.sh/html's engine uses, so wasm-opt cannot introduce features engines don't ship and the two
# engines keep the same runtime floor.
FEATURES="--enable-exception-handling --enable-simd --enable-tail-call --enable-gc --enable-reference-types --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int"
# The engine exports only i32 functions and memory, so --closed-world is exact and unlocks --gufa-optimizing.
# --low-memory-unused folds `p + C` into load offsets; engine/main.zena keeps every address above 1 KiB.
CLOSED="--low-memory-unused --closed-world --gufa-optimizing --one-caller-inline-max-function-size=600"
G=""
OUT=build
if [ -n "$NAMES" ]; then
  G="-g"
  OUT=build/named
fi
mkdir -p "$OUT"

# --target core keeps strings in GC arrays, so the engine has no imports; the string helpers and the exception tag it
# exports are removed before optimizing.
# engine <name> <zena entry>
engine() {
  name=$1
  entry=$2
  "$ZENA" $G -O s build "$entry" -o "$OUT/$name.zena.wasm" --target core
  "$BIN/wasm-opt" $G "$OUT/$name.zena.wasm" $FEATURES --remove-exports "--pass-arg=remove-exports@\$string*,__zena_exception" -o "$OUT/$name.exports.wasm"
  "$BIN/wasm-opt" $G "$OUT/$name.exports.wasm" $FEATURES $CLOSED --skip-pass=memory-packing --always-inline-max-function-size=5 -Oz --converge --precompute-propagate --simplify-locals-nostructure -Oz --converge -o "$OUT/$name.wasm"
  imports=$("$BIN/wasm-dis" "$OUT/$name.wasm" | grep -c '(import ' || true)
  if [ "$imports" != 0 ]; then
    echo "build: $OUT/$name.wasm has $imports imports" >&2
    exit 1
  fi
  printf "%s.wasm %s bytes, gzip -9 %s, brotli -11 %s\n" "$name" "$(wc -c < "$OUT/$name.wasm" | tr -d ' ')" \
    "$(gzip -9c "$OUT/$name.wasm" | wc -c | tr -d ' ')" \
    "$(node -e 'const z=require("zlib");process.stdout.write(String(z.brotliCompressSync(require("fs").readFileSync(process.argv[1]),{params:{[z.constants.BROTLI_PARAM_QUALITY]:11}}).length))' "$OUT/$name.wasm")"
}

# The shipped engine leaves out the features scripts/cuts.mjs lists.
node scripts/trim.mjs
engine css build/trimmed/main.zena
# The shipped ABI with every feature: what the shipped engine is tested against. Never bundled.
engine full engine/main.zena
# The test engine: every feature, and the shipping ABI plus every slice's entry points (engine/probe.zena). Never
# bundled.
engine probe engine/probe.zena
[ -n "$NAMES" ] || node scripts/bundle.mjs
