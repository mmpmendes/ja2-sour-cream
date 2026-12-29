#pragma once

// SC-13: original prone-look animation completion, not a gameplay rule.
// A bridge-owned stale UI flag can be normalized only with every independent
// item of the original engine's completion evidence; otherwise fail closed.
namespace CoopRealtimeProneLook
{
struct CompletionEvidence
{
    bool acceptedRealtimeProneLook;
    bool observedOriginalProneDown;
    bool sameOwnerAndActor;
    bool sameRealtimePhaseAndClock;
    bool withinOriginalTimeout;
    bool originalFlagStillPending;
    bool originalDesiredDirectionReached;
    bool originalProneAnimationSettled;
    bool originalPendingFieldsSettled;
    bool originalPathSettled;
    bool originalPathIndexCleared;
    bool originalPathDataCleared;
    bool originalMovementNotDelayed;
    bool actorStateConserved;
    bool originalSceneSettled;
};

// EVENT_InitNewSoldierAnim(PRONE) records the current desired height.
// The original stance-completion callback treats desired==current as
// reached, just like NO_DESIRED_HEIGHT. This is not a pending new stance.
constexpr bool originalProneHeightReached(int current,int desired,int prone,int noDesired)
{
    return current==prone&&(desired==noDesired||desired==current);
}

constexpr bool canNormalize(const CompletionEvidence& e)
{
    return e.acceptedRealtimeProneLook&&e.observedOriginalProneDown&&
        e.sameOwnerAndActor&&e.sameRealtimePhaseAndClock&&e.withinOriginalTimeout&&e.originalFlagStillPending&&
        e.originalDesiredDirectionReached&&e.originalProneAnimationSettled&&
        e.originalPendingFieldsSettled&&e.originalPathSettled&&e.originalPathIndexCleared&&
        e.originalPathDataCleared&&e.originalMovementNotDelayed&&e.actorStateConserved&&e.originalSceneSettled;
}
}
