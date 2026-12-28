#ifndef SC13_COOP_FINANCE_JOURNAL_H
#define SC13_COOP_FINANCE_JOURNAL_H

#include <cstdint>
#include <filesystem>
#include <fstream>
#include <vector>

// The original motor remains authoritative. This process-local receipt is
// enabled explicitly by its private cooperative worker, never by normal play.
// The main game thread is the only writer. A failed/inconsistent receipt
// cannot be published with a checkpoint.
namespace CoopFinanceJournal {
struct Entry {
    uint8_t code,second;
    uint32_t minute;
    int32_t amount,after;
};
inline bool enabled=false,invalid=false;
inline int32_t baseline=0,last=0;
inline std::vector<Entry> rows;

inline bool begin(int32_t balance) noexcept {
    if(enabled||balance<0)return false;
    enabled=true;invalid=false;baseline=last=balance;rows.clear();
    return true;
}
inline void record(uint8_t code,uint8_t second,uint32_t minute,int32_t amount,
                   int32_t before,int32_t after) noexcept {
    if(!enabled||invalid)return;
    if(rows.size()>=4096||before!=last||after<0||int64_t(before)+amount!=after) {
        invalid=true;return;
    }
    try {
        rows.push_back({code,second,minute,amount,after});last=after;
    } catch(...) {invalid=true;}
}
// The file is immutable once the corresponding checkpoint sequence is
// published. Until then, a failed write retains the entire receipt for retry.
inline bool publish(const std::filesystem::path& path,int32_t current) noexcept {
    if(!enabled||invalid||current!=last)return false;
    try {
        auto temp=path;temp+=".tmp";
        std::ofstream out(temp);
        out<<"sc13-finance-1 "<<baseline<<' '<<current<<' '<<rows.size()<<'\n';
        for(const auto& row:rows)out<<int(row.code)<<' '<<int(row.second)<<' '<<row.minute<<' '<<row.amount<<' '<<row.after<<'\n';
        out.close();if(!out)return false;
        std::filesystem::rename(temp,path);
        baseline=current;rows.clear();return true;
    } catch(...) {return false;}
}
}
#endif
