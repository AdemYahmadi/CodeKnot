#!/bin/sh
# Puts a Python that runs on any computer of this kind, with the libraries of
# CodeKnot, into the folder "python". It becomes part of the packaged app.
set -eu
cd "$(dirname "$0")"

RELEASE=20261215
VERSION=3.14.11
case "$(uname -sm)" in
  "Darwin arm64")
    PLATFORM=aarch64-apple-darwin
    CHECKSUM=31560ea435133f1f81691492e56a84471e618ce242a835eb87e24c79c57c993c ;;
  "Darwin x86_64")
    PLATFORM=x86_64-apple-darwin
    CHECKSUM=9e108fdb39f20ebcd1e618c3ece8d34e9b98731429e5f81729c867e94604b191 ;;
  "Linux aarch64")
    PLATFORM=aarch64-unknown-linux-gnu
    CHECKSUM=0d5e1d3b73331d78d11d2d8653f20fb6efb1ac2fac62845cd7fdd87dc2da2758 ;;
  "Linux x86_64")
    PLATFORM=x86_64-unknown-linux-gnu
    CHECKSUM=af8720bd1e0d71d84f3da6cbf0d8ac93fc1bc381e868f173c880a3f134bd0b19 ;;
  *)
    echo "There is no Python for $(uname -sm)." >&2
    exit 1 ;;
esac

ARCHIVE=$(mktemp)
trap 'rm -f "$ARCHIVE"' EXIT
curl -fsSL -o "$ARCHIVE" "https://github.com/astral-sh/python-build-standalone/releases/download/$RELEASE/cpython-$VERSION%2B$RELEASE-$PLATFORM-install_only_stripped.tar.gz"
echo "$CHECKSUM  $ARCHIVE" | shasum -a 256 -c - > /dev/null

rm -rf python
tar -xzf "$ARCHIVE"
grep -v '^pytest' ../requirements.txt |
  python/bin/python3 -m pip install --quiet --disable-pip-version-check --only-binary :all: --no-compile -r /dev/stdin

# CodeKnot does not use these parts.
cd python
rm -rf include share lib/pkgconfig lib/tcl* lib/tk* lib/itcl* lib/thread* lib/libtcl* lib/libtk*
find bin -mindepth 1 ! -name python3 ! -name python3.14 -delete
cd lib/python3.14
rm -rf ensurepip idlelib test tkinter turtledemo pydoc_data config-3.14* site-packages/pip site-packages/pip-*
rm -f lib-dynload/_tkinter* lib-dynload/_test*
# The app is read-only, so Python cannot store the compiled files itself. The files
# that pip has compiled are replaced, because they contain the path of this folder.
../../bin/python3 -B -m compileall -q -f --invalidation-mode unchecked-hash .
