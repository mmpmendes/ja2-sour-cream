# SC-11.1 — Build the Sour Cream engine as WebAssembly

**Verified:** the actual game target links and its command line runs in Chromium without game assets. This is not a playable release. See the local preview below for browser-loop and file-import coverage. Persistence, sound and touch still need gameplay validation. Nothing is published by these commands.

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
- The smoke doesn't enter `MainLoop`. Those areas are covered by separate fixture checks below; a playable run requires real game data.


## SC-11.2 — Local launcher preview

Use the engine build above with **`-DSC_WEB_PRELOAD_RESOURCES=ON`** in the CMake configure command. Leave `EXTRA_DATA_DIR` at its default virtual path. This adds only `assets/externalized` from the checkout to `ja2.data`. This is a local preview, not a licence review or a public release.

```bash
cmake --build /tmp/sc11-engine-build --target ja2
python3 web/stage-preview.py /tmp/sc11-engine-build /tmp/sc11-preview
python3 -m http.server 8752 --bind 127.0.0.1 --directory /tmp/sc11-preview
```

Open `http://127.0.0.1:8752/` in desktop Chromium. Choose the **installed JA2 directory** or its **Data directory** and then click Play. Do not select the installer. Only files below Data are copied into memory; the original files are untouched and no selected bytes go over the network. The prototype stops imports over 1 GiB and uses a temporary profile; no save survives reload. Mobile memory, sound, physical touch, and a campaign have not been validated.

The preview directory must be empty before staging. The allowlist is `index.html`, `style.css`, `launcher.mjs`, `import.mjs`, `ja2.js`, `ja2.wasm` and `ja2.data`. Do not serve or upload the whole build tree. The stage script checks a 25 MiB per-file ceiling; it does not deploy anything.

```bash
node --test web/tests/import.test.mjs
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/engine-smoke.cjs http://127.0.0.1:8752/
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/tests/launcher-smoke.cjs http://127.0.0.1:8752/
python3 web/tests/build-browser-frame.py /tmp/sc11-frame-check
python3 -m http.server 8753 --bind 127.0.0.1 --directory /tmp/sc11-frame-check
# From another terminal:
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/tests/frame-smoke.cjs http://127.0.0.1:8753/frame-check.html
```

**Verified in Chromium 145:** the full WASM build (8,719,109 B) and the resource pack (1,690,618 B) loaded. Six import-unit cases passed. The launcher smoke rejected a wrong directory, copied a synthetic Data folder byte-for-byte, skipped a sibling file, and observed no upload. The real engine refused the intentionally malformed synthetic archive. The real browser-frame callbacks with fixture events verified FIFO order, a 128-event per-frame limit, pause/resume, shutdown and returning control to the page. The native SGP startup translation unit passed a host C++ syntax check, not an Android build.

## First real-data startup and audio

The default Emscripten build now catches C++ exceptions, including the expected missing `Ja2.set` on first run. The single-threaded SDL browser build refills its audio channels once per animation frame when requested instead of spawning the native private buffer worker. The native worker is unchanged.

With the preview served locally, set `JA2_ORIGINAL_GAME_DIR` to the original local **Data** directory:

```bash
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/tests/real-audio-smoke.cjs http://127.0.0.1:8752/
```

**Verified locally in Chromium 159:** the original GOG data opened the main menu and produced continuous non-silent Web Audio callbacks past the initial ring buffer. The optional smoke test counts buffers without retaining audio, blocks non-loopback requests and does not modify the original files. The browser-frame harness also verifies that the refill still runs during a paused frame, but not after quitting. The full WASM is 10,140,348 bytes, below the Pages per-file limit. Browser suspension/resume, speech, campaign and save persistence are not yet verified.

## Real mobile rotation and fullscreen regression

The browser can resize the SDL backing canvas below the logical 640×480 game
frame on orientation changes. The Web launcher owns the CSS display size and
keeps the original backing framebuffer instead of resizing through SDL on each
viewport change. Web pixel-perfect mode uses nearest-neighbor sampling with
letterbox presentation as a fallback; native pixel-perfect mode is unchanged.
The launcher retains a 4:3 canvas and reframes
it after exiting fullscreen.

For optional real-data QA, use the built self-host server DLL, an already
staged Web site and an English-edition original Data directory. The harness
creates a disposable localhost server and profile, does not modify original
data, and compares the complete rendered setup frame before and after
rotation, fullscreen, Cancel and exit. Example (Playwright installed):

```bash
SOURCREAM_REAL_GAME=1 JA2_ORIGINAL_GAME_DIR=/path/to/Data \
  bash web/tests/selfhost-accounts-browser.sh \
  /path/to/SourCream.SelfHost.dll /path/to/staged-site fullscreen-real-smoke.cjs
```

The CI viewport regression (`web/tests/game-stage-viewport.cjs`) exercises the
real launcher fullscreen entry/exit handlers in Chromium and windowed layout
in Chromium, Firefox and WebKit
without requiring original game assets. A synthetic 640×480 framebuffer has
contrasting markers on the bottom edge; the test checks the actual viewport
screenshot, hit testing, aspect ratio and visible bounds at desktop, portrait,
short landscape and split-screen dimensions, including enlarged text and
resizing while fullscreen. The launcher overlays a compact vertical rail of
accessible icon controls in the upper-right corner, without allocating space
from the game viewport. The arrow collapses the controls to the right, with a
short animation and a reduced-motion alternative. The browser remembers the
choice. The regression checks that hiding and showing the rail leaves the game
rectangle and lower controls unchanged.

