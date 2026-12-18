#include "GerunikkuSearch.h"
#include "lcg.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <numeric>
#include <map>
#include <unordered_set>
#include <utility>
#include <vector>
#include <memory>
#include <tuple>
#include <sstream>


namespace gerunikku_search {
namespace {
using BE = BattleEmulator;
using State = BE::SearchState;
using Command = BE::SearchCommand;
using Clock = std::chrono::steady_clock;
constexpr std::array<Command, 37> profile{{
    {BE::MAGIC_MIRROR, -1}, {BE::BUFF, -1}, {BE::PSYCHE_UP_ALLY, -1},
    {BE::DOUBLE_UP, -1}, {BE::MULTITHRUST, 2},
    {BE::ZAKI, 1}, {BE::ZAKI, 3}, {BE::ZARAKI, 1}, {BE::ZARAKI, 3},
    {BE::ATTACK_ALLY, 1}, {BE::ATTACK_ALLY, 2}, {BE::ATTACK_ALLY, 3},
    {BE::THUNDER_THRUST, 1}, {BE::THUNDER_THRUST, 2}, {BE::THUNDER_THRUST, 3},
    {BE::BEAST_THRUST, 1}, {BE::BEAST_THRUST, 2}, {BE::BEAST_THRUST, 3},
    {BE::VITAL_POINT_THRUST, 1}, {BE::VITAL_POINT_THRUST, 2}, {BE::VITAL_POINT_THRUST, 3},
    {BE::MERCURIAL_THRUST, 1}, {BE::MERCURIAL_THRUST, 2}, {BE::MERCURIAL_THRUST, 3},
    {BE::FLEE_ALLY, -1}, {BE::HEAL, -1}, {BE::MIDHEAL, -1},
    {BE::MORE_HEAL, -1}, {BE::FULLHEAL, -1}, {BE::GOSPEL_SONG, -1},
    {BE::SPECIAL_MEDICINE, -1}, {BE::MAGIC_WATER, -1},
    {BE::SAGE_ELIXIR, -1}, {BE::ELFIN_ELIXIR, -1}, {BE::DEFENCE, -1},
    {BE::DEFENDING_CHAMPION, -1}, {BE::INSULATE, -1}
}};

bool physical(int action) noexcept {
    return action == BE::ATTACK_ALLY || action == BE::MULTITHRUST || action == BE::THUNDER_THRUST
        || action == BE::BEAST_THRUST || action == BE::VITAL_POINT_THRUST || action == BE::MERCURIAL_THRUST;
}

// Score only complete routes. Each menu remembers its own page and row.
int cursorMoves(std::span<const std::int32_t> path) noexcept {
    int skill = 0, spell = 0, moves = 0;
    auto move = [&](int& from, int to) {
        const int pages = std::abs(from / 4 - to / 4);
        int row = from % 4;
        if (pages && &from == &spell && to / 4 == 3) row = 2;
        if (pages && &from == &skill && to / 4 == 4) row = std::min(row, 2);
        moves += pages + std::abs(row - to % 4);
        from = to;
    };
    for (int packed : path) {
        switch (BE::HeroActionId(packed)) {
            case BE::MERCURIAL_THRUST: move(skill, 2); break;
            case BE::BEAST_THRUST: move(skill, 3); break;
            case BE::VITAL_POINT_THRUST: move(skill, 4); break;
            case BE::THUNDER_THRUST: move(skill, 5); break;
            case BE::MULTITHRUST: move(skill, 6); break;
            case BE::DEFENDING_CHAMPION: move(skill, 8); break;
            case BE::MAGIC_MIRROR: move(skill, 10); break;
            case BE::PSYCHE_UP_ALLY: move(skill, 16); break;
            case BE::DOUBLE_UP: move(skill, 18); break;
            case BE::HEAL: move(spell, 0); break;
            case BE::BUFF: move(spell, 3); break;
            case BE::INSULATE: move(spell, 5); break;
            case BE::MIDHEAL: move(spell, 6); break;
            case BE::ZAKI: move(spell, 8); break;
            case BE::ZARAKI: move(spell, 11); break;
            case BE::MORE_HEAL: move(spell, 10); break;
            case BE::FULLHEAL: move(spell, 14); break;
        }
    }
    return moves;
}

struct Node {
    State state{};
    std::array<std::int32_t, 349> path{};
    int depth = 0;
    int rootIndex = 0;
    int records = 0;
    int equipmentChanges = 0;
    double score = 0;
    std::uint64_t hash = 0;
    std::shared_ptr<const std::vector<State>> alternatives;
    int firstUnconfirmedTurn = -1;
    int commonInput = -1;
    int commonPenalty = 0;
    int cameraTurns = 0;
    int observationRequests = 0;
    int riskyTurns = 0;
    int fatalOutcomes = 0;
    bool coverageComplete = true;

