#include "CoopRpcBudget.h"
#include "Finances.h"
#include <limits>

namespace CoopRpcBudget {
static_assert(DEPOSIT_FROM_GOLD_MINE==16&&DEPOSIT_FROM_SILVER_MINE==17&&
              FULL_MEDICAL_REFUND==19&&PARTIAL_MEDICAL_REFUND==20&&PAYMENT_TO_NPC==22,
              "Update the cooperative original payroll wire format.");

bool Wallet::valid() const noexcept {
    if(count<2||count>MaxPlayers||aggregate<0||treasury<0||percent<0||percent>100)return false;
    int64_t total=treasury;
    for(unsigned i=0;i<MaxPlayers;++i){
        if(personal[i]<0||(i>=count&&(active[i]||personal[i]))||(!active[i]&&personal[i]))return false;
        total+=personal[i];
    }
    return total==aggregate;
}
bool Wallet::operator==(const Wallet& r) const noexcept {
    return aggregate==r.aggregate&&treasury==r.treasury&&percent==r.percent&&count==r.count&&personal==r.personal&&active==r.active;
}
static bool credit(int32_t& balance,int64_t delta) noexcept {
    const auto next=int64_t(balance)+delta;
    if(next<0||next>std::numeric_limits<int32_t>::max())return false;
    balance=static_cast<int32_t>(next);return true;
}
static bool apply(Wallet& w,const Ownership& owners,const CoopFinanceJournal::Entry& row) noexcept {
    if(int64_t(w.aggregate)+row.amount!=row.after||row.after<0)return false;
    if(row.code==DEPOSIT_FROM_GOLD_MINE||row.code==DEPOSIT_FROM_SILVER_MINE){
        if(row.second||row.amount<=0)return false;
        unsigned activeCount=0;for(unsigned i=0;i<w.count;++i)if(w.active[i])++activeCount;
        if(!activeCount)return false;
        const int64_t common=int64_t(row.amount)*w.percent/100, pool=int64_t(row.amount)-common;
        if(!credit(w.treasury,common))return false;
        unsigned rank=0;
        for(unsigned i=0;i<w.count;++i)if(w.active[i]){
            const int64_t share=pool/activeCount+(rank++<unsigned(pool%activeCount)?1:0);
            if(!credit(w.personal[i],share))return false;
        }
    }else if(row.code==FULL_MEDICAL_REFUND||row.code==PARTIAL_MEDICAL_REFUND||row.code==PAYMENT_TO_NPC){
        if(row.second>=MaxProfiles)return false;
        const bool salary=row.code==PAYMENT_TO_NPC;
        const unsigned slot=(salary?owners.salaries:owners.refunds)[row.second];
        if(!slot||slot>w.count||!w.active[slot-1]||(salary?row.amount>=0:row.amount<0))return false;
        if(!credit(w.personal[slot-1],row.amount))return false;
    }else return false;
    w.aggregate=row.after;return w.valid();
}
std::optional<Wallet> replay(const Wallet& committed,const Ownership& owners,
    const std::vector<CoopFinanceJournal::Entry>& rows) noexcept {
    if(!committed.valid())return {};
    Wallet w=committed;
    for(const auto& row:rows)if(!apply(w,owners,row))return {};
    return w;
}
Decision canPay(const Wallet& committed,const Ownership& owners,
    const std::vector<CoopFinanceJournal::Entry>& rows,unsigned profile,int32_t due,
    int32_t originalAggregate) noexcept {
    if(profile>=MaxProfiles||due<=0)return Decision::Invalid;
    auto w=replay(committed,owners,rows);
    if(!w||w->aggregate!=originalAggregate)return Decision::Invalid;
    const auto slot=owners.salaries[profile];
    if(!slot||slot>w->count||!w->active[slot-1])return Decision::Invalid;
    return w->personal[slot-1]>=due?Decision::Allowed:Decision::Insufficient;
}
bool Session::accept(uint64_t nativeSave,uint64_t hostRevision,const Wallet& value,
    const Ownership& map,int32_t originalAggregate,bool journalEmpty) noexcept {
    if(!enabled||invalid)return false;
    if(ready&&nativeSave==save&&hostRevision==revision){
        // Identical pulse during original live events. The committed
        // baseline is immutable, independent of the current aggregate.
        if(!(committed==value)){invalid=true;return false;}
        return true;
    }
    if(!value.valid()||value.aggregate!=originalAggregate||!journalEmpty||
       (ready&&(nativeSave<save||hostRevision<=revision))){
        invalid=true;return false;
    }
    ready=true;save=nativeSave;revision=hostRevision;committed=value;owners=map;return true;
}
Decision Session::decide(unsigned profile,int32_t due,int32_t originalAggregate) noexcept {
    const auto d=enabled&&ready&&!invalid?canPay(committed,owners,CoopFinanceJournal::rows,profile,due,originalAggregate):Decision::Invalid;
    if(d==Decision::Invalid)invalid=true;
    return d;
}
}

