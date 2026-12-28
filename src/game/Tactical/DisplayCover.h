#ifndef _DISPLAY_COVER__H_
#define _DISPLAY_COVER__H_

#include "JA2Types.h"
#include <vector>


void DisplayCoverOfSelectedGridNo(void);
void RemoveCoverOfSelectedGridNo(void);

void DisplayRangeToTarget(SOLDIERTYPE* pSoldier, INT16 sTargetGridNo);


void RemoveVisibleGridNoAtSelectedGridNo(void);
void DisplayGridNoVisibleToSoldierGrid(void);

void ChangeSizeOfDisplayCover( INT32 iNewSize );

void ChangeSizeOfLOS( INT32 iNewSize );

#if (!defined(__EMSCRIPTEN__) && !defined(__ANDROID__)) || (defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT))
UINT8 CoopOriginalKnownCoverColourForProof(const SOLDIERTYPE* soldier, INT16 grid, INT8 stance, const std::vector<const SOLDIERTYPE*>& admitted);
#endif

#if !defined(__EMSCRIPTEN__) && !defined(__ANDROID__)
UINT8 CoopVirtualEmptyTileSightColour(const SOLDIERTYPE* soldier, INT16 grid);
UINT8 CoopOriginalEmptyTileSightColourForProof(const SOLDIERTYPE* soldier, INT16 grid);
#endif

// Presentation only: render already-authorized cover/LOS colours in the
// isolated browser replica, without invoking the original tactical queries.
#if defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
void CoopReplicaCoverTile(INT16 grid, UINT8 colour, bool add);
UINT8 CoopReplicaVirtualSightColour(const SOLDIERTYPE* soldier, INT16 grid, UINT8 range);
#endif

#endif
