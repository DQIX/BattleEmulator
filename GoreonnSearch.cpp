#include "GoreonnSearch.h"
#include "lcg.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <optional>
#include <tuple>
#include <vector>

namespace {
using B = BattleEmulator;
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;
using Cost = std::pair<int, int>; // BattleResult.position, observed equipment changes

struct Move {
    int id;
    int mp = 0;
    bool spear = false;
    bool damaging = false;
};

constexpr Move moves[] = {
    {B::MULTITHRUST, 4, true, true}, {B::ATTACK_ALLY, 0, false, true},
    {B::MERCURIAL_THRUST, 0, true, true}, {B::PSYCHE_UP_ALLY}, {B::DOUBLE_UP},
    {B::SPECIAL_MEDICINE}, {B::FULLHEAL, 24}, {B::BUFF, 3}, {B::DEFENCE},
    {B::MIDHEAL, 4}, {B::MORE_HEAL, 8}, {B::MAGIC_WATER}, {B::HEAL, 2}, {B::FLEE_ALLY}
};

bool available(const Move &move, const Player &p) {
    if (p.mp < move.mp) return false;
    switch (move.id) {
        case B::SPECIAL_MEDICINE: return p.SpecialMedicineCount > 0;
        case B::MAGIC_WATER: return p.MagicWaterCount > 0;
        default: return true;
    }
}

bool legalPrefixAction(int action, const Player &p) {
    const int id = action & B::ACTION_ID_MASK;
    for (const auto &move : moves) {
        if (move.id == id) return available(move, p) && !(move.spear && (action & B::ACTION_BARE_HANDS));
    }
    // Historical commands that Main resolves to an inactive turn / normal attack.
    return id == B::INACTIVE_ALLY || id == B::TURN_SKIPPED || id == B::PARALYSIS ||
           id == B::SLEEPING || id == B::CURE_PARALYSIS || id == B::CURE_SLEEPING;
}

int changes(const BattleResult &log) {
    int count = 0;
    for (int i = 0; i < log.position; ++i) {
        if (!log.isEnemy[i] && (log.actions[i] & B::ACTION_EQUIPMENT_CHANGED)) ++count;
    }
    return count;
}

struct State {
    Player players[2];
    uint64_t battle = 0;
    int rng = 1;
    int events = 0;
    int swaps = 0;

    int turn() const { return static_cast<int>((battle >> 12) & 0xfffff); }
    Cost cost() const { return {events, swaps}; }
};

bool disabled(const Player &p) {
    return p.paralysis || p.sleeping || p.isStunned;
}

// Ignore expired clocks only in the transposition table. Replay checks even
// those fields, as well as defence, inventory, the battle word and RNG cursor.
auto playerKey(const Player &p, bool exact, bool ignoreWeapon) {
    return std::tuple(p.hp, p.maxHp, ignoreWeapon ? 0 : p.atk, ignoreWeapon ? 0 : p.defaultATK, p.def, p.defaultDEF,
        p.speed, p.defaultSpeed, p.HealPower, p.maxMp, p.specialCharge,
        p.dirtySpecialCharge, exact || p.specialCharge ? p.specialChargeTurn : 0,
        p.paralysis, p.paralysisLevel, exact || p.paralysis ? p.paralysisTurns : 0,
        p.sleeping, exact || p.sleeping ? p.sleepingTurn : 0,
        p.BuffLevel, exact || p.BuffLevel ? p.BuffTurns : 0, p.hasMagicMirror,
        p.MagicMirrorTurn, p.AtkBuffLevel, exact || p.AtkBuffLevel ? p.AtkBuffTurn : 0,
        p.TensionLevel, p.rage, p.SageElixirCount, p.ElfinElixirCount,
        p.speedTurn, p.speedLevel, p.PoisonTurn, p.PoisonEnable, p.SpecialAntidoteCount,
        p.acrobaticStar, p.acrobaticStarTurn, exact || p.rage ? p.rageTurns : 0,
        p.isStunned, exact ? p.defence : 0.0);
}

bool sameState(const State &a, const State &b, bool exact) {
    if (a.rng != b.rng || a.battle != b.battle) return false;
    for (int i = 0; i < 2; ++i) {
        const auto &x = a.players[i];
        const auto &y = b.players[i];
        if (exact || i == 1) {
            if (x.mp != y.mp || x.MagicWaterCount != y.MagicWaterCount ||
                x.SpecialMedicineCount != y.SpecialMedicineCount) return false;
        }
        // When free to equip next turn, the cheaper path can match either
        // weapon before initiative at the cost of at most one extra change.
        // Only merge across weapons if that change is already paid for.
        const bool ignoreWeapon = !exact && i == 0 && !disabled(x) && a.cost() < b.cost();
        if (playerKey(x, exact, ignoreWeapon) != playerKey(y, exact, ignoreWeapon)) return false;
    }
    return true;
}

class Seen {
    std::vector<std::optional<State>> slots;
public:
    explicit Seen(size_t capacity) : slots(capacity) {}

