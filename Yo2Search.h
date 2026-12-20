#pragma once

#include "ActionSearch.h"
#include "BattleEmulator.h"
#include "lcg.h"
#include <algorithm>
#include <chrono>
#include <numeric>
#include <tuple>
#include <vector>

class Yo2Search {
    using B = BattleEmulator;
    using State = ActionSearchState;
    using Clock = std::chrono::steady_clock;
    static constexpr int Bare = B::ACTION_BARE_HANDS;
    static constexpr int Changed = B::ACTION_EQUIPMENT_CHANGED;

public:
    struct Result : ActionSearchResult {
        int rngPosition = 1, changes = 0, criticals = 0, moves = 0;
        double firstVictoryMs = -1, bestVictoryMs = -1, elapsedMs = 0;
    };

private:
    struct Link { int parent, action; };
    struct Node {
        State state;
        uint64_t key = 0;
        int parent = -1, action = 0, changes = 0, score = 0;
    };
    enum Profile { Damage, DamageDetail, Tactical, Resources, Thresholds };

    const Player *initial;
    uint64_t seed;
    const int32_t *prefix;
    int turns;
    BattleResult &output;
    Clock::time_point begin, deadline;
    State root;
    Result best;
    BattleResult stepLog, replayLog;
    int prefixEvents = 0, prefixChanges = 0, unchanged = INT32_MAX, partial = INT32_MIN;
    std::vector<Link> links;
    std::vector<Node> layer, candidates;
    std::vector<int> slots, order;

    double elapsed() const {
        return std::chrono::duration<double, std::milli>(Clock::now() - begin).count();
    }

    State replayPrefix(BattleResult &log) const {
        lcg::init(seed, true);
        State s{{initial[0], initial[1]}};
        log.clear();
        B::Main(&s.position, turns, prefix, s.players, &log, seed, nullptr, nullptr, -1, &s.nowState);
        return s;
    }

    // Only these Player fields are written by this encounter. Compare them
    // exactly, not the deliberately coarse frontier keys or object padding.
    static auto fields(const Player &p) {
        return std::tie(p.hp, p.mp, p.atk, p.defaultATK, p.defence, p.medicinal_herbs_count,
                        p.specialCharge, p.specialChargeTurn, p.acrobaticStar, p.acrobaticStarTurn,
                        p.inactive, p.paralysis, p.paralysisLevel, p.paralysisTurns, p.rage, p.rageTurns);
    }

    static bool same(const State &a, const State &b) {
        return a.position == b.position && a.nowState == b.nowState &&
               fields(a.players[0]) == fields(b.players[0]) && fields(a.players[1]) == fields(b.players[1]);
    }

    static int changes(const BattleResult &log) {
        int count = 0;
        for (int i = 0; i < log.position; ++i) count += (log.actions[i] & Changed) != 0;
        return count;
    }

    // Both menus fit on one page. Dragon Slash is always at row zero.
    // Spell selection survives attacks, items, equipment and the prefix boundary.
    int movements(const int32_t *suffix, int length) const {
        int row = 0, count = 0;
        for (int i = 0; i < turns + length; ++i) {
            const int id = (i < turns ? prefix[i] : suffix[i - turns]) & 0x3ff;
            if (id == B::HEAL || id == B::CRACK_ALLY) {
                const int next = id == B::CRACK_ALLY;
                count += next != row;
                row = next;
            }
        }
        return count;
    }