#ifdef WITH_UNITTESTS
#include "gtest/gtest.h"
namespace {
using namespace CoopRpcBudget;
Wallet fixture(){
    Wallet w;w.aggregate=10000;w.treasury=9000;w.count=2;w.active[0]=w.active[1]=true;w.personal[1]=1000;return w;
}
Ownership owners(){
    Ownership o;o.salaries[61]=1;o.salaries[70]=2;o.refunds[38]=1;return o;
}
}
TEST(CoopRpcBudget,OwnFundsOnlyAndOrderedMineIncome){
    auto w=fixture();auto o=owners();
    EXPECT_EQ(Decision::Insufficient,canPay(w,o,{},61,1,10000));
    EXPECT_EQ(Decision::Allowed,canPay(w,o,{},70,1000,10000));
    std::vector<CoopFinanceJournal::Entry> rows{{17,0,120,203,10203}};
    EXPECT_EQ(Decision::Allowed,canPay(w,o,rows,61,77,10203));
    EXPECT_EQ(Decision::Insufficient,canPay(w,o,rows,61,78,10203));
    rows.push_back({22,61,121,-77,10126});
    auto replayed=replay(w,o,rows);ASSERT_TRUE(replayed);
    EXPECT_EQ(0,replayed->personal[0]);EXPECT_EQ(1076,replayed->personal[1]);EXPECT_EQ(9050,replayed->treasury);
    EXPECT_EQ(Decision::Insufficient,canPay(w,o,rows,61,1,10126));
    EXPECT_EQ(Decision::Invalid,canPay(w,o,rows,61,1,10203));
}
TEST(CoopRpcBudget,RefundBeforeSalaryAndNoCrossOwnerDebit){
    auto w=fixture();auto o=owners();
    std::vector<CoopFinanceJournal::Entry> rows{{19,38,120,100,10100},{22,61,121,-100,10000}};
    auto next=replay(w,o,rows);ASSERT_TRUE(next);EXPECT_EQ(0,next->personal[0]);EXPECT_EQ(1000,next->personal[1]);
    rows.push_back({22,61,121,-1,9999});EXPECT_FALSE(replay(w,o,rows));
    EXPECT_EQ(Decision::Invalid,canPay(w,o,{},59,1,10000));
    EXPECT_FALSE(replay(w,o,{{22,97,120,-100,9900}})); // SkyRider is not payroll
    EXPECT_FALSE(replay(w,o,{{22,61,120,10,10010}})); // never credits salary
    EXPECT_FALSE(replay(w,o,{{5,61,120,-1,9999}})); // unrelated purchase
}
TEST(CoopRpcBudget,ObserverExcludedAndInvalidSnapshotRejected){
    auto w=fixture();auto o=owners();
    w.active[0]=false;
    auto next=replay(w,o,{{16,0,120,203,10203}});ASSERT_TRUE(next);
    EXPECT_EQ(0,next->personal[0]);EXPECT_EQ(1153,next->personal[1]);EXPECT_EQ(9050,next->treasury);
    EXPECT_EQ(Decision::Invalid,canPay(w,o,{},61,1,10000));
    w.personal[0]=1;EXPECT_FALSE(replay(w,o,{}));
    w=fixture();w.aggregate=9999;EXPECT_FALSE(replay(w,o,{}));
    w=fixture();EXPECT_FALSE(replay(w,o,{{17,0,120,203,10204}}));
}
TEST(CoopRpcBudget,TenSlotsDeterministicRemainders){
    Wallet w;w.aggregate=100;w.treasury=100;w.count=10;w.active.fill(true);w.active[4]=false;
    Ownership o;auto next=replay(w,o,{{16,0,120,13,113}});ASSERT_TRUE(next);
    EXPECT_EQ(103,next->treasury);
    EXPECT_EQ(2,next->personal[0]);
    for(unsigned i=1;i<10;++i)EXPECT_EQ(i==4?0:1,next->personal[i]);
}
TEST(CoopRpcBudget,SnapshotBarrierAndWalletOnlyTransfer) {
    auto w=fixture();auto o=owners();Session session;session.enabled=true;
    EXPECT_FALSE(session.synced(0));
    ASSERT_TRUE(session.accept(0,100,w,o,10000,true));
    EXPECT_TRUE(session.synced(0));EXPECT_FALSE(session.synced(1));
    EXPECT_TRUE(session.accept(0,100,w,o,10203,false)); // same old pulse, do not overwrite
    w.personal[0]=100;w.personal[1]=900;
    EXPECT_TRUE(session.accept(0,101,w,o,10000,true)); // wallet-only revision
    EXPECT_EQ(100,session.committed.personal[0]);
    EXPECT_FALSE(session.accept(1,101,w,o,10000,true)); // stale generation after a new save
    EXPECT_TRUE(session.invalid);
    Session unfinished;unfinished.enabled=true;ASSERT_TRUE(unfinished.accept(0,100,fixture(),o,10000,true));
    EXPECT_FALSE(unfinished.accept(0,101,w,o,10000,false)); // journal not committed
    Session next;next.enabled=true;ASSERT_TRUE(next.accept(0,100,fixture(),o,10000,true));
    EXPECT_TRUE(next.accept(1,101,w,o,10000,true));
    EXPECT_TRUE(next.synced(1));
}
#endif
