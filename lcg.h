//
// Created by Owner on 2024/02/05.
//

#ifndef NEWDIRECTORY_LCG_H
#define NEWDIRECTORY_LCG_H


#include <cassert>
#include <cstdint>
#include "RandomScale.h"

class lcg {
private:
    struct Sample {
        uint32_t top;
        float unit;
        float attack;
        float speed;

        static constexpr Sample make(uint32_t top) {
            const float u = random_scale::unit(top);
            return {top, u, random_scale::FloatRange<-1, 1>::apply(u),
                    random_scale::FloatRange<51, 100, 100>::apply(u)};
        }
    };

    static constexpr int ARRAY_SIZE = 16384;
    static constexpr uint64_t LCG_MULTIPLIER = 0x5d588b656c078965;
    static constexpr uint64_t LCG_INCREMENT = 0x269ec3;

#if defined(OPTIMIZE_MODE)
    inline static thread_local Sample samples[ARRAY_SIZE] = {};
    inline static thread_local int nowCounter = 1;
    inline static thread_local uint64_t now_seed = 0;
    inline static thread_local bool init_mode = false;
#else
    inline static Sample samples[ARRAY_SIZE] = {};
    inline static int nowCounter = 1;
    inline static uint64_t now_seed = 0;
    inline static bool init_mode = false;
#endif

    static inline uint64_t lcg_rand(uint64_t seed) {
        return seed * LCG_MULTIPLIER + LCG_INCREMENT;
    }

    static inline uint64_t lcg_advance(uint64_t seed, uint64_t delta) {
        uint64_t a = LCG_MULTIPLIER;
        uint64_t c = LCG_INCREMENT;
        uint64_t acc_mult = 1;
        uint64_t acc_plus = 0;

        while (delta) {
            if (delta & 1ULL) {
                acc_mult = acc_mult * a;
                acc_plus = acc_plus * a + c;
            }
            c = c * (a + 1);
            a = a * a;
            delta >>= 1ULL;
        }

        return acc_mult * seed + acc_plus;
    }

    static inline void GenerateifNeed(int need) {
        assert(now_seed != 0);
        assert(need != 0);

        if (!init_mode || nowCounter > need) {
            return;
        }
        for (int i = nowCounter; i < need; ++i) {
            now_seed = lcg_rand(now_seed);
            samples[++nowCounter] = Sample::make(static_cast<uint32_t>(now_seed >> 32));
        }
    }

    // Streaming seed scan: advance over skipped positions without constructing
    // samples. Only the requested top word is converted by the caller.
    static uint32_t nextTop32NoCache(int *position) {
        assert(position && *position >= 0 && *position < ARRAY_SIZE);
        const int index = (*position)++;
        assert(index >= nowCounter);
        const int delta = index - nowCounter;
        if (delta == 1) {
            now_seed = lcg_rand(now_seed);
        } else if (delta > 1) {
            now_seed = lcg_advance(now_seed, delta);
        }
        nowCounter = index;
        return static_cast<uint32_t>(now_seed >> 32);
    }

    static const Sample &cachedDraw(int *position) {
        assert(position && *position >= 0 && *position < ARRAY_SIZE);
        const int index = (*position)++;
        if (index > nowCounter) [[unlikely]] GenerateifNeed(index);
        return samples[index];
    }

    static float drawUnit(int *position) {
        return init_mode ? cachedDraw(position).unit : random_scale::unit(nextTop32NoCache(position));
    }

public:
    static inline void init(uint64_t seed, bool init = false) {
        now_seed = seed;
        nowCounter = 0;
        init_mode = init;

        if (init_mode) {
            GenerateifNeed(ARRAY_SIZE - 3);
        }
    }

    static inline int getPercent(int *position, int max) {
        return random_scale::scale(static_cast<uint32_t>(getTop32(position)), max);
    }

    template<int Max>
    static int getPercent(int *position) {
        return random_scale::scale<Max>(static_cast<uint32_t>(getTop32(position)));
    }

    struct AttackRolls {
        float spreadUnit;
        float attack;
    };

    static AttackRolls attackRolls(int *position) {
        assert(position && *position >= 0 && *position < ARRAY_SIZE - 1);
        const int index = *position;
        if (init_mode && index + 1 <= nowCounter) [[likely]] {
            *position = index + 2;
            const Sample *first = samples + index;
            return {first[0].unit, first[1].attack};
        }
        const float spreadUnit = drawUnit(position);
        return {spreadUnit, floatRandAttack(position)};
    }

    static float floatRand(int *position, float min, float max) {
        return random_scale::fromUnit(drawUnit(position), min, max - min);
    }

    template<int Min, int Max, int Denominator = 1>
    static float floatRand(int *position) {
        using Range = random_scale::FloatRange<Min, Max, Denominator>;
        if constexpr (Min == Max) {
            assert(position && *position >= 0 && *position < ARRAY_SIZE);
            ++*position; // A fixed interval still consumes one draw.
            return Range::low;
        } else if (!init_mode) {
            return Range::apply(random_scale::unit(nextTop32NoCache(position)));
        } else if constexpr (Range::low == 0.51f && Range::high == 1.0f) {
            return cachedDraw(position).speed;
        } else if constexpr (Range::low == -1.0f && Range::high == 1.0f) {
            return cachedDraw(position).attack;
        } else {
            return Range::apply(cachedDraw(position).unit);
        }
    }

    static float floatRand051_1(int *position) {
        return floatRand<51, 100, 100>(position);
    }

    static float floatRandAttack(int *position) {
        return floatRand<-1, 1>(position);
    }

    static inline int intRangeRand(int *position, int min, int max) {
        return min + getPercent(position, max - min + 1);
    }

    static inline uint8_t getSeed(int *position) {
        return getTop32(position) & 1;
    }

    static int32_t getTop32(int *position) {
        return init_mode ? cachedDraw(position).top : nextTop32NoCache(position);
    }
};


#endif //NEWDIRECTORY_LCG_H
