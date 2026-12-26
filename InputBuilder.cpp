#include "InputBuilder.h"

#include "BattleEmulator.h"

void InputBuilder::push(int damage, const char prefix) {
    InputEntry entry;
    entry.damage = damage;

    if (prefix == 'x' && damage == 0) {
        entry.candidates.push_back(BattleEmulator::FLEE_ALLY);
    } else if (prefix == 'z' && damage == 0) {
        entry.candidates.push_back(BattleEmulator::ACROBATIC_STAR);
    } else if (prefix == 'd') {
        entry.candidates.push_back(BattleEmulator::DEFENCE);
    } else if (prefix == 'h') {
        if (damage == 0) {
            push(-17, 'n'); //さみだれづきフォローアップ
            entry.candidates.push_back(BattleEmulator::HEAL_ENEMY);
        } else {
            push(-5, 'n');
            entry.candidates.push_back(BattleEmulator::HEAL);
        }
    } else if (prefix == 'y') {
        push(-15, 'n');
        entry.candidates.push_back(BattleEmulator::MEDICINAL_HERBS);
    } else if (prefix == 'a' || prefix == 'k' || prefix == 'l' || prefix == 'v' || prefix == 'g' || prefix == 'q') {
        push(-6, 'n'); // 味方ダメージの直前にマーカーを入れる
        switch (prefix) {
            case 'k': entry.candidates.push_back(BattleEmulator::CRACK_ALLY); break;
            case 'l': entry.candidates.push_back(BattleEmulator::CRACKLE); break;
            case 'v': entry.candidates.push_back(BattleEmulator::WOOSH_ALLY); break;
            case 'g': entry.candidates.push_back(BattleEmulator::DRAGON_SLASH); break;
            case 'q': entry.candidates.push_back(BattleEmulator::MIRACLE_SLASH); break;
            default: entry.candidates.push_back(BattleEmulator::ATTACK_ALLY); break;
        }
    } else if (prefix == 's' || prefix == 'm') {
        push(-10, 'n'); //さみだれづきフォローアップ
        entry.candidates.push_back(BattleEmulator::MULTITHRUST_ENEMY);
    } else if (prefix == 'i' || prefix == 'c') {
        push(-12, 'n'); //さみだれづきフォローアップ
        entry.candidates.push_back(BattleEmulator::BOLT_CUTTER);
    } else if (damage >= 28) {
        push(-17, 'n'); //さみだれづきフォローアップ
        entry.candidates.push_back(BattleEmulator::HEAL_ENEMY);
    } else if (prefix == 'n' || prefix == '\0') {
        entry.candidates.push_back(BattleEmulator::UNKNOWN_ACTION); //不明
    }

    if (entry.candidates.empty()) {
        std::cerr << "WARNING: A damage value of " << damage << " has no applicable range\n";
    }
    inputs.push_back(entry);
}

std::vector<ResultStructure> InputBuilder::makeStructure() {
    int ambiguousCount = 0;
    for (const auto &entry: inputs) {
        if (entry.candidates.size() > 1)
            ++ambiguousCount;
    }
    if (ambiguousCount >= 4) {
        throw std::runtime_error("Error: Risk of combination explosion with three or more ambiguous inputs.\n");
    }

    std::vector<ResultStructure> results;
    ResultStructure current;
    generateCombinations(0, current, results);
    return results;
}

void InputBuilder::clear() {
    inputs.clear();
}

void InputBuilder::generateCombinations(size_t index, ResultStructure current, std::vector<ResultStructure> &results) {
    if (index == inputs.size()) {
        results.push_back(current);
        return;
    }

    // 逃げるは味方の行動枠だけを消費する。回避の 0 とは区別する。
    const auto &candidates = inputs[index].candidates;
    if (candidates.size() == 1 && (candidates.front() == BattleEmulator::FLEE_ALLY ||
                                   candidates.front() == BattleEmulator::ACROBATIC_STAR)) {
        current.Aactions[current.AactionsCounter++] = candidates.front();
        return generateCombinations(index + 1, current, results);
    }

    // 入力の順番情報を保持するため、各入力のダメージを1度だけ追加
    if (!(inputs[index].damage == -11)) {
        current.AII_damage[current.AII_damageCounter++] = inputs[index].damage;
    }

    const InputEntry &entry = inputs[index];
    for (int candidate: entry.candidates) {
        ResultStructure next = current; // 既にAII_damageが追加済み
        if (candidate <= -6) {
        } else if (candidate == BattleEmulator::ATTACK_ENEMY || candidate == BattleEmulator::DRAIN_MAGIC || candidate ==
                   BattleEmulator::BUFF_ENEMY || candidate == BattleEmulator::UNKNOWN_ACTION || candidate ==
                   BattleEmulator::MULTITHRUST_ENEMY || candidate == BattleEmulator::BOLT_CUTTER || candidate ==
                   BattleEmulator::HEAL_ENEMY) {
            next.Edamage[next.EdamageCounter++] = entry.damage;
        } else {
            next.Aactions[next.AactionsCounter++] = candidate;
            next.Adamage[next.AdamageCounter++] = entry.damage;
        }
        generateCombinations(index + 1, next, results);
    }
}