    bool dominated(const State &state) {
        const auto &p = state.players[0];
        uint64_t key = state.battle + static_cast<uint64_t>(state.rng) * 0x9e3779b97f4a7c15ULL;
        key = key * 131 + static_cast<uint32_t>(state.players[1].hp);
        key = key * 131 + static_cast<uint32_t>(p.hp);
        key = key * 131 + static_cast<uint32_t>(p.AtkBuffLevel);
        key = key * 131 + static_cast<uint32_t>(p.def);
        key = key * 131 + static_cast<uint32_t>(p.TensionLevel);
        key ^= key >> 32;
        key *= 0xd6e8feb86659fd93ULL;
        auto &slot = slots[(key ^ (key >> 32)) & (slots.size() - 1)];
        if (slot && slot->cost() <= state.cost()) {
            const auto &previous = slot->players[0];
            // Stock affects legality, not the combat rolls. A hash collision
            // alone never prunes a continuation.
            if (previous.mp >= p.mp && previous.SpecialMedicineCount >= p.SpecialMedicineCount &&
                previous.MagicWaterCount >= p.MagicWaterCount && sameState(*slot, state, false)) return true;
        }
        slot = state;
        return false;
    }
};

// Backwards damage envelope for the suffix, NOT a transition simulator.
// Relax all rolls to simultaneous maxima, keep attack buffs forever, allow
// unlimited thrusts if MP permits one, and ignore incoming damage. Each row
// buys one more action: strike, gain tension, or gain attack. An actual turn
// can never do more than one of these. Outside the table we do not prune.
class Envelope {
    static constexpr int horizon = 24;
    double limit[horizon + 1][2][2][5]{}; // actions, thrust available, boosted, tension
public:
    explicit Envelope(const Player initial[2]) {
        constexpr double tension[] = {1, 1.5, 2.5, 4, 6};
        const double weapon = std::max(B::EQUIPPED_ATK, initial[0].defaultATK);
        for (int n = 1; n <= horizon; ++n) {
            for (int spear = 0; spear <= 1; ++spear) {
                const auto &prev = limit[n - 1][spear];
                for (int buff = 0; buff <= 1; ++buff) {
                    const double atk = std::max(weapon * (buff ? 1.5 : 1.0), double(initial[0].atk));
                    const double base = (2 * atk - initial[1].def) / 4;
                    // Both branches of FUN_0207564c, rounded outwards.
                    const double high = std::ceil(std::max(base * 17 / 16 + 1, atk / 16));
                    for (int t = 0; t <= 4; ++t) {
                        const double normal = std::max(weapon * 1.05, (high * 1.1 * tension[t] + 5*t) * 1.2);
                        const double half = std::floor(high / 2);
                        const double multi = 4 * 1.1 * std::max(half * 2, (half * tension[t] + 5*t) * 1.2);
                        const double hit = std::ceil(spear ? std::max(normal, multi) : normal);
                        limit[n][spear][buff][t] = std::max({hit + prev[buff][0],
                            prev[buff][std::min(4, t + 1)], prev[1][t]});
                    }
                }
            }
        }
    }

    bool possible(const State &state, int actions) const {
        if (actions <= 0) return false;
        if (actions > horizon) return true;
        const auto &p = state.players[0];
        const int buff = p.AtkBuffLevel > 0;
        const int t = p.TensionLevel;
        const int hp = state.players[1].hp;
        if (limit[actions][p.mp >= 4][buff][t] >= hp) return true;
        // Drinking water costs one action, regardless of when it occurs.
        return p.mp < 4 && p.MagicWaterCount > 0 && limit[actions - 1][1][buff][t] >= hp;
    }

