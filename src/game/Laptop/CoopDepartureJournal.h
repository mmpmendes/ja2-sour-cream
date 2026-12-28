#ifndef SC13_COOP_DEPARTURE_JOURNAL_H
#define SC13_COOP_DEPARTURE_JOURNAL_H
#include "CoopFinanceJournal.h"
#include <cstdint>
#include <vector>

// Original exit routine records the actual medical refund, never a quote
// from a client. Only the opt-in cooperative session enables this journal.
namespace CoopDepartureJournal {
struct Entry {
    int profile,kind,reason,status,life,maxLife,deposit,refundOrdinal,refund;
};
inline bool enabled=false,invalid=false;
inline std::vector<Entry> rows;
inline void begin() { enabled=true;invalid=false;rows.clear(); }
inline void record(int profile,int kind,int reason,int status,int life,int maxLife,int deposit,size_t before) noexcept {
    if(!enabled||invalid||life<=0)return; // dead profiles have separate tombstones
    try {
        const auto& finance=CoopFinanceJournal::rows;
        if(!CoopFinanceJournal::enabled||CoopFinanceJournal::invalid||before>finance.size()||
           finance.size()-before>1||rows.size()>=18){invalid=true;return;}
        int ordinal=-1,refund=0;
        if(finance.size()>before){
            const auto& e=finance[before];
            if((e.code!=19&&e.code!=20)||e.second!=profile||e.amount<0||e.amount>deposit){invalid=true;return;}
            ordinal=static_cast<int>(before);refund=e.amount;
        }
        rows.push_back({profile,kind,reason,status,life,maxLife,deposit,ordinal,refund});
    }catch(...){invalid=true;}
}
}
#endif