    void recordCamera(int turn, bool choice, bool confirmed, bool unresolvedRoots = false) {
        cameraTurns += choice;
        // Count observation boundaries on this route, not hypotheses or camera
        // replays. An unresolved prefix already awaiting a check is one request.
        const bool needsCheck = choice || (unresolvedRoots && firstUnconfirmedTurn < 0);
        if (confirmed || !needsCheck) return;
        if (firstUnconfirmedTurn < 0) firstUnconfirmedTurn = turn;
        ++observationRequests;
    }
};
Command unpack(int packed) noexcept {
    return {BE::HeroActionId(packed) | (packed & BE::HERO_CAMERA_BITS), BE::HeroTargetId(packed), BE::HeroBareHands(packed)};
}
struct Outcome {
    State state;
    int packed;
    int records;
    bool cameraChoice;
    int equipmentChanges;
};

// Among equally safe wins, prefer fewer user checks before comparing records.
// Unknown branch probabilities are never treated as uniform odds.
int safetyTier(const Node& n) noexcept {
    return n.fatalOutcomes != 0 ? 2 : (n.coverageComplete ? 0 : 1);
}
auto winningQuality(const Node& n) noexcept {
    return std::tuple{safetyTier(n), n.observationRequests, n.records + n.commonPenalty,
                      n.records, n.equipmentChanges};
}
auto queueQuality(const Node& n) noexcept {
    return std::tuple{safetyTier(n), n.observationRequests, n.score, n.records, n.equipmentChanges};
}
// This is only a hash bucket selector. FULL semantic equality, including the
// complete camera snapshot, is required before dropping a duplicate.
std::uint64_t bucketHash(const State& s) noexcept {
    std::uint64_t h = s.nowState ^ (std::uint64_t(s.position) * 0x9e3779b97f4a7c15ULL);
    for (const Player& p : s.players) {
        h ^= std::uint64_t(std::uint32_t(p.hp)) + 0x9e3779b97f4a7c15ULL + (h << 6) + (h >> 2);
        h ^= std::uint64_t(std::uint32_t(p.mp)) + (std::uint64_t(p.TensionLevel) << 32)
             + (h << 6) + (h >> 2);
    }
    return h;
}

// Tactical value estimates are not transitions and never modify the real world.
// Estimate the cheapest mix of immediate and charged MULTITHRUST attacks.
double bossDistance(const State& s) noexcept {
    const Player& h = s.players[0];
    const Player& b = s.players[2];
    if (b.hp == 0) return 0;
    constexpr double tension[] = {1, 1.5, 2.5, 4, 6};
    double best = 1000;
    for (int buff = 0; buff != 2; ++buff) {
        const double atk = buff ? std::max(double(h.atk), h.defaultATK * 1.5) : h.atk;
        const double base = std::max(1.0, (atk * .5 - b.def * .25) * .5);
        const int level = std::clamp(h.TensionLevel, 0, 4);
        for (int charge = level; charge <= 4; ++charge) {
            const double damage = (base * tension[charge] + charge * 5) * 3.7 * 1.25;
            const double following = (base * 4 + 15) * 3.7 * 1.25;
            const double turns = (buff ? 1.0 : 0.0) + (charge - level)
                + 1.0 + std::max(0.0, b.hp - damage) / following * 4.0;
            // A soft boundary preserves incremental damage value near a kill.
            const double finishCredit = b.hp < damage ? .45 * (1.0 - b.hp / damage) : 0.0;
            best = std::min(best, turns - finishCredit);
        }
    }
    return best;
}
double estimate(const State& s, int records, int mode) noexcept {
    const Player& h = s.players[0];
    if (h.hp <= 0) return 1e9;
    const int sides = (s.players[1].hp > 0) + (s.players[3].hp > 0);
    const double boss = bossDistance(s);
    // Side removal saves a complete enemy action on every subsequent turn.
    double score = records + boss * 3.0 + sides * (5.0 + boss * .8);
    score += (s.players[1].hp + s.players[3].hp) * .002;
    const double hpRatio = double(h.hp) / std::max(1, h.maxHp);
    score += (1 - hpRatio) * (mode == 1 ? 7.0 : 3.0);
    if (h.hp < 70) score += (70 - h.hp) * .12;
    if (s.players[2].hp > 0 && !h.hasMagicMirror && h.TensionLevel != 4)
        score += mode == 2 ? 1.5 : 4.0;
    if (h.confused || h.paralysis || h.sleeping) score += 7.0;
    if (h.inactive) score += 2.5;
    if (h.mp < 12) score += (12 - h.mp) * .3;
    if (mode == 2) score += boss * .65 - h.TensionLevel * .35;
    return score;
}
// Abstract classes are diversity quotas, never exact equivalence/dominance.
unsigned diversityClass(const State& s) noexcept {
    const Player& h = s.players[0];
    return unsigned((s.players[1].hp > 0) | ((s.players[3].hp > 0) << 1))
        | (unsigned(std::clamp(h.TensionLevel, 0, 4)) << 2)
        | (unsigned(h.hasMagicMirror) << 5)
        | (unsigned(h.AtkBuffLevel > 0) << 6)
        | (unsigned(h.confused || h.paralysis || h.sleeping) << 7);
}

class Engine {
    const Player* initial;
    std::uint64_t seed;
    std::span<const std::int32_t> prefix;
    Limits limits;
    Clock::time_point started = Clock::now();
    Clock::time_point deadline;
    Result out;
    Node root;
    Node best;
    bool haveWin = false;
    bool refining = false;
    bool protectZero = false;
    std::vector<Outcome> variantScratch;
    std::vector<Outcome> alternativeScratch;
    std::vector<Node> current;
    std::vector<Node> children;
    std::vector<Node> selected;
    std::vector<Node> roots;
    std::vector<std::size_t> order;
    double bestPartial = std::numeric_limits<double>::infinity();
    std::uint64_t noiseSalt = 0;
    double noiseScale = 0;

