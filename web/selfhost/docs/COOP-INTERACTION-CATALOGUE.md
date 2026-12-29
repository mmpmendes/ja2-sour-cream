# Original tactical interaction catalogue and multiplayer detection

Scope: catalogue of original game mechanisms found by reading source and
following normal authenticated player views. This is a design/diagnostic
record, **not an implementation of new generic commands**. Do not equate
every drawn prop, item or door with an OPENABLE container.

## Original cursor/input routing

| Input | Original meaning | Multiplayer implication |
|---|---|---|
| Normal movement cursor | `Turn_Based_Input.cc:HandleMoveModeInteractiveClick` first handles eligible visible vehicles and actors; then original interactive sprite and visible item pool. `Handle_UI.cc:UIHandleMOnTerrain` can switch to hand after hovering an actual visible item pool for 1500 ms. | Same original context feedback; no speculation from local map. Ordinary clicks continue to use authenticated movement; future object interaction is explicit. |
| Hold Ctrl | `Turn_Based_Input.cc:GetPolledKeyboardInput`: switches to `HC_ON_TERRAIN`/HANDCURSOR; release returns `M_ON_TERRAIN`. Used by realtime input as well. `HandleHandCursorClick` prioritizes eligible vehicle, visible enemy interaction, visible item pool, then sprite. | Restore local hand-cursor affordance using authorized owner view; **hover is read-only**. Do not execute a movement, item pickup or switch merely by hover. |
| Alt | Original `MOVE_MODE` sets `gUIUseReverse` and replots movement while held, resets on release. Not a generic object-discovery button. | Existing co-op Alt-click subset selection is a separate extension. Preserve its meaning on merc cards; design a nonconflicting terrain reverse-movement control instead of using Alt as a reveal cheat. |
| Shift | Original `InternalGetCurInteractiveTile` rejects interactive target while Shift held; path/plot variants also use Shift. | Do not treat Shift as an all-map scan or interactability override. |
| Talk/action cursor or held tool | Original actor validity, held item class and cursor-specific target validation. | Separate typed commands with original ownership, action points and engine checks; not generic container open. |

Original sprite detection: `Interactive_Tiles.cc:LogMouseOverInteractiveTile`
uses `GetLevelNodeScreenRect`, ETRLE nontransparent pixel collision
`RefinePointCollisionOnStruct`, then `RefineLogicOnStruct`. It chooses the
highest eligible sprite bottom. `ConditionalGetCurInteractiveTileGridNoAndStructure`
returns grid and exact structure; default variant rejects HASITEMONTOP.
`RefineLogicOnStruct` rejects cached animation nodes, missing STRUCTURE,
wrong flag, unsuitable robot, invisible doors, roof-hidden structure, and
applies special door/switch logic. Normal/OK hand feedback comes from
`GetInteractiveTileCursor`. **Screen-to-ground grid alone is not a sprite
hit:** the crate at visually selected pixels mapped to ground grid 11448
or 11449 but exact opaque sprite base 11610 in the QA proof.

## Concrete detection/action classes

