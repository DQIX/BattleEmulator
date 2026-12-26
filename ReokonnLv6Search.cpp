#include "ReokonnSearch.h"
#if defined(reo_lv6) || defined(reo_lv7)
#include <algorithm>
#include <chrono>
#include <utility>
#include <vector>

namespace {
using B = BattleEmulator;
using Clock = std::chrono::steady_clock;
constexpr int MaxHit = B::EquippedATK * 105 / 100;
constexpr int BareDefence = B::DEFENCE | B::ACTION_BARE_HANDS;
constexpr int Commands[] = {B::ATTACK_ALLY, B::DRAGON_SLASH, B::HEAL,
    B::MEDICINAL_HERBS, B::DEFENCE, BareDefence, B::FLEE_ALLY};
constexpr int None = -1;
constexpr int RngSamples = 5000; // lcg's per-seed table
constexpr int CameraStates = 16; // bits 8..11 of nowState

struct Link { int parent, action; };
struct Node { ReokonnState state; int path; };

enum class Pass { Equipment, Survival };

struct Label {
    int enemy, hp, heals, herbs, swapsToAttack;
    int parent, action, next;

    // Roughly 35 HP per recovery. Price it as 18 damage of remaining
    // offensive potential, not as a bound on what a critical can do.
    int pressure() const { return 2 * enemy - hp - 36 * (heals + herbs); }

    // A herb and a spell consume different RNG, so keep both balances.
    // This is approximate: crossing 1/2 or 1/4 HP can shift future rolls.
    bool dominates(const Label &b, Pass pass) const {
        if (hp < b.hp || enemy > b.enemy || heals < b.heals || herbs < b.herbs) return false;
        if (pass == Pass::Survival && (enemy < b.enemy || hp > b.hp)) return true;
        return swapsToAttack <= b.swapsToAttack;
    }
};

struct Search {
    const Player *initial;
    uint64_t seed;
    Clock::time_point start, deadline;
    ReokonnResult result{};
    BattleResult log{};
    std::vector<Link> links;

    double elapsed() const {
        return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    }
    bool expired() const { return Clock::now() >= deadline; }
    void step(ReokonnState &s, int action) {
        const int32_t command[] = {action, -1};
        log.clear();
        B::Main(&s.rngPosition, 1, command, s.players, &log, seed, nullptr, nullptr, -1, &s.nowState, true);
        s.resultPosition += log.position;
        for (int i = 0; i < log.position; ++i)
            s.equipmentChanges += (log.actions[i] & B::ACTION_EQUIPMENT_CHANGED) != 0;
        ++result.expanded;
    }
    void consider(const ReokonnState &s, int path, int action, int turn) {
        const auto best = std::pair{result.replay.position, result.finalState.equipmentChanges};
        if (result.victory && std::pair{s.resultPosition, s.equipmentChanges} >= best) return;
        auto actions = result.actions;
        int i = turn;
        actions[--i] = action;
        for (; path != None; path = links[path].parent) actions[--i] = links[path].action;
        if (i != result.prefixLength || expired()) return;
        std::fill(actions.begin() + turn, actions.end(), -1);
        ReokonnState exact;
        if (!ReokonnSearch::Replay(initial, seed, actions.data(), turn, exact, log) ||
            !ReokonnSearch::SameState(exact, s) || exact.players[0].hp <= 0 ||
            exact.players[1].hp != 0 || log.turn + 1 != turn) {
            ++result.rejectedReplay;
            return;
        }
        if (expired() || (result.victory && std::pair{log.position, exact.equipmentChanges} >= best)) return;
        result.bestVictoryMs = elapsed();
        if (!result.victory) result.firstVictoryMs = result.bestVictoryMs;
        result.victory = result.replayVerified = true;
        result.actions = actions;
        result.length = turn;
        result.finalState = exact;
        result.replay = log;
        ++result.updates;
    }