    double elapsed() const { return std::chrono::duration<double, std::milli>(Clock::now() - started).count(); }
    bool expired() const { return Clock::now() >= deadline; }
    bool room(const Node& n) {
        // The emulator owns fixed RNG/result buffers. Stop BEFORE capacity, not
        // by changing RNG position or continuing beyond the supplied gene.
        if (n.depth >= limits.maxSuffixTurns || prefix.size() + n.depth >= 349) return false;
        if (n.state.position >= 6400 || n.records > 990) {
            out.capacityLimited = true;
            return false;
        }
        return n.state.players[0].hp > 0 && !allEnemiesDead(n.state);
    }
    static bool candidates(const State& parent, const Command cmd, std::vector<Outcome>& outcomes,
                           Statistics& stats) {
        outcomes.clear();
        const int packed = BE::PackHeroAction(cmd.action, cmd.target, cmd.bareHands);
        State prepared, child;
        BE::CameraContinuation continuation;
        ++stats.battlePreparations;
        if (!BE::PrepareSearchTurn(parent, cmd, &prepared, &continuation)) return false;
        const auto finish = [&](const int choice) {
            child = prepared;
            ++stats.transitions;
            stats.cameraReplays += continuation.ready;
            return BE::CompleteSearchCamera(&child, continuation, choice);
        };
        if (finish(packed)) {
            outcomes.push_back({child, packed, continuation.records,
                                camera::UsedBranchChoice(), continuation.equipmentChanges});
            return true;
        }
        if (!camera::BranchPending() || BE::HeroCameraActor(packed) >= 0) return false;
        bool complete = true;
        for (int actor = 0; actor < parent.cameraRuntime.presentationActorCount; ++actor) {
            for (bool param5 : {false, true}) {
                const int choice = BE::WithCameraChoice(packed, actor, param5);
                if (!finish(choice)) { complete = false; continue; }
                bool duplicate = false;
                for (const auto& old : outcomes) if (sameState(old.state, child)) { duplicate = true; break; }
                if (!duplicate) outcomes.push_back({child, choice, continuation.records,
                                                    true, continuation.equipmentChanges});
            }
        }
        return complete && !outcomes.empty();
    }
    void debugBranches() {
        // Read the verified replay, not a possibly rejected incumbent. The full
        // conditional gene is for DEBUG3 reproduction only, never normal output.
        std::ostringstream gene;
        gene << "DEBUG3_GENE";
        for (int turn = 0; turn < out.totalTurns; ++turn) {
            const int packed = out.gene[turn];
            gene << ' ' << packed;
            if (BE::HeroCameraActor(packed) < 0) continue;
            const bool fixed = turn < out.pastTurns && BE::HeroCameraActor(prefix[turn]) >= 0;
            std::ostringstream row;
            row << "DEBUG3_BRANCH turn=" << turn + 1 << " fixed=" << fixed
                << " cameraActor=" << BE::HeroCameraActor(packed)
                << " cameraParam5=" << BE::HeroCameraParam5(packed) << " packed=" << packed;
            out.cameraDebugRows.push_back(row.str());
        }
        out.cameraDebugRows.push_back(gene.str());

        // Replay just the boundary input without the chosen hypothesis. Use
        // the search's own exact-state merging, not a separate mask sweep.
        const int turn = out.firstUnconfirmedTurn;
        if (turn < 0 || turn >= out.totalTurns || !out.cameraCoverageComplete) return;
        auto battle = std::make_unique<BattleResult>();
        const auto previewBranch = [&](const State& after, int packed, const auto& path) {
            // The camera ran after T's battle records. Only the next battle
            // can expose its effect. Never use a different input per branch,
            // and stop before running the next camera (no Cartesian product).
            auto& preview = out.branchPreviews.emplace_back();
            preview.path.assign(path.begin(), path.begin() + turn + 1);
            preview.path.back() = packed;
            if (out.commonInput > 0 && after.position < 6400) {
                const int next = out.commonInput;
                State state = after;
                BE::CameraContinuation beforeNextCamera;
                battle->clear();
                camera::BindRuntimeState(&state.cameraRuntime);
                BE::Main(&state.position, 1, nullptr, state.players, battle.get(), 0,
                         nullptr, nullptr, -1, &state.nowState, -1, false, next, false,
                         nullptr, &beforeNextCamera);
                camera::UnbindRuntimeState();
                preview.hpAfter = state.players[0].hp;
                for (int i = 0; i < battle->position; ++i)
                    preview.events.push_back({battle->actions[i], battle->damages[i], battle->isEnemy[i] != 0});
            }
            std::ostringstream row;
            row << "DEBUG3_OPTION turn=" << turn + 1 << " selected="
                << std::equal(preview.path.begin(), preview.path.end(), out.gene.begin())
                << " cameraActor=" << BE::HeroCameraActor(packed)
                << " cameraParam5=" << BE::HeroCameraParam5(packed) << " packed=" << packed
                << " rngPosition=" << after.position << " hp=" << after.players[0].hp;
            out.cameraDebugRows.push_back(row.str());
        };
        if (turn + 1 == out.pastTurns) {
            out.branchPreviews.reserve(roots.size());
            for (const auto& n : roots) previewBranch(n.state, n.path[turn], n.path);
        } else if (BE::HeroCameraActor(out.gene[turn]) >= 0) {
            Statistics diagnosticStats;
            const Command input = unpack(out.gene[turn] & ~BE::HERO_CAMERA_BITS);
            if (!candidates(out.publicationState, input, variantScratch, diagnosticStats)) return;
            out.branchPreviews.reserve(variantScratch.size());
            for (const auto& v : variantScratch) previewBranch(v.state, v.packed, out.gene);
        }
    }
    bool matchesObservation(const Node& n, int throughTurns = -1) {
        if (limits.observedActions.empty() && limits.observedDamages.empty()) return true;
        std::array<int, 350> actions, damages;
        actions.fill(-1);
        damages.fill(-1);
        std::copy(limits.observedActions.begin(), limits.observedActions.end(), actions.begin());
        std::copy(limits.observedDamages.begin(), limits.observedDamages.end(), damages.begin());
        State check;
        BE::InitializeSearchState(&check, initial, limits.initialPosition);
        auto gene = out.gene;
        std::copy_n(n.path.begin(), prefix.size(), gene.begin());
        const int turns = throughTurns < 0 ? int(prefix.size()) + 1 : throughTurns;
        const bool matched = BE::Main(&check.position, turns, gene.data(), check.players,
                                     nullptr, seed, actions.data(), damages.data(), 350, &check.nowState,
                                      -1, false, -1, false);
        return matched;
    }
    bool replay(const Node& candidate, bool keep) {
        ++out.stats.replayChecks;
        std::array<std::int32_t, 350> gene;
        gene.fill(-1);
        std::copy_n(candidate.path.begin(), prefix.size() + candidate.depth, gene.begin());
        State checked{};
        lcg::init(seed, true);
        if (!BE::InitializeSearchState(&checked, initial, limits.initialPosition)) return false;
        BattleResult result{};
        const int turns = int(prefix.size()) + candidate.depth;
        if (turns > 0) {
            BE::Main(&checked.position, turns, gene.data(), checked.players, &result,
                     seed, nullptr, nullptr, -1, &checked.nowState, -1, false, -1, false);
            checked.cameraRuntime = camera::CaptureRuntimeState();
            if (camera::BranchPending()) {
                ++out.stats.replayFailures;
                return false;
            }
        }
        if (!sameState(checked, candidate.state) || result.position != candidate.records
            || result.equipmentChanges != candidate.equipmentChanges) {
            ++out.stats.replayFailures;
            return false;
        }
        // A status can block re-equipping, then clear before the hero acts.
        // Check the actual attack and equipment events, not just command bits.
        bool bare = false;
        for (int i = 0; i < result.position; ++i) {
            if (result.equipmentChange[i]) bare = result.equipmentChange[i] == 2;
            if (bare && result.turns[i] >= int(prefix.size()) && !result.isEnemy[i]
                && physical(result.actions[i])) return false;
        }
        if (keep) {
            out.gene = gene;
            out.battle = result;
            out.finalState = checked;
            out.totalTurns = turns;
            out.won = allEnemiesDead(checked) && checked.players[0].hp > 0;
            out.verified = true;
            out.firstUnconfirmedTurn = candidate.firstUnconfirmedTurn;
            out.commonInput = candidate.commonInput;
            out.cameraTurns = candidate.cameraTurns;
            out.riskyTurns = candidate.riskyTurns;
            out.equipmentChanges = candidate.equipmentChanges;
            out.fatalOutcomes = candidate.fatalOutcomes;
            out.cameraCoverageComplete = candidate.coverageComplete;
            out.publishedTurns = candidate.firstUnconfirmedTurn < 0 ? turns
                : std::min(turns, candidate.firstUnconfirmedTurn);
            out.battle.publicTurnLimit = out.publishedTurns;
            out.publicationState = checked;
            if (out.publishedTurns < turns) {
                State boundary;
                BE::InitializeSearchState(&boundary, initial, limits.initialPosition);
                BE::Main(&boundary.position, out.publishedTurns, gene.data(), boundary.players,
                         nullptr, seed, nullptr, nullptr, -1, &boundary.nowState, -1, false, -1, false);
                boundary.cameraRuntime = camera::CaptureRuntimeState();
                out.publicationState = boundary;
            }
        }
        return true;
    }
    bool worse(const Node& a, const Node& b) const {
        if (protectZero && safetyTier(a) == safetyTier(b) && a.observationRequests == b.observationRequests
            && a.commonPenalty == b.commonPenalty) {
            if (!b.equipmentChanges && a.equipmentChanges >= 2) return a.records + 3 > b.records;
            if (!a.equipmentChanges && b.equipmentChanges >= 2) return b.records + 3 <= a.records;
        }
        return winningQuality(a) > winningQuality(b);
    }
    void consider(const Node& n) {
        const bool win = allEnemiesDead(n.state);
        if (win) {
            if (n.state.players[0].hp <= 0) return;
            if (haveWin && worse(n, best)) return;
            if (haveWin && winningQuality(n) == winningQuality(best)
                && cursorMoves({n.path.data(), prefix.size() + n.depth})
                    >= cursorMoves({out.gene.data(), std::size_t(out.totalTurns)})) return;
            if (!replay(n, true)) return;
            if (!haveWin) out.stats.firstWinMs = elapsed();
            haveWin = true;
            best = n;
            ++out.stats.updates;
        } else if (!haveWin) {
            const double value = estimate(n.state, n.records, 0);
            const int risk = safetyTier(n);
            const int bestRisk = safetyTier(best);
            if (risk < bestRisk || (risk == bestRisk && value < bestPartial)) {
                bestPartial = value;
                best = n;
            }
        }
    }
    void select(int width, bool diverse) {
        order.resize(children.size());
        std::iota(order.begin(), order.end(), std::size_t(0));
        std::sort(order.begin(), order.end(), [&](auto a, auto b) {
            if (queueQuality(children[a]) != queueQuality(children[b]))
                return queueQuality(children[a]) < queueQuality(children[b]);
            return a < b;
        });
        selected.clear();
        auto accept = [&](std::size_t index) {
            Node& c = children[index];
            for (const Node& n : selected) {
                if (n.hash == c.hash && sameState(n.state, c.state)
                    && n.alternatives == c.alternatives
                    && safetyTier(n) <= safetyTier(c)
                    && (!c.coverageComplete || n.coverageComplete)
                    && winningQuality(n) <= winningQuality(c)
                    && n.firstUnconfirmedTurn == c.firstUnconfirmedTurn) {
                    ++out.stats.exactDuplicates;
                    return false;
                }
            }
            selected.push_back(std::move(c));
            return true;
        };
        std::vector<bool> used(children.size());
        const int elite = diverse ? std::max(1, width / 2) : width;
        for (std::size_t i : order) {
            if (int(selected.size()) >= elite) break;
            used[i] = accept(i);
        }
        if (diverse) {
            std::array<int, 256> counts{};
            for (const Node& n : selected) ++counts[diversityClass(n.state)];
            const int quota = std::max(1, width / 12);
            for (std::size_t i : order) {
                if (int(selected.size()) >= width) break;
                if (used[i]) continue;
                const unsigned group = diversityClass(children[i].state);
                if (counts[group] >= quota) continue;
                if (accept(i)) { used[i] = true; ++counts[group]; }
            }
        }
        for (std::size_t i : order) {
            if (int(selected.size()) >= width) break;
            if (!used[i]) accept(i);
        }
        current.swap(selected);
    }
    bool costBound(const Node& n) const {
        if (!haveWin) return false;
        // A nonterminal path still needs at least one more battle record.
        return worse(n, best) || winningQuality(n) == winningQuality(best);
    }

