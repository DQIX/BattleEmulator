#include "GoreonnSearch.h"
#include "lcg.h"

#include <algorithm>
#include <chrono>
#include <limits>
#include <optional>
#include <tuple>
#include <vector>

namespace {
using B = BattleEmulator;
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;

struct Move {
    int id;
    int mp = 0;
    bool spear = false;
    bool damaging = false;
};

constexpr Move moves[] = {
    {B::MULTITHRUST, 4, true, true},
    {B::ATTACK_ALLY, 0, false, true},
    {B::MERCURIAL_THRUST, 0, true, true},
    {B::PSYCHE_UP_ALLY},
    {B::DOUBLE_UP},
    {B::DEFENCE},
    {B::BUFF, 3},
    {B::SPECIAL_MEDICINE},
    {B::MIDHEAL, 4},
    {B::FULLHEAL, 24},
    {B::MORE_HEAL, 8},
    {B::MAGIC_WATER},
};

struct State {
    Player players[2];
    uint64_t battle = 0;
    int rng = 1;
    int events = 0;

    int turn() const { return static_cast<int>((battle >> 12) & 0xfffff); }
};

bool disabled(const Player &p) {
    return p.paralysis || p.sleeping || p.isStunned;
}

int equipment(const Player &p) {
    return p.defaultATK == B::BARE_HANDS_ATK ? B::ACTION_BARE_HANDS : 0;
}

int mpCost(int id) {
    for (const auto &move : moves) {
        if (move.id == id) return move.mp;
    }
    if (id == B::HEAL) return 2;
    if (id == B::MIRACLE_SLASH) return 4;
    return 0;
}

bool available(const Move &move, const Player &p) {
    if (move.mp > 0 && p.mp < move.mp) return false;
    switch (move.id) {
        case B::SPECIAL_MEDICINE: return p.SpecialMedicineCount > 0;
        case B::MAGIC_WATER: return p.MagicWaterCount > 0;
        default: return true;
    }
}

auto futurePlayer(const Player &p) {
    // Defence is reset at the start of Main. Expired timers are overwritten
    // whenever their corresponding effect is applied again.
    return std::tuple(p.hp, p.maxHp, p.atk, p.defaultATK, p.def, p.defaultDEF,
        p.speed, p.defaultSpeed, p.HealPower, p.maxMp, p.specialCharge,
        p.dirtySpecialCharge, p.specialCharge ? p.specialChargeTurn : 0,
        p.paralysis, p.paralysisLevel, p.paralysis ? p.paralysisTurns : 0,
        p.sleeping, p.sleeping ? p.sleepingTurn : 0,
        p.BuffLevel, p.BuffLevel ? p.BuffTurns : 0, p.hasMagicMirror,
        p.MagicMirrorTurn, p.AtkBuffLevel, p.AtkBuffLevel ? p.AtkBuffTurn : 0,
        p.TensionLevel, p.rage, p.SageElixirCount, p.ElfinElixirCount,
        p.speedTurn, p.speedLevel, p.PoisonTurn,
        p.PoisonEnable, p.SpecialAntidoteCount, p.acrobaticStar,
        p.acrobaticStarTurn, p.rage ? p.rageTurns : 0, p.isStunned);
}

bool sameFuture(const State &a, const State &b) {
    return a.rng == b.rng && a.battle == b.battle &&
        a.players[1].mp == b.players[1].mp &&
        a.players[1].MagicWaterCount == b.players[1].MagicWaterCount &&
        a.players[1].SpecialMedicineCount == b.players[1].SpecialMedicineCount &&
        futurePlayer(a.players[0]) == futurePlayer(b.players[0]) &&
        futurePlayer(a.players[1]) == futurePlayer(b.players[1]);
}

class Seen {
    std::vector<std::optional<State>> slots;

public:
    explicit Seen(size_t capacity) : slots(capacity) {}

