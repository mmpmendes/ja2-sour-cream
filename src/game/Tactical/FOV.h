#ifndef __FOV_H
#define __FOV_H

#include "JA2Types.h"
#include <vector>

void RevealRoofsAndItems(SOLDIERTYPE* pSoldier, BOOLEAN fShowLocators);
struct CoopObservedVisibility {std::vector<int> rooms,groundTiles;};
CoopObservedVisibility CoopQueryObservedVisibility(SOLDIERTYPE* soldier);
#if defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
void CoopReplicaSuppressLocalFov(bool enabled);
#endif

void ClearSlantRoofs( void );
void AddSlantRoofFOVSlot( INT16 sGridNo );
void ExamineSlantRoofFOVSlots(void);

#endif
