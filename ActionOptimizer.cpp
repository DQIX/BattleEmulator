#include "ActionOptimizer.h"
#include "BattleEmulator.h"
#include "lcg.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <limits>
#include <memory>
#include <numeric>
#include <tuple>
#include <vector>

namespace {
using Clock = std::chrono::steady_clock;
using B = BattleEmulator;
using Options = std::array<int, 15>;
constexpr int MinSwitchGain = 3;
constexpr int Capacity = 350;
constexpr int NoPath = -1;

// Compare all fields, not padding bytes, when verifying the fresh replay.
auto playerKey(const Player& p) {
    return std::tie(p.hp, p.maxHp, p.atk, p.defaultATK, p.def, p.defaultDEF,
        p.speed, p.defaultSpeed, p.HealPower, p.mp, p.maxMp, p.specialCharge,
        p.dirtySpecialCharge, p.specialChargeTurn, p.paralysis, p.paralysisLevel,
        p.paralysisTurns, p.SpecialMedicineCount, p.defence, p.sleeping,
        p.sleepingTurn, p.BuffLevel, p.BuffTurns, p.hasMagicMirror,
        p.MagicMirrorTurn, p.AtkBuffLevel, p.AtkBuffTurn, p.TensionLevel,
        p.rage, p.SageElixirCount, p.ElfinElixirCount, p.MagicWaterCount,
        p.speedTurn, p.speedLevel, p.PoisonTurn, p.PoisonEnable,
        p.SpecialAntidoteCount, p.acrobaticStar, p.acrobaticStarTurn, p.rageTurns);
}

struct Node {
    Player players[2];
    uint64_t state = 0;
    int rngCursor = 1;
    int events = 0;
    int depth = 0;
    int path = NoPath;
    int action = 0;
    int changes = 0;
    int rank = 0;
    uint64_t group = 0;
};

struct Path {
    int parent;
    int action;
};

uint64_t mix(uint64_t x) {
    x ^= x >> 30;
    x *= 0xbf58476d1ce4e5b9ULL;
    x ^= x >> 27;
    x *= 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

// Approximate dominance within one turn layer. Keep distinct RNG/camera streams,
// charge windows and rage thresholds, rather than filling the beam with minor
// variations of HP/MP on the same stream. The retained state itself is exact.
enum class Group { Fine, Damage, Range, Resources };

void evaluate(Node& n, Group group) {
    const Player& p = n.players[0];
    const Player& e = n.players[1];
    const int star = p.acrobaticStar ? p.acrobaticStarTurn : 0;
    const int charge = p.specialCharge ? std::max(0, p.specialChargeTurn) : 0;
    uint64_t key = (uint64_t(n.rngCursor) << 12) | (n.state & 0xfff);
    key = key * 8 + star;
    key = key * 8 + charge;
    key = key * 5 + (e.rage ? e.rageTurns : 0);
    key = key * 4 + (e.hp * 2 >= e.maxHp ? 2 : e.hp * 4 >= e.maxHp);
    key = key * 2 + (p.atk == B::BareHandsATK);
    n.rank = 10 * e.hp - 35 * std::min(p.SpecialMedicineCount, 3) + 20 * n.changes;
    switch (group) {
        case Group::Fine:
            n.group = ((key * 128 + p.hp) * 64 + p.mp) * 2048 + e.hp;
            n.rank -= 6 * p.hp + 7 * p.mp + 175 * star + (charge ? 325 : 0);
            break;
        case Group::Damage:
            // Even one point may change which attack triggers rage.
            n.group = (key * 4 + p.hp / 30) * 2048 + e.hp;
            n.rank -= 4 * p.hp + 9 * p.mp + 150 * star + (charge ? 350 : 0);
            break;
        case Group::Range:
            n.group = (key * 16 + p.hp / 10) * 256 + e.hp / 5;
            n.rank -= 4 * p.hp + 9 * p.mp + 160 * star + (charge ? 230 : 0);
            break;
        case Group::Resources:
            // Roughly one incoming hit and one Crackle per resource band.
            n.group = ((key * 4 + p.hp / 33) * 8 + p.mp / 8) * 32 + e.hp / 64;
            n.rank -= 4 * p.hp + 14 * p.mp + 200 * star + (charge ? 430 : 0);
            break;
    }
}

enum Spells { Heal = 1, Crack = 2, Woosh = 4, Crackle = 8, All = Heal | Crack | Woosh | Crackle };

int candidates(const Player& p, Options& out, bool equipment, int spells = All, bool fixed = false) {
    int size = 0;
    out[size++] = BattleEmulator::ATTACK_ALLY;
    // These are the existing actor's actions, not the emulator's entire enum.
    if (p.sleeping || p.paralysis) return size;
    out[size++] = BattleEmulator::DRAGON_SLASH;
    out[size++] = BattleEmulator::DEFENCE;
    // Never use FLEE's pre-action skip while incapacitated.
    out[size++] = BattleEmulator::FLEE_ALLY;
    if (p.SpecialMedicineCount > 0) out[size++] = BattleEmulator::SPECIAL_MEDICINE;
    // Costs are taken from BattleEmulator::callAttackFun.
    if (p.mp >= 2 && (spells & Heal)) out[size++] = B::HEAL;
    if (p.mp >= 3 && (spells & Crack)) out[size++] = B::CRACK_ALLY;
    if (p.mp >= 3 && (spells & Woosh)) out[size++] = B::WOOSH_ALLY;
    if (p.mp >= 8 && (spells & Crackle)) out[size++] = B::CRACKLE;
    const bool charged = p.specialCharge && !p.dirtySpecialCharge && p.specialChargeTurn > 0;
    if (charged) out[size++] = B::ACROBATIC_STAR;
    if (equipment) {
        // Only defence and star change the self-targeted damage roll at ATK 53.
        // Other non-weapon commands can keep the current equipment.
        out[size++] = B::DEFENCE | B::ACTION_BARE_HANDS;
        if (charged) out[size++] = B::ACROBATIC_STAR | B::ACTION_BARE_HANDS;
        if (fixed || p.atk == B::BareHandsATK) {
            out[size++] = B::FLEE_ALLY | B::ACTION_BARE_HANDS;
            if (p.SpecialMedicineCount > 0) out[size++] = B::SPECIAL_MEDICINE | B::ACTION_BARE_HANDS;
            if (p.mp >= 2 && (spells & Heal)) out[size++] = B::HEAL | B::ACTION_BARE_HANDS;
        }
    }
    return size;
}

// Only completed paths are scored. Both menus fit on one page, and the only
// usable sword skill is the first entry. Non-spell actions preserve the cursor.
int cursorMoves(const std::array<int, Capacity>& actions, int length) {
    int last = 0, moves = 0;
    for (int i = 0; i < length; ++i) {
        int slot;
        switch (actions[i] & B::ACTION_ID_MASK) {
            case B::HEAL: slot = 0; break;
            case B::CRACK_ALLY: slot = 1; break;
            case B::WOOSH_ALLY: slot = 2; break;
            case B::CRACKLE: slot = 3; break;
            default: continue;
        }
        moves += std::abs(last - slot);
        last = slot;
    }
    return moves;
}

// BattleResult.position is an event count; rngCursor is deliberately separate.
bool advance(Node& n, int action, std::array<int, Capacity>& scratch,
             BattleResult& trace, uint64_t seed) {
    // Leave space for the sentinel and for one turn in the existing 5000-entry LCG cache.
    if (n.depth >= Capacity - 1 || n.rngCursor > 4900) return false;
    const int atk = n.players[0].defaultATK;
    const int enemyHp = n.players[1].hp;
    scratch[n.depth] = action;
    trace.clear();
    BattleEmulator::Main(&n.rngCursor, 1, scratch.data(), n.players, &trace,
        seed, nullptr, nullptr, -1, &n.state);
    n.changes += atk != n.players[0].defaultATK;
    // A counter is also an attack. Never accept damage dealt while unarmed.
    if (n.players[0].atk == B::BareHandsATK && n.players[1].hp < enemyHp) return false;
    n.events += trace.position;
    ++n.depth;
    return true;
}

Genome replay(const Player original[2], uint64_t seed,
              const std::array<int, Capacity>& actions, int length,
              BattleResult& trace) {
    Genome result{};
    result.turn = std::numeric_limits<int>::max();
    std::copy(actions.begin(), actions.end(), result.actions);
    Player players[2] = {original[0], original[1]};
    int cursor = 1;
    uint64_t state = 0;
    trace.clear();
    lcg::init(seed, true);
    if (length > 0)
        BattleEmulator::Main(&cursor, length, actions.data(), players, &trace,
            seed, nullptr, nullptr, -1, &state);
    result.AllyPlayer = players[0];
    result.EnemyPlayer = players[1];
    result.state = state;
    result.position = cursor;
    result.fitness = trace.position;
    result.processed = static_cast<int>((state >> 12) & 0xfffff);
    result.Initialized = players[1].hp == 0 && players[0].hp > 0 && result.processed == length;
    if (result.Initialized) result.turn = length + 1;
    return result;
}
}

Genome ActionOptimizer::RunAlgorithm(const Player original[2], uint64_t seed,
                                     const int actions[350], int budgetMs) {
    const auto started = Clock::now();
    // Reserve a small part of the *same* budget for final replay and output cleanup.
    const auto deadline = started + std::chrono::milliseconds(std::max(0, budgetMs - 10));
    Genome best{};
    best.turn = std::numeric_limits<int>::max();
    best.AllyPlayer = original[0];
    best.EnemyPlayer = original[1];
    std::fill(std::begin(best.actions), std::end(best.actions), -1);

    std::array<int, Capacity> prefix;
    prefix.fill(-1);
    int prefixLength = 0;
    while (prefixLength < Capacity && actions[prefixLength] != -1) {
        prefix[prefixLength] = actions[prefixLength];
        best.actions[prefixLength] = actions[prefixLength];
        ++prefixLength;
    }
    if (prefixLength == Capacity || seed == 0) return best;
    lcg::init(seed, true);
    Node root;
    root.players[0] = original[0];
    root.players[1] = original[1];
    // Keep the large trace off the nested native/WebAssembly call stack.
    const auto traceStorage = std::make_unique<BattleResult>();
    BattleResult& trace = *traceStorage;
    std::array<int, Capacity> scratch = prefix;
    for (int i = 0; i < prefixLength; ++i) {
        // Do not truncate an impossible prefix, or restart from turn one.
        Options options;
        const int count = candidates(root.players[0], options, true, All, true);
        if (root.players[0].hp == 0 || root.players[1].hp == 0
            || std::find(options.begin(), options.begin() + count, prefix[i]) == options.begin() + count
            || !advance(root, prefix[i], scratch, trace, seed)) return best;
    }
    if (root.players[0].hp == 0) return best;

    using Score = std::tuple<int, int, int>;
    const int infinity = std::numeric_limits<int>::max();
    Score bestScore{infinity, infinity, infinity};
    Score gearScore = bestScore;
    Genome gearWin{};
    int bestEvents = infinity;
    auto consider = [&](const Node& n, const std::array<int, Capacity>& complete) {
        auto& score = n.changes ? gearScore : bestScore;
        const int moves = cursorMoves(complete, n.depth);
        if (Score{n.events, n.changes, moves} >= score) return;
        const Genome verified = replay(original, seed, complete, n.depth, trace);
        int changes = 0;
        for (int i = 0; i < trace.position; ++i)
            if (trace.actions[i] & B::ACTION_EQUIPMENT_CHANGED) ++changes;
        if (verified.Initialized && changes == n.changes && verified.fitness == n.events
            && verified.position == n.rngCursor && verified.state == n.state
            && playerKey(verified.AllyPlayer) == playerKey(n.players[0])
            && playerKey(verified.EnemyPlayer) == playerKey(n.players[1])) {
            (changes ? gearWin : best) = verified;
            score = {verified.fitness, changes, moves};
            if (!changes) bestEvents = verified.fitness;
        }
    };
    if (root.players[1].hp == 0) {
        consider(root, prefix);
        return gearWin.Initialized ? gearWin : best;
    }
    std::vector<Path> paths;
    std::vector<Node> beam, next;
    std::vector<int> slots, order;
    uint64_t expanded = 0;
    bool timedOut = false;

    auto search = [&](int width, Group group, int spells, bool equipment = false) {
        if (timedOut || Clock::now() >= deadline) return;
        beam.clear();
        beam.push_back(root);
        paths.clear();
        size_t tableSize = 1;
        while (tableSize < static_cast<size_t>(width) * 32) tableSize <<= 1;
        slots.resize(tableSize);
        next.reserve(static_cast<size_t>(width) * 4);

        while (!beam.empty() && !timedOut) {
            next.clear();
            std::fill(slots.begin(), slots.end(), -1);
            for (const Node& parent : beam) {
                if ((expanded++ & 63) == 0 && Clock::now() >= deadline) {
                    timedOut = true;
                    break;
                }
                if (parent.events + 1 > bestEvents) continue;
                Options options;
                const int count = candidates(parent.players[0], options, equipment && parent.changes < 4, spells);
                for (int i = 0; i < count; ++i) {
                    Node child = parent;
                    child.action = options[i];
                    if (!advance(child, child.action, scratch, trace, seed)) continue;
                    if (child.changes && child.events > std::get<0>(gearScore)) continue;
                    if (child.changes >= 2 && child.events > bestEvents - MinSwitchGain) continue;
                    if (child.players[1].hp == 0 && child.events <= bestEvents) {
                        std::array<int, Capacity> complete = prefix;
                        complete[child.depth - 1] = child.action;
                        int turn = child.depth - 2;
                        for (int p = parent.path; p != NoPath; p = paths[p].parent)
                            complete[turn--] = paths[p].action;
                        if (turn != prefixLength - 1) continue;
                        consider(child, complete);
                        continue;
                    }
                    if (child.players[0].hp == 0 || child.players[1].hp == 0
                        || child.events + 1 > bestEvents) continue;
                    evaluate(child, group);
                    size_t slot = mix(child.group) & (tableSize - 1);
                    while (slots[slot] != -1 && next[slots[slot]].group != child.group)
                        slot = (slot + 1) & (tableSize - 1);
                    if (slots[slot] == -1) {
                        slots[slot] = static_cast<int>(next.size());
                        next.push_back(child);
                    } else if (child.rank < next[slots[slot]].rank) {
                        next[slots[slot]] = child;
                    }
                }
            }
            if (timedOut || next.empty()) break;
            order.resize(next.size());
            std::iota(order.begin(), order.end(), 0);
            const size_t keep = std::min(next.size(), static_cast<size_t>(width));
            auto less = [&](int a, int b) {
                if (next[a].rank != next[b].rank) return next[a].rank < next[b].rank;
                return a < b;
            };
            if (keep < order.size())
                std::nth_element(order.begin(), order.begin() + keep, order.end(), less);
            order.resize(keep);
            beam.clear();
            for (int index : order) {
                Node& n = next[index];
                paths.push_back({n.path, n.action});
                n.path = static_cast<int>(paths.size()) - 1;
                beam.push_back(n);
            }
        }
    };

    // Establish a no-switch reference. Retain the original action set as
    // well as routes through Woosh's distinct RNG consumption.
    search(1024, Group::Resources, All);
    search(8192, Group::Fine, All & ~Woosh);
    search(8192, Group::Damage, All & ~Woosh);
    search(8192, Group::Range, All);
    search(8192, Group::Resources, All);
    search(8192, Group::Range, All, true);
    search(4096, Group::Resources, All, true);
    search(16384, Group::Fine, All);
    // Seek alternative winning paths without mixing spell families.
    search(4096, Group::Range, Heal | Crack);
    search(4096, Group::Range, Crackle);

    // Revisit nearby paths lost to grouping, scoring cursor travel only at victory.
    if (best.Initialized && Clock::now() < deadline) {
        std::vector<Node> stack(best.processed + 1);
        stack[prefixLength] = root;
        const Genome base = best;
        auto repair = [&](auto&& self, int turn, int edits) -> void {
            if (timedOut || turn >= base.processed) return;
            if ((expanded++ & 255) == 0 && Clock::now() >= deadline) {
                timedOut = true;
                return;
            }
            Options options;
            const int count = candidates(stack[turn].players[0], options, false);
            for (int i = 0; i < count; ++i) {
                const int remaining = edits - (options[i] != base.actions[turn]);
                if (remaining < 0) continue;
                Node& n = stack[turn + 1];
                n = stack[turn];
                if (!advance(n, options[i], scratch, trace, seed) || n.players[0].hp == 0 || n.events > bestEvents) continue;
                if (n.players[1].hp == 0) {
                    std::fill(scratch.begin() + n.depth, scratch.end(), -1);
                    consider(n, scratch);
                } else self(self, turn + 1, remaining);
            }
        };
        repair(repair, prefixLength, 3);
    }
    // A later no-switch win may have narrowed the margin since gearWin was found.
    if (gearWin.Initialized && gearScore < bestScore
        && (std::get<1>(gearScore) < 2 || gearWin.fitness <= bestEvents - MinSwitchGain)) return gearWin;
    return best;
}

void ActionOptimizer::updateCompromiseScore(Genome&) {}