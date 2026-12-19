#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
    echo "Usage: bash build.sh /path/to/SDL-3.4.14 /path/to/output" >&2
    exit 2
fi
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
sdl="$(cd -- "$1" && pwd)"
mkdir -p -- "$2"
out="$(cd -- "$2" && pwd)"

rustc +1.94.0 --target wasm32-unknown-emscripten --crate-type staticlib \
    --edition 2021 -C opt-level=s -C panic=abort "$root/probe.rs" -o "$out/libprobe.a"
emcmake cmake -G Ninja -S "$root" -B "$out" -DCMAKE_BUILD_TYPE=MinSizeRel \
    -DSOUR_CREAM_SDL_SOURCE="$sdl" -DSOUR_CREAM_RUST_ARCHIVE="$out/libprobe.a"
cmake --build "$out"
wc -c "$out"/web-probe.{wasm,js,html}
