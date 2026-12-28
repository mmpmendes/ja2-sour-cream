#ifndef _STRATEGIC_TURNS_H
#define _STRATEGIC_TURNS_H


void StrategicTurnsNewGame(void);
void HandleStrategicTurn(void);

void SyncStrategicTurnTimes(void);
// One original tactical heartbeat during a cooperative, clock-frozen wait.
// Never enabled in ordinary singleplayer, and never during a combat round.
void CoopStartRealtimeWaitTick();
bool CoopRealtimeWaitTickDone();
void CoopSuspendRealtimeWaitTick();
void CoopCancelRealtimeWaitTick();

void HandleStrategicTurnImplicationsOfExitingCombatMode( void );

#endif
