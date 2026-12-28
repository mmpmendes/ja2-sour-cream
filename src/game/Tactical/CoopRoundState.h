#ifndef SC13_COOP_ROUND_STATE_H
#define SC13_COOP_ROUND_STATE_H
#include "CoopInitiative.h"
#include <algorithm>
#include <utility>
#include <sstream>
#include <stdexcept>
#include <string>

// Sidecar state for one native game. Its immutable campaign seed and
// original checkpoint are validated by the host; no browser can set it.
namespace CoopRounds {
struct State {
    bool enabled=false;
    uint64_t seed=0;
    uint32_t encounter=0,round=0,index=0;
    std::vector<CoopInitiative::Turn> turns;
    bool active() const noexcept {return !turns.empty()&&index<turns.size();}
    const CoopInitiative::Turn& current() const {if(!active())throw std::logic_error("No scheduled turn");return turns[index];}
    void stop() {round=index=0;turns.clear();}
    void start(const std::vector<CoopInitiative::Participant>& participants) {
        if(++encounter==0)throw std::overflow_error("Encounter serial");
        round=1;index=0;turns=CoopInitiative::Order(seed,encounter,round,participants);
        if(turns.empty())stop();
    }
    void nextRound(const std::vector<CoopInitiative::Participant>& participants) {
        if(!active()||++round==0)throw std::logic_error("Invalid next round");
        index=0;turns=CoopInitiative::Order(seed,encounter,round,participants);
        if(turns.empty())stop();
    }
    bool advance() {if(!active())throw std::logic_error("Invalid turn advance");if(index+1>=turns.size())return false;++index;return true;}
    std::string encode() const {
        std::ostringstream s;s<<"sc13-round-1 "<<seed<<' '<<encounter<<' '<<round<<' '<<index<<' '<<turns.size()<<'\n';
        for(const auto& t:turns)s<<int(t.kind)<<' '<<int(t.id)<<' '<<t.sum<<' '<<t.count<<' '<<t.tie<<'\n';
        return s.str();
    }
    static State decode(const std::string& text,uint64_t expectedSeed) {
        if(text.size()>4096)throw std::invalid_argument("Round state size");
        State result;result.enabled=true;
        std::istringstream in(text);std::string magic,extra;unsigned count;
        if(!(in>>magic>>result.seed>>result.encounter>>result.round>>result.index>>count)||
           magic!="sc13-round-1"||result.seed!=expectedSeed||count>15||
           (count?(result.encounter==0||result.round==0||result.index>=count):(result.round!=0||result.index!=0)))
            throw std::invalid_argument("Round state header");
        std::vector<CoopInitiative::Participant> reconstructed;
        for(unsigned i=0;i<count;++i){
            unsigned kind,id,sum,n;uint64_t tie;
            if(!(in>>kind>>id>>sum>>n>>tie)||kind<1||kind>3||id>10||n<1||n>200||sum>100*n)
                throw std::invalid_argument("Round state turn");
            auto k=static_cast<CoopInitiative::Kind>(kind);
            result.turns.push_back({k,static_cast<uint8_t>(id),sum,n,tie});
            // Only exact mean and count participate in Order. Reconstruct
            // any equivalent valid effectiveness vector and check canonical
            // sort and deterministic ties, not hidden soldier identities.
            std::vector<uint8_t> equivalent(n);
            for(unsigned j=0;j<n;++j){const auto value=std::min(100u,sum);equivalent[j]=value;sum-=value;}
            reconstructed.push_back({k,static_cast<uint8_t>(id),std::move(equivalent)});
        }
        if(in>>extra||result.encode()!=text)throw std::invalid_argument("Noncanonical round state");
        if(count&&CoopInitiative::Order(result.seed,result.encounter,result.round,reconstructed)!=result.turns)
            throw std::invalid_argument("Invalid initiative order");
        return result;
    }
};
inline State state;
}
#endif