    bool expandCommand(const Node& parent, const Command cmd, const int mode,
                       std::vector<Node>& destination) {
        bool complete = candidates(parent.state, cmd, variantScratch, out.stats);
        int deaths = 0;
        // The player cannot see the previous camera. Score the SAME move on
        // every surviving route, with no probabilities assigned to the routes.
        double worst = 0;
        const auto assess = [&](const std::vector<Outcome>& outcomes) {
            for (const auto& v : outcomes) {
                deaths += v.state.players[0].hp <= 0;
                if (parent.alternatives)
                    worst = std::max(worst, estimate(v.state, v.records, 0));
            }
        };
        assess(variantScratch);
        if (parent.alternatives) for (const auto& possible : *parent.alternatives) {
            if (expired() || possible.position >= 6400) { complete = false; break; }
            if (sameState(possible, parent.state)) continue;
            if (possible.players[0].hp <= 0) { ++deaths; continue; }
            if (allEnemiesDead(possible)) continue;
            if (!canSearchCommand(possible, cmd)) { complete = false; continue; }
            complete = candidates(possible, cmd, alternativeScratch, out.stats) && complete;
            assess(alternativeScratch);
        }
        const bool safe = deaths == 0 && complete && parent.coverageComplete;
        if (parent.alternatives && !safe) return false;
        std::shared_ptr<std::vector<State>> siblings;
        if (parent.firstUnconfirmedTurn < 0 && !parent.alternatives && variantScratch.size() > 1) {
            siblings = std::make_shared<std::vector<State>>();
            siblings->reserve(variantScratch.size());
            for (const auto& v : variantScratch) siblings->push_back(v.state);
        }
        const auto begin = destination.size();
        for (const auto& v : variantScratch) {
            if (v.state.players[0].hp <= 0) continue;
            Node child = parent;
            child.state = v.state;
            child.path[prefix.size() + parent.depth] = v.packed;
            ++child.depth;
            child.records += v.records;
            child.equipmentChanges += v.equipmentChanges;
            child.coverageComplete = parent.coverageComplete && complete;
            child.riskyTurns += !safe;
            child.fatalOutcomes += deaths;
            const int turn = int(prefix.size()) + parent.depth;
            child.recordCamera(turn, v.cameraChoice, false, parent.alternatives != nullptr);
            if (parent.firstUnconfirmedTurn >= 0 && turn == parent.firstUnconfirmedTurn + 1 && safe) {
                child.commonInput = v.packed & ~BE::HERO_CAMERA_BITS;
                // Charge the disadvantage of the worst branch even if the
                // nominal route subsequently wins very quickly.
                if (parent.alternatives)
                    child.commonPenalty = int(std::ceil(worst - estimate(v.state, v.records, 0)));
            }
            // Only one common move is issued. Beyond it the plan is conditional
            // on a new battle observation, not on knowing the hidden camera.
            child.alternatives = siblings;
            child.hash = bucketHash(child.state);
            child.score = estimate(child.state, child.records, mode) + child.commonPenalty;
            if (noiseScale != 0) {
                std::uint64_t x = child.hash + noiseSalt;
                x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
                x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
                x ^= x >> 31;
                child.score += noiseScale * (double(x >> 11) * 0x1p-53 - .5);
            }
            destination.push_back(std::move(child));
        }
        return safe && destination.size() != begin;
    }

