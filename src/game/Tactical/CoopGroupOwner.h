#ifndef SC13_COOP_GROUP_OWNER_H
#define SC13_COOP_GROUP_OWNER_H
#include <array>
#include <vector>

// The one cooperative motor owns this mapping. Normal singleplayer never
// enables it. Unknown/non-person units (vehicles, NPCs) are not assigned
// a player through this hook; their cooperative rules are separate.
namespace CoopGroupOwner {
inline bool enabled=false,invalid=false;
inline std::array<int,200> owners{};
struct Arrival {int profile,slot,days,oldEnd,newEnd,group,assignment;};
inline std::vector<Arrival> arrivals;
inline int owner(int profile) noexcept {
    return enabled&&profile>=0&&profile<int(owners.size())?owners[profile]:0;
}
inline void assign(int profile,int slot) noexcept {
    if(enabled&&profile>=0&&profile<int(owners.size()))owners[profile]=slot;
}
inline void begin() {enabled=true;invalid=false;owners.fill(0);arrivals.clear();}
inline bool compatible(int a,int b) noexcept {
    const auto x=owner(a),y=owner(b);return !x||!y||x==y;
}
inline void arrival(int profile,int oldEnd,int newEnd,int days,int group,int assignment,bool inTransit) noexcept {
    auto slot=owner(profile);
    if(!slot)return;
    if(!inTransit||group<=0||group>255||assignment<0||assignment>=20||days<-1||oldEnd<0||newEnd<0||arrivals.size()>=200){invalid=true;return;}
    try {arrivals.push_back({profile,slot,days,oldEnd,newEnd,group,assignment});}
    catch(...){invalid=true;}
}
}
#endif
