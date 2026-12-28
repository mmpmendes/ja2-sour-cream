# SC-13 M1a.1 — server simulation, client-side original WASM renderer

25 December 2026. Approved by Márcio after the four-view bandwidth measurement. Local experiment only, not a production architecture implementation, not a lobby or deployable multiplayer mode. Based on 2f789d7.

## Result

An actual native authoritative game and four distinct Chrome contexts running the actual C++ JA2 renderer compiled to WASM rendered the original Omerta map and four real IMP sprites. Source game data were imported locally into each browser, with no game graphics/audio transport. The local renderer's gameplay loop is stopped after setup; camera movement reads the locally held projection, updates the actual RenderWorld coordinates and redraws using the existing sprite/terrain code. No camera movement messages, JPEG/video or remote image frames are requested. Each browser maintains its own view. Native game commands are forwarded to the existing test-only engine ownership gate; the native game loop actually advances during movement. Server snapshots carry only known allied fixture units, and the bridge pushes changed whole-unit records over SSE. A full projected snapshot is sent when subscribing; the supplied identical disposable fixture is used solely for initialization. Every client frame checked that world time and game loop counter stayed frozen and that the ten replicated fields for each IMP matched the projection within float rounding. Client-side visibility of these known allied fixture units is explicitly initialized for rendering without the overhead tick. No claim of production fog-of-war, secure bootstrap or complete visibility filtering.

The first four-client run identified a missing renderer visibility initialization: terrain rendered but sprites did not. Corrected and visually inspected subsequent screenshots with real four IMP sprites in distinct positions. Lower UI is still the shared initial Alpha panel in this spike; not a fully independent UI. The test only allows select/walk/stance, not general input.

## Clean repeated movement test

- 4 real IMP fixture, original save SHA 030519c3ed827ee2bcfe20fa7206ed49cfa2707d80e4173e3cb20823ff545efb before/after; original source save untouched. 24 actual tile movements, 12 actual stance changes, 4 own selections, 1 forbidden cross-owner command. 6 end-of-phase replica-vs-server exact state checks; 1,442 locally rendered frames with per-frame state and frozen-loop validation. All 165 native unit tests passed.
- Two 16-second phases: two and four active subscriptions, all four IMP remain in fixture. Four repeated moves per participating owner plus crouch/stand on first round, local camera pans at 15 fps. Movement, projection and rendering overlap; native game loop steps while moving, pauses between commands rather than continuously advancing game time. Native engine still renders under the ordinary move game loop; no per-view rendering. Actual Chrome render/paint timing includes waiting for next engine/browser frame, not WAN input latency. CPU and total payload are phase averages. SSE app bytes plus JSON command-response bodies, not TCP/header/retransmission/upload traffic, assets/import, or saves; no live combat, AI, strategic activity, reconnect stress or Internet measurements.

| Metric | 2 players | 4 players |
| --- | ---: | ---: |
| JPEG baseline (M1a scale4, 15 fps, panning, paused simulation) | 16.63 Mbps | 32.58 Mbps |
| M1a.1 local rendering, SSE + command response payload | 6.31 kbps | 26.01 kbps |
| Browser render fps | 15.0 each | 15.0 each |
| Max browser render-to-paint p95 | 34.5 ms | 37.2 ms |
| Native engine CPU, % of one logical core | 0.81% | 1.37% |
| Native engine RSS | 72.55 MiB | 72.55 MiB |
| Node bridge CPU, % one core | 3.36% | 3.42% |
| Local frames | 481 | 961 |
| State events per subscription | 66 | 143 |

4-user app payload is about 1/1253 of the prior JPEG payload (99.92% lower) in these specific tests. Do not extrapolate directly to full campaign/network. 500 kbps per player remains a performance target, not a guaranteed bound. Web client imports ~900 MB of locally owned game data and holds it in each renderer process; evaluate client memory/mobile separately. The source graphics are not transmitted during play.

## Reproduce

Native build as in M1a. Set SC13_M1A=1, SC13_M1A_PLAYERS=4, SC13_REPLICA_SERVER=1, SC13_M0_DIR private IPC, dummy SDL, -nosound, a disposable HOME and M0Fixture.sav copy of validated four-IMP save. Use same original data read-only. Actual engine PID must be passed to the test. Web build using pinned existing local emsdk 4.0.10, SDL3 WASM, Rust wasm32 target, CMake MinSizeRel, SC_WEB_PRELOAD_RESOURCES=ON, CMAKE_CXX_FLAGS=-DSC13_REPLICA_EXPERIMENT, no unit tests/launcher/native Rust binaries. Stage using web/stage-preview.py; in staged launcher only set Module.webAutosaveMinutes=0 and pass -nosound; never add media. Run `node experiments/sc13/m1a1-replica-proof.cjs IPC SITE FIXTURE ORIGINAL_DATA_DIR ENGINE_PID` (Playwright dependency from local test tools, CHROMIUM_EXECUTABLE configured). Chrome selects original Data locally; QA fixture loaded directly into temporary browser FS, never server save storage. Hold listener on loopback only. Stop native via IPC and close contexts. Data, images and saves not committed.

## Recommendation

Proceed toward authoritative simulation + client render. Keep previous remote-image spike as fallback/debug reference. Introduce a versioned presentation protocol, per-player visibility/state filtering and safe initial/reconnect snapshots; separate side-effect-free visual state ingestion from movement/animation/structure logic, remove local simulation inputs/ticks, move HUD/session/camera to clients, reuse existing static data. Never deliver a complete authoritative save as production bootstrap; server keeps actual game, ownership, economy, turns, RNG, fog/hidden state, persistence. Gate further work on full continuous tactical render/command coverage, latency under shaped network and actual WAN, mobile CPU/memory, strategic screens, save/reload and two-player full campaign replay. Do not publish this experiment or deploy it.