    // On the killing turn, zero-clamped HP can hide a counter critical.
    // Inspect its rolls on a local cursor only. The enemy normally goes first;
    // if it goes second and has <=17 HP left, the first action could not have
    // crossed a rage boundary (even a critical does at most 64 damage).
    static bool finalCounter(const State &start, const BattleResult &log, int i, int dealt) {
        const bool first = log.isEnemy[i];
        if (!first && i + 1 == log.position) return false;
        const int enemy = log.actions[first ? i : i + 1] & 0x3ff;
        if (enemy != B::ATTACK_ENEMY && enemy != B::HP_HOOVER) return false;
        const auto &a = start.players[0];
        const int rage = start.players[1].rage;
        int roll = start.position + 9 - rage; // Star, unused, critical, dodge
        if (first) {
            if (!a.acrobaticStar || a.inactive || a.paralysis) return false;
        } else {
            if (log.ehp[i] - dealt >= 18) return true;
            const int id = log.actions[i] & 0x3ff;
            const int uncharged = !(a.specialCharge && a.specialChargeTurn > 0);
            if (id != B::FLEE_ALLY) roll += 10; // actor selection, base draws, end of action
            if (id == B::DEFENCE || id == B::MEDICINAL_HERBS || id == B::CURE_PARALYSIS)
                roll += 2 * uncharged;
            if (id == B::HEAL) roll += 2 * uncharged + 1 - rage + (log.damages[i] >= 40) * (3 - rage);
            if (id == B::CRACK_ALLY) roll += uncharged + (dealt >= 18) * (3 - rage);
            if (id == B::ATTACK_ALLY || id == B::DRAGON_SLASH) {
                int attackRoll = start.position + 7;
                const bool crit = lcg::getPercent<10000>(&attackRoll) < (id == B::ATTACK_ALLY ? 200 : 100);
                roll += uncharged + (dealt > 0) * 3 + crit * (3 - rage);
            }
        }
        const int star = lcg::getPercent<100>(&roll);
        ++roll;
        return star >= 50 && star < 75 && lcg::getPercent<100>(&roll) < 2 && lcg::getPercent<100>(&roll) >= 2;
    }

    // At 61 ATK vs 58 DEF, even the largest ordinary hit is below 18.
    // Enemy actions log zero damage for a counter, so include its HP delta.
    static int criticals(const BattleResult &log, const State &last) {
        int count = 0;
        for (int i = 0; i < log.position; i += 2) {
            int dealt = 0;
            for (int j = i; j < std::min(i + 2, log.position); ++j) {
                if (log.isEnemy[j]) continue;
                const int id = log.actions[j] & 0x3ff;
                if (id == B::ATTACK_ALLY || id == B::DRAGON_SLASH || id == B::CRACK_ALLY) {
                    dealt = log.damages[j];
                    count += dealt >= 18;
                } else if (id == B::HEAL) count += log.damages[j] >= 40;
            }
            if (i + 2 < log.position) count += log.ehp[i] - log.ehp[i + 2] - dealt >= 18;
            else count += finalCounter(last, log, i, dealt);
        }
        return count;
    }

    void consider(const Node &n, const State &last, int depth, int events) {
        const bool win = n.state.players[1].hp == 0;
        // A round trip must buy at least three events over the unchanged route.
        const bool saveSwap = !n.changes && best.changes >= prefixChanges + 2 && events <= output.position + 2;
        if (win) {
            if (n.changes >= 2 && events > unchanged - 3) return;
            if (best.victory && !saveSwap && (events > output.position ||
                (events == output.position && prefixChanges + n.changes > best.changes))) return;
        } else if (best.victory || n.score <= partial) return;

        std::array<int32_t, 350> suffix;
        suffix[depth] = -1;
        int index = depth;
        suffix[--index] = n.action;
        for (int i = n.parent; i >= 0; i = links[i].parent) suffix[--index] = links[i].action;

        // Replay the actual number of prefix turns, including any implicit turn
        // after the observed input sentinel. Never append actions past a sentinel.
        auto s = replayPrefix(replayLog);
        if (!same(s, root)) return;
        B::Main(&s.position, depth, suffix.data(), s.players, &replayLog, seed,
                nullptr, nullptr, -1, &s.nowState, true);
        if (!same(s, n.state) || s.players[0].hp <= 0 || replayLog.turn + 1 != turns + depth ||
            replayLog.position != events || (s.players[1].hp == 0) != win) return;
        const int equipment = changes(replayLog);
        if (equipment != prefixChanges + n.changes) return;
        const int crit = win ? criticals(replayLog, last) : 0;
        const int moves = movements(suffix.data(), depth);
        if (win && best.victory && !saveSwap && std::tie(replayLog.position, equipment, crit, moves) >=
            std::tie(output.position, best.changes, best.criticals, best.moves)) return;
        if (Clock::now() >= deadline) return;
        if (win) {
            if (!n.changes) unchanged = replayLog.position;
            best.bestVictoryMs = elapsed();
            if (!best.victory) best.firstVictoryMs = best.bestVictoryMs;
        } else partial = n.score;
        output = replayLog;
        best.victory = win;
        best.rngPosition = s.position;
        best.changes = equipment;
        best.criticals = crit;
        best.moves = moves;
        best.length = depth;
        std::copy_n(suffix.begin(), depth + 1, best.actions.begin());
    }

