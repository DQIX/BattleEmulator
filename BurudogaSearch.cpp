#include "BurudogaSearch.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <memory>
#include <utility>
#include <vector>

#include "BattleEmulator.h"
#include "lcg.h"

namespace {
	using Clock = std::chrono::steady_clock;
	constexpr int kActionCapacity = 350;
	constexpr uint64_t kTurnMask = 0xFFFFF000ULL;
#if defined(lv1_tate) || defined(lv2_tate)
	using Objective = std::array<int, 2>;
	constexpr int kLookahead = 20;
	constexpr int kHerbs = 7;
	struct Supplies {
		int herbs = kHerbs;
		int water = 1;

		bool use(int action) {
			if (action & ~(BattleEmulator::ACTION_ID_MASK | BattleEmulator::ACTION_BARE_HANDS)) return false;
			switch (action & BattleEmulator::ACTION_ID_MASK) {
			case BattleEmulator::MEDICINAL_HERBS: return --herbs >= 0;
			case BattleEmulator::HOLY_WATER: return --water >= 0;
			case BattleEmulator::ATTACK_ALLY:
			case BattleEmulator::DEFENCE:
			case BattleEmulator::FLEE_ALLY: return true;
			default: return false;
			}
		}
	};
#else
	constexpr int kMaximumAttackDamage = BattleEmulator::BARUBOROSU_EQUIPPED_ATK * 105 / 100;
	constexpr int kHealCost = 2;
	constexpr int kLookahead = 9;
	constexpr int kMaxDraws = 44;
	using Objective = std::array<int, 3>;
#endif

	uint64_t withTurn(uint64_t state, int turn) {
		return (state & ~kTurnMask) | (static_cast<uint64_t>(turn) << 12);
	}

	struct Node {
		uint64_t nowState = 0;
		int rngPosition = 1;
		int allyHp = 0;
		int allyMp = 0;
		int enemyHp = 0;
		int allyAtk = 0;
		int records = 0;
		int changes = 0;
		int path = -1;
		int32_t action = 0;
		int next = -1;
#if defined(lv1_tate) || defined(lv2_tate)
		Supplies supplies;
#endif
	};

	struct PathLink {
		int parent;
		int32_t action;
	};

	bool sameContinuation(const Node &a, const Node &b) {
		// Enemy HP must match exactly: crossing either rage threshold consumes RNG.
		return a.rngPosition == b.rngPosition && a.nowState == b.nowState && a.enemyHp == b.enemyHp;
	}

	bool dominates(const Node &a, const Node &b) {
#if defined(lv1_tate) || defined(lv2_tate)
		return a.allyHp >= b.allyHp && a.supplies.herbs >= b.supplies.herbs
		       && a.supplies.water >= b.supplies.water
		       && a.changes + (a.allyAtk != b.allyAtk) <= b.changes;
#else
		// At equal depth, more HP/MP can follow the same suffix (heal caps are monotone).
		// Different equipment costs at most one extra change at the next attack.
		return a.allyHp >= b.allyHp && a.allyMp >= b.allyMp
		       && a.changes + (a.allyAtk != b.allyAtk) <= b.changes;
#endif
	}

	struct Replay {
#if defined(lv1_tate) || defined(lv2_tate)
		Supplies supplies;
#endif
		Player players[2];
		BattleEmulator::StepContext context;
		BattleResult trace;
		int rngPosition = 1;
		int changes = 0;
	};

	class Search {
	public:
		Search(const Player initialPlayers[2], uint64_t seed, const int32_t fixedActions[350], int fixedTurns)
			: started_(Clock::now()),
			  deadline_(started_ + std::chrono::milliseconds(ActionOptimizer::SearchMilliseconds - 15)),
			  initial_{initialPlayers[0], initialPlayers[1]}, seed_(seed), fixedTurns_(fixedTurns) {
			for (int i = 0; i < fixedTurns && i < kActionCapacity - 1; ++i) {
				fullActions_[i] = fixedActions[i];
			}
		}

