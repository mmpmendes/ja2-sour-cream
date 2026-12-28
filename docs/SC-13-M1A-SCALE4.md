# SC-13 M1a scale measurement: four players

25 December 2026. Requested explicitly by Márcio after the two-player M1a review. Experimental local branch exp/sc13-m1a-scale4, based on e208568. No M1b, publication, production or real WAN.

## Fixture and control

- Reuse the native M1a trial with parameter SC13_M1A_PLAYERS=4, four actually compiled and hired IMP from the same authorized original QA fixture. Profiles 51, 52, 53, 54; separate names and agility values, balance 45,000→33,000. Save created by the original engine, then loaded in a new process. Four separate squad assignments and insertion via engine routines in A9. Real four IMP present on four different tiles. Controlled fixture, not normal campaign arrival flow.
- Original QA source SHA-256 remained 7ce2c301c7f9d0ad7becc842b20290862969fe15c5a4b736b95d12eb503ac607. Generated four-IMP save and disposable run copy both 030519c3ed827ee2bcfe20fa7206ed49cfa2707d80e4173e3cb20823ff545efb. Read-only game data, disposable HOME, no audio.
- Four independent Chromium browser contexts with isolated opaque loopback session token and separate camera/selection. Actual engine 24 commands: 4 successful selections, 4 real adjacent-grid movements, 4 stance transitions and 12 rejected cross-owner commands without measured state change. Each successful action changed only the intended actor's observed position/stance, and experimental world revision 0→8. Four different rendered views; one camera pan did not change another browser's view. Full regression 165/165 passed.
- Native build on bancada, real game engine, actual binary JPEG q85 640×360. Reproduction: compile native ja2 as in M0/M1a; create fixture with SC13_M1A_PLAYERS=4 SC13_M0_CREATE_IMP=1 SC13_M0_DIR private; copy generated M0WithIMP.sav as M0Fixture.sav under a fresh HOME/.ja2/SavedGames; start with SC13_M1A_PLAYERS=4 SC13_M1A=1 SC13_M0_DIR=private and -window -nosound with dummy/software SDL. Run experiments/sc13/m1a-scale4-proof.cjs IPC_DIR ENGINE_PID with Playwright/Chrome. Stop via IPC and verify clean process exit.

## Measurements

After the control checks, 4 phases, each 12 seconds of repeated changing camera views with 15 requests/second target for each active viewer. Same 4-IMP world for 2/4/2 comparison to isolate viewing load. Simulation paused while rendering; actual world-loop movement was tested separately. The camera pans through five views; no caching/delta, every request renders/encodes/transmits the full frame. HTTP binary request/response, single persistent encoder, one frame in flight per viewer. Other client tabs open but inactive during 2-view phases. Local loopback, not WAN. Frame pipeline p95 excludes time waiting for the global render queue; browser paint p95 includes waiting, transfer, decode and two animation frames.

| Metric | 2 active viewers | 4 active viewers | 4, fourth shaped | 2 repeat |
| --- | ---: | ---: | ---: | ---: |
| Frames delivered | 362 | 721 | 596 | 362 |
| Aggregate FPS | 29.96 | 59.71 | 49.27 | 29.97 |
| Per-view FPS | 15.00, 15.00 | 15.00, 14.99, 14.97, 14.95 | 15.00, 14.97, 14.95, 4.55 | 15.00, 15.00 |
| Aggregate JPEG payload Mbps | 16.63 | 32.58 | 26.73 | 16.64 |
| Max per-view refresh-to-paint p95 | 63.2 ms | 67.1 ms | 66.9 ms fast / 233.4 ms slow | 60.6 ms |
| Renderer p95 | 8.49 ms | 8.93 ms | 8.89 ms | 8.51 ms |
| Render/bridge/encode p95 | 18.05 ms | 18.41 ms | 18.27 ms | 17.91 ms |
| Engine CPU equivalent of 1 core | 24.7% | 51.0% | 41.7% | 24.9% |
| Engine RSS | 73.8 MiB | 73.8 MiB | 73.8 MiB | 73.8 MiB |
| Encoder CPU equivalent of 1 core | 4.2% | 8.8% | 7.3% | 4.5% |
| Node bridge CPU equivalent of 1 core | 8.0% | 17.0% | 14.1% | 7.9% |

In four-unshaped case the three host processes summed to ~76.8% of one logical CPU and ~247.6 MiB RSS at end (engine 75,588 KiB, encoder 22,864 KiB, bridge 155,140 KiB; RSS summation may double-count shared pages), excluding Chrome and other host services. The one-shaped browser had 80 ms simulated added latency and 625,000 B/s up/down (5 Mbps), not a 5 Mbps total uplink. It slowed to 4.55 FPS / 2.55 Mbps of actual JPEG payload; other three remained ~15 FPS, p95 62.2/61.5/66.9 ms.

Control clicks between streaming phases: real move 314.4–314.6 ms to completed move and next paint; crouch 48.0–65.0 ms. Not action latency under sustained simultaneous rendering. Raw results in experiments/sc13/m1a-scale4-measurements.json. 2,041 frames delivered across load phases; all renders checked measured engine fingerprint before/after, revision remained stable within phases.

## Decision and next measurement

Four-player viewing is plausible on this bench at 15 FPS even with one slow connection. Bandwidth is the first development priority: 32.6 Mbps of actual payload at 4 and 15 FPS, excluding headers; ~8 Mbps/client. Ten at 15 FPS remains an architectural target, not a measured capability. Continuous rendering while gameplay ticks, UI input across clients, actual WAN/campaign, live server resource use and longer load runs have not been established. Changed-frame suppression, adaptive frequency, bounded queues and in-memory encoder transport may reduce costs; test them under realistic movement and mixed clients before choosing final codec. Keeping 15 FPS at idle wastes bandwidth; do not require constant screenshots when the view is unchanged. Record these findings for M1b, but do not implement it until approved.