| Original object | Original detection and action | Current co-op status and missing gate |
|---|---|---|
| **Ordinary door** | `STRUCTURE_ANYDOOR`, original door visibility `Keys.cc:MercSeesDoor / CoopObservedDoorStates` (nearby adjacency/LOS); Ctrl hand can detect open doors even when ordinary snap would not. `FindAdjacentGridExAdvanced`, AP/breath, original door lock/trap UI/animation -> `HandleDoorChangeFromGridNo`. | D owner-projection + sprite/renderer acknowledgement implemented and **real QA observed open doors 11288, 10970, 11296, 10974** through normal player navigation. Original door action proof exists for hostile real-time/turn-based modes; neutral exploration opening/closing remains missing (UI hidden when not hostile). Do not expose hidden lock/trap details or auto-unlock. |
| **Crate/cabinet/ordinary container** | `STRUCTURE_OPENABLE` non-door, non-switch; unique ground base, valid partner. Original sprite hit-test and hand cursor; ordinary `FindAdjacentGridEx` -> `StartInteractiveObject` (MERC_OPENSTRUCT) -> `InteractWithOpenableStruct` -> original action callback; only callback changes visibility, swap partner, original sounds/story. | Experimental B default-off; genuine fixture visibility, native original opening, receipt and persistence proved. Restricted L singleton pickup proved separately. Structural vs item FOV remains separate; never relax G. |
| **Wall switch / mechanism** | `STRUCTURE_SWITCH` gets distinct orientation/visibility test in `RefineLogicOnStruct`; normal hand click intentionally ignores item pools here. `HandleStructChangeFromGridNo` after swap calls `ActivateSwitchInGridNo`, not ordinary loot reveal. Separate item-pool SWITCH can prompt via original UI. | Not implemented as B; must be separate typed target, original effect checkpoint and story/remote trigger validation. Never pre-disclose switch frequency/action, bypass trap or auto-trigger. |
| **Object with item on top** | `STRUCTURE_HASITEMONTOP` flag is employed by the original sprite/hand flow and can change with placement/removal. Default get-interactive rejects it to prioritize proper item interaction; Ctrl path uses conditional variant, visible pool and exact Z level. | Existing G is visible items only. Do not expose HASITEMONTOP as a public clue to a hidden item; use authorized visible G (or generic unavailable), route visible item interaction separately from B. |
| **Ground / visible item pool** | `GetItemPool`, `IsItemPoolVisible`, `AnyItemsVisibleOnLevel`; `HandleHandCursorClick` and normal movement click use visible pool, original fit/AP/actor checks, `SoldierPickupItem` -> `AdjustGridNoForItemPlacement` -> original animation and `SoldierGetItemFromWorld`. Original explicit search also may discover hidden items at a location (no pre-disclosure). | G owner projection and existing limited selected-pocket/same-grid pickup/drop/money proof exist. Restricted ordinary singleton pickup from admitted open B proved; general trap/menu/stack interaction remains pending. No query may return hidden pool count, item identity, trap or ownership. Original blind-search as later explicit action, not hover. |
| **Vehicle** | Visible actor recognized by `OK_ENTERABLE_VEHICLE`, `OKUseVehicle`; `CheckForAndHandleHandleVehicleInteractiveClick` checks occupants (normal move mode refuses occupied), sweet spot route/AP, then MERC_ENTER_VEHICLE / `PutSoldierInVehicle`. | Separate vehicle identity/state/ownership & reservation; strategic vehicle reservation exists; full tactical enter/exit authority/seat validation remains separate. Never infer occupancy of unobserved vehicles. |
| **NPC / actor interaction** | `IsValidTalkableNPC`, original talk cursor, LOS/range and AP; `UIHandleTOnTerrain` / talk route, `MERC_TALK`; interaction with visible enemy is separately processed as original steal attempt. | Named visible contact projection, original story/NPC dialogue actions exist in bounded proofs. Keep NPC selection, dialogue choices and enemy steal separate; no cross-owner merc control or foreign inventory exposure. |
| **Wire fence / wirecutters** | `UI_Cursors.cc:HandleWirecutterCursor`, `IsCuttableWireFenceAtGridNo` (ground, actual structure), selected WIRECUTTERS; `Handle_Items.cc` validates original adjacent adjusted target, path and AP -> MERC_CUTFFENCE / animation -> `CutWireFence`. | Separate tool-specific capability not part of B; needs owner-visible fence, held tool, original route/AP, durable geometry change and other owners' revocation tests. Fence-jump is movement, not container. |
| **Repair / refuel / first aid / sample collection** | `UIHandleUIMovementCursor` / `UI_Cursors.cc` distinguish tool/target; `IsRepairableStructAtGridNo`, `GetRefuelableStructAtGridNo`, original AP/stance/sweet spot, toolkit/gas can/medical kit/jar distinct callbacks. | Existing aid combat proof and strategic repair services are their own systems. Additional tactical tool targets need separate visibility/ownership/consumption/receipt tests; do not classify as OPENABLE. |
| **Special exit, bomb/trap or scripted device** | Original exit-grid, bomb and dialogue/story handlers. Real switches can change remote state, item actions can prompt/trigger hazards. | Exit-grid proof exists; hazard detection/defusing and scripted mechanism interactions are separate and must never leak unknown hazards/location/state in generic hover. |

A drawn chest or crate is not proof of an interaction. QA on the actual
east-side ruined house found first crate sprite base 11610 with original
opaque ETRLE collision, no OPENABLE flag, and native authorized structural
ray positive but no-openable; second visual box had no confirmed interactive
hit. The correct result is no B. Do not make props openable to make a test
pass; locate genuine original interactive art.

## Proposed common *detection* pipeline (not a common gameplay callback)

1. **Client intent:** local held Ctrl/normal cursor/tool mode and selected
   owned merc, exact pointer hit on the original rendered sprite (not mere
   grid estimate). Use existing local renderer for coordinates and cursor
   shape; UI by default offers only existing authenticated D/G/B-contact
   records already authorized. For generic new classes, no local hidden-map
   scan or full inventory of objects. A QA-only hit-test is not a public API.
