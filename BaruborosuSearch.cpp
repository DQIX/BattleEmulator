#include "BaruborosuSearch.h"
#include "BattleEmulator.h"
#include "lcg.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <iterator>
#include <memory>
#include <numeric>
#include <vector>

namespace {
using BE = BattleEmulator;
using Clock = std::chrono::steady_clock;
constexpr int NoLink = -1;
constexpr int ActionCapacity = 350;

// Compare semantic fields, not struct padding. The search buckets below are
// deliberately approximate; they are never used to verify a replay.
bool samePlayer(const Player& a, const Player& b) {
#define F(field) if (a.field != b.field) return false;
    F(hp) F(maxHp) F(atk) F(defaultATK) F(def) F(defaultDEF)
    F(speed) F(defaultSpeed) F(HealPower) F(mp) F(maxMp)
    F(specialCharge) F(dirtySpecialCharge) F(specialChargeTurn)
    F(paralysis) F(paralysisLevel) F(paralysisTurns) F(SpecialMedicineCount)
    F(defence) F(sleeping) F(sleepingTurn) F(BuffLevel) F(BuffTurns)
    F(hasMagicMirror) F(MagicMirrorTurn) F(AtkBuffLevel) F(AtkBuffTurn)
    F(TensionLevel) F(rage) F(SageElixirCount) F(ElfinElixirCount)
    F(MagicWaterCount) F(InsulateLevel) F(InsulateTurns) F(SpeedLevel)
    F(SpeedTurns) F(inactive) F(rageTurns)
#undef F
    return true;
}

struct Node {
    Player players[2];
    uint64_t state = 0;
    int rng = 1;
    int depth = 0;
    int rows = 0;
    int changes = 0;
    int link = NoLink;
    int action = -1;
    float score = 0;
};

struct Link { int parent; int action; };

bool better(int rows, int changes, int oldRows, int oldChanges) {
    return rows < oldRows || (rows == oldRows && changes < oldChanges);
}

int equipment(const Player& p) {
    if (p.defaultATK == BE::BARUBOROSU_BARE_HANDS_ATK) return BE::ACTION_BARE_HANDS;
    if (p.defaultATK == BE::BARUBOROSU_GANNAN_ATK) return BE::ACTION_GANNAN;
    return 0;
}

// Audit executed actions, not command bits. A status placeholder must not
// become a real attack. The equipment flag only appears on an ally row; if
// Kazam kills by reflection before that row, use the actual final gear too.
int auditReplay(const BattleResult& replay, const Player& start, const Player& end, int prefixLength) {
    int gear = equipment(start);
    int changes = 0;
    for (int i = 0; i < replay.position; ++i) {
        if (replay.amp[i] < 0) return -1;
        if (replay.isEnemy[i]) continue;
        const int record = replay.actions[i];
        if (record & BE::ACTION_EQUIPMENT_CHANGED) {
            gear = record & (BE::ACTION_BARE_HANDS | BE::ACTION_GANNAN);
            ++changes;
        }
        const int action = record & BE::ACTION_ID_MASK;
        if (action == BE::MULTITHRUST && gear != 0) return -1;
        if (action == BE::ATTACK_ALLY &&
            (replay.turns[i] >= prefixLength || gear == BE::ACTION_BARE_HANDS)) return -1;
    }
    return changes + (gear != equipment(end));
}

bool locked(const Player& p) { return p.inactive || p.paralysis || p.sleeping; }

constexpr int ActionSet[] = {
    BE::MULTITHRUST, BE::PSYCHE_UP_ALLY, BE::DOUBLE_UP,
    BE::BUFF, BE::MAGIC_MIRROR, BE::FULLHEAL, BE::SPECIAL_MEDICINE,
    BE::DEFENDING_CHAMPION, BE::GOSPEL_SONG, BE::MORE_HEAL,
    BE::MIDHEAL, BE::HEAL, BE::INSULATE, BE::DEFENCE, BE::MAGIC_WATER,
    BE::FLEE_ALLY
};
constexpr int EquipmentSet[] = {0, BE::ACTION_BARE_HANDS, BE::ACTION_GANNAN};

int mpCost(int action) {
    switch (action) {
    case BE::HEAL: return 2;
    case BE::BUFF: case BE::DEFENDING_CHAMPION: return 3;
    case BE::MULTITHRUST: case BE::MAGIC_MIRROR: case BE::MIDHEAL:
    case BE::INSULATE: return 4;
    case BE::MORE_HEAL: return 8;
    case BE::FULLHEAL: return 24;
    default: return 0;
    }
}

bool available(const Player& p, int action) {
    if (p.mp < mpCost(action)) return false;
    if (action == BE::SPECIAL_MEDICINE && p.SpecialMedicineCount <= 0) return false;
    if (action == BE::MAGIC_WATER && p.MagicWaterCount <= 0) return false;
    if (action == BE::GOSPEL_SONG &&
        (!p.specialCharge || p.dirtySpecialCharge || p.specialChargeTurn < 1)) return false;
    return true;
}

// Historical inputs can include status aliases and commands which are not
// offered by the search. Validate them in place; never substitute a command.
bool validPrefixCommand(const Player& p, int command) {
    const int gear = command & ~(BE::ACTION_ID_MASK | BE::ACTION_EQUIPMENT_CHANGED);
    if (gear != 0 && gear != BE::ACTION_GANNAN && gear != BE::ACTION_BARE_HANDS) return false;
    const int action = command & BE::ACTION_ID_MASK;
    switch (action) {
    case BE::ATTACK_ALLY: case BE::TURN_SKIPPED: case BE::INACTIVE_ALLY:
    case BE::SLEEPING: case BE::CURE_SLEEPING: case BE::PARALYSIS: case BE::CURE_PARALYSIS:
        return true; // Audit the actual action after status processing.
    case BE::FLEE_ALLY: return !locked(p);
    case BE::MERCURIAL_THRUST: case BE::THUNDER_THRUST: return gear == 0;
    case BE::MEDICINAL_HERBS: return p.SpecialMedicineCount > 0;
    case BE::SAGE_ELIXIR: return p.SageElixirCount > 0;
    case BE::ELFIN_ELIXIR: return p.ElfinElixirCount > 0;
    default:
        return std::find(std::begin(ActionSet), std::end(ActionSet), action) != std::end(ActionSet)
            && (action != BE::MULTITHRUST || gear == 0) && available(p, action);
    }
}

bool skippedStatusWithFlee(const Node& child, const BattleResult& replay, int firstRow = 0) {
    if ((child.action & BE::ACTION_ID_MASK) != BE::FLEE_ALLY || !locked(child.players[0])) return false;
    for (int i = firstRow; i < replay.position; ++i) {
        // When the enemy acts first, a remaining status after the recorded FLEE
        // means the unconditional skip bypassed its pre-action handler.
        if (!replay.isEnemy[i] && !replay.initiative[i] &&
            (replay.actions[i] & BE::ACTION_ID_MASK) == BE::FLEE_ALLY) return true;
    }
    return false;
}

enum Profile { Survival, Economy, Planning, Burst };

// Relaxed damage planning, not an upper bound. For each horizon compare
// releasing tension now, raising it, or spending a turn on Double Up. A later
// burst can be charged again. Assume four hits, successful charges and a
// persistent attack buff; real expiry, misses, criticals and AI come from Main.
struct DamagePlan {
    static constexpr int Horizon = 16;
    int damage[Horizon + 1][2][5]{};

