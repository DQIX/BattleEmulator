#pragma once
#include "BattleEmulator.h"
#include <algorithm>
#include <array>

namespace MenuCursor {
// Zero-based slots, including grey entries. Each edge is one button press.
// Entering the last spell page always lands on Fullheal, so distances are directed.
template<int Size, bool Spells>
constexpr auto distances() {
    std::array<std::array<int, Size>, Size> result{};
    for (int start = 0; start < Size; ++start) {
        auto &d = result[start];
        for (int &cost : d) cost = -1;
        d[start] = 0;
        int queue[Size] = {start};
        int end = 1;
        for (int i = 0; i < end; ++i) {
            const int slot = queue[i];
            auto visit = [&](int next) {
                if (d[next] != -1) return;
                d[next] = d[slot] + 1;
                queue[end++] = next;
            };
            if (slot % 4 > 0) visit(slot - 1);
            if (slot % 4 < 3 && slot + 1 < Size) visit(slot + 1);
            if (slot >= 4) visit(slot - 4);
            constexpr int lastPage = (Size - 1) / 4;
            if (slot / 4 < lastPage) {
                visit(Spells && slot / 4 + 1 == lastPage ? Size - 1 : std::min(slot + 4, Size - 1));
            }
        }
    }
    return result;
}

inline constexpr auto Skills = distances<19, false>();
inline constexpr auto Spells = distances<15, true>();

// Score selected commands, not battle log events (the enemy can act first).
constexpr int count(const int32_t *actions, int length) {
    using B = BattleEmulator;
    int skill = 0, spell = 0, moves = 0;
    for (int i = 0; i < length; ++i) {
        int nextSkill = skill, nextSpell = spell;
        switch (actions[i] & B::ACTION_ID_MASK) {
            case B::DRAGON_SLASH:       nextSkill = 0; break;
            case B::MERCURIAL_THRUST:   nextSkill = 2; break;
            case B::THUNDER_THRUST:     nextSkill = 5; break;
            case B::MULTITHRUST:        nextSkill = 6; break;
            case B::DEFENDING_CHAMPION: nextSkill = 8; break;
            case B::MAGIC_MIRROR:       nextSkill = 10; break;
            case B::PSYCHE_UP_ALLY:     nextSkill = 16; break;
            case B::DOUBLE_UP:          nextSkill = 18; break;
            case B::HEAL:               nextSpell = 0; break;
            case B::BUFF:               nextSpell = 3; break;
            case B::INSULATE:           nextSpell = 5; break; // バーハ
            case B::MIDHEAL:            nextSpell = 6; break;
            case B::MORE_HEAL:          nextSpell = 10; break;
            case B::FULLHEAL:           nextSpell = 14; break;
            default: continue; // No menu movement or reset for items, equipment, etc.
        }
        moves += Skills[skill][nextSkill] + Spells[spell][nextSpell];
        skill = nextSkill;
        spell = nextSpell;
    }
    return moves;
}
} // namespace MenuCursor
