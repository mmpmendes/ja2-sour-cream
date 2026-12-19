# SC-11.1 — Build the Sour Cream engine as WebAssembly

**Verified:** the actual game target links and its command line runs in Chromium without game assets. This is not a playable release. The native main loop, local data import, persistence, sound and touch still require browser-specific work. Nothing is published by these commands.

## Build and serve locally

Use Emscripten **4.0.10**, Rust **1.94.0** for web, and the SDL **3.4.14** static build from [the probe](probe/README.md). Run from the repository root with the Emscripten environment active:

```bash
export RUSTUP_TOOLCHAIN=1.94.0
emcmake cmake -G Ninja -S . -B /tmp/sc11-engine-build \
  -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DSDL3_DIR=/tmp/sc11-probe-build/sdl \
  -DBUILD_LAUNCHER=OFF -DWITH_UNITTESTS=OFF -DWITH_RUST_BINARIES=OFF \
  -DCARGO_BUILD_TARGET=wasm32-unknown-emscripten
cmake --build /tmp/sc11-engine-build --target ja2
python3 -m http.server 8765 --bind 127.0.0.1 --directory /tmp/sc11-engine-build
```

Use a clean engine build directory if you switch SDK or Rust versions; the outer CMake build does not track arbitrary changes to the Rust environment. The build directory may contain copies of repository resources. It is not a curated deploy directory; never upload the original game's files or the build directory indiscriminately.

## Browser verification

With Playwright installed as in the probe guide, run in a separate terminal:

```bash
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/engine-smoke.cjs http://127.0.0.1:8765/
```

Runs the actual WASM in two fresh Chromium contexts: `-help` with an empty virtual directory, and an intentionally nonexistent `-gamedir`. Checks the WebAssembly response and the real Rust/C++ messages. No actual game data or saves. The SDL/Rust canvas and filesystem check is a separate probe.

## Measured result and scope

- Linux build with SDL3 static and no pthreads: HTML 19,595 B, JS 200,449 B, WASM **8,720,043 B (8.32 MiB)**. The WASM fits the [Cloudflare Pages 25 MiB per-file limit](https://developers.cloudflare.com/pages/platform/limits/) for this build. Actual resources, deployment headers and playable performance remain to verify.
- CMake selects the static SDL3 package for Emscripten. The Rust lockfile updates the transitive `errno` crate to fix its Emscripten symbol, and the browser has a dedicated virtual profile directory. This profile is not yet persisted. The linker allows memory growth and reserves an 8 MiB stack; no conclusion on campaign peak memory.
- The smoke doesn't enter `MainLoop`. Next: yielding on each browser frame, meaningful diagnostics in the launcher, local original-data selection, then one real campaign and save/load test.