    // Keep one representative per RNG/camera/charge/status cell, not one per
    // exact HP pair. Different passes restore resource and rage-boundary detail.
    // This is approximate: crossing half/quarter HP can change future rolls.
    static void rank(Node &n, Profile profile, bool equipment) {
        const auto &s = n.state;
        const auto &a = s.players[0], &e = s.players[1];
        const int star = a.acrobaticStar ? a.acrobaticStarTurn : 0;
        const int charge = a.specialCharge ? a.specialChargeTurn + 1 : 0;
        const int status = a.paralysis ? 5 + a.paralysisTurns : 0;
        uint64_t key = s.position * 8 + ((s.nowState >> 8) & 7);
        key = key * 8 + star;
        key = key * 8 + charge;
        key = key * 8 + (e.rage ? e.rageTurns : 0);
        key = (key * 16 + status) * 2 + a.inactive;
        key = key * 8 + a.hp / (profile <= DamageDetail ? 16 : 14);
        if (profile <= DamageDetail) key = key * 512 + e.hp;
        if (profile == DamageDetail) key = key * 8 + a.mp / 3;
        if (profile >= Resources) key = key * 8 + a.mp / 4;
        if (profile == Thresholds) key = key * 32 + e.hp / 16;
        if (equipment) key = key * 2 + (a.defaultATK == B::BARE_HANDS_ATK);
        n.key = key;
        int value = -100 * e.hp - (status ? 2000 + std::max(a.paralysisTurns, 0) * 1900 : 0);
        if (profile <= DamageDetail) {
            value += std::min(a.hp, 35) * (profile == Damage ? 6 : 20) + std::min(6, a.mp) * 35 + a.mp * 3;
            value += star * 200 + (charge > 1 ? 450 : 0) - a.inactive * 1600;
        } else {
            value += std::min(a.hp, 50) * 45 + std::min(8, a.mp) * 80 + a.mp * 10;
            value += star * 510 + (charge > 1 ? 1400 : 0) - a.inactive * 1800;
        }
        n.score = value - n.changes * 80;
    }

    void insert(const Node &n) {
        const size_t mask = slots.size() - 1;
        size_t i = ((n.key * 11400714819323198485ULL) >> 32) & mask;
        while (slots[i] >= 0) {
            auto &other = candidates[slots[i]];
            if (other.key == n.key) {
                if (other.score < n.score) other = n;
                return;
            }
            i = (i + 1) & mask;
        }
        slots[i] = int(candidates.size());
        candidates.push_back(n);
    }

    static constexpr int actions[] = {B::ATTACK_ALLY, B::DRAGON_SLASH, B::CRACK_ALLY,
        B::ACROBATIC_STAR, B::HEAL, B::DEFENCE, B::FLEE_ALLY, B::MEDICINAL_HERBS,
        Bare | B::ACROBATIC_STAR, Bare | B::DEFENCE};

    bool advance(const Node &p, int action, Node &n) {
        const auto &a = p.state.players[0];
        if (a.paralysis || a.inactive) {
            if (action != B::ATTACK_ALLY) return false;
            if (a.defaultATK == B::BARE_HANDS_ATK) action = Bare | B::DEFENCE;
        } else {
            if ((action & Bare) && p.changes >= 4) return false;
            if ((action & 0x3ff) == B::ACROBATIC_STAR && (!a.specialCharge || a.specialChargeTurn <= 0)) return false;
            if (action == B::HEAL && a.mp < 2) return false;
            if (action == B::CRACK_ALLY && a.mp < 3) return false;
            if (action == B::MEDICINAL_HERBS && a.medicinal_herbs_count <= 0) return false;
        }
        auto &s = n.state;
        s = p.state;
        n.parent = p.parent;
        n.action = action;
        stepLog.clear();
        B::Main(&s.position, 1, &action, s.players, &stepLog, seed, nullptr, nullptr, -1, &s.nowState, true);
        ++best.expanded;
        if (!s.players[0].hp) return false;
        // Bare Defence/Star alter the self-target RNG draws. Do not
        // accept a bare counter, and re-equip before any attack.
        if ((action & Bare) && s.players[1].hp < p.state.players[1].hp) return false;
        n.changes = p.changes + (a.defaultATK != s.players[0].defaultATK);
        return true;
    }

