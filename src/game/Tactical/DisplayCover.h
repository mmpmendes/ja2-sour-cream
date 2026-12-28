#ifndef _DISPLAY_COVER__H_
#define _DISPLAY_COVER__H_

#include "JA2Types.h"


void DisplayCoverOfSelectedGridNo(void);
void RemoveCoverOfSelectedGridNo(void);

void DisplayRangeToTarget(SOLDIERTYPE* pSoldier, INT16 sTargetGridNo);


void RemoveVisibleGridNoAtSelectedGridNo(void);
void DisplayGridNoVisibleToSoldierGrid(void);

void ChangeSizeOfDisplayCover( INT32 iNewSize );

void ChangeSizeOfLOS( INT32 iNewSize );

// Presentation only: render already-authorized cover/LOS colours in the
// isolated browser replica, without invoking the original tactical queries.
#if defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
void CoopReplicaCoverTile(INT16 grid, UINT8 colour, bool add);
#endif

#endif