		ActionOptimizer::Result run() {
			if (fixedTurns_ < 0 || fixedTurns_ >= kActionCapacity) {
				result_.exhausted = true;
				return finish();
			}
			const bool complete = replay(fixedTurns_);
			const Node root = replayNode();
			result_.finalAllyHp = root.allyHp;
			result_.finalEnemyHp = root.enemyHp;
			result_.exhausted = true;
			if (!complete || root.allyHp == 0) return finish();
			if (root.enemyHp == 0) {
				result_.exhausted = verifyWithMain(root, fixedTurns_);
				if (result_.exhausted) adopt(0);
			} else if (fixedTurns_ < kActionCapacity - 1) {
				fallbackAttack_ = exact_.context.genePosition == -1;
				result_.passes = 1;
				result_.exhausted = search(root) && replayMatched_;
			}
			return finish();
		}

	private:
		Clock::time_point started_;
		Clock::time_point deadline_;
		Player initial_[2];
		uint64_t seed_;
		int fixedTurns_;
		bool fallbackAttack_ = false;
		bool replayMatched_ = true;
		ActionOptimizer::Result result_;
		std::array<int32_t, kActionCapacity> fullActions_{};
		Replay exact_;
		BattleResult mainTrace_;
		Objective best_{};
		int firstCursor_ = 0;
#if !defined(lv1_tate) && !defined(lv2_tate)
		std::vector<std::array<int, kLookahead + 1>> damage_;
#endif
		using Bucket = std::vector<Node>;
		std::array<std::array<Bucket, kLookahead + 2>, kActionCapacity> pending_;
		std::vector<PathLink> paths_;
		std::vector<int> heads_;

		ActionOptimizer::Result finish() {
			result_.elapsedMs = std::chrono::duration<double, std::milli>(Clock::now() - started_).count();
			return std::move(result_);
		}

		Objective objective(const Node &node) const {
#if defined(lv1_tate) || defined(lv2_tate)
			return {node.records, node.changes};
#else
			// Only Heal consumes MP. Prefer at most two casts including the fixed prefix.
			return {node.records, initial_[0].mp - node.allyMp > 2 * kHealCost, node.changes};
#endif
		}

		bool replay(int totalTurns) {
			lcg::init(seed_, true);
			exact_.players[0] = initial_[0];
			exact_.players[1] = initial_[1];
			exact_.context = {};
			exact_.trace.clear();
			exact_.rngPosition = 1;
			exact_.changes = 0;
#if defined(lv1_tate) || defined(lv2_tate)
			exact_.supplies = {};
#endif
			for (int i = 0; i < totalTurns; ++i) {
				if (exact_.players[0].hp == 0 || exact_.players[1].hp == 0) return false;
#if defined(lv1_tate) || defined(lv2_tate)
				// After a default-attack marker Step ignores subsequent commands.
				// Never accept a prefix that silently changes an action or equipment.
				if (exact_.context.genePosition == -1) {
					if (fullActions_[i] != 0 && fullActions_[i] != BattleEmulator::ATTACK_ALLY) return false;
				} else if (fullActions_[i] != 0 && !exact_.supplies.use(fullActions_[i])) return false;
#else
				if (exact_.context.genePosition != -1 && fullActions_[i] != 0) {
					const int action = fullActions_[i] & BattleEmulator::ACTION_ID_MASK;
					if (action == BattleEmulator::HEAL) {
						if (exact_.players[0].mp < kHealCost) return false;
					} else if (action == BattleEmulator::MEDICINAL_HERBS || action == BattleEmulator::HOLY_WATER) {
						if (i >= fixedTurns_) return false; // No inventory supplied for future turns.
					} else if (action != BattleEmulator::ATTACK_ALLY && action != BattleEmulator::DEFENCE
					           && action != BattleEmulator::FLEE_ALLY) return false;
				}
#endif
				const int previousAtk = exact_.players[0].atk;
				BattleEmulator::StepAction(&exact_.rngPosition, i + 1, fullActions_[i],
					exact_.players, &exact_.trace, nullptr, -1, &exact_.context);
				exact_.changes += previousAtk != exact_.players[0].atk;
				exact_.context.nowState = withTurn(exact_.context.nowState, i + 1);
			}
			return true;
		}

		Node replayNode() const {
			Node node;
			node.nowState = exact_.context.nowState;
			node.rngPosition = exact_.rngPosition;
			node.allyHp = exact_.players[0].hp;
			node.allyMp = exact_.players[0].mp;
			node.enemyHp = exact_.players[1].hp;
			node.allyAtk = exact_.players[0].atk;
			node.records = exact_.trace.position;
			node.changes = exact_.changes;
#if defined(lv1_tate) || defined(lv2_tate)
			node.supplies = exact_.supplies;
#endif
			return node;
		}

