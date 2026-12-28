#pragma once
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <vector>

// Private checkpoint journal of the original game's completed aid services.
// This records the actual engine effects; it never calculates treatment.
namespace CoopAidJournal {
struct Entry {int giver,giverSlot,target,targetSlot,beforeAP,afterAP,beforeKit,afterKit,beforeBleeding,afterBleeding,beforeLife,afterLife;uint32_t world;};
inline bool enabled=false;
inline bool realtime=false;
inline std::vector<Entry> rows;
inline void begin(){enabled=true;realtime=false;rows.clear();}
inline void record(Entry value){if(enabled&&value.giverSlot>0&&value.targetSlot>0)rows.push_back(value);}
inline bool publish(const std::filesystem::path& path){
    if(!enabled)return true;
    if(rows.size()>128)return false;
    auto temp=path;temp+=".tmp";std::ofstream out(temp);out<<"aid-1 "<<rows.size()<<'\n';
    for(const auto& r:rows)out<<r.giver<<' '<<r.giverSlot<<' '<<r.target<<' '<<r.targetSlot<<' '<<r.beforeAP<<' '<<r.afterAP<<' '<<r.beforeKit<<' '<<r.afterKit<<' '<<r.beforeBleeding<<' '<<r.afterBleeding<<' '<<r.beforeLife<<' '<<r.afterLife<<' '<<r.world<<'\n';
    out.close();if(!out)return false;std::filesystem::rename(temp,path);return true;
}
}