    bool expand(const Node& parent, int mode) {
        ++out.stats.expanded;
        const std::size_t begin = children.size();
        bool haveSafeCommand = false;
        bool sweepComplete = true;
        const auto& p = parent.state.players;
        const bool unarmed = p[0].defaultATK != initial[0].defaultATK;
        // Establish the low-cost beam reference before testing equipment round trips.
        // Open all recovery options immediately if the first beam fails, and in
        // every refinement pass (including best-first), regardless of the incumbent.
        const bool conserve = limits.variant == 0 && !refining && (out.stats.passes == 1 || haveWin);
        for (Command cmd : profile) {
            if (expired()) { sweepComplete = false; break; }
            if (conserve && (cmd.action == BE::MORE_HEAL || cmd.action == BE::FULLHEAL
                || cmd.action == BE::GOSPEL_SONG)) continue;
            if (!canSearchCommand(parent.state, cmd)) continue;
            haveSafeCommand = expandCommand(parent, cmd, mode, children) || haveSafeCommand;
            // A defence buff can change RNG use in the self/target damage
            // helper. Allow at most one unequip/reequip pair in the suffix.
            if (!unarmed && (parent.equipmentChanges >= 4
                || parent.equipmentChanges != roots[parent.rootIndex].equipmentChanges
                || (refining && p[0].BuffLevel <= 0 && (cmd.target < 1 || p[cmd.target].BuffLevel <= 0)))) continue;
            cmd.bareHands = true;
            if (canSearchCommand(parent.state, cmd))
                haveSafeCommand = expandCommand(parent, cmd, mode, children) || haveSafeCommand;
        }
        // An unsafe fallback is admissible only after all other inputs were checked.
        if (haveSafeCommand || !sweepComplete)
            children.erase(std::remove_if(children.begin() + begin, children.end(),
                [&](const Node& n) { return n.riskyTurns > parent.riskyTurns; }), children.end());
        for (std::size_t i = begin; i < children.size(); ++i) consider(children[i]);
        return sweepComplete;
    }

