// g++ -std=c++20 -O2 -Dlv16_sp22_hagane_atk106 -I. tests/acrobatic_star.cpp BattleEmulator.cpp camera.cpp lcg.cpp -o test_star
#include "BattleEmulator.h"
#include "lcg.h"
#include <iostream>

int main() {
    constexpr uint64_t seed = 0x10339015;
    constexpr int32_t actions[350] = {
        25, 25, 59, 57, 50, 25, 25, 57, 26, 25, 53, 50, 25, 53, 25,
        BattleEmulator::ACROBATIC_STAR | BattleEmulator::ACTION_BARE_HANDS
    };
    // JPN版のターン終了時の累積消費数と敵HP。position は次に使う乱数番号。
    constexpr struct { int draws, enemyHP; } expected[] = {
        {50, 766}, {83, 735}, {134, 703}, {161, 655}, {208, 655}, {245, 554},
        {297, 449}, {326, 394}, {375, 394}, {408, 296}, {443, 296}, {470, 296},
        {518, 199}, {535, 199}, {584, 93}, {613, 92}
    };
    for (bool cached : {false, true}) {
        Player players[2] = {
            {93, 93, 102, 102, 89, 89, 62, 62, 41, 33, 33},
            {796, 796, 80, 80, 78, 78, 56, 56, 0, 255, 255}
        };
        players[0].SpecialMedicineCount = 8;
        players[1].SpecialMedicineCount = 0;
        players[0].acrobaticStarTurn = players[1].acrobaticStarTurn = -1;
        lcg::init(seed, cached);
        int position = 1, turn = 0;
        uint64_t state = 0;
        BattleResult result{};
        for (const auto& check : expected) {
            ++turn;
            BattleEmulator::Main(&position, 1, actions, players, &result, seed,
                                 nullptr, nullptr, -1, &state);
            if (position - 1 != check.draws || players[1].hp != check.enemyHP) {
                std::cerr << "turn " << turn << " cached=" << cached
                          << " draws=" << position - 1 << " enemyHP=" << players[1].hp << '\n';
                return 1;
            }
        }
        if (players[0].hp != 30 || !players[0].acrobaticStar) return 1;
    }
}
