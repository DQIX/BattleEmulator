//
// Created by Owner on 2024/02/05.
//

#include "lcg.h"

#include <cassert>
#include <cstdint>
#include <cmath>  // cmathヘッダーをインクルードする

/**
 * 指定された乱数シードで線形合同法生成器を初期化します。
 *
 * @param seed 初期化に使用する乱数シード
 * @param init 必要に応じて初期乱数列をすべて生成するかどうかを制御するフラグ、trueに設定すると動的生成が無効になる。
 */
void lcg::init(uint64_t seed, bool init) {
    initialSeed = seed;
    init_mode = init;
    now_seed    = seed;
    nowCounter  = 0;

    if (init) {
        GenerateifNeed(ARRAY_SIZE - 3);
    }
}

/**
 * 必要に応じて乱数を追加生成します。
 * 指定されたインデックス位置までの値が計算されていない場合に、値を再計算して格納します。
 *
 * @param need 更新を必要とする配列のインデックス
 */
void lcg::GenerateifNeed(int need) {
    // 配列に値を再計算して格納する
    if(nowCounter > need){
        return;
    }
    const int end = (std::min)(need + 2, ARRAY_SIZE - 1);
    for (int i = nowCounter; i < end; ++i) {
        now_seed = lcg_rand(now_seed);
        samples[++nowCounter] = Sample::make(static_cast<uint32_t>(now_seed >> 32));
    }
}

uint32_t lcg::getSeed(const int *position) {
    int cursor = *position; // Peek without consuming a draw.
    return getTop32(&cursor);
}


int lcg::getPercent(int *position, int max) {
    return random_scale::scale(static_cast<uint32_t>(getTop32(position)), max);
}

/**
 * 指定された範囲内で整数型の乱数を生成します。
 *
 * @param position 現在の生成位置を表すポインタ
 * @param min 生成する乱数の最小値
 * @param max 生成する乱数の最大値
 * @return minからmaxの範囲内の乱数
 *
 * @throw std::invalid_argument positionがnullptrの場合にスローされます。
 * @note 指定されたpositionはインクリメントされます。
 * @note minおよびmaxは端の値を含みます。
 */
int lcg::intRangeRand(int *position, int min, int max) {
    return min + getPercent(position, max - min + 1);
}
