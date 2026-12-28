#ifndef SC13_COOP_INITIATIVE_H
#define SC13_COOP_INITIATIVE_H

#include <cstdint>
#include <vector>

// Deterministic round order foundation. This pure planner does NOT advance
// the tactical engine or grant authority. Input must already contain only
// the original combat-capable units belonging to each participant present.
namespace CoopInitiative {
enum class Kind : uint8_t { Player=1, EnemyFaction=2, AlliedFaction=3 };
struct Participant {
    Kind kind;
    uint8_t id;
    std::vector<uint8_t> effectiveAgility;
};
struct Turn {
    Kind kind;
    uint8_t id;
    uint32_t sum,count;
    uint64_t tie;
    bool operator==(const Turn&) const = default;
};
// The caller supplies immutable campaign seed, encounter and round.
// Exact rational mean; no floating-point or iteration-order dependence.
// Empty teams (observers, no combat-capable units) do not get turns.
std::vector<Turn> Order(uint64_t seed,uint32_t encounter,uint32_t round,const std::vector<Participant>& participants);
}
#endif
