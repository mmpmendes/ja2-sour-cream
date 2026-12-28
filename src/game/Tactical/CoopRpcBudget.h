#pragma once
#include "CoopFinanceJournal.h"

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

// The committed host wallet is the authoritative budget. Replaying only
// the ordered original autonomous finance rows gives the available funds
// at the instant of an original daily salary decision. Unknown events
// fail closed: do not infer that the common treasury can pay a mercenary.
namespace CoopRpcBudget {
constexpr unsigned MaxPlayers=10, MaxProfiles=200;
struct Wallet {
    int32_t aggregate=0, treasury=0;
    int percent=25;
    unsigned count=0;
    std::array<int32_t,MaxPlayers> personal{};
    std::array<bool,MaxPlayers> active{};
    bool valid() const noexcept;
    bool operator==(const Wallet& other) const noexcept;
};
struct Ownership {
    std::array<unsigned,MaxProfiles> refunds{};
    std::array<unsigned,MaxProfiles> salaries{};
};
enum class Decision { Invalid, Insufficient, Allowed };
std::optional<Wallet> replay(const Wallet& committed,const Ownership& owners,
    const std::vector<CoopFinanceJournal::Entry>& rows) noexcept;
Decision canPay(const Wallet& committed,const Ownership& owners,
    const std::vector<CoopFinanceJournal::Entry>& rows,unsigned profile,int32_t due,
    int32_t originalAggregate) noexcept;
struct Session {
    bool enabled=false,ready=false,invalid=false;
    uint64_t save=0,revision=0;
    Wallet committed;
    Ownership owners;
    // A wallet-only transfer can advance the host revision without a
    // native save. Never replace a baseline with uncommitted journal rows.
    bool accept(uint64_t nativeSave,uint64_t hostRevision,const Wallet& value,
        const Ownership& map,int32_t originalAggregate,bool journalEmpty) noexcept;
    bool synced(uint64_t nativeSave) const noexcept {return !enabled||(ready&&!invalid&&save==nativeSave);}
    Decision decide(unsigned profile,int32_t due,int32_t originalAggregate) noexcept;
};
inline Session session;
}
