# SC-11.1 — SDL3 + Rust WebAssembly probe

This probe needs no game data. It links C++/SDL3 and Rust in one WASM module.
It exercises the C ABI, heap allocation, virtual filesystem metadata/read/write, and rendering.

## Repeat the proof

Tested on Linux with Emscripten **4.0.10**, Rust **1.94.0**, SDL **3.4.14** (source), CMake 3.31.6 and Ninja 1.11. Select the probe's Emscripten SDK in your shell.

```bash
rustup toolchain install 1.94.0 --profile minimal --target wasm32-unknown-emscripten
bash web/probe/build.sh /path/to/SDL-3.4.14 /tmp/sc11-probe-build
python3 -m http.server 8765 --bind 127.0.0.1 --directory /tmp/sc11-probe-build
```

Open `http://127.0.0.1:8765/web-probe.html` in Chromium. Expect a green rectangle on a dark background and `SC11_PROBE_OK rust=42 fs=ok sdl_frames=3`. Use HTTP, not `file://`. To automate (separate terminal):

```bash
npm install --prefix /tmp/sc11-probe-test playwright@1.58.2 pngjs@7.0.0
/tmp/sc11-probe-test/node_modules/.bin/playwright install chromium --only-shell
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/probe/smoke.cjs
```

Optionally set `CHROMIUM_EXECUTABLE` to an existing compatible binary, and `PROBE_SCREENSHOT` to save a PNG. The test checks HTTP status/MIME, engine diagnostics, canvas size and two known screenshot pixels. It does not require pthreads.

## Why these versions

Rust 1.85.1 could link and draw, but a separate filesystem fixture returned an incorrect size for a two-byte file with Emscripten 4.0.10. More heap hid the failure to read without correcting the file size. Rust 1.94.0 returned length 2 and round-tripped the contents with the same SDK. This probe includes those checks to catch a regression. The native/Android minimum Rust version is unchanged.

This is not the game. Use the [engine build guide](../README.md) to compile the actual motor and run its separate smoke test.
