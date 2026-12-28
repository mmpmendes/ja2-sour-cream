#ifndef _IMP_PERSOANLITY_QUIZ_H
#define _IMP_PERSOANLITY_QUIZ_H

#include "Types.h"
#include <cstddef>

void EnterIMPPersonalityQuiz( void );
void RenderIMPPersonalityQuiz( void );
void ExitIMPPersonalityQuiz( void );
void HandleIMPPersonalityQuiz( void );

bool CompileIMPQuizChoices(const INT32* answers, std::size_t count);

void BltAnswerIndents( INT32 iNumberOfIndents );

extern INT32 giCurrentPersonalityQuizQuestion;
extern INT32 iCurrentAnswer;

#endif
