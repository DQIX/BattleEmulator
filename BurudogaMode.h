#pragma once

#include <initializer_list>
#include "Player.h"

namespace BurudogaMode {
	enum class Weapon { Fan = 9, Soldier = 13, Copper = 7 };

	// Collect options independently: a conflicting definition must not be
	// silently shadowed by an earlier #elif. Accept the original mode flags too.
	inline constexpr std::initializer_list<int> levelFlags{
#if defined(lv1) || defined(lv1_tate) || defined(lv1_no_tate)
		1,
#endif
#if defined(lv2) || defined(lv2_tate) || defined(lv2_no_tate)
		2,
#endif
#if defined(lv3) || defined(lv3_no) || defined(lv3_no_tate) || defined(lv3_tate)
		3,
#endif
#if defined(lv4) || defined(lv4_tate) || defined(lv4_no_tate)
		4,
#endif
	};
	inline constexpr std::initializer_list<Weapon> weaponFlags{
#ifdef ougi
		Weapon::Fan,
#endif
#ifdef heisi
		Weapon::Soldier,
#endif
#ifdef dou
		Weapon::Copper,
#endif
	};
	inline constexpr std::initializer_list<bool> shieldFlags{
#if defined(tate) || defined(lv1_tate) || defined(lv2_tate) || defined(lv3_tate) || defined(lv4_tate)
		true,
#endif
#if defined(no_tate) || defined(lv1_no_tate) || defined(lv2_no_tate) || defined(lv3_no) || defined(lv3_no_tate) || defined(lv4_no_tate)
		false,
#endif
	};
	static_assert(levelFlags.size() <= 1, "Conflicting levels: lv1, lv2, lv3, lv4");
	static_assert(weaponFlags.size() <= 1, "Conflicting weapons: ougi, heisi, dou");
	static_assert(shieldFlags.size() <= 1, "Conflicting shields: tate, no_tate");

	inline constexpr int level = levelFlags.size() ? *levelFlags.begin() : 4;
	inline constexpr bool shield = shieldFlags.size() && *shieldFlags.begin();
	inline constexpr Weapon weapon = weaponFlags.size() ? *weaponFlags.begin()
	                                                    : (level <= 2 ? Weapon::Fan : Weapon::Soldier);

	// JPN data/prm/level6.bin: 11 little-endian words at 0x28 + (level-1)*0x34.
	// Strength, resilience, agility, HP and MP are words 1, 2, 3, 8 and 9 (zero-based).
	struct Stats { int strength, resilience, agility, hp, mp; };
	inline constexpr Stats levels[] = {
		{ 9,  8,  8, 20,  6},
		{11, 11, 12, 25,  8},
		{13, 13, 15, 29, 10},
		{16, 15, 19, 34, 12},
	};
	inline constexpr Stats stats = levels[level - 1];
	inline constexpr bool fan = weapon == Weapon::Fan;
	inline constexpr int attack = stats.strength + static_cast<int>(weapon);
#ifdef yakusou
	inline constexpr int herbs = yakusou;
	static_assert(herbs >= 0 && herbs <= 349, "yakusou must fit the 349-turn action buffer");
#else
	inline constexpr int herbs = level <= 2 || fan ? 7 : 0;
#endif
#if defined(no_seisui) && no_seisui
	inline constexpr int holyWater = 0;
#else
	inline constexpr int holyWater = 1;
#endif
	inline constexpr int healCost = 2;
	// Preserve the Burudoga route's HP, other armour and available MP at battle entry.
	inline constexpr int hp = stats.hp + 3;
	inline constexpr int defence = stats.resilience + 6 + (shield ? 3 : 0);
	inline constexpr int startingMp = level >= 3 ? 6 : 0;
	inline constexpr Player hero{hp, hp, attack, defence, stats.agility, 0, startingMp, stats.mp};
	inline constexpr Player enemy{93, 93, 30, 22, 11, 0, 18, 18};
}
