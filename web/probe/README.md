# SC-11.1 — SDL3 + Rust WebAssembly probe

Independent of the Android build and of Jagged Alliance game data. Builds and runs three frames using the SDL3 browser driver, with a Rust standard-library allocation and C ABI call in the same WASM module. It is not the game or a deployment.

## Repeat the proof

Tested on Linux with emsdk **4.0.10**, Rust **1.85.1**, SDL **3.4.14** (source), CMake 3.31.6 and Ninja 1.11. Select the probe's Emscripten SDK in your shell. Install the Rust WebAssembly target:

```bash
rustup toolchain install 1.85.1 --profile minimal --target wasm32-unknown-emscripten
bash web/probe/build.sh /path/to/SDL-3.4.14 /tmp/sc11-probe-build
python3 -m http.server 8765 --bind 127.0.0.1 --directory /tmp/sc11-probe-build
```

Open `http://127.0.0.1:8765/web-probe.html` in Chromium. Expect a green rectangle on a dark background and `SC11_PROBE_OK rust=42 sdl_frames=3`. Use HTTP, not `file://`. To automate (separate terminal):

```bash
npm install --prefix /tmp/sc11-probe-test playwright@1.58.2 pngjs@7.0.0
/tmp/sc11-probe-test/node_modules/.bin/playwright install chromium --only-shell
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/probe/smoke.cjs
```

Optionally set `CHROMIUM_EXECUTABLE` to an existing compatible binary, and `PROBE_SCREENSHOT` to save a PNG. The test checks HTTP status/MIME, engine diagnostics, canvas size and two known screenshot pixels. It does not require pthreads or serve any assets outside the generated HTML, JS and WASM.

## Evidence and limits

- Chromium 145: WASM HTTP 200 / `application/wasm`; Rust returned 42; SDL presented 3 frames at 320×200. Foreground and background screenshot pixels matched. The WASM was 864,937 bytes; JS 192,451 bytes; HTML 19,601 bytes.
- The initial full-game configure failed at the shared SDL3 dependency. A local experiment with SDL3 static got through that step; that CMake experiment is not shipped with this probe.
- The real Rust C API, separately built using `cargo build --locked --release --target wasm32-unknown-emscripten -p stracciatella_c_api`, failed at `statvfs` because `f_bsize` is 32-bit on this target. It built after both operands were converted to `u64`. This is a compilation result, not a proof of browser quota semantics or runtime save persistence.
- Only a minimal browser probe has run. The measured size is **not the size of the game**. The C++ game link, browser loop, VFS, packaged game resources, browser audio, real saves and Pages all require independent validation. Pin and verify Rust/Emscripten ABI settings for the game; this successful probe does not establish compatibility universally.
