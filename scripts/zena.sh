#!/bin/sh
# Downloads the pinned Zena compiler release and verifies its checksum, so CI and contributors build the engine
# with the same compiler without a Rust toolchain. Prints the binary's path, for ZENA. A different Zena version may
# produce a different engine.
#
#   ZENA=$(./scripts/zena.sh [dir])
set -e
TAG=v0.0.2-preview.2
DIR=${1:-${TMPDIR:-/tmp}/zena-$TAG}

if [ -x "$DIR/zena" ]; then
  echo "$DIR/zena"
  exit 0
fi

UNAME_S=$(uname -s)
UNAME_M=$(uname -m)
case "$UNAME_S-$UNAME_M" in
  Linux-x86_64)
    TARGET=x86_64-unknown-linux-gnu
    SHA256=8fea63f4cad62c9adccd9eed6fd0cc16c722f7cb3ca9c3ed46a59e7e7530872e
    ;;
  Linux-aarch64)
    TARGET=aarch64-unknown-linux-gnu
    SHA256=0a7bba0cb3983b659ee0dbae7df243fbfc07abe1082fd7e172f1e740b3971337
    ;;
  Darwin-arm64)
    TARGET=aarch64-apple-darwin
    SHA256=0c8f1a04aebca108cd8f8120da2ba7f6d87d12f9396f5f9c1b4f40acf52e7c56
    ;;
  *)
    echo "No Zena release for $UNAME_S $UNAME_M. Install from https://zena-lang.dev/install.sh instead." >&2
    exit 1
    ;;
esac

mkdir -p "$DIR"
ARCHIVE="$DIR/zena-$TAG-$TARGET.tar.gz"
URL="https://github.com/elematic/zena/releases/download/$TAG/zena-$TAG-$TARGET.tar.gz"
echo "Downloading $URL" >&2
curl -fsSL -o "$ARCHIVE" "$URL"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL=$(sha256sum "$ARCHIVE" | awk '{print $1}')
else
  ACTUAL=$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')
fi
if [ "$ACTUAL" != "$SHA256" ]; then
  echo "Checksum mismatch for $ARCHIVE: expected $SHA256, got $ACTUAL" >&2
  rm -f "$ARCHIVE"
  exit 1
fi

tar -xzf "$ARCHIVE" -C "$DIR"
echo "$DIR/zena"
