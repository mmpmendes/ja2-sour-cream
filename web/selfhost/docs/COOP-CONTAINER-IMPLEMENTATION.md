# Experimental multiplayer container interaction

This source-only experimental feature is disabled by default.

## Scope and security

B is a bounded owner-specific view of original ordinary OPENABLE structures,
excluding doors and switches. It requires current original FOV and same-viewer
room/roof admission. An open B discloses only state, not hidden items. G is
unchanged. A separate opt-in L view admits only current owner-visible
original VISIBLE+DONTRENDER singleton contents in an admitted open B. L
never becomes G or a WASM map-render item.

The explicit adjacent open control requires a current B and replica ACK.
Native adjudication checks actor owner, target, current revision, adjacency,
phase and turn, and uses the original FindAdjacentGridEx,
StartInteractiveObject, MERC_OPENSTRUCT and original animation callback.
An already-open, unobserved, foreign or stale request is refused.

Pickup is a separate opt-in action for one ordinary IC_MISC singleton eligible
for original auto-placement in an empty compatible slot. The original
SoldierPickupItem and AdjustGridNoForItemPlacement and callback must conserve
the exact item bytes, remove the world item and leave other slots/owners
unchanged. No direct inventory insertion or hidden pool lookup by the client.
Only stable validated receipts commit a native checkpoint. While pending,
clients retain previously committed public state; retry returns the existing
receipt, and crash recovery restores the last committed checkpoint.

Combat pickup has its own opt-in and permits only the active player's own
normal turn (not interrupts or parallel contexts). Original AP costs apply.
No forced turn/clock advance. Not supported: locks, traps, switches, stack or
choice-menu contents, arbitrary inventory transfer, generic Ctrl/hit-test UI,
actual combat interrupts, parallel contexts or a campaign-wide playthrough.

## Capability flags
Host flags: SOURCREAM_COOP_CONTAINER_VIEW_PROOF,
SOURCREAM_COOP_CONTAINER_ACTION_PROOF, SOURCREAM_COOP_CONTAINER_PICKUP_PROOF,
SOURCREAM_COOP_CONTAINER_COMBAT_PICKUP_PROOF. They remain off unless explicitly
enabled with required original session/projection/action capabilities.
Native QA authoring/load functions require compile-time
SC13_CONTAINER_ASSET_FIXTURE_QA and explicit runtime guards. Do not build
production with this QA flag. No original assets, maps or saves are supplied.

## Reproducible test scope
- Native original unit suite: 184/184; C# container contracts: 62/62;
  JS projection/shortcut suite: 25/25.
- Authored disposable genuine original P16 fixture: own FOV/roof/wall checks,
  original closed/open structure swap, original native save/reload.
- Distinct loopback protocol and real two-browser synthetic tests: B ACK,
  original adjacent opening, synthetic singleton item pickup, owner scope,
  dropped reply retry and restart. No contents before original callback.
- Two eligible independent actors, race, crash before checkpoint: one durable
  collector, no replay duplication or speculative event publication.
- Actual native SessionWorker combat (not browser combat): original AP 20→17
  open→14 pickup, unchanged initiative round/index, other AP and strategic
  clock; wrong-owner/turn/interrupt-flag/stale request, retry and restart.
  Insufficient AP and capacity refusal have component tests; not full browser
  combat tests. These are separate disposable synthetic tests, not claims of
  full campaign or fully supported combat interruption behavior.

Use the existing native project test commands with an isolated HOME and the
build output as working directory. To reproduce a synthetic session, manually
create a dedicated disposable QA directory with marker
SC13-DISPOSABLE-CONTAINER-QA containing exactly that text and a newline.
Create the synthetic map/radar/seed with the compiled QA authoring fixture;
keep the generated files inside that QA root. Never use a personal/campaign
save. Run web/container-contract-tests/verify-session-fixture.py with its
explicit dll, wasm, engine, game, map, radar, seed, qa_parent and SHA256
arguments (see --help). Add --browser, --pickup, --race, --crash-before,
--combat or --combat-pickup only in the supported combinations. The fixture
checks source hashes, seed metadata, loopback isolation and exact VFS override;
no fallback to a campaign map. It leaves only local test artifacts, not
publishable outputs. Allocate sufficient disk space; it fail-closes on low
space. C# and JS contract tests require no game assets.