    void beam(const Node& start, int width, int mode, bool diverse, bool allRoots = true) {
        ++out.stats.passes;
        current.clear();
        if (allRoots) current = roots;
        else current.push_back(start);
        while (!current.empty() && !expired()) {
            children.clear();
            for (const Node& parent : current) {
                if (!room(parent)) continue;
                if (costBound(parent)) { ++out.stats.boundPruned; continue; }
                if (!expand(parent, mode)) return;
                const std::size_t capacity = std::max(32, width * 4);
                if (children.size() > capacity) {
                    std::nth_element(children.begin(), children.begin() + capacity, children.end(),
                        [](const Node& a, const Node& b) { return queueQuality(a) < queueQuality(b); });
                    children.resize(capacity);
                }
            }
            children.erase(std::remove_if(children.begin(), children.end(),
                [&](const Node& n) { return !room(n) || costBound(n); }), children.end());
            if (children.empty()) return;
            select(width, diverse);
        }
    }

    // Optimistic attack envelope: with t actions left, try attacking now,
    // raising tension, or trading an action for Double Up. This is a queue
    // ordering heuristic, not a damage bound (criticals and misses matter).
    using Damage = std::array<std::array<int, 5>, 2>;
    std::array<Damage, 8> damage{};
    void planDamage() {
        constexpr double power[] = {1, 1.5, 2.5, 4, 6};
        const int weapon = initial[0].defaultATK;
        for (int t = 1; t < int(damage.size()); ++t) {
            const auto& prev = damage[t - 1];
            for (int buff : {0, 1}) {
                const double hit = (weapon * (buff ? .375 : .25) - initial[2].def * .125);
                for (int level = 0; level <= 4; ++level) {
                    const int thrust = int((hit * power[level] + 5 * level) * 4 * 1.25 * 1.025);
                    const int thunder = int(weapon * power[level] + 5 * level);
                    damage[t][buff][level] = std::max({prev[buff][0] + std::max(thrust, thunder),
                        prev[buff][std::min(4, level + 1)], prev[1][level]});
                }
            }
        }
    }
    double priority(const Node& n) const {
        const auto& p = n.state.players;
        const auto& h = p[0];
        const int sides = (p[1].hp > 0) + (p[3].hp > 0);
        int turns = 0;
        while (turns < int(damage.size()) - 1
               && damage[turns][h.AtkBuffLevel > 0][h.TensionLevel] < p[2].hp) ++turns;
        // Each surviving guard adds a record per turn, the boss adds two.
        // Compare clearing the guards first with finishing the boss first.
        const int guards = sides * (sides + 1) / 2;
        const int remaining = !turns ? guards : std::min(3 * (turns + sides) - 2 + (sides == 2),
            (3 + sides) * turns - 2 + guards);
        return n.records + n.commonPenalty + remaining + n.equipmentChanges * .45 + std::max(0, 100 - h.hp) * .018
            + (h.confused || h.paralysis ? 4 : 0) - (h.hasMagicMirror ? .5 : 0)
            - n.depth * .04 + p[2].hp * .00015;
    }
    void bestFirst() {
        ++out.stats.passes;
        planDamage();
        using Rank = std::tuple<int, int, double>;
        std::multimap<Rank, Node> pending;
        std::unordered_set<std::uint64_t> visited;
        const std::size_t capacity = std::min(4096, limits.maxBeamWidth * 32);
        for (const Node& n : roots) pending.emplace(Rank{safetyTier(n), n.observationRequests, priority(n)}, n);
        while (!pending.empty() && !expired()) {
            auto entry = pending.extract(pending.begin());
            const Node& parent = entry.mapped();
            if (!room(parent) || costBound(parent)) continue;
            // Approximate diversity filter for this pass only. The beam keeps
            // full state equality, including every camera hypothesis.
            if (parent.depth && !visited.insert(parent.hash ^ diversityClass(parent.state)).second) continue;
            children.clear();
            if (!expand(parent, 0)) return;
            for (auto& n : children) {
                if (!room(n) || costBound(n) || visited.contains(n.hash ^ diversityClass(n.state))) continue;
                const Rank rank{safetyTier(n), n.observationRequests, priority(n)};
                if (pending.size() == capacity) {
                    auto last = std::prev(pending.end());
                    if (last->first <= rank) continue;
                    pending.erase(last);
                }
                pending.emplace(rank, std::move(n));
            }
        }
    }

    bool bestPrefix(const int depth, Node& n) {
        n = roots[best.rootIndex];
        std::vector<Node> atCut;
        for (int i = 0; i < depth; ++i) {
            if (expired()) return false;
            const int packed = best.path[prefix.size() + i];
            const Command input{BE::HeroActionId(packed), BE::HeroTargetId(packed), BE::HeroBareHands(packed)};
            atCut.clear();
            expandCommand(n, input, 0, atCut);
            const auto matching = std::find_if(atCut.begin(), atCut.end(),
                [&](const Node& x) { return x.path[prefix.size() + i] == packed; });
            if (matching == atCut.end()) return false;
            n = *matching;
        }
        return true;
    }

