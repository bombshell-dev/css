#!/bin/sh
# Prints the path of the pinned Zena compiler, for scripts/build.sh: the zena on PATH when it is that version, else
# the release, downloaded once and verified against its checksum. A different Zena version may produce a different
# engine.
#
#   scripts/zena.sh [dir]
set -e
TAG=v0.0.2-preview.2
DIR=${1:-${TMPDIR:-/tmp}/zena-$TAG}

INSTALLED=$(command -v zena || true)
if [ -n "$INSTALLED" ]; then
  case "$("$INSTALLED" --version 2>/dev/null)" in
    "zena ${TAG#v} "*)
      echo "$INSTALLED"
      exit 0
      ;;
  esac
fi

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
    echo "No Zena release for $UNAME_S $UNAME_M. Put a zena ${TAG#v} on PATH to build the engine." >&2
    exit 1
    ;;
esac

# Builds in several clones share DIR, so the binary only appears there once it is complete.
mkdir -p "$DIR"
TMP=$(mktemp -d "$DIR/download.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
ARCHIVE="$TMP/zena.tar.gz"
URL="https://github.com/elematic/zena/releases/download/$TAG/zena-$TAG-$TARGET.tar.gz"
echo "Downloading $URL" >&2
curl -fsSL --retry 3 -o "$ARCHIVE" "$URL"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL=$(sha256sum "$ARCHIVE" | awk '{print $1}')
else
  ACTUAL=$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')
fi
if [ "$ACTUAL" != "$SHA256" ]; then
  echo "Checksum mismatch for $URL: expected $SHA256, got $ACTUAL" >&2
  exit 1
fi

tar -xzf "$ARCHIVE" -C "$TMP"
mv "$TMP/zena" "$DIR/zena"
echo "$DIR/zena"