		void adopt(int futureTurns) {
			result_.solved = true;
			result_.turn = futureTurns;
			result_.replay = mainTrace_;
			result_.enemyRubbleCount = 0;
			for (int i = 0; i < mainTrace_.position; ++i) {
				result_.enemyRubbleCount += mainTrace_.isEnemy[i] && mainTrace_.actions[i] == BattleEmulator::RUBBLE;
			}
			result_.equipmentChanges = exact_.changes;
			result_.rngPosition = exact_.rngPosition;
			result_.finalAllyHp = exact_.players[0].hp;
			result_.finalEnemyHp = exact_.players[1].hp;
			for (int i = 0; i < futureTurns; ++i) {
				result_.actions[i] = fullActions_[fixedTurns_ + i];
			}
			result_.actions[futureTurns] = -1;
			best_ = objective(replayNode());
		}

		bool matches(const Node &candidate) const {
			const Node actual = replayNode();
#if defined(lv1_tate) || defined(lv2_tate)
			if (actual.supplies.herbs != candidate.supplies.herbs
			    || actual.supplies.water != candidate.supplies.water) return false;
#endif
			return actual.enemyHp == 0 && actual.allyHp > 0 && sameContinuation(actual, candidate)
			       && actual.allyHp == candidate.allyHp && actual.allyMp == candidate.allyMp
			       && actual.allyAtk == candidate.allyAtk && objective(actual) == objective(candidate);
		}

		void consider(const Node &candidate, int depth) {
			++result_.winningNodes;
			if (result_.solved && objective(candidate) >= best_) return;
			fullActions_[fixedTurns_ + depth - 1] = candidate.action;
			int path = candidate.path;
			for (int i = depth - 2; i >= 0; --i) {
				fullActions_[fixedTurns_ + i] = paths_[path].action;
				path = paths_[path].parent;
			}
			const int turns = fixedTurns_ + depth;
			fullActions_[turns] = -1;
			++result_.replayChecks;
			if (!replay(turns) || !matches(candidate) || !verifyWithMain(candidate, turns)) {
				replayMatched_ = false;
				return;
			}
			if (!result_.solved || objective(replayNode()) < best_) adopt(depth);
		}

		bool verifyWithMain(const Node &candidate, int turns) {
			// Keep the incumbent intact until the independent full replay agrees.
			Player players[2] = {initial_[0], initial_[1]};
			int position = 1;
			uint64_t state = 0;
			mainTrace_.clear();
			lcg::init(seed_, true);
			BattleEmulator::Main(&position, turns, fullActions_.data(), players, &mainTrace_,
				seed_, nullptr, nullptr, -1, &state);
			++result_.replayChecks;
			if (position != candidate.rngPosition || state != candidate.nowState || players[1].hp != 0
			    || players[0].hp != candidate.allyHp || players[0].mp != candidate.allyMp
			    || players[0].atk != candidate.allyAtk || mainTrace_.position != candidate.records) return false;
			const BattleResult &trace = exact_.trace;
			for (int i = 0; i < trace.position; ++i) {
				if (mainTrace_.actions[i] != trace.actions[i] || mainTrace_.damages[i] != trace.damages[i]
				    || mainTrace_.isEnemy[i] != trace.isEnemy[i] || mainTrace_.turns[i] != trace.turns[i]
				    || mainTrace_.initiative[i] != trace.initiative[i] || mainTrace_.ehp[i] != trace.ehp[i]
				    || mainTrace_.ahp[i] != trace.ahp[i] || mainTrace_.amp[i] != trace.amp[i]) return false;
			}
			return true;
		}

#if defined(lv1_tate) || defined(lv2_tate)
		using B = BattleEmulator;
		static constexpr int bare = B::ACTION_BARE_HANDS;
		// Bare defence rolls 0/1 after the damage draw; only 1 triggers the follow-up draw.
		// Keep both defence variants since they can advance the RNG differently.
		// Items and flee never read ATK, so defer any change to the next attack/defence.
		static std::array<int, 7> choices(int held) {
			return {B::ATTACK_ALLY, B::ATTACK_ALLY | bare, B::HOLY_WATER | held,
				B::MEDICINAL_HERBS | held, B::DEFENCE, B::DEFENCE | bare, B::FLEE_ALLY | held};
		}
		static bool canTriggerRage(int action) {
			const int id = action & B::ACTION_ID_MASK;
			return id == B::ATTACK_ALLY || id == B::HOLY_WATER;
		}
		static constexpr uint64_t cameraUsed = 1ULL << 48;
		// Free camera counts 0..4 (at 4 the next roll always resets it).
		static constexpr int firstCamera = 5; // Holy Water before any attack
		static int cameraIndex(uint64_t state) {
			return state & cameraUsed ? (state >> 8) & 15 : firstCamera;
		}

#if defined(lv2_tate)
		static constexpr int maxHp = 28, enemyMax = 93;
#else
		static constexpr int maxHp = 23, enemyMax = 93;
#endif
		using Health = std::array<uint8_t, maxHp + 1>;
		struct Limits {
			Health byHerbs[kHerbs + 1];     // Unlimited turns
			Health byTurns[kLookahead + 1]; // Unlimited herbs
		};
		struct Bounds { Limits limits[firstCamera + 1][2]; }; // Camera, Holy Water remaining
		std::vector<Bounds> bounds_;

