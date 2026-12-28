# SC-13 M1a.1 scale10 — real ten IMP and ten original WASM renderers

25 December 2026. Local experimental extension of f07cb70 (four-player proof). No public PR, production deployment, changes to normal roster limits, or release claim.

## Ten real profiles

Using the original IMP compilation, hire, transaction and save path, created ten custom characters in the disposable A9 QA campaign, with profile IDs 51–56 and 165–168; balance 45,000 → 15,000, no artificial roster-cap increase. The fixture creation switch alone overrides the IMP policy for this disposable run. A separate native process loaded the saved fixture and inserted all ten characters through the existing squad/insertion routines, with ten distinct starting grid tiles, ten separate squads. Each Chrome context imported original read-only game data and loaded a disposable local copy of that fixture before freezing its gameplay loop. Ten distinct real rendered cameras (seen in screenshots), map and all ten character sprites visually confirmed. Server ownership checked each submitted action; all ten attempted cross-owner crouches rejected. A client's pan does not update another client's view or request an image from the server. No copyrighted game data, saves, screenshots or tokens committed.

Original source QA save SHA256 7ce2c301c7f9d0ad7becc842b20290862969fe15c5a4b736b95d12eb503ac607 unchanged. Generated ten-IMP save and native run copy SHA256 12c7dae645a3ea28dca14d794790d6d59a898c261179cb48b4957f8618b3e0d4 unchanged.

## Measurements

16-second clean measurement: ten selections before load, ten denied cross-owner commands before load; actual ten adjacent movements and twenty successful crouch/stand transitions during load, one movement per owner; 2,410 local frames (241 each, 15 fps each), ten final checked replicas identical to the native projection. All frame acknowledgments matched received projection (ten fields per ally) and client game-cycle/world-clock remained unchanged after initialization. 99 incremental SSE events each, 122,332 aggregate app payload bytes including response bodies and SSE framing; **60.49 kbps total (~6.05 kbps/client)**. This excludes initial local folder import/fixture, headers, networking overhead and client command requests. Aggregate FPS 149+, each renderer independent, max p95 render-to-paint 38.7 ms. Native engine 1.42% of one logical CPU and 72.96 MiB RSS, bridge 5.87% and 149.05 MiB RSS. Browser CPU/memory is moved off the server in the intended distributed deployment. On the bench ten clients were co-located; before booting first client 22,782 MiB host MemAvailable, before tenth 13,751 MiB. About 900 MiB of game data per client plus browser/engine, not exact per-process RAM. Some host swapping observed; benchmark guard required >=4 GiB available before every client boot. Client memory on Android remains an explicit concern.

2/4-player values from prior clean f07cb70: 6.31 / 26.01 kbps aggregate and 15 fps/client. The four-player phase had 16 repeated moves while this ten-player clean phase had 10, thus not equal action loads. Do not extrapolate these numbers to continuous combat or all mercenaries active. The old 4-view JPEG baseline 32.58 Mbps was measured with different workload (camera movement rendering only); 10-view ~81.5 Mbps is merely a projected JPEG baseline, not a measured result. The 60.49 kbps with ten is well under the 500 kbps/client performance target within scope.

### Discovered limitation

A first 30-second ten-client attempt started all ten actual renderers and progressed through one round of commands, but in the second round native command 55 returned move-timeout and the target IMP's life had changed from 55 to 44. This is consistent with entering tactical activity/hostile contact; the precise cause was not isolated. Native M1a command-step gate has no complete combat/turn/interrupt handling; the test runner also propagated a rejected load promise after closing Chrome. That run was **not successful** and was not used for throughput reporting. The rerun limited the workload to one controlled movement and two stance transitions per owner, without disabling AI or mutating the simulation, and recorded partial results on errors and handled load promise rejection. A full battle/interrupt/recovery protocol remains required, not solved by this proof.

## Reproduce

Same M1a.1 build/run as docs/SC-13-M1A1-REPLICA.md, on separate disposable fixture. Create fixture with SC13_M1A_PLAYERS=10, SC13_M0_CREATE_IMP=1, SC13_M0_DIR private, no audio, read-only original game data and the original empty test save M0Fixture.sav. The result is M0WithIMP.sav; verify ten generated profiles and balance. Copy as M0Fixture.sav under a fresh HOME/.ja2/SavedGames for the native run. SC13_M1A_PLAYERS=10, SC13_M1A=1, SC13_REPLICA_SERVER=1, root IPC. Wasm build as M1a.1; browser QA marker explicitly encodes participant count. Set SC13_REPLICA_PLAYERS=10 for the same runner. Reopen four by default if benchmarking that fixture. Do not deploy experimental sources.

## Architecture gate

The improvement is large enough to justify continuing the local-rendering architecture, but not a promise of matching bandwidth in full gameplay. The next step is a safe, versioned, per-player presentation contract and snapshot without a shared full save, synchronized dynamic objects/visibility and HUD/input separation. Continue with the private lobby after that technical slice, then persistence, turns, strategic map/economy, and full two-player campaign replay required by the agreed plan. No production changes.

Final native regression on the ten-profile branch: 165/165 tests from 49 suites passed (17.588 s), using an isolated HOME. Both WASM and native experimental builds completed. No deployment.
