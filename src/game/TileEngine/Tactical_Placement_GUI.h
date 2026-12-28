#ifndef __TACTICAL_PLACEMENT_GUI_H
#define __TACTICAL_PLACEMENT_GUI_H

#include "JA2Types.h"
#include <vector>


void InitTacticalPlacementGUI();
void TacticalPlacementHandle(void);
// First proof only: the sole participating owner may explicitly choose the
// original Spread and Done buttons. Never auto-place another owner's units.
bool CoopSpreadOwnedPlacement(int slot);
// The normal Spread/Done action is allowed for the exact set of owners
// that have individually chosen automatic placement.
bool CoopSpreadApprovedPlacement(int ownersMask);
// Opt-in original group-placement proof, using each original group’s legal entry anchor.
bool CoopGroupApprovedPlacement(int ownersMask);
// Original prebattle legal entry anchors, limited to each member's own
// insertion side; no enemy or concealed tactical state is exported.
struct CoopPlacementOfferRow {int owner,profile,group,side;GridNo current;std::vector<GridNo> choices;};
struct CoopPlacementSelection {int owner,profile;GridNo grid;};
bool CoopPrepareManualPlacement(int ownersMask,std::vector<CoopPlacementOfferRow>& rows);
bool CoopApplyManualPlacement(int ownersMask,const std::vector<CoopPlacementSelection>& selection);


void HandleTacticalPlacementClicksInOverheadMap(INT32 reason);

extern BOOLEAN gfTacticalPlacementGUIActive;
extern BOOLEAN gfEnterTacticalPlacementGUI;

extern SOLDIERTYPE *gpTacticalPlacementSelectedSoldier;
extern SOLDIERTYPE *gpTacticalPlacementHilightedSoldier;

//Saved value.  Contains the last choice for future battles.
extern UINT8	gubDefaultButton;

extern BOOLEAN gfTacticalPlacementGUIDirty;
extern BOOLEAN gfValidLocationsChanged;
extern SGPVObject* giMercPanelImage;

#endif