    bool dominated(const State &state) {
        // Compare the actual state on a match. Overwriting a collision only
        // forfeits a future cache hit.
        const auto &p = state.players[0];
        uint64_t key = state.battle + static_cast<uint64_t>(state.rng) * 0x9e3779b97f4a7c15ULL;
        key = key * 131 + static_cast<uint32_t>(state.players[1].hp);
        key = key * 131 + static_cast<uint32_t>(p.hp);
        key = key * 131 + static_cast<uint32_t>(p.atk);
        key = key * 131 + static_cast<uint32_t>(p.def);
        key = key * 131 + static_cast<uint32_t>(p.TensionLevel);
        key ^= key >> 32;
        key *= 0xd6e8feb86659fd93ULL;
        auto &slot = slots[(key ^ (key >> 32)) & (slots.size() - 1)];
        if (slot && slot->events <= state.events) {
            const auto &previous = slot->players[0];
            // Extra stock leaves every continuation from the lower-stock
            // state legal, with the same RNG and combat effects.
            if (previous.mp >= p.mp && previous.SpecialMedicineCount >= p.SpecialMedicineCount &&
                previous.MagicWaterCount >= p.MagicWaterCount && sameFuture(*slot, state)) return true;
        }
        slot = state;
        return false;
    }
};

// Ordering for the beam. These values never eliminate a branch in the
// event-bounded search.
double priority(const State &state) {
    const auto &p = state.players[0];
    const auto &e = state.players[1];
    constexpr double tension[] = {1, 1.5, 2.5, 4, 6};
    constexpr double attackBuff[] = {.5, .75, 1, 1.25, 1.5};
    const double atk = B::EQUIPPED_ATK * attackBuff[p.AtkBuffLevel + 2];
    const double base = std::max(1.0, (atk - e.def * .5) * .5);
    const double thrust = (base * .5 * tension[p.TensionLevel] +
                           5 * p.TensionLevel) * 4 * 1.1;
    const double readiness = p.mp >= 4 ? thrust : thrust * .4;
    const double danger = std::max(0.0, p.maxHp * .45 - p.hp);
    return -e.hp + std::min(static_cast<double>(e.hp), readiness) * .91 +
        p.hp * .40 - danger * .8 + p.mp * .34 + p.SpecialMedicineCount * 2 +
        p.BuffLevel * 16 + p.TensionLevel * 19 -
        disabled(p) * 110 - (e.TensionLevel == 4 ? readiness * .35 : 0);
}

struct Link {
    int parent;
    int32_t action;
};

struct Node {
    State state;
    int link;
};

struct Candidate {
    State state;
    int parent;
    int32_t action;
    double rank;
};

class Search {
    const Player *initial;
    uint64_t seed;
    // Reserve 10 ms of the 1500 ms budget for final replay and reporting.
    Clock::time_point deadline = Clock::now() + 1490ms;
    std::array<int32_t, 350> gene{};
    BattleResult turnLog;
    unsigned timeCounter = 0;
    bool horizonReached = false;
    int best = std::numeric_limits<int>::max();
    State root;

    bool timeLeft(Clock::time_point cutoff) {
        return (++timeCounter & 127) != 0 || Clock::now() < cutoff;
    }

    bool canStep(const State &state) {
        // The existing buffers hold 350 commands, 400 events and 5000 RNG
        // entries. Reserve room for the complete next turn.
        if (state.turn() < 350 && state.events <= 398 && state.rng < 4900) return true;
        horizonReached = true;
        return false;
    }

    State step(const State &parent, int32_t action) {
        State child = parent;
        gene[parent.turn()] = action;
        turnLog.clear();
        B::Main(&child.rng, 1, gene.data(), child.players, &turnLog,
                seed, nullptr, nullptr, -1, &child.battle);
        child.events += turnLog.position;
        return child;
    }

    void recordVictory(const State &state) {
        if (state.events >= best) return;
        best = state.events;
        plan.victory = true;
        plan.length = state.turn();
        std::copy_n(gene.begin(), plan.length, plan.actions.begin());
    }

    template <typename Visit>
    bool expand(const State &parent, Clock::time_point cutoff, Visit visit) {
        const auto &ally = parent.players[0];
        const int keep = equipment(ally);
        const bool locked = disabled(ally);
        for (const auto &move : moves) {
            if (parent.events + 1 >= best) break;
            // A surviving complete turn records two events. When there is
            // no room for that turn plus a finishing event, try attacks only.
            if (!move.damaging && parent.events + 3 >= best) break;
            if ((locked && move.id != B::ATTACK_ALLY) || !available(move, ally)) continue;
            const int choices = locked ? 1 : 2;
            for (int choice = 0; choice < choices; ++choice) {
                const int gear = keep ^ (choice ? B::ACTION_BARE_HANDS : 0);
                if (move.spear && gear) continue;
                if (!timeLeft(cutoff)) return false;
                const int32_t action = move.id | gear;
                auto child = step(parent, action);
                if (child.events >= best || child.players[0].hp <= 0) continue;
                if (!visit(child, action)) return false;
            }
        }
        return true;
    }

    void saveBeamPath(const State &state, int parent, int32_t action,
                      const std::vector<Link> &links) {
        int slot = state.turn() - 1;
        gene[slot--] = action;
        for (int link = parent; link >= 0; link = links[link].parent) {
            gene[slot--] = links[link].action;
        }
        recordVictory(state);
    }

