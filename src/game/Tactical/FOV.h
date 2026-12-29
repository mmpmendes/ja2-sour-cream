#ifndef __FOV_H
#define __FOV_H

#include "JA2Types.h"
#include <vector>

void RevealRoofsAndItems(SOLDIERTYPE* pSoldier, BOOLEAN fShowLocators);
// structureTiles is an optional QA-only comparison of original directional traversal.
// It is not item admission (groundTiles), nor currently used for public B.
struct CoopObservedVisibility {std::vector<int> rooms,groundTiles,structureTiles;};
CoopObservedVisibility CoopQueryObservedVisibility(SOLDIERTYPE* soldier,bool inspectStructures=false);
#if defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
void CoopReplicaSuppressLocalFov(bool enabled);
#endif

void ClearSlantRoofs( void );
void AddSlantRoofFOVSlot( INT16 sGridNo );
void ExamineSlantRoofFOVSlots(void);

#endif