    explicit DamagePlan(int defence) {
        constexpr float tension[] = {1, 1.5f, 2.5f, 4, 6};
        for (int t = 1; t <= Horizon; ++t) {
            for (int buff = 0; buff <= 1; ++buff) {
                const int atk = BE::BARUBOROSU_EQUIPPED_ATK * (2 + buff) / 2;
                const int hit = std::max(1, (2 * atk - defence) / 8);
                for (int level = 0; level <= 4; ++level) {
                    int burst = int(4 * (hit * tension[level] + 6 * level));
                    int best = burst + damage[t - 1][buff][0];
                    if (level < 4) best = std::max(best, damage[t - 1][buff][level + 1]);
                    if (!buff) best = std::max(best, damage[t - 1][1][level]);
                    damage[t][buff][level] = best;
                }
            }
        }
    }

    int capacity(const Player& p, int turns) const {
        return damage[turns][p.AtkBuffLevel == 2][p.TensionLevel];
    }

    float estimate(const Node& n, Profile profile) const {
        const Player& p = n.players[0];
        const int hp = n.players[1].hp;
        const int mirror = p.hasMagicMirror ? 25 * std::max(1, p.MagicMirrorTurn) : 0;
        int turns = 1;
        while (turns < Horizon && capacity(p, turns) + mirror < hp) ++turns;
        // Interpolate near the finish but value surplus damage less than a
        // whole turn. Compare survival resources *after* the setup cost.
        const int slack = capacity(p, turns) + mirror - hp;
        const int defence = std::clamp(p.BuffLevel, -2, 2);
        const int reserve = p.hp + defence * 70 + mirror + p.InsulateLevel * 20;
        const int expiry = p.AtkBuffLevel == 2 ? std::max(0, std::min(5, turns) - p.AtkBuffTurn) : 0;
        if (profile == Burst) {
            const int burst = capacity(p, 1);
            return hp - std::min(hp, burst) - 65.f * p.TensionLevel - 0.24f * reserve
                 - mirror + expiry * 20.f;
        }
        return 330.f * (turns + locked(p)) - std::min(300, slack) * 0.65f + hp * 0.07f
             - reserve * (profile == Survival ? 0.85f : 0.52f) + expiry * 40.f
             + (profile == Economy ? 24.f * n.changes : 0.f);
    }
};

// Nearby combat plans are often the *same* sequence of future rolls. Give
// distinct RNG cursors and AI tables room before filling the beam with minor
// variations of one plan. Later passes distinguish more status timers. This
// is lossy selection, not a claim of equivalence or dominance.
uint32_t bucket(const Node& n, Profile profile) {
    const Player& p = n.players[0];
    uint32_t key = n.rng * 16u + (n.state & 15);
    key = key * 5 + p.TensionLevel;
    key = key * 2 + (p.AtkBuffLevel == 2);
    key = key * 2 + p.hasMagicMirror;
    key = key * 5 + p.BuffLevel + 2;
    key = key * 2 + locked(p);
    if (profile != Survival) {
        key = key * 2 + p.specialCharge;
        key = key * 2 + n.players[1].rage;
        key = key * 5 + p.SpeedLevel + 2;
        key = key * 4 + std::max(0, p.AtkBuffTurn) / 2;
        key = key * 4 + std::max(0, p.BuffTurns) / 2;
    }
    if (profile == Planning || profile == Burst) {
        key = key * 11 + (p.hasMagicMirror ? 4 + p.MagicMirrorTurn : 0);
        key = key * 12 + (p.BuffLevel ? 4 + p.BuffTurns : 0);
        key = key * 10 + (p.AtkBuffLevel ? 4 + p.AtkBuffTurn : 0);
        key = key * 3 + p.InsulateLevel;
        key = key * 163 + p.defaultATK;
        key = key * 3119 + n.players[1].hp;
        key = key * 12 + (p.SpeedLevel ? 4 + p.SpeedTurns : 0);
        key = key * 10 + (p.InsulateLevel ? 4 + p.InsulateTurns : 0);
        key = key * 9 + (p.specialCharge ? p.specialChargeTurn : 0);
    }
    if (profile == Burst) {
        key = key * 7 + n.players[1].rageTurns;
        key = key * 310 + p.hp;
    }
    key ^= key >> 16;
    key *= 0x7feb352du;
    key ^= key >> 15;
    key *= 0x846ca68bu;
    return key ^ (key >> 16);
}

class Search {
    const Player* initial;
    uint64_t seed;
    Clock::time_point begin, deadline;
    DamagePlan plan;
    BaruborosuSearch::Result out;
    std::array<int, ActionCapacity> prefix{}, scratch{};
    Node root;
    BattleResult edge;
    std::vector<Node> current, candidates;
    std::vector<Link> links;
    std::vector<int> slots, order;
    std::vector<uint32_t> tags;

