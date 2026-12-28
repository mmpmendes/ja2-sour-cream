#pragma once
#include <vector>

// Original recruited story mercenaries are not AIM contracts or MERC debts.
// This journal is enabled only in the authoritative cooperative session.
namespace CoopRpcOwner {
struct Recruit {int profile,slot,salary=0;};
inline bool enabled=false,payroll=false;
inline std::vector<Recruit> owners,added;
inline bool allowedFreeRebel(int profile){return profile>=57&&profile<=60;}
inline bool paidCandidate(int p){return p==61||p==63||p==64||p==66||p==67||p==68||p==69||p==70||p==72;}
inline bool allowed(int p){return allowedFreeRebel(p)||(payroll&&paidCandidate(p));}
inline bool validSalary(int p,int salary){return allowed(p)&&salary>=0&&salary<=32767&&(salary==0||(payroll&&paidCandidate(p)));}

inline int owner(int profile){
    for(const auto& r:owners)if(r.profile==profile)return r.slot;
    return 0;
}
inline void begin(){enabled=true;owners.clear();added.clear();}
}