    // Filter setup families before branching over items and equipment. Allow
    // free MP replenishment here, since the current action may itself be water.
    bool canPrepare(const State &state, int actions, int id) const {
        if (actions <= 1) return false;
        if (actions > horizon) return true;
        const auto &p = state.players[0];
        const int t = std::min(4, p.TensionLevel + int(id == B::PSYCHE_UP_ALLY));
        const int buff = p.AtkBuffLevel > 0 || id == B::DOUBLE_UP;
        const int spear = p.mp >= 4 || p.MagicWaterCount > 0;
        return limit[actions - 1][spear][buff][t] >= state.players[1].hp;
    }
};

struct Link { int parent, action; };
struct Node { State state; int link; };
struct Candidate { State state; Link link; double rank; };

// Score only for ordering. Value the charge above a plain attack, rather
// than repeatedly paying for the same attack when comparing setup to damage.
double priority(const State &s, double survival, double swapPenalty) {
    const auto &p = s.players[0];
    const auto &e = s.players[1];
    constexpr double tension[] = {1, 1.5, 2.5, 4, 6};
    const bool thrust = p.mp >= 4;
    const double atk = B::EQUIPPED_ATK * (1 + .25 * p.AtkBuffLevel);
    const double base = std::max(1.0, (atk - e.def * .5) * .5);
    const double attack = base * (thrust ? 2.1 : 1.1);
    const double charge = attack * (tension[p.TensionLevel] - 1) + (thrust ? 20 : 5) * p.TensionLevel;
    const double ready = std::min(double(e.hp), charge + attack * .42);
    const double safety = std::min(p.hp, 190) + std::min(p.hp, 65) + p.BuffLevel * 28;
    return -e.hp + ready * .94 + safety * survival + p.SpecialMedicineCount * 6 +
        (p.mp < 4 && p.MagicWaterCount ? 90 : 0) - s.swaps * swapPenalty - disabled(p) * 150;
}

class Search {
    const Player *initial;
    uint64_t seed;
    const Clock::time_point deadline = Clock::now() + 1480ms;
    const Envelope envelope;
    std::array<int32_t, 350> gene{};
    BattleResult turnLog;
    State root;
    Cost best{std::numeric_limits<int>::max(), 0};
    unsigned ticks = 0;
    bool truncated = false;

    bool canStep(const State &s) {
        if (s.turn() < 350 && s.events <= 398 && s.rng < 4900) return true;
        truncated = true;
        return false;
    }

    State step(const State &parent, int action) {
        State child = parent;
        gene[parent.turn()] = action;
        turnLog.clear();
        B::Main(&child.rng, 1, gene.data(), child.players, &turnLog,
                seed, nullptr, nullptr, -1, &child.battle);
        child.events += turnLog.position;
        child.swaps += changes(turnLog);
        return child;
    }

    void consider(const State &candidate) {
        if (candidate.cost() >= best || candidate.players[1].hp != 0) return;
        State replay{{initial[0], initial[1]}};
        BattleResult log;
        lcg::init(seed, true);
        if (candidate.turn()) {
            B::Main(&replay.rng, candidate.turn(), gene.data(), replay.players,
                    &log, seed, nullptr, nullptr, -1, &replay.battle);
        }
        const Cost exact{log.position, changes(log)};
        if (replay.players[1].hp != 0 || replay.players[0].hp <= 0 || exact != candidate.cost() ||
            !sameState(replay, candidate, true) || exact >= best) return;
        best = exact;
        plan.victory = true;
        plan.length = replay.turn();
        plan.replay = log;
        plan.actions.fill(0);
        std::copy_n(gene.begin(), plan.length, plan.actions.begin());
    }

    // Main logs two events on every surviving turn and at least one on
    // the finishing turn. A tie is still useful if we can save a change.
    int remaining(const State &s) const {
        return (best.first - s.events + int(s.swaps < best.second)) / 2;
    }

    template<class Visit>
    bool expand(const State &parent, Clock::time_point cutoff, Visit visit) {
        const auto &p = parent.players[0];
        const bool locked = disabled(p);
        const int keep = p.defaultATK == B::BARE_HANDS_ATK ? B::ACTION_BARE_HANDS : 0;
        for (const auto &move : moves) {
            const int left = remaining(parent);
            if (left <= 0) break;
            if (!move.damaging && !envelope.canPrepare(parent, left, move.id)) {
                if (move.id == B::PSYCHE_UP_ALLY || move.id == B::DOUBLE_UP) continue;
                break; // all remaining moves are non-damaging and cannot boost offence
            }
            if ((locked && move.id != B::ATTACK_ALLY) || !available(move, p)) continue;
            for (int change = 0; change <= !locked; ++change) {
                const int gear = keep ^ (change ? B::ACTION_BARE_HANDS : 0);
                if (move.spear && gear) continue;
                if ((++ticks & 255) == 0 && Clock::now() >= cutoff) return false;
                const int action = move.id | gear;
                const State child = step(parent, action);
                if (child.players[0].hp <= 0 || child.cost() >= best) continue;
                if (child.players[1].hp != 0 && !envelope.possible(child, remaining(child))) continue;
                if (!visit(child, action)) return false;
            }
        }
        return true;
    }