    double elapsed() const {
        return std::chrono::duration<double, std::milli>(Clock::now() - begin).count();
    }
    bool expired() const { return Clock::now() >= deadline; }

    void copyGenome(const Node& n, const int* genes) {
        out.genome.AllyPlayer = n.players[0];
        out.genome.EnemyPlayer = n.players[1];
        out.genome.state = n.state;
        out.genome.position = n.rng; // Keep the existing Genome cursor contract.
        out.genome.turn = n.depth + 1;
        out.genome.processed = n.depth;
        out.genome.Initialized = true;
        std::copy_n(genes, ActionCapacity, out.genome.actions);
    }

    bool prepare(const int* actions) {
        if (!actions) return out.inputValid = false;
        while (out.prefixLength < ActionCapacity && actions[out.prefixLength] != -1) {
            prefix[out.prefixLength] = actions[out.prefixLength];
            ++out.prefixLength;
        }
        if (out.prefixLength == ActionCapacity) return out.inputValid = false;
        root.players[0] = initial[0];
        root.players[1] = initial[1];
        lcg::init(seed, true);
        for (int i = 0; i < out.prefixLength; ++i) {
            if (root.players[0].hp <= 0 || root.players[1].hp <= 0) break;
            root.action = prefix[i];
            if (!validPrefixCommand(root.players[0], root.action)) return out.inputValid = false;
            const int firstRow = out.replay.position;
            BE::Main(&root.rng, 1, prefix.data(), root.players, &out.replay,
                     seed, nullptr, nullptr, -1, &root.state);
            if (skippedStatusWithFlee(root, out.replay, firstRow)) return out.inputValid = false;
        }
        root.depth = static_cast<int>((root.state >> 12) & 0xfffff);
        root.rows = out.replay.position;
        root.changes = auditReplay(out.replay, initial[0], root.players[0], out.prefixLength);
        if (root.changes < 0 || root.players[0].SpecialMedicineCount < 0 ||
            root.players[0].MagicWaterCount < 0) return out.inputValid = false;
        out.equipmentChanges = root.changes;
        copyGenome(root, prefix.data());
        if (root.depth != out.prefixLength || root.players[0].hp <= 0) return false;
        if (root.players[1].hp == 0) {
            verify(root, prefix);
            return false;
        }
        return true;
    }

