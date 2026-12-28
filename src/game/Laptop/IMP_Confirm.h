#ifndef __IMP_CONFIRM_H
#define __IMP_CONFIRM_H

#include "Types.h"
#include "JA2Types.h"

void EnterIMPConfirm( void );
void RenderIMPConfirm( void );
void ExitIMPConfirm( void );
void HandleIMPConfirm( void );
ProfileID ConfirmCompiledIMPCharacter();

void ResetIMPCharactersEyesAndMouthOffsets( UINT8 ubMercProfileID );

#endif