    void neighborhood(const int trial, const int width) {
        if (!haveWin || best.depth < 2) return;
        // Rebuild a principal-variation checkpoint, then replan ALL subsequent
        // inputs using exactly the same camera/safety-aware expansion. Sweep
        // cuts through the suffix and continue broad root passes in between.
        const int cut = 1 + trial % (best.depth - 1);
        Node start;
        if (!bestPrefix(cut, start)) return;
        noiseSalt = std::uint64_t(trial + 1) * 0x9e3779b97f4a7c15ULL;
        noiseScale = 1.0 + trial % 4;
        beam(start, width, trial % 3, true, false);
        noiseScale = 0;
    }
public:
    Engine(const Player* p, std::uint64_t s, std::span<const std::int32_t> past, Limits l)
        : initial(p), seed(s), prefix(past), limits(l) {
        const double budget = std::isfinite(l.milliseconds) && l.milliseconds >= 0
            ? std::min(l.milliseconds, 86400000.0) : 0.0;
        const double reserve = std::min(2.0, std::max(.05, budget * .02));
        deadline = limits.debugPasses > 0 ? Clock::time_point::max()
            : started + std::chrono::duration_cast<Clock::duration>(
            std::chrono::duration<double, std::milli>(std::max(0.0, budget - reserve)));
        out.gene.fill(-1);
        out.pastTurns = int(prefix.size());
    }
    Result run() {
        if (!initial || prefix.size() > 349 || !std::isfinite(limits.milliseconds)
            || limits.milliseconds < 0 || limits.initialPosition < 1 || limits.initialPosition >= 6400
            || limits.maxSuffixTurns < 0 || limits.maxBeamWidth < 1 || limits.maxBeamWidth > 4096
            || limits.variant < 0 || limits.variant > 2) {
            out.validInput = false;
            out.error = "invalid search input or limits";
            return std::move(out);
        }
        if (limits.observedActions.size() > 349 || limits.observedDamages.size() > 349) {
            out.validInput = false;
            out.error = "observation exceeds supplied history";
            return std::move(out);
        }
        for (int a : prefix) {
            if (a <= 0) {
                out.validInput = false;
                out.error = "fixed prefix must contain commands, not a terminator";
                return std::move(out);
            }
        }
        lcg::init(seed, true);
        if (!BE::InitializeSearchState(&root.state, initial, limits.initialPosition)) {
            out.validInput = false;
            out.error = "emulator could not initialize input world";
            return std::move(out);
        }
        // Replay exactly the fixed prefix, using Main's original command/history
        // semantics (including status-display actions). Never optimize this part.
        std::copy(prefix.begin(), prefix.end(), out.gene.begin());
        std::copy(prefix.begin(), prefix.end(), root.path.begin());
        struct PendingPrefix { Node node; int turn; };
        std::vector<PendingPrefix> deferred;
        deferred.push_back({root, 0});
        std::vector<Outcome> prefixOutcomes;
        bool rootCoverageComplete = true;
        while (!deferred.empty()) {
            // A zero budget is the existing DEBUG2 root-only inspection mode.
            if (limits.milliseconds > 0 && expired()) {
                rootCoverageComplete = false;
                break;
            }
            PendingPrefix work = std::move(deferred.back());
            deferred.pop_back();
            Node& parent = work.node;
            const int i = work.turn;
            if (i == int(prefix.size())) {
                if (!matchesObservation(parent)) continue;
                auto duplicate = std::find_if(roots.begin(), roots.end(), [&](const Node& old) {
                    return sameState(old.state, parent.state);
                });
                if (duplicate != roots.end()) {
                    if (winningQuality(parent) < winningQuality(*duplicate)) *duplicate = std::move(parent);
                    continue;
                }
                // Limit only the already-observation-matched SEARCH roots.
                // This is never a seed rejection; incomplete coverage is explicit.
                if (roots.size() >= static_cast<std::size_t>(limits.maxBeamWidth)) {
                    rootCoverageComplete = false;
                    out.capacityLimited = true;
                    break;
                }
                roots.push_back(std::move(parent));
                continue;
            }
            if (parent.state.position >= 6400 || parent.records > 990) {
                out.capacityLimited = true;
                rootCoverageComplete = false;
                continue;
            }
            if (allEnemiesDead(parent.state) || parent.state.players[0].hp <= 0) continue;
            const bool fixed = limits.debugFixedBranches && (prefix[i] & BE::HERO_CAMERA_BITS) != 0;
            const int actor = BE::HeroCameraActor(prefix[i]);
            if (fixed && (actor < 0 || actor >= parent.state.cameraRuntime.presentationActorCount)) {
                out.validInput = false;
                out.error = "invalid DEBUG3 camera actor at turn " + std::to_string(i + 1);
                return std::move(out);
            }
            const bool complete = candidates(parent.state, unpack(prefix[i]), prefixOutcomes, out.stats);
            rootCoverageComplete = rootCoverageComplete && complete;
            for (auto it = prefixOutcomes.rbegin(); it != prefixOutcomes.rend(); ++it) {
                const auto& v = *it;
                // A pasted choice must be consumed on this specific path.
                if (fixed && !v.cameraChoice) continue;
                Node n = parent;
                n.state = v.state;
                n.records += v.records;
                n.equipmentChanges += v.equipmentChanges;
                n.path[i] = v.packed;
                if (!limits.observedPaths.empty() && std::none_of(limits.observedPaths.begin(),
                        limits.observedPaths.end(), [&](const auto& path) {
                            return std::equal(path.begin(), path.begin() + std::min(path.size(), std::size_t(i + 1)),
                                              n.path.begin());
                        })) continue;
                n.recordCamera(i, v.cameraChoice, fixed || i < limits.foundTurn);
                // Prune against the measured history before adding more camera
                // decisions. No future Cartesian product is ever constructed.
                if (matchesObservation(n, i + 1)) deferred.push_back({std::move(n), i + 1});
            }
        }
        for (auto& n : roots) n.coverageComplete = n.coverageComplete && rootCoverageComplete;
        if (roots.empty()) {
            out.validInput = !rootCoverageComplete;
            out.cameraCoverageComplete = rootCoverageComplete;
            out.error = rootCoverageComplete ? "no camera candidate matches the measured history/state"
                : "root enumeration incomplete; no measured-state candidate verified within the budget";
            out.stats.elapsedMs = elapsed();
            return std::move(out);
        }
        std::shared_ptr<std::vector<State>> possibilities;
        // Hidden camera states need no further common input if every route has won.
        if (roots.size() > 1 && !std::all_of(roots.begin(), roots.end(), [](const Node& n) {
                return n.state.players[0].hp > 0 && allEnemiesDead(n.state);
            })) {
            possibilities = std::make_shared<std::vector<State>>();
            for (const auto& n : roots) possibilities->push_back(n.state);
        }
        for (auto& n : roots) {
            n.rootIndex = int(&n - roots.data());
            n.alternatives = possibilities;
            // Both measured action sequences and numbered outcomes can leave
            // indistinguishable histories. Keep all for another common move.
            if (possibilities && n.firstUnconfirmedTurn < 0
                && (limits.foundTurn > 0 || !limits.observedPaths.empty()))
                n.recordCamera(int(prefix.size()) - 1, false, false, true);
        }
        if (limits.debugCameraCandidates) {
            for (std::size_t index = 0; index < roots.size(); ++index) {
                const auto& n = roots[index];
                std::ostringstream row;
                row << "DEBUG_CAMERA_CANDIDATE index=" << index << " rngPosition=" << n.state.position
                    << " hp=" << n.state.players[0].hp << " row4=";
                for (int actor = 0; actor < n.state.cameraRuntime.presentationActorCount; ++actor)
                    row << (n.state.cameraRuntime.rosterField4Known[actor]
                        && !n.state.cameraRuntime.rosterField4Assumed[actor]
                        ? (n.state.cameraRuntime.rosterField4Nonzero[actor] ? '1' : '0') : '?');
                row << " packed";
                for (std::size_t i = 0; i < prefix.size(); ++i) row << ' ' << n.path[i];
                out.cameraDebugRows.push_back(row.str());
            }
        }
        root = roots.front();
        out.root = root.state;
        best = root;
        bestPartial = estimate(root.state, root.records, 0);
        if (!replay(root, true)) {
            out.validInput = false;
            out.error = "fixed-prefix replay did not reproduce the current state";
            return std::move(out);
        }
        haveWin = out.won;
        if (haveWin) out.stats.firstWinMs = elapsed();
        const auto anyRootCanContinue = [&] {
            return std::any_of(roots.begin(), roots.end(), [&](const Node& n) { return room(n); });
        };
        if (rootCoverageComplete && !expired())
            for (const auto& n : roots) if (allEnemiesDead(n.state)) consider(n);
        if (rootCoverageComplete && anyRootCanContinue() && !expired()) {
            current.reserve(limits.maxBeamWidth);
            selected.reserve(limits.maxBeamWidth);
            children.reserve(std::max(32, limits.maxBeamWidth * 4));
            int width = std::min(6, limits.maxBeamWidth);
            int round = 0;
            int repair = 0;
            while (!expired() && (limits.debugPasses <= 0 || round < limits.debugPasses)) {
                // Start with a small, deep search to secure an incumbent, then
                // widen and alternate value estimates. Later suffix repair keeps
                // useful discovered setup but never locks it across root passes.
                Node start = root;

                if (limits.debugPasses <= 0 && limits.variant == 0 && !refining
                    && (round == 12 || elapsed() >= limits.milliseconds * .3)) {
                    // Preserve a verified zero-swap beam solution unless a
                    // new equipment round trip saves a full boss turn.
                    refining = true;
                    protectZero = !haveWin || out.battle.equipmentChanges == 0;
                    bestFirst();
                }
                if (limits.variant == 0 && round >= 6) {
                    noiseSalt = std::uint64_t(round + 1) * 0x9e3779b97f4a7c15ULL;
                    noiseScale = 2.0 + (round % 5);
                }
                if (limits.variant == 0 && haveWin && best.depth >= 2 && (round & 1))
                    neighborhood(repair++, width);
                else
                    beam(start, width, round % 3, limits.variant != 1);
                noiseScale = 0;
                ++round;
                width = std::min(limits.maxBeamWidth, width * 2);
                if (!anyRootCanContinue()) break;
            }
        }
        // Fresh original-world replay is the source of every output field.
        if (!replay(best, true)) {
            // The last verified incumbent is deliberately retained on mismatch.
            out.error = "candidate mismatch; retained the last verified incumbent";
        }
        if (limits.debugFixedBranches && out.verified) {
            debugBranches();
            out.cameraDebugRows.push_back("observationRequests=" + std::to_string(best.observationRequests));
        }
        if (limits.debugCameraCandidates && limits.milliseconds > 0 && out.won) {
            out.cameraDebugRows.push_back("cursorMoves=" + std::to_string(
                cursorMoves({out.gene.data(), std::size_t(out.totalTurns)})));
        }
        out.stats.elapsedMs = elapsed();
        if (!rootCoverageComplete)
            out.error = "root camera coverage incomplete; acquire more observations before selecting another input";
        return std::move(out);
    }
};
} // namespace

std::span<const Command> commandProfile() noexcept { return profile; }
bool canSearchCommand(const State& s, Command c) noexcept {
    c.action = BE::HeroActionId(c.action);
    if (c.action == BE::FLEE_ALLY) return false; // Known unfaithful pre-action skip, NOT a legal-set edit.
    if (c.bareHands && physical(c.action)) return false;
    if ((s.players[0].confused || s.players[0].paralysis) && c.action != BE::ATTACK_ALLY) return false;
    bool member = false;
    for (Command p : profile) if (p.action == c.action && p.target == c.target) { member = true; break; }
    if (!member || !BE::IsHeroCommandSelectable(s, c)) return false;
    // The legacy selector's default=true omits these execution costs. Do not
    // exploit negative MP; no changes to the emulator or action ownership.
    if (c.action == BE::HEAL && s.players[0].mp < 2) return false;
    if (c.action == BE::THUNDER_THRUST && s.players[0].mp < 8) return false;
    if (c.action == BE::DEFENDING_CHAMPION && s.players[0].mp < 3) return false;
    return true;
}
bool allEnemiesDead(const State& s) noexcept {
    return s.players[1].hp == 0 && s.players[2].hp == 0 && s.players[3].hp == 0;
}
bool sameState(const State& a, const State& b) noexcept {
    return std::equal(std::begin(a.players), std::end(a.players), std::begin(b.players))
        && a.position == b.position && a.nowState == b.nowState && a.cameraRuntime == b.cameraRuntime;
}
Result search(const Player initial[4], std::uint64_t seed,
              std::span<const std::int32_t> prefix, const Limits& limits) {
    const camera::ScopedRow4Search row4Search;
    return Engine(initial, seed, prefix, limits).run();
}
} // namespace gerunikku_search
