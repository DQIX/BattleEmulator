#pragma once
#include "DamageSources.h"
#include <vector>

// Keep the old chronological tokens intact, including inferred turns. Only
// the optional '-id id ...-' suffix is removed before counting argv entries.
struct LegacyDamageInput : damage_source::Sources {
    std::string lastToken;
    std::vector<char *> arguments;

    bool separate(int &argc, char **&argv) {
        count = 0;
        for (int i = 4; i < argc; ++i) {
            const std::string_view token(argv[i]);
            const auto pos = token.find('-');
            if (pos == token.npos) continue;
            std::string field(token.substr(pos + 1));
            for (int j = i + 1; j < argc; ++j) {
                if (!field.empty()) field += ' ';
                field += argv[j];
            }
            if (field.empty() || !parse(field)) return false;
            arguments.assign(argv, argv + i);
            if (pos) {
                lastToken = token.substr(0, pos);
                arguments.push_back(lastToken.data());
            }
            argc = static_cast<int>(arguments.size());
            arguments.push_back(nullptr);
            argv = arguments.data();
            return true;
        }
        return true;
    }

    template<class Results>
    Results checked(Results results, bool healingAmounts = false) const {
        for (auto &r : results) {
            if (!bind(r.AII_damage, r.AII_damageCounter, [healingAmounts](int marker) {
                return healingAmounts && (marker == -5 || marker == -15 || marker == -17);
            })) return {};
        }
        return results;
    }
};