    void accept(const Node& leaf) {
        if (out.victory && !better(leaf.rows, leaf.changes,
                                  out.replay.position, out.equipmentChanges)) return;
        std::array<int, ActionCapacity> genes = prefix;
        int at = leaf.depth - 1;
        genes[at] = leaf.action;
        for (int link = leaf.link; link != NoLink; link = links[link].parent)
            genes[--at] = links[link].action;
        if (at != out.prefixLength) { ++out.replayRejected; return; }
        genes[leaf.depth] = -1;
        verify(leaf, genes);
    }

    void verify(const Node& leaf, const std::array<int, ActionCapacity>& genes) {
        Player fresh[2] = {initial[0], initial[1]};
        int rng = 1;
        uint64_t state = 0;
        auto replay = std::make_unique<BattleResult>();
        lcg::init(seed, true);
        BE::Main(&rng, leaf.depth, genes.data(), fresh, replay.get(),
                 seed, nullptr, nullptr, -1, &state);
        const int changes = auditReplay(*replay, initial[0], fresh[0], out.prefixLength);
        if (fresh[1].hp != 0 || fresh[0].hp <= 0 || replay->turn + 1 != leaf.depth ||
            rng != leaf.rng || state != leaf.state ||
            replay->position != leaf.rows || changes != leaf.changes ||
            !samePlayer(fresh[0], leaf.players[0]) || !samePlayer(fresh[1], leaf.players[1])) {
            ++out.replayRejected;
            return;
        }
        if (out.victory && !better(replay->position, changes,
                                  out.replay.position, out.equipmentChanges)) return;
        if (!out.victory) out.firstVictoryMs = elapsed();
        out.victory = true;
        ++out.improvements;
        out.replay = *replay;
        out.equipmentChanges = changes;
        copyGenome(leaf, genes.data());
    }

    // Each nonterminal turn logs both enemy actions and one ally action.
    // The terminal turn can cost just one row (including a reflection).
    int remaining(const Node& n) const {
        if (!out.victory) return ActionCapacity - 1 - n.depth;
        const int rows = out.replay.position - n.rows - (n.changes >= out.equipmentChanges);
        return rows > 0 ? (rows + 2) / 3 : 0;
    }

    // Empirical slack for reflected Kazam and above-average rolls. Only
    // applied once we have a verified solution; never used as a proof.
    bool plausible(const Player& p, int hp, int left, Profile profile) const {
        if (!out.victory || left > DamagePlan::Horizon) return true;
        const int slack = profile == Survival || profile == Economy
            ? 100 + 30 * left + (p.hasMagicMirror ? 180 : 0)
            : 150 + 52 * left + (p.hasMagicMirror ? 240 : 0);
        return hp <= plan.capacity(p, left) + slack;
    }

    void insert(Node& n, Profile profile) {
        const int left = remaining(n);
        if (!left) return;
        if (!plausible(n.players[0], n.players[1].hp, left, profile)) return;
        n.score = plan.estimate(n, profile);
        const uint32_t key = bucket(n, profile);
        size_t slot = key & (slots.size() - 1);
        for (int i = 0; i < 4 && slots[slot] != -1 && tags[slot] != key; ++i)
            slot = (slot + 1) & (slots.size() - 1);
        int& id = slots[slot];
        if (id == -1) {
            tags[slot] = key;
            id = static_cast<int>(candidates.size());
            candidates.push_back(n);
        } else if (n.score < candidates[id].score ||
                   (n.score == candidates[id].score && n.changes < candidates[id].changes)) {
            tags[slot] = key;
            candidates[id] = n;
        }
    }