The optional real-game regression also compares the lower control region and
checks rotation, short landscape, entering/exiting fullscreen and a resize while
fullscreen. It can run without the private API using a local staged preview and
original Data folder (the browser imports the folder locally; it is not uploaded):

```bash
SOURCREAM_REAL_GAME=1 JA2_ORIGINAL_GAME_DIR=/path/to/Data \
  node web/tests/fullscreen-real-smoke.cjs http://127.0.0.1:8752/
```

Set `JA2_QA_SAVE=/path/to/disposable-test.sav` to also load a disposable QA
save, compare the campaign frame and its lower controls in windowed/fullscreen
mode, and confirm the imported bytes are unchanged.

This test uses a fresh browser profile, blocks external requests and does not
modify original files. Keep the optional real-game test on a licensed local data
copy; the regular CI test intentionally does not use any original game data.

## Browser saves and periodic autosave

The launcher mounts only the browser profile at `/ja2-profile` in IndexedDB and
restores it before Play. The original Data import stays in memory and must be
selected again after reopening. Saved-game format and native paths are unchanged.
The status confirms persistence only after the browser finishes the write; if
it fails, keep the tab open and retry. A second tab cannot write the same
profile. If browser storage is unavailable, the launcher explicitly falls back
to a temporary session and disables periodic autosave.

The default interval is five minutes of active time on the strategic map.
Choose one or ten minutes, or Off, before Play. Autosaves rotate the existing
`Auto01` and `Auto02` slots and never replace a manual save. The timer skips
combat, Dead Is Dead, pre-battle, transitions and hidden tabs. Closing a tab
may not emit a browser warning on mobile. Browser saves are scoped to this site
in this browser profile; clearing its data can delete them.

Use **Export saves** to download a local `.scsaves` file. It includes game
saves only, not the original Data or browser settings. On the destination
site or browser profile, use **Import a save backup before Play**, then open
**Load Game**. Import requires browser storage and rejects a corrupt backup
or any filename collision without replacing existing saves. Use a clean
profile if a name already exists. The limit is 128 saves, 8 MiB each and
32 MiB total. Backups and game data are not uploaded.

```bash
node --test web/tests/backup.test.mjs
python3 web/tests/check-autosave-timer.py
NODE_PATH=/tmp/sc11-probe-test/node_modules node web/tests/periodic-autosave-smoke.cjs http://127.0.0.1:8752/
```

The browser smoke needs `JA2_ORIGINAL_GAME_DIR` pointing to locally owned
Data, a loopback preview, Playwright and about three minutes. It uses a
disposable browser profile with no transfers outside the local preview.

**Verified locally in Chromium 159:** a portable backup with one manual save
and two autosaves was restored in a fresh profile, survived a browser restart,
and reopened A9 Omerta on Day 1 at 01:00 with the original $45,000 balance.
Corrupt backups and collisions failed without replacement; a simulated storage
failure rolled back the import before a successful retry.

## Chrome Android: native folder picker and landscape (SC-11.4)

Chrome Android can return a folder's local Android document IDs in the directory input, rather than plain relative paths. The importer accepts those IDs only for descendants of the selected local-storage tree. It keeps reading just `Data` and does not send game files anywhere. Chrome's confirmation may call this “Upload”; that is the browser's stock confirmation, not a feature of this local preview.

On a short landscape touch viewport the canvas is constrained by height, and rotation recentres the focused game without grabbing focus from the launcher controls. On the Android 17 emulator in Chrome 145, the native picker imported 178 original test files locally and opened the main menu. After portrait → landscape, the full canvas was visible in a 914 × 307 CSS-pixel viewport. These measurements do not certify the physical Pixel or touch ergonomics.

```bash
node --test web/tests/import.test.mjs web/tests/backup.test.mjs
NODE_PATH=/path/to/node_modules node web/tests/touch-landscape-layout.cjs http://127.0.0.1:8769/
```

The layout test requires a loopback preview built from this revision; set `CHROMIUM_EXECUTABLE` if using a system Chrome. This work does not change the distribution decision or publish anything.

## Arulco Field Command web interface

The launcher uses original CSS and an inline illustrative sector grid, not
extracted game art. Local and private-server mode still use the same
engine, import, persistence, synchronization and device-token modules.
The field log shows actual save state, and the campaign dossier shows the
three most recently modified browser save files; selecting a campaign remains
in the original game menu. The fullscreen stage preserves the 4:3 canvas and
provides access to the field log and the established reload warning.

The layout smoke test uses synthetic canvas geometry and checks desktop,
portrait and short landscape layouts without proprietary game files:

```bash
node web/tests/command-center-layout.cjs http://127.0.0.1:8765/
node web/tests/command-center-layout.cjs http://127.0.0.1:8765/ firefox
node web/tests/command-center-layout.cjs http://127.0.0.1:8765/ webkit
```

The Web CI checks all three browser engines on Linux; WebKit is an engine
compatibility test, not a physical iOS/Safari-device test.

Actual deployment and private server configuration are unchanged.

### Installed build identifier (self-hosted)

The sign-in page displays a small, copyable 12-hex build ID. It is calculated
from the exact served launcher, WebAssembly resources, and published API assembly
and dependency manifests, not from personal data, accounts, credentials or save
files. Identical artifacts have the same ID across container restarts; a CSS-only
launcher rebuild changes it. Docker deliberately excludes the Git tree, so this
is a deployed-content fingerprint rather than an unverified Git commit claim.
No additional install step or environment variable is required.
