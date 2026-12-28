#pragma once
#include <string_theory/string>
#include <vector>
namespace CoopNarrativeJournal {
struct Line {ST::string speaker,text;};
inline bool active=false,invalid=false;
inline std::vector<Line> lines;
inline void begin(){active=true;invalid=false;lines.clear();}
inline void record(const ST::string& speaker,const ST::string& text){
    if(!active||text.empty())return;
    if(lines.size()>=256||speaker.size()>512||text.size()>4096){invalid=true;return;}
    lines.push_back({speaker,text});
}
}
