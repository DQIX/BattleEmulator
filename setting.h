//
// Created by owner on 2026/01/19.
//

#ifndef NEWDIRECTORY_SETTING_H
#define NEWDIRECTORY_SETTING_H

class setting {
public:

#if defined(reo_lv7)
    static constexpr int herbcount = 8;
    static constexpr int ENEMY_MAX_HP = 296;
    static constexpr int Ally_MAX_HP = 51;
    static constexpr int Ally_MAX_MP = 17;
    static constexpr int ALLY_CURRENT_MP = 17;
    static constexpr int ALLY_SPEED = 20;
    static constexpr int ENEMY_SPEED = 45;
    static constexpr int SPEED_IMMUTABLE = true;
#endif

#if defined(reo_lv6)
    static constexpr int herbcount = 8;
    static constexpr int ENEMY_MAX_HP = 296;
    static constexpr int Ally_MAX_HP = 46;
    static constexpr int Ally_MAX_MP = 15;
    static constexpr int ALLY_CURRENT_MP = 15;
    static constexpr int ALLY_SPEED = 26;
    static constexpr int ENEMY_SPEED = 45;
    static constexpr int SPEED_IMMUTABLE = true;
#endif
#if defined(kbattle_v2_Normal)
    static constexpr int herbcount = 8;
    static constexpr int ENEMY_MAX_HP = 296;
    static constexpr int Ally_MAX_HP = 56;
    static constexpr int Ally_MAX_MP = 19;
    static constexpr int ALLY_CURRENT_MP = 19;
    static constexpr int ALLY_SPEED = 33;
    static constexpr int ENEMY_SPEED = 45;
    static constexpr int SPEED_IMMUTABLE = true;
#endif

};

#endif //NEWDIRECTORY_SETTING_H