		// Relax the set of beatable enemy HP to [0, maximum]. Work backwards
		// along the RNG stream; the open end of the window permits any win.
		void project(const Node &root, int i, int cam, int action, bool rage, BattleResult &trace) {
			const bool herb = action == B::MEDICINAL_HERBS;
			const bool water = action == B::HOLY_WATER;
			// Probe both sides of ProcessRage on local copies. No probe is a
			// search state. All paths use StepAction from the actual prefix.
			Player probe[] = {initial_[0], initial_[1]};
			constexpr int half = (enemyMax + 1) / 2, quarter = (enemyMax + 3) / 4;
			if (rage) probe[1].hp = half;
			int cursor = firstCursor_ + i;
			B::StepContext ctx;
			ctx.nowState = cam == firstCamera ? 0 : cameraUsed | (cam << 8);
			trace.clear();
			B::StepAction(&cursor, 1, action, probe, &trace, nullptr, -1, &ctx);
			const int first = trace.initiative[0];
			const int loss = trace.damages[first];
			const int hit = herb ? 0 : trace.damages[1 - first];
			if (rage && !hit) return;
			const auto propagate = [&](Health &dst, const Health &src) {
				// Herbs always restore full HP. A lethal counterattack still allows
				// an initiative kill, but no continuation (src[0] == 0).
				for (int hp = first ? 1 : loss + 1; hp <= maxHp; ++hp) {
					const int remaining = herb ? probe[0].hp : std::max(0, hp - loss);
					int cap = src[remaining] + hit;
					// Restrict the predecessor to the probed side of the rage thresholds.
					if (rage) cap = std::min(cap, (cap >= half ? half : quarter) - 1 + hit);
					else if (canTriggerRage(action)) {
						if (cap >= half && cap - hit < half) cap = half - 1;
						if (cap >= quarter && cap - hit < quarter) cap = quarter - 1;
					}
					dst[hp] = std::max<int>(dst[hp], std::min(cap, enemyMax));
				}
			};
			for (int w = water; w <= root.supplies.water; ++w) {
				auto &dst = bounds_[i].limits[cam][w];
				const auto &src = bounds_[cursor - firstCursor_].limits[cameraIndex(ctx.nowState)][w - water];
				for (int h = herb; h <= root.supplies.herbs; ++h) propagate(dst.byHerbs[h], src.byHerbs[h - herb]);
				for (int t = 1; t <= kLookahead; ++t) propagate(dst.byTurns[t], src.byTurns[t - 1]);
			}
		}

		bool forecast(const Node &root) {
			firstCursor_ = root.rngPosition;
			constexpr int maxDraws = 44;
			const int span = std::min(1600, maxDraws * (kActionCapacity - 1 - fixedTurns_));
			bounds_.resize(span + maxDraws);
			for (int i = span; i < span + maxDraws; ++i) {
				for (auto &cam : bounds_[i].limits) for (auto &limit : cam) {
					for (auto &h : limit.byHerbs) std::fill(h.begin() + 1, h.end(), enemyMax);
					for (auto &t : limit.byTurns) std::fill(t.begin() + 1, t.end(), enemyMax);
				}
			}
			BattleResult trace;
			for (int i = span - 1; i >= 0; --i) {
				if ((i & 31) == 0 && Clock::now() >= deadline_) return false;
				for (int cam = 0; cam <= firstCamera; ++cam) {
					for (int action : choices(0)) {
						project(root, i, cam, action, false, trace);
						if (canTriggerRage(action)) project(root, i, cam, action, true, trace);
					}
				}
			}
			return true;
		}

