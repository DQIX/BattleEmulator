#pragma once

#include <array>
#include "BattleEmulator.h"

struct GoreonnPlan {
    std::array<int32_t, 350> actions{};
    BattleResult replay;
    int length = 0;
    bool victory = false;
    bool optimal = false;
};

GoreonnPlan searchGoreonn(const Player initial[2], uint64_t seed, const int32_t prefix[350]);