    void advance(const Node& parent, int command, Profile profile) {
        Node n = parent;
        n.action = command;
        scratch[n.depth++] = command;
        edge.clear();
        BE::Main(&n.rng, 1, scratch.data(), n.players, &edge,
                 seed, nullptr, nullptr, -1, &n.state);
        ++out.generated;
        if (n.players[0].hp <= 0 || n.players[0].mp < 0 || skippedStatusWithFlee(n, edge)) return;
        n.rows += edge.position;
        n.changes += n.players[0].defaultATK != parent.players[0].defaultATK;
        if (n.players[1].hp == 0) accept(n);
        else insert(n, profile);
    }

    void expand(const Node& parent, Profile profile, bool keepGear) {
        const int left = remaining(parent);
        if (!left || parent.depth >= ActionCapacity - 1) return;
        ++out.expanded;
        const Player& p = parent.players[0];
        const int gear = equipment(p);
        if (locked(p)) {
            // No command menu. Main must replace this placeholder with the
            // status/recovery action. Never offer a normal attack otherwise.
            advance(parent, BE::ATTACK_ALLY | gear, profile);
            return;
        }
        const int hp = parent.players[1].hp;
        const bool needDamage = !plausible(p, hp, left - 1, profile);
        for (int action : ActionSet) {
            if (!available(p, action)) continue;
            if (action == BE::MULTITHRUST) {
                advance(parent, BE::MULTITHRUST, profile); // always the 324 ATK spear
                continue;
            }
            if (left == 1 && hp > 200) continue;
            if (needDamage && action != BE::PSYCHE_UP_ALLY && action != BE::DOUBLE_UP) continue;
            advance(parent, action | gear, profile);
            // Setup actions roll against the ally's own defence. After Buff
            // the three default ATKs can take different zero-damage paths.
            if (keepGear || (p.BuffLevel <= 0 && profile != Burst)) continue;
            for (int other : EquipmentSet)
                if (other != gear) advance(parent, action | other, profile);
        }
    }

    void pass(int width, Profile profile, bool keepGear = false) {
        ++out.passes;
        current.clear(); links.clear();
        current.push_back(root);
        slots.resize(width * 8);
        tags.resize(slots.size());
        candidates.reserve(slots.size());
        while (!current.empty() && !expired()) {
            candidates.clear();
            std::fill(slots.begin(), slots.end(), -1);
            for (const Node& parent : current) {
                if (expired()) return;
                expand(parent, profile, keepGear);
            }
            if (candidates.empty() || expired()) return;
            order.resize(candidates.size());
            std::iota(order.begin(), order.end(), 0);
            if (int(order.size()) > width) {
                std::nth_element(order.begin(), order.begin() + width, order.end(), [&](int a, int b) {
                    return candidates[a].score < candidates[b].score;
                });
                order.resize(width);
            }
            current.clear();
            for (int id : order) {
                Node n = candidates[id];
                links.push_back({n.link, n.action});
                n.link = static_cast<int>(links.size()) - 1;
                current.push_back(n);
            }
        }
    }

public:
    Search(const Player* players, uint64_t inputSeed, int budgetMs, int variant,
           Clock::time_point started)
        : initial(players), seed(inputSeed), begin(started), plan(players[1].def) {
        const int budget = std::clamp(budgetMs, 0, 1500);
        deadline = begin + std::chrono::milliseconds(budget - std::min(35, budget / 10));
        out.variant = variant >= 0 && variant <= 3 ? variant : BaruborosuSearch::DefaultVariant;
        prefix.fill(-1);
        scratch.fill(-1);
        std::fill_n(out.genome.actions, ActionCapacity, -1);
    }

    BaruborosuSearch::Result run(const int* actions) {
        if (prepare(actions) && !out.victory) {
            // Secure a row limit quickly. Search without optional switches
            // first, then let all gear compete against the same incumbent.
            pass(256, Survival);
            if (out.variant == BaruborosuSearch::DefaultVariant) {
                if (!expired()) pass(4096, Economy, true);
                if (!expired()) pass(4096, Economy);
                if (!expired()) pass(32768, Planning);
                if (!expired()) pass(16384, Burst);
            } else if (!expired()) {
                pass(32768, static_cast<Profile>(out.variant));
            }
        }
        out.elapsedMs = elapsed();
        return out;
    }
};
}

BaruborosuSearch::Result BaruborosuSearch::Run(const Player initial[2], uint64_t seed,
                                             const int actions[350], int budgetMs, int variant) {
    const auto begin = Clock::now();
    Result result;
    {
        // Keep the emulator's large trace records off the WebAssembly stack.
        auto search = std::make_unique<Search>(initial, seed, budgetMs, variant, begin);
        result = search->run(actions);
    }
    result.elapsedMs = std::chrono::duration<double, std::milli>(Clock::now() - begin).count();
    return result;
}
