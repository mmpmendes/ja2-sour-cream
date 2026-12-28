#ifndef __MERCS_ACCOUNT_H
#define __MERCS_ACCOUNT_H

#include "Types.h"
#include "JA2Types.h"

void EnterMercsAccount(void);
void ExitMercsAccount(void);
void HandleMercsAccount(void);
void RenderMercsAccount(void);

UINT32 CalculateHowMuchPlayerOwesSpeck(void);

// Pay precisely one original outstanding profile bill.
INT32 CoopMercBill(ProfileID pid);
bool CoopMercPayBill(ProfileID pid,INT32 expectedCharge);

#endif
