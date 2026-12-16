//
// Created by Owner on 2024/02/07.
//

#include "debug.h"

#ifdef DEBUG3
#include "BattleEmulator.h"
#include <iterator>
#include <random>

void randomDebugPrefix(int actions[350]) {
	using B = BattleEmulator;
	// Five repeats of any choice fit the starting MP and item stock.
	constexpr int choices[] = {B::ATTACK_ALLY, B::MULTITHRUST, B::PSYCHE_UP_ALLY,
		B::DOUBLE_UP, B::BUFF, B::DEFENCE, B::MIDHEAL, B::SPECIAL_MEDICINE};
	std::mt19937 rng(std::random_device{}());
	const int length = std::uniform_int_distribution<int>(1, 5)(rng);
	std::uniform_int_distribution<int> choose(0, std::size(choices) - 1);
	std::cout << "prefix=";
	for (int i = 0; i < length; ++i) {
		actions[i] = choices[choose(rng)];
		std::cout << (i ? "," : "") << actions[i];
	}
	actions[length] = -1;
	std::cout << '\n';
}
#endif
