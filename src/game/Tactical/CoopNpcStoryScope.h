#pragma once
#include "Types.h"

// Only the pending authoritative NPC interaction may authorize an original
// scripted player-group map transition. Never use this context in solo play.
namespace CoopNpcStory {
inline bool enabled=false;
struct Scope {
    bool active=false,triggered=false,invalid=false;
    int slot=0,profile=-1,group=0;
    SGPSector source{},destination{};
};
inline Scope scope;
inline void begin(int slot,int profile,int group,const SGPSector& source){scope={true,false,false,slot,profile,group,source,{}};}
inline void end(){scope={};}
}