		void schedule(const Node &node, int depth) {
			const int offset = node.rngPosition - firstCursor_;
			int left = 1;
			if (offset < static_cast<int>(bounds_.size())) {
				const auto &limit = bounds_[offset].limits[cameraIndex(node.nowState)][node.supplies.water];
				if (limit.byHerbs[node.supplies.herbs][node.allyHp] < node.enemyHp) return;
				while (left <= kLookahead && limit.byTurns[left][node.allyHp] < node.enemyHp) ++left;
			}
			const int earliest = depth + left;
			if (earliest + fixedTurns_ < kActionCapacity) pending_[earliest][left].push_back(node);
		}
#else
		void forecast(int cursor, int limit) {
			// At a given cursor, initiative and all draws up to the hit are fixed.
			// Rage and camera changes happen afterwards. Both weapons use the same
			// two damage draws and crit roll; the equipped hit bounds either one.
			firstCursor_ = cursor;
			const int span = kMaxDraws * std::min(limit, 2 * kLookahead);
			damage_.resize(span + kMaxDraws);
			for (int i = span; i < span + kMaxDraws; ++i) {
				for (int t = 1; t <= kLookahead; ++t) damage_[i][t] = t * kMaximumAttackDamage;
			}
			for (int i = span - 1; i >= 0; --i) {
				int probe = cursor + i;
				Player players[2] = {initial_[0], initial_[1]};
				BattleEmulator::StepSummary summary;
				BattleEmulator::StepContext context;
				context.summary = &summary;
				BattleEmulator::StepAction(&probe, 1, BattleEmulator::ATTACK_ALLY,
					players, nullptr, nullptr, -2, &context);
				const int hit = summary.allyAction ? summary.allyDamage : kMaximumAttackDamage;
				damage_[i][1] = hit;
				// A surviving turn consumes 17..23 draws before accounting for the
				// ally. Attack adds 13..18 plus 1..3 camera draws. Relax the other
				// actions to any advance, even crediting a hit for advances >= 31.
				for (int t = 2; t <= kLookahead; ++t) {
					int attack = 0, wait = 0;
					for (int d = 17; d < 31; ++d) wait = std::max(wait, damage_[i + d][t - 1]);
					for (int d = 31; d <= kMaxDraws; ++d) attack = std::max(attack, damage_[i + d][t - 1]);
					damage_[i][t] = std::max(wait, hit + attack);
				}
			}
		}

		void schedule(const Node &node, int depth) {
			const int offset = node.rngPosition - firstCursor_;
			// Beyond the forecast window use the critical-hit cap, not a depth cutoff.
			int left = std::min(kLookahead + 1, (node.enemyHp + kMaximumAttackDamage - 1) / kMaximumAttackDamage);
			if (offset < static_cast<int>(damage_.size())) {
				while (left <= kLookahead && damage_[offset][left] < node.enemyHp) ++left;
			}
			const int earliest = depth + left;
			if (earliest + fixedTurns_ < kActionCapacity) pending_[earliest][left].push_back(node);
		}

#endif
		void offer(Bucket &bucket, int index) {
			// Linked Pareto sets, rebuilt for every bucket. Collisions only add comparisons.
			Node &node = bucket[index];
			const uint32_t key = (node.rngPosition * 257u + node.enemyHp) ^ (node.nowState >> 8);
			int &head = heads_[(key * 2654435769u) % heads_.size()];
			int *link = &head;
			while (*link != -1) {
				Node &other = bucket[*link];
				if (sameContinuation(node, other)) {
					if (dominates(other, node)) return;
					if (dominates(node, other)) {
						*link = other.next;
						continue;
					}
				}
				link = &other.next;
			}
			node.next = head;
			head = index;
		}

