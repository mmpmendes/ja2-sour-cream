#ifndef __MERCS_FILES_H
#define __MERCS_FILES_H

#include "JA2Types.h"

void EnterMercsFiles(void);
void ExitMercsFiles(void);
void RenderMercsFiles(void);

// M.E.R.C. is a credit contract, not an upfront AIM purchase.
bool CoopMercHireAvailable(ProfileID pid);
bool CoopMercHire(ProfileID pid);

#endif
