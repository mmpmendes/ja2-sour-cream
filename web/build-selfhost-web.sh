#!/usr/bin/env bash
# Build the engine from this source checkout, using the same pinned toolchain
# as .github/workflows/web-cutscenes.yml. No original game data is used.
set -euo pipefail
mode=checkout
case "${1:-}" in
    --prepare) mode=prepare; shift ;;
    --source-tree) mode=source-tree; shift ;;
esac
if [[ "$mode" == prepare && $# != 1 || "$mode" != prepare && $# != 2 ]]; then
    echo "Usage: $0 [--source-tree] /absolute/build-work-directory /absolute/empty-site-directory" >&2
    echo "       $0 --prepare /absolute/build-work-directory" >&2
    exit 2
fi
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
work=$(cd "$1" && pwd)
if [[ "$mode" != prepare ]]; then
    site=$(realpath -m "$2")
    cd "$root"
    if [[ "$mode" == checkout ]]; then
        git diff --exit-code --quiet
        git diff --cached --exit-code --quiet
        commit=$(git rev-parse HEAD)
    else
        # Docker receives an explicit source tree, never the Git history or
        # private deployment files. Do not claim a Git commit for that tree.
        test ! -e .git
        commit=source-tree
    fi
    lock_hash=$(sha256sum rust/Cargo.lock)
fi
export RUSTUP_TOOLCHAIN=1.94.0
EMSDK_REV=62a853cd3b3134398ce85cde8bb5cbb2ef0194cb
SDL_REV=147a8ee32dbf9ac02f3794964490687b6bbda1bc
fetch_at() {
    local remote="$1" rev="$2" dest="$3"
    if [[ -d "$dest/.git" ]]; then
        test "$(git -C "$dest" rev-parse HEAD)" = "$rev"
        git -C "$dest" diff --exit-code --quiet
        git -C "$dest" diff --cached --exit-code --quiet
    else
        git init -q "$dest"
        git -C "$dest" fetch --quiet --depth=1 "$remote" "$rev"
        git -C "$dest" checkout --quiet --detach FETCH_HEAD
        test "$(git -C "$dest" rev-parse HEAD)" = "$rev"
    fi
}
rustup toolchain install 1.94.0 --profile minimal --target wasm32-unknown-emscripten
fetch_at https://github.com/emscripten-core/emsdk.git "$EMSDK_REV" "$work/emsdk"
fetch_at https://github.com/libsdl-org/SDL.git "$SDL_REV" "$work/SDL"
"$work/emsdk/emsdk" install 4.0.10
"$work/emsdk/emsdk" activate 4.0.10
if [[ "$mode" == prepare ]]; then exit 0; fi
set +u
source "$work/emsdk/emsdk_env.sh"
set -u
bash web/probe/build.sh "$work/SDL" "$work/sdl-probe"
build="$work/ja2-web"
emcmake cmake -G Ninja -S . -B "$build" \
    -DCMAKE_BUILD_TYPE=MinSizeRel -DSDL3_DIR="$work/sdl-probe/sdl" \
    -DBUILD_LAUNCHER=OFF -DWITH_UNITTESTS=OFF -DWITH_RUST_BINARIES=OFF \
    -DSC_WEB_PRELOAD_RESOURCES=ON -DCARGO_BUILD_TARGET=wasm32-unknown-emscripten
ninja -C "$build" -t commands ja2 > "$work/ja2-build-commands.txt"
if grep -Ei '([/[:space:]]libsmacker([/.[:space:]]|$)|-lsmacker|/Cinematics[.]cc)' "$work/ja2-build-commands.txt"; then
    echo 'Unexpected native Smacker dependency in the WASM build' >&2
    exit 1
fi
grep -q -F 'CinematicsWeb.cc' "$work/ja2-build-commands.txt"
cmake --build "$build" --target ja2 --parallel "${SC_WEB_JOBS:-3}"
test "$(sha256sum rust/Cargo.lock)" = "$lock_hash"
if [[ "$mode" == checkout ]]; then git diff --exit-code -- rust/Cargo.lock; fi
printf '%s\n' "$commit" > "$build/SC_BUILD_COMMIT"
python3 web/stage-preview.py "$build" "$site"
echo "Staged Web site: $site (engine: $build; source: $commit)"
