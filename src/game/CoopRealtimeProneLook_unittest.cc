#include "CoopRealtimeProneLook.h"
#include "gtest/gtest.h"

namespace
{
using CoopRealtimeProneLook::CompletionEvidence;
using CoopRealtimeProneLook::canNormalize;

constexpr CompletionEvidence complete{true,true,true,true,true,true,true,true,true,true,true,true,true,true,true};

// Each individual gate must fail closed even when all other evidence is true.
constexpr bool everyGateRequired()
{
    constexpr bool CompletionEvidence::* required[]{
        &CompletionEvidence::acceptedRealtimeProneLook,
        &CompletionEvidence::observedOriginalProneDown,
        &CompletionEvidence::sameOwnerAndActor,
        &CompletionEvidence::sameRealtimePhaseAndClock,
        &CompletionEvidence::withinOriginalTimeout,
        &CompletionEvidence::originalFlagStillPending,
        &CompletionEvidence::originalDesiredDirectionReached,
        &CompletionEvidence::originalProneAnimationSettled,
        &CompletionEvidence::originalPendingFieldsSettled,
        &CompletionEvidence::originalPathSettled,
        &CompletionEvidence::originalPathIndexCleared,
        &CompletionEvidence::originalPathDataCleared,
        &CompletionEvidence::originalMovementNotDelayed,
        &CompletionEvidence::actorStateConserved,
        &CompletionEvidence::originalSceneSettled
    };
    for(auto gate:required){
        auto e=complete;e.*gate=false;
        if(canNormalize(e))return false;
    }
    return true;
}
static_assert(canNormalize(complete));
static_assert(!canNormalize({}));
static_assert(everyGateRequired());
}

TEST(CoopRealtimeProneLookTest, NormalizesOnlyCompletedOriginalRealtimeProneLook)
{
    EXPECT_TRUE(canNormalize(complete));
    EXPECT_FALSE(canNormalize({}));
    EXPECT_TRUE(everyGateRequired());
}

TEST(CoopRealtimeProneLookTest, ExistingPaidCombatLookNeverUsesRecoveryException)
{
    auto e=complete;
    e.acceptedRealtimeProneLook=false;
    e.sameRealtimePhaseAndClock=false;
    e.actorStateConserved=false; // original paid turn may legitimately consume AP
    EXPECT_FALSE(canNormalize(e));
}

TEST(CoopRealtimeProneLookTest, OriginalArrivalClearsPathAndTileWait)
{
    auto e=complete;e.originalPathIndexCleared=false;EXPECT_FALSE(canNormalize(e));
    e=complete;e.originalPathDataCleared=false;EXPECT_FALSE(canNormalize(e));
    e=complete;e.originalMovementNotDelayed=false;EXPECT_FALSE(canNormalize(e));
    EXPECT_TRUE(canNormalize(complete));
}

TEST(CoopRealtimeProneLookTest, OriginalReachedProneHeightIsNotPendingStance)
{
    using CoopRealtimeProneLook::originalProneHeightReached;
    constexpr int prone=1,crouch=3,stand=6,noDesired=255;
    EXPECT_TRUE(originalProneHeightReached(prone,prone,prone,noDesired));
    EXPECT_TRUE(originalProneHeightReached(prone,noDesired,prone,noDesired));
    EXPECT_FALSE(originalProneHeightReached(prone,crouch,prone,noDesired));
    EXPECT_FALSE(originalProneHeightReached(prone,stand,prone,noDesired));
    EXPECT_FALSE(originalProneHeightReached(crouch,crouch,prone,noDesired));
    EXPECT_FALSE(originalProneHeightReached(stand,noDesired,prone,noDesired));
}

TEST(CoopRealtimeProneLookTest, ReachedProneHeightCannotBypassPendingOrCombatGuards)
{
    using CoopRealtimeProneLook::originalProneHeightReached;
    EXPECT_TRUE(originalProneHeightReached(1,1,1,255));
    auto e=complete;e.originalPendingFieldsSettled=false;
    EXPECT_FALSE(canNormalize(e));
    e=complete;e.observedOriginalProneDown=false;
    EXPECT_FALSE(canNormalize(e));
    e=complete;e.originalPathDataCleared=false;
    EXPECT_FALSE(canNormalize(e));
    e=complete;e.sameRealtimePhaseAndClock=false;
    EXPECT_FALSE(canNormalize(e));
    e=complete;e.sameOwnerAndActor=false;
    EXPECT_FALSE(canNormalize(e));
    e=complete;e.originalPendingFieldsSettled=originalProneHeightReached(1,3,1,255);
    EXPECT_FALSE(canNormalize(e));
}