    void run(int horizon, int width, Pass pass) {
        if (expired() || horizon <= result.prefixLength) return;
        links.clear();
        links.reserve(width * (horizon - result.prefixLength));
        std::vector<Node> current{{result.root, None}}, next;
        current.reserve(width);
        next.reserve(width);
        // Enemy rotation is fixed within a turn. Keep a Pareto list for
        // each RNG position and camera history, not a single best hit.
        std::vector<int> heads(RngSamples * CameraStates);
        std::vector<Label> labels;
        std::vector<int> survivors;
        labels.reserve(width * std::size(Commands));
        survivors.reserve(width * std::size(Commands));
        for (int turn = result.prefixLength + 1; turn <= horizon && !current.empty(); ++turn) {
            std::fill(heads.begin(), heads.end(), None);
            labels.clear();
            int low = int(heads.size()), high = -1;
            for (int j = 0; j < int(current.size()); ++j) {
                if ((j & 127) == 0 && expired()) return;
                const Node &parent = current[j];
                // Leave room for a complete turn, including four thrusts.
                if (parent.state.rngPosition >= RngSamples - 100) continue;
                const auto &hero = parent.state.players[0];
                const bool bare = hero.defaultATK == B::BareHandsATK;
                for (int action : Commands) {
                    // Defence rolls against our own DEF; going bare can
                    // change RNG consumption. Defer swaps on neutral actions.
                    if (bare && (action == B::HEAL || action == B::MEDICINAL_HERBS || action == B::FLEE_ALLY))
                        action |= B::ACTION_BARE_HANDS;
                    if (!ReokonnSearch::Legal(hero, action) || !ReokonnSearch::Safe(hero, action)) continue;
                    auto s = parent.state;
                    step(s, action);
                    const auto &p = s.players[0];
                    if (p.hp <= 0) continue;
                    const int enemy = s.players[1].hp;
                    if (!enemy) {
                        consider(s, parent.path, action, turn);
                        continue;
                    }
                    // Only a first-strike kill can omit the second event.
                    if (result.victory && enemy > MaxHit * ((result.replay.position - s.resultPosition + 1) / 2)) continue;
                    // Both attacks re-equip. Charge that future swap only
                    // for pruning, never in the verified victory rank.
                    Label n{enemy, p.hp, p.mp / 2, p.medicinal_herbs_count,
                            s.equipmentChanges + (p.defaultATK == B::BareHandsATK), j, action, None};
                    if (pass == Pass::Survival && n.pressure() > 300) continue;
                    const int camera = int((s.nowState >> 8) & 15);
                    const int key = s.rngPosition * CameraStates + camera;
                    low = std::min(key, low);
                    high = std::max(key, high);
                    int *slot = &heads[key];
                    while (*slot != None) {
                        auto &old = labels[*slot];
                        if (old.dominates(n, pass)) break;
                        if (n.dominates(old, pass)) *slot = old.next;
                        else slot = &old.next;
                    }
                    if (*slot != None) { ++result.duplicates; continue; }
                    n.next = heads[key];
                    heads[key] = int(labels.size());
                    labels.push_back(n);
                }
            }
            // Finish the entire winning layer (first strike and swap ties).
            if (result.victory && turn * 2 >= result.replay.position) return;
            survivors.clear();
            for (int key = low; key <= high; ++key)
                for (int i = heads[key]; i != None; i = labels[i].next) survivors.push_back(i);
            if (int(survivors.size()) > width) {
                std::nth_element(survivors.begin(), survivors.begin() + width, survivors.end(),
                    [&](int a, int b) { return labels[a].pressure() < labels[b].pressure(); });
                survivors.resize(width);
            }
            // Materialize full emulator states only for retained paths.
            next.clear();
            for (int i : survivors) {
                if ((next.size() & 511) == 0 && expired()) return;
                const auto &n = labels[i];
                next.push_back(current[n.parent]);
                auto &child = next.back();
                step(child.state, n.action);
                links.push_back({child.path, n.action});
                child.path = int(links.size()) - 1;
            }
            current.swap(next);
        }
    }
};
} // namespace

#if defined(reo_lv7)
const char *ReokonnSearch::VariantName(int) { return "lv7-pareto"; }
#else
const char *ReokonnSearch::VariantName(int) { return "lv6-pareto"; }
#endif
int ReokonnSearch::VariantCount() { return 1; }
ReokonnResult ReokonnSearch::Run(const Player initial[2], uint64_t seed,
        const int32_t prefix[350], int prefixLength, int budgetMs, int, int maxTotalTurns) {
    const auto start = Clock::now();
    const auto budget = std::chrono::milliseconds(std::clamp(budgetMs, 0, DefaultBudgetMs));
    Search search{initial, seed, start, start + budget - budget / 50};
    auto &r = search.result;
    r.actions.fill(-1);
    if (!initial || !prefix || prefixLength < 0 || prefixLength >= 350 || !seed) return r;
    r.prefixLength = r.length = prefixLength;
    std::copy_n(prefix, prefixLength, r.actions.begin());
    if (!Replay(initial, seed, r.actions.data(), prefixLength, r.root, r.replay)) return r;
    r.inputValid = true;
    r.finalState = r.root;
    if (r.root.players[0].hp > 0 && (!prefixLength || r.replay.turn + 1 == prefixLength)) {
        if (r.root.players[1].hp == 0) {
            r.victory = r.replayVerified = true;
            r.firstVictoryMs = r.bestVictoryMs = search.elapsed();
        } else {
            const int horizon = std::min(99, maxTotalTurns < 0 ? 99 : maxTotalTurns);
            // Get a deep result early, keeping low-swap histories. The
            // wider pass then trades swaps for HP and damage when needed.
            search.run(horizon, 4096, Pass::Equipment);
            search.run(horizon, 32768, Pass::Survival);
        }
    }
    for (int i = 0; i < r.replay.position; ++i) {
        const int id = r.replay.actions[i] & B::ACTION_ID_MASK;
        constexpr int maxNormal = B::EquippedATK == 44 ? 11 : 10;
        if ((id == B::ATTACK_ALLY || id == B::DRAGON_SLASH) && r.replay.damages[i] > maxNormal)
            ++r.criticalHits;
    }
    r.elapsedMs = search.elapsed();
    return r;
}
#endif