2. **Bounded authority query (future):** explicit candidate handle/grid /
   original sprite type and selected profile, authenticated owner, sector,
   epoch, generation, tactical revision; rate limit, reject stale or
   unauthorized. The server independently checks original visibility for the
   actor and only inspects the exact admitted structure. Reply is a typed
   affordance (e.g. door, ordinary-container, switch, visible-item, vehicle,
   NPC, tool-target) if already visible and actionable, otherwise generic
   unavailable — never distinguish hidden existing object vs absent object
   for an unobserved target.
3. **Separate geometry from contents:** original directional FOV traversal
   may reach a diagonal blocking structure where `groundTiles` refuses
   revealing item pools. QA's optional `structureTiles` demonstrated this
   difference (and wall/rear exclusions). Do not use it to reveal G or
   broadcast B automatically. To validate a future separate B structural
   admission, require exact original OPENABLE ground base/partner, original
   sprite hit/room visibility and current owner structural FOV (no shared
   historical room flags as authority, no through closed walls/doors/roof).
   Positive and negative real tests are still required.
4. **UI feedback only:** original hand/OK hand and existing tactical style;
   show generic affordance and, when provably possible, normal path/approach
   and original AP preview. No hidden lock, trap, switch frequency, item
   count or NPC private stats. Show visible G pickup before ordinary structure
   where original UI would prioritize item pool; switches are excluded.
   Ctrl release restores movement, and Alt terrain remains separate from
   Alt-click own-group selection. Interactions unavailable in a game phase
   are disabled, not silently simulated.
5. **Explicit action (later):** fresh typed command with authority ownership,
   visibility, same actor/target/revision checks, original path/adjacency/AP
   and callback. No common synthetic open/pickup/mutate function. Each class
   has distinct receipt, conservation/ownership, original callback effects,
   render/checkpoint and recovery assertions. Nobody controls another
   player's merc. No auto action merely from mouseover; no replay/double
   application. Opening and pickup in separate original stages.

## Test matrix for future generic feedback

- Normal hover + Ctrl held/released: exact original interactive sprite vs
  noninteractive opaque prop, overlap and offset. Shift suppression; Alt
  reverse path distinct from group select. Original open door hand-mode
  semantics; door visible owner vs peer, roof-hidden/wall/closed obstruction,
  current directional view vs remembered static room art.
- Ordinary original openable box with known rendered original art, valid
  partner; visible owner/current original FOV; positive B then revocation
  after moving away/observer/reconnect, no content until original callback.
  Synthetic structural/item distinction tests already pass, but genuine
  original-art OPENABLE projection fixture remains required.
- Switch, HASITEMONTOP + visible item, hidden item, ordinary floor loot,
  roof and other levels, same grid multiple structures, destroyed partner,
  ambiguous/exact sprite hit. The absence of publicly visible G must not
  leak whether an underlying hidden item exists.
- Known visible doors, vehicle and NPC; empty vs inaccessible target,
  cuttable fence only with owned tool, wrong actor/realm/revision and
  unauthorized peer. G/P/private equip, AP and inventory unchanged by
  detection. Original callback and receipt tests separate from cursor.
- No deployment until both runtime owner+renderer and negative visibility
  gates verified. Protocol caps, epochs, snapshot/delta revocation and no
  cross-owner/observer private data.

### Productive genuine-container fixture

Do not inspect hidden campaign map placement to find an OPENABLE instance.
Construct a
small isolated fixture using the game's own tile **resource catalogue**,
which is independent of campaign placement. Original
`Tile_Surface.cc:LoadStructureFile` reads JSD database definitions; original
`TileDat.h / GetTileIndexFromTypeSubIndex` and `WorldMan.h:AddStructToHead`
can select/place a genuine original interactive tile in a fabricated
test-only world. Choose an original tile definition with OPENABLE,
ordinary/non-switch/non-door, actual valid partner; construct one known
closed crate and one open variant plus wall/door/roof negative controls
through original map/tile APIs. Use only owned local resources read-only,
no original campaign map editing or assets republish. Exact known fixture
cells are recorded by construction. The two native and matching WASM
replicas should load the same separately created fixture and validate B
positive/revoked/owner independence before original opening/pickup gates.
This fixture has now passed native structural visibility, original opening,
pickup and original save/reload gates; actual two-browser real-time acceptance
also passed. See COOP-CONTAINER-IMPLEMENTATION.md for the bounded scope.
Generic cursor integration remains separate.