    void beam(size_t width, Clock::time_point cutoff) {
        Seen seen(8192);
        std::vector<Node> layer{{root, -1}}, next;
        std::vector<Link> links;
        std::vector<Candidate> candidates;
        while (!layer.empty() && Clock::now() < cutoff && best != root.events + 1) {
            candidates.clear();
            for (const auto &node : layer) {
                if (node.state.events + 1 >= best || !canStep(node.state)) continue;
                if (!expand(node.state, cutoff, [&](const State &child, int32_t action) {
                    if (child.players[1].hp == 0) {
                        saveBeamPath(child, node.link, action, links);
                    } else if (child.events + 1 < best && !seen.dominated(child)) {
                        candidates.push_back({child, node.link, action, priority(child)});
                    }
                    return true;
                })) return;
            }
            const size_t keep = std::min(width, candidates.size());
            const auto better = [](const Candidate &a, const Candidate &b) {
                return a.rank > b.rank;
            };
            if (keep < candidates.size()) {
                // Keep one candidate from each tension / attack-buff phase.
                std::array<int, 10> phase;
                phase.fill(-1);
                for (size_t i = 0; i < candidates.size(); ++i) {
                    const auto &p = candidates[i].state.players[0];
                    auto &index = phase[p.TensionLevel * 2 + (p.AtkBuffLevel == 2)];
                    if (index < 0 || better(candidates[i], candidates[index])) {
                        index = static_cast<int>(i);
                    }
                }
                size_t reserved = 0;
                for (size_t group = 0; group < phase.size(); ++group) {
                    if (phase[group] < 0) continue;
                    for (size_t later = group + 1; later < phase.size(); ++later) {
                        if (phase[later] == static_cast<int>(reserved)) phase[later] = phase[group];
                    }
                    std::swap(candidates[reserved++], candidates[phase[group]]);
                }
                std::nth_element(candidates.begin() + reserved, candidates.begin() + keep,
                                 candidates.end(), better);
            }
            next.clear();
            for (size_t i = 0; i < keep; ++i) {
                const auto &candidate = candidates[i];
                next.push_back({candidate.state, static_cast<int>(links.size())});
                links.push_back({candidate.parent, candidate.action});
            }
            layer.swap(next);
        }
    }

    bool improve(const State &state, Seen &seen) {
        if (state.events + 1 >= best || seen.dominated(state)) return true;
        if (!canStep(state)) return true;
        return expand(state, deadline, [&](const State &child, int32_t) {
            if (child.players[1].hp == 0) {
                recordVictory(child);
                return true;
            }
            return improve(child, seen);
        });
    }

public:
    GoreonnPlan plan;

    Search(const Player players[2], uint64_t battleSeed)
        : initial(players), seed(battleSeed), root{{players[0], players[1]}} {}

    void run(const int32_t prefix[350]) {
        lcg::init(seed, true);
        for (int i = 0; i < 350 && prefix[i] != -1 && prefix[i] != 0; ++i) {
            if (!canStep(root) || root.players[0].hp <= 0 || root.players[1].hp <= 0) return;
            const auto child = step(root, prefix[i]);
            for (int i = 0; i < turnLog.position; ++i) {
                if (turnLog.isEnemy[i]) continue;
                const int action = turnLog.actions[i] & B::ACTION_ID_MASK;
                const int cost = mpCost(action);
                if ((cost > 0 && root.players[0].mp < cost) ||
                    (action == B::MULTITHRUST && equipment(child.players[0]))) return;
            }
            root = child;
        }

        if (root.players[0].hp <= 0) return;
        if (root.players[1].hp == 0) recordVictory(root);

        if (!plan.victory) {
            beam(48, std::min(deadline, Clock::now() + 100ms));
            if (!plan.victory || best > root.events + 9) {
                beam(192, std::min(deadline, Clock::now() + 170ms));
            }
            for (size_t width = 768; !plan.victory && Clock::now() < deadline; width *= 2) {
                beam(std::min<size_t>(width, 6144), deadline);
                if (width >= 6144) break;
            }
        }

        if (!plan.victory) return;
        if (best <= root.events + 1) {
            plan.optimal = true;
        } else if (Clock::now() < deadline) {
            horizonReached = false;
            Seen seen(65536);
            plan.optimal = improve(root, seen) && !horizonReached;
        }

        State replay{{initial[0], initial[1]}};
        if (plan.length) {
            B::Main(&replay.rng, plan.length, plan.actions.data(), replay.players, &plan.replay,
                    seed, nullptr, nullptr, -1, &replay.battle);
        }
        plan.victory = replay.players[0].hp > 0 && replay.players[1].hp == 0 &&
            plan.replay.position == best;
    }
};
} // namespace

GoreonnPlan searchGoreonn(const Player initial[2], uint64_t seed, const int32_t prefix[350]) {
    Search search(initial, seed);
    search.run(prefix);
    return std::move(search.plan);
}