    // Preserve different future rolls. Only the beam competes for these
    // approximate buckets; the subsequent bounded DFS never uses them.
    void beam(size_t width, double survival, double swapPenalty, Clock::time_point cutoff) {
        std::vector<Node> layer{{root, -1}}, next;
        std::vector<Link> links;
        std::vector<Candidate> pool;
        std::vector<int> buckets(width * 8);
        pool.reserve(buckets.size());
        const auto better = [](const Candidate &a, const Candidate &b) { return a.rank > b.rank; };
        while (!layer.empty() && Clock::now() < cutoff) {
            pool.clear();
            std::fill(buckets.begin(), buckets.end(), -1);
            for (const auto &node : layer) {
                if (!envelope.possible(node.state, remaining(node.state)) || !canStep(node.state)) continue;
                if (!expand(node.state, cutoff, [&](const State &child, int action) {
                    if (child.players[1].hp == 0) {
                        int slot = child.turn() - 1;
                        gene[slot--] = action;
                        for (int i = node.link; i >= 0; i = links[i].parent) gene[slot--] = links[i].action;
                        consider(child);
                    } else {
                        const auto &p = child.players[0];
                        uint32_t group = child.rng * 131u + p.TensionLevel * 19 + (p.AtkBuffLevel + 2) * 3
                            + int(p.specialCharge) + 2 * int(p.mp >= 4);
                        group *= 0x9e3779b9u;
                        auto &index = buckets[(group ^ (group >> 16)) & (buckets.size() - 1)];
                        const double rank = priority(child, survival, swapPenalty);
                        if (index < 0) {
                            index = static_cast<int>(pool.size());
                            pool.push_back({child, {node.link, action}, rank});
                        } else if (pool[index].rank < rank) {
                            pool[index] = {child, {node.link, action}, rank};
                        }
                    }
                    return true;
                })) return;
            }
            if (pool.size() > width) std::nth_element(pool.begin(), pool.begin() + width, pool.end(), better);
            next.clear();
            for (size_t i = 0; i < std::min(width, pool.size()); ++i) {
                next.push_back({pool[i].state, static_cast<int>(links.size())});
                links.push_back(pool[i].link);
            }
            layer.swap(next);
        }
    }

    bool improve(const State &state, Seen &seen) {
        if (!envelope.possible(state, remaining(state)) || !canStep(state) || seen.dominated(state)) return true;
        return expand(state, deadline, [&](const State &child, int) {
            if (child.players[1].hp != 0) return improve(child, seen);
            consider(child);
            return true;
        });
    }

public:
    GoreonnPlan plan;

    Search(const Player players[2], uint64_t battleSeed)
        : initial(players), seed(battleSeed), envelope(players), root{{players[0], players[1]}} {}

    void run(const int32_t prefix[350]) {
        lcg::init(seed, true);
        for (int i = 0; i < 350 && prefix[i] != -1 && prefix[i] != 0; ++i) {
            if (!canStep(root) || root.players[0].hp <= 0 || root.players[1].hp <= 0 ||
                !legalPrefixAction(prefix[i], root.players[0])) return;
            root = step(root, prefix[i]);
        }
        if (root.players[0].hp <= 0) return;
        if (root.players[1].hp == 0) {
            consider(root);
            plan.optimal = plan.victory;
            return;
        }

        beam(16, .65, 12, std::min(deadline, Clock::now() + 60ms));
        if (!plan.victory || remaining(root) >= 7) {
            beam(256, 1.1, 0, std::min(deadline, Clock::now() + 140ms));
        }
        if (!plan.victory || remaining(root) >= 9) {
            beam(4096, .45, 4, std::min(deadline, Clock::now() + 350ms));
            beam(8192, .95, 28, std::min(deadline, Clock::now() + 500ms));
        }
        if (!envelope.possible(root, remaining(root))) {
            plan.optimal = plan.victory;
        } else if (Clock::now() < deadline) {
            truncated = false;
            Seen seen(remaining(root) <= 6 ? 1024 : 16384);
            plan.optimal = improve(root, seen) && !truncated && plan.victory;
        }
    }
};
} // namespace

GoreonnPlan searchGoreonn(const Player initial[2], uint64_t seed, const int32_t prefix[350]) {
    Search search(initial, seed);
    search.run(prefix);
    return std::move(search.plan);
}