    // Revisit combinations merged out of the frontier. Change up to three
    // commands anywhere in the winning suffix; evaluate menus only on wins.
    void repair(const Node &p, const int32_t *anchor, int depth, int edits) {
        if (depth >= best.length || Clock::now() >= deadline) return;
        for (int action : actions) {
            const int cost = action != anchor[depth];
            if (cost > edits) continue;
            Node n;
            if (!advance(p, action, n)) continue;
            if (!n.state.players[1].hp) {
                consider(n, p.state, depth + 1, prefixEvents + 2 * depth + stepLog.position);
            } else {
                links.push_back({n.parent, n.action});
                n.parent = int(links.size() - 1);
                repair(n, anchor, depth + 1, edits - cost);
                links.pop_back();
            }
        }
    }

    void beam(int width, Profile profile, bool equipment) {
        links.clear();
        layer.assign(1, Node{root});
        for (int depth = 1; depth <= 349 - turns && !layer.empty(); ++depth) {
            // A live completed turn always logs two events, including Flee.
            // Either actor can end the last turn on its first event.
            const int before = prefixEvents + 2 * (depth - 1);
            const int limit = best.victory ? output.position + (best.changes >= prefixChanges + 2 ? 2 : 0) : INT32_MAX;
            if (before >= limit) break;
            if (Clock::now() >= deadline) return;
            candidates.clear();
            candidates.reserve(layer.size() * 6);
            size_t capacity = 32;
            while (capacity < layer.size() * 16) capacity *= 2;
            slots.assign(capacity, -1);
            int batch = 0;
            for (const Node &p : layer) {
                if ((batch++ & 127) == 0 && Clock::now() >= deadline) return;
                Node n;
                for (int action : actions) {
                    if ((action & Bare) && !equipment) break;
                    if (!advance(p, action, n)) continue;
                    if (n.state.players[1].hp == 0) {
                        consider(n, p.state, depth, before + stepLog.position);
                        continue;
                    }
                    if (before + 2 >= limit) continue;
                    rank(n, profile, equipment);
                    if (!best.victory && n.score > partial) consider(n, p.state, depth, before + stepLog.position);
                    insert(n);
                }
            }
            const int keep = std::min(width, int(candidates.size()));
            order.resize(candidates.size());
            std::iota(order.begin(), order.end(), 0);
            if (keep < int(order.size())) {
                std::nth_element(order.begin(), order.begin() + keep, order.end(), [&](int i, int j) {
                    return candidates[i].score > candidates[j].score;
                });
            }
            layer.clear();
            layer.reserve(keep);
            for (int i = 0; i < keep; ++i) {
                auto &n = candidates[order[i]];
                links.push_back({n.parent, n.action});
                n.parent = int(links.size() - 1);
                layer.push_back(n);
            }
        }
        best.completedBeamWidth = width;
    }

public:
    Yo2Search(const Player *initial, uint64_t seed, const int32_t *prefix, int turns,
              BattleResult &output, int budgetMs)
        : initial(initial), seed(seed), prefix(prefix), turns(turns), output(output),
          begin(Clock::now()), deadline(begin + std::chrono::milliseconds(budgetMs - 30)) {}

    Result run() {
        root = replayPrefix(output);
        prefixEvents = output.position;
        prefixChanges = changes(output);
        best.changes = prefixChanges;
        best.rngPosition = root.position;
        best.victory = root.players[0].hp > 0 && !root.players[1].hp;
        if (root.players[0].hp > 0 && !best.victory) {
            beam(8192, Damage, false);
            beam(8192, Tactical, false);
            beam(16384, Resources, false);
            beam(16384, DamageDetail, false);
            beam(8192, Tactical, true);
            beam(16384, Resources, true);
            beam(24576, Thresholds, true);
            links.clear();
            while (best.victory && Clock::now() < deadline) {
                const auto anchor = best.actions;
                repair(Node{root}, anchor.data(), 0, 3);
                if (anchor == best.actions) break;
            }
        }
        best.elapsedMs = elapsed();
        return best;
    }
};
