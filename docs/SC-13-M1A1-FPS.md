# SC-13 M1a.1 follow-up — independent 15/30/60 FPS

25 December 2026. Requested and approved following the ten-IMP result; local-only experimental branch. Preserve existing singleplayer and all original saves/resources. No production publish/deploy.

## Approach

The previous proof used a MEMFS frame request/ack that waited for the engine's next browser loop and then another requestAnimationFrame. That was intentionally suitable for 15 FPS but introduced unnecessary frame delay. An experimental Emscripten export sc13ReplicaDraw now processes the same validated local presentation projection synchronously from one requestAnimationFrame callback, only after the WASM proof has entered its frozen render state. It invokes only the proof render path (actual RenderWorld, InvalidateScreen and SDL RefreshScreen/RenderPresent), never advances the game loop and is compiled only with SC13_REPLICA_EXPERIMENT. The runner caps draws to 15/30/60 per second independently of the SSE network projection, camera movement uses the same elapsed-time sinusoidal motion at each target, and it checks every rendered unit field plus frozen world time/cycle. This is measured original-renderer submission scheduling, not a physical screen/high-speed camera test or a full gameplay/UI implementation.

Same ten real IMP QA fixture as M1a.1 scale10 (native save generated SHA256 12c7dae645a3ea28dca14d794790d6d59a898c261179cb48b4957f8618b3e0d4 unchanged before/after). Chrome headless on bancada; all clients deliberately co-located on one computer, 1280x900 browser viewport, original game graphics and 640x480 engine resolution (same scene of ten allies). One native simulation, one bridge, 1→4→10 separate Chrome contexts, locally imported game data, no remote images/audio. Nine 8-second camera-only phases: 3 target FPS × 3 client counts, unchanged authoritative revision (1), zero SSE/command response body bytes at every FPS. One final 16-second live phase: ten clients target 60, ten real moves, twenty stance changes, ten own selections and ten cross-owner rejections before load. 16,916 SDL submissions total and 55 phase-end exact replica checks; every draw validated frozen game time/cycles and projected unit fields. No live combat/strategic time.

## Results

Chrome process CPU is aggregate CPU time of Chrome processes, via CDP SystemInfo.getProcessInfo, expressed as percent of one logical CPU. Includes the GPU **process's CPU**, not physical GPU utilization. 100% = one logical CPU; all contexts on same host therefore share the graphics/CPU resources. Not a distributed-player result. Native CPU is separate process CPU time. Frame interval p95 measured from browser RAF submission timestamps (not scanout); render-submit p95 is synchronous local request through SDL presentation submission, not player action latency or WAN. Payload bytes include SSE message framing and command response bodies, excluding initial imports, headers and request/upload overhead.

| Active clients | target FPS | achieved FPS per client | worst submit p95 | worst frame interval p95 | Chrome CPU (% one logical CPU) | native CPU (% one logical CPU) | camera-only payload |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 15 | 15.09 | 3.7 ms | 66.7 ms | 37.47% | 0.50% | 0 |
| 1 | 30 | 30.06 | 3.4 ms | 33.4 ms | 70.74% | 0.50% | 0 |
| 1 | 60 | 60.00 | 3.4 ms | 16.8 ms | 137.10% | 0.75% | 0 |
| 4 | 15 | 15.09 | 4.7 ms | 66.8 ms | 143.24% | 0.62% | 0 |
| 4 | 30 | 30.06 | 4.8 ms | 33.4 ms | 271.01% | 0.87% | 0 |
| 4 | 60 | 60.00 | 5.2 ms | 16.8 ms | 533.75% | 1.24% | 0 |
| 10 | 15 | 15.09 | 7.5 ms | 66.8 ms | 381.61% | 0.87% | 0 |
| 10 | 30 | 30.06 | 5.4 ms | 33.4 ms | 695.56% | 1.36% | 0 |
| 10 | 60 | 37.30–38.55 | 5.5 ms | 49.9 ms | 858.03% | 1.34% | 0 |
| 10, live moves | 60 | 37.52–38.02 | 5.3 ms | 33.4 ms | 859.04% | 2.09% | 59.21 kbps |

Ten co-located renderers can maintain 30 FPS each; targeted 60 becomes ~38 FPS due to client-side shared-host resource/cadence limit, not bandwidth nor the authoritative simulation. Single/four clients maintained 60. 60 at one client uses ~1.94× Chrome process CPU of 30; the GPU process dominates the host process CPU totals (at 60 single ~111.8% vs renderer ~25.3%). Higher FPS is free in camera-only network traffic but materially costs client resources. Live state+responses 59.21 kbps for ten vs 60.49 kbps during previous 15-target ten-client run with same count of movement/stance commands (not identical event timing). No indication of FPS increasing network use. Render setup still uses the original engine forced full render and grid-aligned camera center (ApplyScrolling quantizes to CELL_X_SIZE/CELL_Y_SIZE). The repeated sinusoid used 10/12/13 distinct snapped camera positions at 15/30/60 in single-view phase: drawing more frames alone does not ensure every frame is a new image. To improve perceived smoothness, implement safe local camera/sub-tile scroll and presentation-only movement interpolation, without changing authoritative movement speed, AP, time or turn/combat outcome. Confirm quality visually and avoid needless redraws when idle.

## Recommendation

- Desktop: offer target 60 FPS, with adaptive fallback to 30/15 if display/device or load cannot sustain it. Android: 30 FPS default pending real-device power/thermal/visual testing; allow 60 on capable devices, 15 for battery-saving. These are design targets, **not options shipped by this spike**.
- Keep network/simulation clock and event rates independent of rendering; render on local RAF, reduce work when inactive/unchanged, do not duplicate network snapshots to achieve FPS. Interpolate visual motion only, never speculate authority.
- Further verify foreground Chrome with hardware acceleration, real Android, GPU/thermal/battery, scroll quality, continuous action and full campaign. The ten-browser shared workstation is a deliberately pessimistic load for clients; in deployment their rendering computation runs on separate devices.
- Keep M1a.2's production-safe projection/visibility, independent UI and secure bootstrap gate; next lobby and complete campaign as agreed.

Reproduce with prior M1a.1 scale10 native and fixture, same isolated environment. Rebuild WASM with SC13_REPLICA_EXPERIMENT and local pinned toolchain. Stage disposable launcher with -nosound/zero autosaves. Execute `SC13_REPLICA_PLAYERS=10 node experiments/sc13/m1a1-fps-proof.cjs IPC SITE FIXTURE ORIGINAL_DATA_DIR ACTUAL_ENGINE_PID` (local Playwright & Chromium path). Results: experiments/sc13/m1a1-fps-measurements.json. Footprint guard before each browser boot; close all contexts, stop native through private IPC. No original data/saves/screenshots committed.

Native regression: 165/165 passed in 17.879 seconds; source renderer hook is WASM experiment-only.
