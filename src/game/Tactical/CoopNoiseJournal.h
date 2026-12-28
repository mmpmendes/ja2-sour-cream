#pragma once
#include "CoopGroupOwner.h"
#include <array>
#include <string_theory/string>

// The authentic original player-facing noise notice, never its hidden
// source coordinates, identity, raw volume or opponent list. Ephemeral
// local presentation history, not part of the authority/save state.
namespace CoopNoiseJournal {
struct Notice {int slot=0,x=0,y=0,z=0;ST::string text;};
inline std::array<Notice,200> last{};
inline void reset(){last={};}
inline void record(int profile,int x,int y,int z,const ST::string& text){
    const int slot=CoopGroupOwner::owner(profile);
    if(slot<1||slot>2||profile<0||profile>=int(last.size())||text.empty()||text.size()>256)return;
    last[profile]={slot,x,y,z,text};
}
inline const ST::string* read(int profile,int slot,int x,int y,int z){
    if(profile<0||profile>=int(last.size())||!slot||CoopGroupOwner::owner(profile)!=slot)return nullptr;
    const auto& n=last[profile];
    return n.slot==slot&&n.x==x&&n.y==y&&n.z==z&&!n.text.empty()?&n.text:nullptr;
}
}
