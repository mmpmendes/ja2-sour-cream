#include "CoopInitiative.h"
#include <algorithm>
#include <set>
#include <stdexcept>
#include <numeric>

namespace CoopInitiative {
namespace {
uint64_t mix(uint64_t x) noexcept {
    x+=0x9e3779b97f4a7c15ULL;
    x=(x^(x>>30))*0xbf58476d1ce4e5b9ULL;
    x=(x^(x>>27))*0x94d049bb133111ebULL;
    return x^(x>>31);
}
uint32_t key(Kind kind,uint8_t id) noexcept {
    return (uint32_t(kind)<<8)|id;
}
}
std::vector<Turn> Order(uint64_t seed,uint32_t encounter,uint32_t round,const std::vector<Participant>& participants){
    if(encounter==0||round==0||participants.size()>32)throw std::invalid_argument("initiative scope");
    std::set<uint32_t> seen;std::vector<Turn> result;
    for(const auto& p:participants){
        if((p.kind!=Kind::Player&&p.kind!=Kind::EnemyFaction&&p.kind!=Kind::AlliedFaction)||
           (p.kind==Kind::Player?(p.id==0||p.id>10):p.id>4)||p.effectiveAgility.size()>200||
           !seen.insert(key(p.kind,p.id)).second||std::any_of(p.effectiveAgility.begin(),p.effectiveAgility.end(),[](auto n){return n>100;}))
            throw std::invalid_argument("initiative participant");
        if(p.effectiveAgility.empty())continue;
        const auto sum=std::accumulate(p.effectiveAgility.begin(),p.effectiveAgility.end(),uint32_t{0});
        const auto tie=mix(seed^mix((uint64_t(encounter)<<32)|round)^mix(key(p.kind,p.id)));
        result.push_back({p.kind,p.id,sum,static_cast<uint32_t>(p.effectiveAgility.size()),tie});
    }
    std::sort(result.begin(),result.end(),[](const auto& a,const auto& b){
        const auto left=uint64_t(a.sum)*b.count,right=uint64_t(b.sum)*a.count;
        if(left!=right)return left>right;
        if(a.tie!=b.tie)return a.tie>b.tie;
        return key(a.kind,a.id)<key(b.kind,b.id);
    });
    return result;
}
}

#ifdef WITH_UNITTESTS
#include "gtest/gtest.h"
#include "CoopRoundState.h"
using CoopInitiative::Kind;
using CoopInitiative::Participant;

TEST(CoopInitiativeTest,InterleavesActorsAndFactionsByExactMean)
{
    const std::vector<Participant> p{{Kind::Player,1,{80,81}},{Kind::Player,2,{80}},{Kind::EnemyFaction,1,{100,62}},
        {Kind::EnemyFaction,2,{75,85}},{Kind::Player,3,{}}};
    auto turns=CoopInitiative::Order(123,1,1,p);
    ASSERT_EQ(4u,turns.size());
    EXPECT_EQ(Kind::EnemyFaction,turns[0].kind);EXPECT_EQ(1,turns[0].id);
    EXPECT_EQ(Kind::Player,turns[1].kind);EXPECT_EQ(1,turns[1].id);
    EXPECT_EQ(161u,turns[1].sum);EXPECT_EQ(2u,turns[1].count);
    EXPECT_EQ(80u*turns[2].count,turns[2].sum);
    EXPECT_EQ(80u*turns[3].count,turns[3].sum);
}
TEST(CoopInitiativeTest,DeterministicTiesIndependentOfInputOrder)
{
    std::vector<Participant> p{{Kind::Player,1,{60}},{Kind::Player,2,{30,90}},{Kind::EnemyFaction,1,{60}},
        {Kind::EnemyFaction,2,{60}},{Kind::AlliedFaction,3,{60}}};
    const auto expected=CoopInitiative::Order(0x9af12,3,7,p);
    std::reverse(p.begin(),p.end());
    EXPECT_EQ(expected,CoopInitiative::Order(0x9af12,3,7,p));
    EXPECT_EQ(expected,CoopInitiative::Order(0x9af12,3,7,p));
    EXPECT_NE(expected,CoopInitiative::Order(0x9af12,3,8,p));
    EXPECT_NE(expected,CoopInitiative::Order(0x9af12,4,7,p));
}
TEST(CoopInitiativeTest,BoundedParticipantsAndObserverExcluded)
{
    std::vector<Participant> p;
    for(uint8_t i=1;i<=10;++i)p.push_back({Kind::Player,i,std::vector<uint8_t>(i,80)});
    p[6].effectiveAgility.clear();p.push_back({Kind::EnemyFaction,1,{90}});
    const auto turns=CoopInitiative::Order(55,1,1,p);
    ASSERT_EQ(10u,turns.size());EXPECT_EQ(Kind::EnemyFaction,turns.front().kind);
    EXPECT_TRUE(std::none_of(turns.begin(),turns.end(),[](const auto& t){return t.kind==Kind::Player&&t.id==7;}));
}
TEST(CoopInitiativeTest,RejectsDuplicateInvalidValuesAndScope)
{
    EXPECT_THROW(CoopInitiative::Order(1,0,1,{}),std::invalid_argument);
    EXPECT_THROW(CoopInitiative::Order(1,1,0,{}),std::invalid_argument);
    EXPECT_THROW(CoopInitiative::Order(1,1,1,{{Kind::Player,1,{100}},{Kind::Player,1,{50}}}),std::invalid_argument);
    EXPECT_THROW(CoopInitiative::Order(1,1,1,{{Kind::Player,11,{100}}}),std::invalid_argument);
    EXPECT_THROW(CoopInitiative::Order(1,1,1,{{Kind::EnemyFaction,1,{101}}}),std::invalid_argument);
}
TEST(CoopRoundState,CheckpointAndNextRoundPreserveDeterministicCursor)
{
    using namespace CoopRounds;
    State s;s.enabled=true;s.seed=42;
    const std::vector<Participant> round1={{Kind::Player,1,{50}},{Kind::Player,2,{80}},{Kind::EnemyFaction,1,{60,60}}};
    s.start(round1);ASSERT_EQ(s.current().id,2);ASSERT_TRUE(s.advance());ASSERT_EQ(s.current().kind,Kind::EnemyFaction);
    auto restored=State::decode(s.encode(),42);EXPECT_EQ(restored.encode(),s.encode());EXPECT_TRUE(restored.advance());EXPECT_EQ(restored.current().id,1);EXPECT_FALSE(restored.advance());
    restored.nextRound({{Kind::Player,1,{90}},{Kind::Player,2,{40}},{Kind::EnemyFaction,1,{60}}});
    EXPECT_EQ(restored.round,2u);EXPECT_EQ(restored.current().id,1);EXPECT_EQ(restored.current().kind,Kind::Player);
    EXPECT_THROW(State::decode(restored.encode(),43),std::invalid_argument);
    auto invalid=restored.encode();invalid.back()='x';EXPECT_THROW(State::decode(invalid,42),std::invalid_argument);
    restored.stop();EXPECT_EQ(State::decode(restored.encode(),42).encounter,1u);EXPECT_FALSE(restored.active());
}
#endif