		bool expand(Bucket bucket, int depth) {
			result_.maxDepth = std::max(result_.maxDepth, depth);
			heads_.assign(bucket.size() + 1, -1);
			for (int i = 0; i < static_cast<int>(bucket.size()); ++i) {
				if ((i & 1023) == 0 && Clock::now() >= deadline_) return false;
				offer(bucket, i);
			}
			int expanded = 0;
			for (int head : heads_) {
				for (int index = head; index != -1; index = bucket[index].next) {
					if ((expanded++ & 127) == 0 && Clock::now() >= deadline_) return false;
					Node &parent = bucket[index];
					if (depth > 1) {
						paths_.push_back({parent.path, parent.action});
						parent.path = static_cast<int>(paths_.size()) - 1;
					}
					const int heldEquipment = parent.allyAtk == BattleEmulator::BARUBOROSU_BARE_HANDS_ATK
						? BattleEmulator::ACTION_BARE_HANDS : 0;
#if defined(lv1_tate) || defined(lv2_tate)
					const auto actions = choices(heldEquipment);
					const int count = fallbackAttack_ ? 1 : (result_.solved ? 3 : static_cast<int>(actions.size()));
#else
					// Both defence variants consume two rolls with either weapon (2*16 - 24 > 16/4).
					const int32_t actions[] = {
						BattleEmulator::ATTACK_ALLY,
						BattleEmulator::ATTACK_ALLY | BattleEmulator::ACTION_BARE_HANDS,
						BattleEmulator::DEFENCE | heldEquipment,
						BattleEmulator::FLEE_ALLY | heldEquipment,
						BattleEmulator::HEAL | heldEquipment,
					};
					const int count = fallbackAttack_ ? 1 : (result_.solved ? 2 : 4 + (parent.allyMp >= kHealCost));
#endif
					for (int i = 0; i < count; ++i) {
						Player players[2] = {initial_[0], initial_[1]};
						players[0].hp = parent.allyHp;
						players[0].mp = parent.allyMp;
						players[0].atk = parent.allyAtk;
						players[1].hp = parent.enemyHp;
						BattleEmulator::StepSummary summary;
						BattleEmulator::StepContext context;
						context.nowState = parent.nowState;
						context.genePosition = fallbackAttack_ ? -1 : 0;
						context.summary = &summary;
						Node child = parent;
#if defined(lv1_tate) || defined(lv2_tate)
						if (!child.supplies.use(actions[i])) continue;
#endif
						BattleEmulator::StepAction(&child.rngPosition, fixedTurns_ + depth, actions[i],
							players, nullptr, nullptr, -2, &context);
						++result_.nodesVisited;
						if (players[0].hp == 0) continue;
						child.nowState = withTurn(context.nowState, fixedTurns_ + depth);
						child.allyHp = players[0].hp;
						child.allyMp = players[0].mp;
						child.enemyHp = players[1].hp;
						child.allyAtk = players[0].atk;
						child.records += (summary.enemyAction != 0) + (summary.allyAction != 0);
						child.changes += parent.allyAtk != child.allyAtk;
						child.action = actions[i];
						if (child.enemyHp == 0) {
							consider(child, depth);
						} else if (!result_.solved) {
							schedule(child, depth);
						}
					}
				}
			}
			return true;
		}

		bool search(const Node &root) {
			const int limit = kActionCapacity - 1 - fixedTurns_;
#if defined(lv1_tate) || defined(lv2_tate)
			if (!forecast(root)) return false;
#else
			forecast(root.rngPosition, limit);
#endif
			schedule(root, 0);
			// Bucketed A*: the damage bound includes every real successor, so the
			// earliest finish cannot decrease. Within a tie, process parents first.
			// Every surviving turn adds two records and the kill adds one or two.
			// Finish the winning bucket for initiative, Heal and equipment ties.
			for (int target = 1; target <= limit && !result_.solved; ++target) {
				for (int left = std::min(target, kLookahead + 1); left > 0; --left) {
					auto &bucket = pending_[target][left];
					if (!bucket.empty() && !expand(std::move(bucket), target - left + 1)) return false;
				}
			}
			return true;
		}
	};
}

ActionOptimizer::Result BurudogaSearch::Run(const Player initialPlayers[2], uint64_t seed,
	                                        const int32_t fixedActions[350], int fixedTurns) {
	return std::make_unique<Search>(initialPlayers, seed, fixedActions, fixedTurns)->run();
}
