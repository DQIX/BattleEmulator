//メモ: encodeErugiosuBattleActionFormat
(() => {
    const ui = {
        status: document.getElementById("visionStatus"),
        cameraSelect: document.getElementById("visionCameraSelect"),
        modeSelect: document.getElementById("visionModeSelect"),
        inspectRate: document.getElementById("visionInspectRate"),
        permissionButton: document.getElementById("visionPermissionButton"),
        connectButton: document.getElementById("visionConnectButton"),
        detachButton: document.getElementById("visionDetachButton"),
        resetButton: document.getElementById("visionResetButton"),
        debugExportButton: document.getElementById("visionDebugExportButton"),
        applyFormatButton: document.getElementById("visionApplyFormatButton"),
        video: document.getElementById("visionVideo"),
        overlay: document.getElementById("visionOverlay"),
        fpsValue: document.getElementById("visionFpsValue"),
        engine: document.getElementById("visionEngine"),
        bridgeStatus: document.getElementById("visionBridgeStatus"),
        encodedPayload: document.getElementById("visionEncodedPayload"),
        actionInput: document.getElementById("actionInput"),
        turnChip: document.getElementById("visionTurnChip"),
        historyColgroup: document.getElementById("visionHistoryColgroup"),
        historyHeaderRow: document.getElementById("visionHistoryHeaderRow"),
        historyBody: document.getElementById("visionHistoryBody"),
        historyEmpty: document.getElementById("visionHistoryEmpty"),
        historyScroll: document.getElementById("visionHistoryScroll"),
        historyActionColTemplate: document.getElementById("visionHistoryActionColTemplate"),
        historyActionHeaderTemplate: document.getElementById("visionHistoryActionHeaderTemplate"),
        historyActionCellTemplate: document.getElementById("visionHistoryActionCellTemplate"),
        resetDialog: document.getElementById("visionResetDialog"),
        resetCancel: document.getElementById("visionResetCancel"),
        resetConfirm: document.getElementById("visionResetConfirm"),
        gpuWarningDialog: document.getElementById("visionGpuWarningDialog"),
        gpuWarningCancel: document.getElementById("visionGpuWarningCancel"),
        gpuWarningStart: document.getElementById("visionGpuWarningStart"),
        numberWhiteDebugToggle: document.getElementById("visionNumberWhiteDebugToggle"),
        numberWhiteThresholdMove: document.getElementById("visionNumberWhiteThresholdMove"),
        numberWhiteBackgroundRatio: document.getElementById("visionNumberWhiteBackgroundRatio"),
        numberWhiteSaturationMove: document.getElementById("visionNumberWhiteSaturationMove"),
        numberWhiteDebugOutput: document.getElementById("visionNumberWhiteDebugOutput"),
        numberWhiteDebugCopy: document.getElementById("visionNumberWhiteDebugCopy"),
        imageDebugToggle: document.getElementById("visionImageDebugToggle"),
        imageDebugMount: document.getElementById("visionImageDebugMount"),
        matchGrid: document.getElementById("visionMatches"),
        messageText: document.getElementById("visionMessageText"),
        matches: Array.from(document.querySelectorAll("#visionMatches .vision-match-card")),
        copyMarkdown: document.getElementById("visionCopyMarkdown"),
        copyCsv: document.getElementById("visionCopyCsv")
    };

    if (!ui.status || !ui.video || !ui.overlay) {
        return;
    }

    const BASE_WIDTH = 958;
    const BASE_HEIGHT = 718;
    const SOURCE_1080P = {width: 1920, height: 1080};
    const SOURCE_720P = {width: 1280, height: 720};
    const VISION_ASSET_PACK_URL = "vision-assets.json";
    const VISION_ASSET_EMBED_KEY = "__VISION_ASSET_PACK__";
    /**
     * 画像認識しきい値の基準値。
     *
     * Dark/Bright は「文字の色」ではなく、背景推定で得た明るさ(Value)を指す。
     * 背景が whiteSaturationDarkValue 以下なら Dark 側、whiteSaturationBrightValue 以上なら
     * Bright 側に寄り、その間は線形補間される。モード別定義に書いた値はこの基準値を上書きする。
     *
     * templateThreshold:
     * 通常テンプレート一致スコアの採用ライン。上げると誤検出は減るが、文字欠けやブレで拾いにくくなる。
     *
     * resetLatchClearScore:
     * リセット検出後、候補スコアがこの値を下回るまで次のリセットを受け付けない。
     * 低いとリセットが連続発火しにくく、高いと解除が早くなる。
     *
     * whiteThreshold:
     * 背景推定に失敗した時などに使う通常文字の明度下限。これは一致率ではなくHSV Valueの下限。
     * 値を上げるほど暗い白文字を捨て、値を下げるほど薄い文字や背景ノイズも白扱いしやすい。
     *
     * matchWhiteThresholdDark / matchWhiteThresholdBright:
     * 通常テンプレート照合で白文字とみなす明度下限。値を上げるほど厳しい。
     * 暗い背景ではDark側、明るい背景ではBright側が使われる。
     *
     * whiteSaturationMaxDark / whiteSaturationMaxBright:
     * 通常テンプレート照合で白文字とみなす彩度上限。値を上げるほど色付きピクセルも白扱いする。
     * 「明るい時に厳しくしたい」ならBrightを小さくする。大きくすると明るい背景で白判定は緩くなる。
     *
     * whiteSaturationDarkValue / whiteSaturationBrightValue:
     * 背景の明るさをDark/Brightへ割り当てる基準。認識対象の文字そのものではなく、背景推定値に対する境界。
     *
     * numberWhiteThresholdDark / numberWhiteThresholdBright:
     * 数字認識で白数字とみなす明度下限。通常テンプレートとは分離されている。
     * 値を上げるほど数字は厳しくなり、暗い数字や薄い数字は落ちやすくなる。
     *
     * numberWhiteSaturationMaxDark / numberWhiteSaturationMaxBright:
     * 数字認識で白数字とみなす彩度上限。通常テンプレートとは分離されている。
     * 値を上げるほど緩い。背景が明るい時に背景ノイズを避けたいならBrightをDark以下にする。
     *
     * actionThreshold:
     * pickCandidate後、実際に行動として処理する候補スコアの採用ライン。
     * templateThresholdを満たして候補化されても、ここ未満なら行動履歴には進めない。
     *
     * numberThreshold:
     * 数字テンプレート一致スコアの採用ライン。上げると誤読は減るが、桁欠け時に数字が-1になりやすい。
     *
     * matchPenaltyWeight / matchWhiteWeight:
     * 通常テンプレート一致スコアの重み。matchWhiteWeightは一致した白画素の評価、
     * matchPenaltyWeightはテンプレートにない白画素への減点。通常は0のまま必要な時だけ上げる。
     *
     * templateAlphaThreshold:
     * テンプレート画像の透明度下限。上げると薄い半透明ピクセルを無視しやすくなる。
     */
    const DEFAULT_VISION_THRESHOLDS = Object.freeze({
        templateThreshold: 0.45,
        resetLatchClearScore: 0.6,
        whiteThreshold: 0.72,//これ結果スコアの一致率
        matchWhiteThresholdDark: 0.59,
        matchWhiteThresholdBright: 0.70,
        whiteSaturationMaxDark: 0.20,//こっちのほうを小さくないといけない
        whiteSaturationMaxBright: 0.26,//こっちが大きい
        whiteSaturationDarkValue: 0.10,
        numberWhiteSaturationMaxDark: 0.20,
        numberWhiteSaturationMaxBright: 0.28,
        numberWhiteThresholdBright: 0.70,
        whiteSaturationBrightValue: 0.9,
        numberWhiteThresholdDark: 0.59,
        actionThreshold: 0.58,
        numberThreshold: 0.65,//これ結果スコアの一致率 score >= thresholds.numberThreshold
        matchPenaltyWeight: 0.0,
        matchWhiteWeight: 1.0,
        templateAlphaThreshold: 0.05
    });
    const VISION_THRESHOLD_SLIDERS = Object.freeze([
        Object.freeze({
            key: "templateThreshold",
            min: 0,
            max: 1,
            step: 0.01,
            description: "通常テンプレート一致スコアの採用ライン。上げると誤検出は減りますが、文字欠けやブレで拾いにくくなります。"
        }),
        Object.freeze({
            key: "resetLatchClearScore",
            min: 0,
            max: 1,
            step: 0.01,
            description: "リセット検出後、候補スコアがこの値を下回るまで次のリセットを受け付けません。低いほど連続発火しにくく、高いほど解除が早くなります。"
        }),
        Object.freeze({
            key: "whiteThreshold",
            min: 0,
            max: 1,
            step: 0.01,
            description: "背景推定に失敗した時などに使う通常文字の明度下限。値を上げるほど暗い白文字を捨て、下げるほど薄い文字や背景ノイズも白扱いしやすくなります。"
        }),
        Object.freeze({
            key: "matchWhiteThresholdDark",
            min: 0,
            max: 1,
            step: 0.01,
            description: "通常テンプレート照合で、暗い背景側の白文字とみなす明度下限。値を上げるほど厳しくなります。"
        }),
        Object.freeze({
            key: "matchWhiteThresholdBright",
            min: 0,
            max: 1,
            step: 0.01,
            description: "通常テンプレート照合で、明るい背景側の白文字とみなす明度下限。値を上げるほど厳しくなります。"
        }),
        Object.freeze({
            key: "whiteSaturationMaxDark",
            min: 0,
            max: 1,
            step: 0.01,
            description: "通常テンプレート照合で、暗い背景側の白文字とみなす彩度上限。値を上げるほど色付きピクセルも白扱いします。"
        }),
        Object.freeze({
            key: "whiteSaturationMaxBright",
            min: 0,
            max: 1,
            step: 0.01,
            description: "通常テンプレート照合で、明るい背景側の白文字とみなす彩度上限。背景ノイズを避けたい時は小さくします。"
        }),
        Object.freeze({
            key: "whiteSaturationDarkValue",
            min: 0,
            max: 1,
            step: 0.01,
            description: "背景の明るさをDark側へ寄せる基準。認識対象の文字ではなく、背景推定値に対する境界です。"
        }),
        Object.freeze({
            key: "numberWhiteSaturationMaxDark",
            min: 0,
            max: 1,
            step: 0.01,
            description: "数字認識で、暗い背景側の白数字とみなす彩度上限。値を上げるほど数字の白判定が緩くなります。"
        }),
        Object.freeze({
            key: "numberWhiteSaturationMaxBright",
            min: 0,
            max: 1,
            step: 0.01,
            description: "数字認識で、明るい背景側の白数字とみなす彩度上限。背景が明るい時のノイズを避けたいならDark以下にします。"
        }),
        Object.freeze({
            key: "numberWhiteThresholdBright",
            min: 0,
            max: 1,
            step: 0.01,
            description: "数字認識で、明るい背景側の白数字とみなす明度下限。値を上げるほど数字は厳しくなります。"
        }),
        Object.freeze({
            key: "whiteSaturationBrightValue",
            min: 0,
            max: 1,
            step: 0.01,
            description: "背景の明るさをBright側へ寄せる基準。DarkValueとの間は線形補間されます。"
        }),
        Object.freeze({
            key: "numberWhiteThresholdDark",
            min: 0,
            max: 1,
            step: 0.01,
            description: "数字認識で、暗い背景側の白数字とみなす明度下限。値を上げるほど暗い数字や薄い数字は落ちやすくなります。"
        }),
        Object.freeze({
            key: "actionThreshold",
            min: 0,
            max: 1,
            step: 0.01,
            description: "pickCandidate後、実際に行動として処理する候補スコアの採用ライン。候補化されてもここ未満なら行動履歴には進みません。"
        }),
        Object.freeze({
            key: "numberThreshold",
            min: 0,
            max: 1,
            step: 0.01,
            description: "数字テンプレート一致スコアの採用ライン。上げると誤読は減りますが、桁欠け時に数字が-1になりやすくなります。"
        }),
        Object.freeze({
            key: "matchPenaltyWeight",
            min: 0,
            max: 2,
            step: 0.01,
            description: "通常テンプレートにない白画素への減点重み。通常は0のまま、余計な白ノイズを抑えたい時だけ上げます。"
        }),
        Object.freeze({
            key: "matchWhiteWeight",
            min: 0,
            max: 2,
            step: 0.01,
            description: "通常テンプレート一致スコアで、一致した白画素を評価する重み。上げると白画素一致を強く見ます。"
        }),
        Object.freeze({
            key: "templateAlphaThreshold",
            min: 0,
            max: 1,
            step: 0.01,
            description: "テンプレート画像の透明度下限。上げると薄い半透明ピクセルを無視しやすくなります。"
        })
    ]);
    const VISION_MODE_THRESHOLDS = Object.freeze({
        identify: normalizeVisionThresholds({
            // 待機(認識) モード
            whiteSaturationMaxDark: 0.20,//こっちのほうを小さくないといけない
            whiteSaturationMaxBright: 0.20,//こっちが大きい
        }),
        erugiosu: normalizeVisionThresholds({
            // エルギオスモード
        }),
    });
    const DAMAGE_CONFIRMATION_MS = 1500;
    const NUMBER_WHITE_DEBUG_INTERVAL_MS = 500;
    const VISION_IMAGE_DEBUG_INTERVAL_MS = 500;
    const MATCH_SLOT_KEYS = ["main", "sub", "ally", "target"];
    const DEFAULT_TURN_ACTIONS = Object.freeze({
        enemyOdd: 2,
        enemyEven: 2,
        ally: 1
    });
    const MAX_HISTORY_ACTION_COLUMNS = 12;
    const overlayContext = ui.overlay.getContext("2d");
    overlayContext.imageSmoothingEnabled = false; // ★ 追加
    const processingCanvas = document.createElement("canvas");
    processingCanvas.width = BASE_WIDTH;
    processingCanvas.height = BASE_HEIGHT;
    const processingContext = processingCanvas.getContext("2d", {willReadFrequently: true});
    processingContext.imageSmoothingEnabled = false;

    const ROI_DEFS = {
        main: {x: 78, y: 645, width: 160, height: 70, label: "main"},
        ally: {x: 179, y: 645, width: 160, height: 60, label: "ally"},
        sub: {x: 518, y: 619, width: 100, height: 90, label: "sub"},
        target: {x: 78, y: 578, width: 140, height: 65, label: "target"}
    };
    const DEFAULT_MATCH_ROIS = Object.freeze(Object.fromEntries(
        Object.entries(ROI_DEFS).map(([slot, roi]) => [slot, Object.freeze({...roi})])
    ));
    const RECOGNIZED_CROP_DEFS = {
        main: {width: 130, height: 45},
        number: {width: 26, height: 40},
        ally: {width: 100, height: 45},
        sub: {width: 40, height: 60},
        target: {width: 130, height: 45}
    };
    const DEFAULT_RECOGNIZED_CROP_DEFS = Object.freeze(Object.fromEntries(
        Object.entries(RECOGNIZED_CROP_DEFS).map(([slot, crop]) => [slot, Object.freeze({...crop})])
    ));

    const DAMAGE_ROIS = {
        damage1: {
            x: 78,
            y: 645,
            width: 160,
            height: 70,
            actionAreas: [
                {x: 0, y: 0, width: 60, height: 60},
                {x: 55, y: 0, width: 60, height: 60},
                {x: 105, y: 0, width: 60, height: 60}
            ]
        },
        damage2: {
            x: 179,
            y: 645,
            width: 180,
            height: 60,
            actionAreas: [
                {x: 0, y: 0, width: 60, height: 60},
                {x: 43, y: 0, width: 60, height: 60},
                {x: 87, y: 0, width: 60, height: 60},
                {x: 87+44, y: 0, width: 60, height: 60}
            ]
        }
    };

    const ACTIONS = {
        1: {names: {ja: "攻撃(敵)", en: "Attack (enemy)"}, ally: false, damage: true},
        2: {names: {ja: "超高速連打", en: "Ultra High Speed Combo"}, ally: false, damage: true},
        5: {names: {ja: "ジゴスパ", en: "Lightning Storm"}, ally: false, damage: true},
        6: {names: {ja: "痛恨", en: "Critical Attack"}, ally: false, damage: true},
        8: {names: {ja: "上空から攻撃", en: "Sky Attack"}, ally: false, damage: true},
        9: {names: {ja: "メラゾーマ", en: "Kafrizzle"}, ally: false, damage: true},
        10: {names: {ja: "凍える吹雪", en: "Freezing Blizzard"}, ally: false, damage: true},
        12: {names: {ja: "あやしいひとみ", en: "Lullab-Eye"}, ally: false, damage: false},
        15: {names: {ja: "笑い", en: "Laugh"}, ally: false, damage: false},
        16: {names: {ja: "凍てつく波動", en: "Disruptive Wave"}, ally: false, damage: false},
        17: {names: {ja: "やけつくいき", en: "Burning Breath"}, ally: false, damage: false},
        18: {names: {ja: "黒輝く息", en: "Dark Breath"}, ally: false, damage: true},
        22: {names: {ja: "やすみ", en: "inactive"}, ally: true, damage: false},
        23: {names: {ja: "やくそう", en: "medicinal herbs"}, ally: true, damage: false},
        24: {names: {ja: "麻痺で動けない", en: "Paralysis"}, ally: true, damage: false},
        25: {names: {ja: "攻撃(味方)", en: "Attack (ally)"}, ally: true, damage: true},
        26: {names: {ja: "ホイミ", en: "heal"}, ally: true, damage: false},
        27: {names: {ja: "防御", en: "Defence"}, ally: true, damage: false},
        28: {names: {ja: "麻痺回復", en: "Cure Paralysis"}, ally: true, damage: false},
        30: {names: {ja: "スカラ", en: "Buff"}, ally: true, damage: false},
        31: {names: {ja: "ミラーシールド", en: "Magic Mirror"}, ally: true, damage: false},
        32: {names: {ja: "ベホイム", en: "Moreheal"}, ally: true, damage: false},
        33: {names: {ja: "すてみ", en: "Double Up"}, ally: true, damage: false},
        34: {names: {ja: "さみだれ", en: "Multithrust"}, ally: true, damage: true},
        35: {names: {ja: "眠っている！", en: "Sleeping"}, ally: true, damage: false},
        37: {names: {ja: "ベホマ", en: "Fullheal"}, ally: true, damage: false},
        38: {names: {ja: "大防御", en: "Defending Champion"}, ally: true, damage: false},
        39: {names: {ja: "ためる(敵)", en: "Psyche Up (enemy)"}, ally: false, damage: false},
        40: {names: {ja: "起きた", en: "Cure Sleeping"}, ally: true, damage: false},
        41: {names: {ja: "瞑想", en: "Meditation"}, ally: false, damage: false},
        42: {names: {ja: "マダンテ", en: "Magic Burst"}, ally: false, damage: true},
        43: {names: {ja: "祈り", en: "Restore MP"}, ally: false, damage: false},
        44: {names: {ja: "しっぷう突き", en: "Mercurial Thrust"}, ally: true, damage: true},
        46: {names: {ja: "ターンスキップ", en: "Turn Skipped"}, ally: true, damage: false},
        47: {names: {ja: "賢者聖水", en: "Sage's Elixir"}, ally: true, damage: false},
        48: {names: {ja: "エルフののみぐすり", en: "Elfin Elixir"}, ally: true, damage: false},
        49: {names: {ja: "まほうのせいすい", en: "Magic Water"}, ally: true, damage: false},
        50: {names: {ja: "特薬草", en: "Special Medicine"}, ally: true, damage: false},
        51: {names: {ja: "しんでしまった！", en: "Dead"}, ally: true, damage: false},
        52: {names: {ja: "ゴスペルソング", en: "Gospel Song"}, ally: true, damage: false},
        53: {names: {ja: "逃げる", en: "Flee"}, ally: true, damage: false},
        56: {names: {ja: "アクロバットスター", en: "Acrobatic Star"}, ally: true, damage: false},
        62: {names: {ja: "ためる(味方)", en: "Psyche Up (ally)"}, ally: true, damage: false},
        64: {names: {ja: "火炎斬り", en: "FLAME_SLASH"}, ally: false, damage: true},
        65: {names: {ja: "マヒャド斬り", en: "KACRACKLE_SLASH"}, ally: false, damage: true},
        66: {names: {ja: "魔人切り", en: "HATCHET_MAN"}, ally: false, damage: true},
        67: {names: {ja: "斬り上げた", en: "UPWARD_SLICE"}, ally: false, damage: true},
        68: {names: {ja: "さみだれ斬り", en: "MULTISLASH"}, ally: false, damage: true},
        78: {names: {ja: "いなずまづき(レ)", en: "bolt_cutter"}, ally: false, damage: true},
        80: {names: {ja: "さみだれづき(レ)", en: "multithrust"}, ally: false, damage: true},
        150: {names: {ja: "ガレキ", en: "RUBBLE"}, ally: false, damage: true},
        151: {names: {ja: "せいすい", en: "HOLY_WATER"}, ally: true, damage: true},
        153: {names: {ja: "ドルモーア", en: "kazam"}, ally: false, damage: true},
        85: {names: {ja: "するどい爪", en: "claw slash"}, ally: false, damage: true},
        154: {names: {ja: "やみのはどう", en: "Wave Of Panic"}, ally: false, damage: false},
        84: {names: {ja: "おたけび", en: "War Cry"}, ally: false, damage: false},
        21: {names: {ja: "敵やすみ", en: "Inactive Enemy"}, ally: false, damage: false},
        162: {names: {ja: "いなずま", en: "Lightning"}, ally: false, damage: true},
        161: {names: {ja: "バギクロス", en: "Kaswoosh"}, ally: false, damage: true},
        171: {names: {ja: "真空波", en: "Thin Air"}, ally: false, damage: true},
        170: {names: {ja: "つえの先のたま", en: "Scepter Ball"}, ally: false, damage: true},
        172: {names: {ja: "はげしい炎", en: "Inferno"}, ally: false, damage: true},
        173: {names: {ja: "スクルト", en: "Kabuff"}, ally: false, damage: false},
        174: {names: {ja: "マジックバリア", en: "Magic Barrier"}, ally: false, damage: false},
    };
    const ACTION_IDS = Object.freeze({
        ATTACK_ENEMY: 1,
        ULTRA_HIGH_SPEED_COMBO: 2,
        SWITCH_2B: 3,
        SWITCH_2C: 4,
        LIGHTNING_STORM: 5,
        CRITICAL_ATTACK: 6,
        SKY_ATTACK: 8,
        MERA_ZOMA: 9,
        FREEZING_BLIZZARD: 10,
        SWITCH_2A: 11,
        LULLAB_EYE: 12,
        SWITCH_2E: 13,
        LAUGH: 15,
        DISRUPTIVE_WAVE: 16,
        BURNING_BREATH: 17,
        DARK_BREATH: 18,
        SWITCH_2D: 19,
        INACTIVE_ENEMY: 21,
        INACTIVE_ALLY: 22,
        MEDICINAL_HERBS: 23,
        PARALYSIS: 24,
        ATTACK_ALLY: 25,
        HEAL: 26,
        DEFENCE: 27,
        CURE_PARALYSIS: 28,
        BUFF: 30,
        MAGIC_MIRROR: 31,
        MORE_HEAL: 32,
        DOUBLE_UP: 33,
        MULTITHRUST: 34,
        SLEEPING: 35,
        MIDHEAL: 36,
        FULLHEAL: 37,
        DEFENDING_CHAMPION: 38,
        PSYCHE_UP: 39,
        CURE_SLEEPING: 40,
        MEDITATION: 41,
        MAGIC_BURST: 42,
        RESTORE_MP: 43,
        MERCURIAL_THRUST: 44,
        THUNDER_THRUST: 45,
        TURN_SKIPPED: 46,
        SAGE_ELIXIR: 47,
        ELFIN_ELIXIR: 48,
        MAGIC_WATER: 49,
        SPECIAL_MEDICINE: 50,
        DEAD: 51,
        SONG: 52,
        FLEE: 53,
        ACROBATIC_STAR: 56,
        PSYCHE_UP_ALLY: 62,
        FLAME_SLASH: 64,
        KACRACKLE_SLASH: 65,
        HATCHET_MAN: 66,
        UPWARD_SLICE: 67,
        MULTISLASH: 68,
        BOLT_CUTTER: 78,
        MULTITHRUST_ENEMY: 80,
        RUBBLE: 150,
        HOLY_WATER: 151,
        KAZAM: 153,
        CLAW_SLASH: 85,
        WAVE_OF_PANIC: 154,
        WAR_CRY: 84,
        KASWOOSH: 161,
        LIGHTNING: 162,
        THIN_AIR: 171,
        SCEPTER_BALL: 170,
        INFERNO: 172,
        KABUFF: 173,
        MAGIC_BARRIER: 174,
    });
    const ACTIONS_BY_ID = ACTIONS;

    function normalizeVisionThresholds(...sources) {
        const thresholds = {...DEFAULT_VISION_THRESHOLDS};
        for (const source of sources) {
            if (!source || typeof source !== "object" || Array.isArray(source)) {
                continue;
            }
            for (const [key, value] of Object.entries(source)) {
                if (Object.prototype.hasOwnProperty.call(DEFAULT_VISION_THRESHOLDS, key) && Number.isFinite(value)) {
                    thresholds[key] = value;
                }
            }
        }
        return thresholds;
    }

    function normalizeTurnActionCount(value, fallback, options = {}) {
        const min = options.min ?? 0;
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed)) {
            return fallback;
        }
        return Math.min(MAX_HISTORY_ACTION_COLUMNS, Math.max(min, parsed));
    }

    function normalizeTurnActions(...sources) {
        let enemyOdd = DEFAULT_TURN_ACTIONS.enemyOdd;
        let enemyEven = DEFAULT_TURN_ACTIONS.enemyEven;
        let ally = DEFAULT_TURN_ACTIONS.ally;
        for (const source of sources) {
            if (!source || typeof source !== "object" || Array.isArray(source)) {
                continue;
            }
            const enemy = source.enemy && typeof source.enemy === "object" && !Array.isArray(source.enemy)
                ? source.enemy
                : source;
            enemyOdd = normalizeTurnActionCount(
                source.enemyOdd ?? source.odd ?? source.oddTurns ?? enemy.odd,
                enemyOdd
            );
            enemyEven = normalizeTurnActionCount(
                source.enemyEven ?? source.even ?? source.evenTurns ?? enemy.even,
                enemyEven
            );
            ally = normalizeTurnActionCount(source.ally, ally, {min: 1});
        }
        return {enemyOdd, enemyEven, ally};
    }

    function getTurnActionLimit(layout, turn) {
        const resolved = normalizeTurnActions(layout);
        const enemyActions = turn % 2 === 1 ? resolved.enemyOdd : resolved.enemyEven;
        return Math.max(1, enemyActions + resolved.ally);
    }

    function getTurnActionColumnCount(layout) {
        const resolved = normalizeTurnActions(layout);
        return Math.max(1, Math.min(MAX_HISTORY_ACTION_COLUMNS, Math.max(resolved.enemyOdd, resolved.enemyEven) + resolved.ally));
    }

    const LEGACY_VISION_MODE_DEFINITIONS = Object.freeze({
        ocr: Object.freeze({
            id: "ocr",
            names: {ja: "文字認識（OCR）", en: "Battle text (OCR)"}
        }),
        ganasadai: Object.freeze({
            id: "ganasadai",
            turnActions: Object.freeze({
                enemy: Object.freeze({
                    odd: 1,
                    even: 2
                }),
                ally: 1
            }),
            matchRois: Object.freeze({
                sourceWidth: 958,
                sourceHeight: 718,
                slots: Object.freeze({
                    sub: Object.freeze({x: 560, y: 645, sz: 130, zy: 90})
                })
            }),
            recognizedCrops: Object.freeze({
                sourceWidth: 958,
                sourceHeight: 718,
                slots: Object.freeze({
                    sub: Object.freeze({sz: 130, zy: 45})
                })
            })
        }),
        hexagoon: Object.freeze({
            id: "hexagoon",
            turnActions: Object.freeze({
                enemy: Object.freeze({
                    odd: 1,
                    even: 1
                }),
                ally: 1
            })
        })
    });

    const state = {
        lang: document.documentElement.dataset.lang || "ja",
        statusKey: "visionStatusIdle",
        bridgeStatusKey: "visionBridgeIdle",
        stream: null,
        loopToken: 0,
        detached: false,
        matcher: null,
        reader: null,
        templateRate: null,
        lastVisionInput: "",
        templatesBySlot: new Map(),
        lastFrameAt: 0,
        lastFpsAt: 0,
        processedFrames: 0,
        history: [],
        numberTemplates: [],
        assetPack: null,
        assetPackPromise: null,
        assetPackLoaded: false,
        modes: [],
        modeId: "identify",
        activeMode: null,
        activeThresholds: DEFAULT_VISION_THRESHOLDS,
        activeMatchRois: DEFAULT_MATCH_ROIS,
        activeRecognizedCrops: DEFAULT_RECOGNIZED_CROP_DEFS,
        activeTurnActions: DEFAULT_TURN_ACTIONS,
        displayTurnActions: DEFAULT_TURN_ACTIONS,
        displayTurnIndex: 1,
        displayActionIndex: 0,
        historyActionColumnCount: getTurnActionColumnCount(DEFAULT_TURN_ACTIONS),
        lastMatches: Object.create(null),
        lastDamageReadings: Object.create(null),
        turnIndex: 1,
        actionIndex: 0,
        preAction: -1,
        lastDetectionAt: 0,
        resetLatched: false,
        becameActive: false,
        movementTimer: null,
        pendingDamage1: -1,
        pendingDamage1Enabled: false,
        pendingDamage2: -1,
        pendingDamage2Enabled: false,
        lastDamage1: -1,
        lastDamage2: -1,
        pendingDamage1ConfirmUntil: 0,
        pendingDamage2ConfirmUntil: 0,
        damageEdit: null,
        damageEditDeniedTimer: null,
        maybeCritical: -1,
        // 以下追加
        actionTaken: false,   // C#のActionTaken相当
        sleeping: false,      // C#のSleeping相当
        slept: false,         // C#のslept相当
        daibougilyo: false,   // C#のdaibougilyo相当
        matcherKind: "",
        gpuRecoveryInProgress: false,
        gpuWarningResolver: null,
        lastNumberWhiteDebugAt: 0,
        lastImageDebugAt: 0,
        imageDebugBuilt: false,
        imageDebugCropGrid: null,
        imageDebugCropItems: new Map(),
        visionThresholdSliders: new Map(),
        lastModeHitAt: 0,
        captureRect: {
            sourceWidth: BASE_WIDTH,
            sourceHeight: BASE_HEIGHT,
            sourceX: 0,
            sourceY: 0,
            sourceCropWidth: BASE_WIDTH,
            sourceCropHeight: BASE_HEIGHT
        }
    };

    function getEmbeddedVisionAssetPack() {
        const embedded = window[VISION_ASSET_EMBED_KEY];
        return embedded && typeof embedded === "object" ? embedded : null;
    }

    function getLegacyModeDefinition(modeId) {
        return LEGACY_VISION_MODE_DEFINITIONS[modeId] || null;
    }

    function resolveModeThresholds(mode) {
        return normalizeVisionThresholds(mode?.thresholds);
    }

    function resolveModeTurnActions(mode) {
        return normalizeTurnActions(mode?.turnActions, state.reader?.profile?.turnActions);
    }

    function getActiveThresholds() {
        return state.activeThresholds || DEFAULT_VISION_THRESHOLDS;
    }

    function ensureMutableActiveThresholds() {
        if (!state.activeThresholds || Object.isFrozen(state.activeThresholds)) {
            state.activeThresholds = {...getActiveThresholds()};
        }
        return state.activeThresholds;
    }

    function setActiveThresholdValue(key, value) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_VISION_THRESHOLDS, key) || !Number.isFinite(value)) {
            return;
        }
        const thresholds = ensureMutableActiveThresholds();
        thresholds[key] = value;
    }

    function syncVisionThresholdSliders() {
        if (!state.visionThresholdSliders.size) {
            return;
        }
        const thresholds = getActiveThresholds();
        for (const config of VISION_THRESHOLD_SLIDERS) {
            const control = state.visionThresholdSliders.get(config.key);
            if (!control) {
                continue;
            }
            const value = thresholds[config.key];
            control.input.value = String(value);
            control.value.textContent = formatDebugNumber(value);
        }
    }

    function readFiniteRoiNumber(source, keys) {
        if (!source || typeof source !== "object" || Array.isArray(source)) {
            return null;
        }
        for (const key of keys) {
            const value = source[key];
            if (Number.isFinite(value)) {
                return value;
            }
            if (typeof value === "string" && value.trim() !== "") {
                const parsed = Number.parseFloat(value);
                if (Number.isFinite(parsed)) {
                    return parsed;
                }
            }
        }
        return null;
    }

    function clampRoiNumber(value, min, max) {
        return Math.max(min, Math.min(max, Math.round(value)));
    }

    function getMatchRoiDefinitionSlots(definition) {
        if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
            return null;
        }
        if (definition.slots && typeof definition.slots === "object" && !Array.isArray(definition.slots)) {
            return definition.slots;
        }
        return definition;
    }

    function normalizeMatchRoiSlot(slotDefinition, fallback, scaleX, scaleY) {
        const fallbackSourceX = fallback.x / scaleX;
        const fallbackSourceY = fallback.y / scaleY;
        const fallbackSourceWidth = fallback.width / scaleX;
        const fallbackSourceHeight = fallback.height / scaleY;
        const sourceX = readFiniteRoiNumber(slotDefinition, ["x", "left"]) ?? fallbackSourceX;
        const sourceY = readFiniteRoiNumber(slotDefinition, ["y", "top"]) ?? fallbackSourceY;
        const sourceWidth = readFiniteRoiNumber(slotDefinition, ["width", "w", "sz"]) ?? fallbackSourceWidth;
        const sourceHeight = readFiniteRoiNumber(slotDefinition, ["height", "h", "zy"]) ?? fallbackSourceHeight;
        const x = clampRoiNumber(sourceX * scaleX, 0, BASE_WIDTH - 1);
        const y = clampRoiNumber(sourceY * scaleY, 0, BASE_HEIGHT - 1);
        const width = clampRoiNumber(sourceWidth * scaleX, 1, BASE_WIDTH - x);
        const height = clampRoiNumber(sourceHeight * scaleY, 1, BASE_HEIGHT - y);

        return {
            x,
            y,
            width,
            height,
            label: fallback.label
        };
    }

    function normalizeModeMatchRois(...definitions) {
        const rois = Object.fromEntries(
            Object.entries(DEFAULT_MATCH_ROIS).map(([slot, roi]) => [slot, {...roi}])
        );

        for (const definition of definitions) {
            if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
                continue;
            }
            const source = definition.source || definition.image || definition.imageSize || {};
            const sourceWidth = readFiniteRoiNumber(definition, ["sourceWidth", "imageWidth"])
                ?? readFiniteRoiNumber(source, ["width", "w"])
                ?? BASE_WIDTH;
            const sourceHeight = readFiniteRoiNumber(definition, ["sourceHeight", "imageHeight"])
                ?? readFiniteRoiNumber(source, ["height", "h"])
                ?? BASE_HEIGHT;
            const scaleX = BASE_WIDTH / Math.max(1, sourceWidth);
            const scaleY = BASE_HEIGHT / Math.max(1, sourceHeight);
            const slots = getMatchRoiDefinitionSlots(definition);
            for (const slot of MATCH_SLOT_KEYS) {
                if (!slots?.[slot] || typeof slots[slot] !== "object" || Array.isArray(slots[slot])) {
                    continue;
                }
                rois[slot] = normalizeMatchRoiSlot(slots[slot], rois[slot], scaleX, scaleY);
            }
        }

        return rois;
    }

    function normalizeRecognizedCropSlot(slotDefinition, fallback, scaleX, scaleY) {
        const fallbackSourceWidth = fallback.width / scaleX;
        const fallbackSourceHeight = fallback.height / scaleY;
        const sourceWidth = readFiniteRoiNumber(slotDefinition, ["width", "w", "sz"]) ?? fallbackSourceWidth;
        const sourceHeight = readFiniteRoiNumber(slotDefinition, ["height", "h", "zy"]) ?? fallbackSourceHeight;

        return {
            width: clampRoiNumber(sourceWidth * scaleX, 1, BASE_WIDTH),
            height: clampRoiNumber(sourceHeight * scaleY, 1, BASE_HEIGHT)
        };
    }

    function normalizeModeRecognizedCrops(...definitions) {
        const crops = Object.fromEntries(
            Object.entries(DEFAULT_RECOGNIZED_CROP_DEFS).map(([slot, crop]) => [slot, {...crop}])
        );

        for (const definition of definitions) {
            if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
                continue;
            }
            const source = definition.source || definition.image || definition.imageSize || {};
            const sourceWidth = readFiniteRoiNumber(definition, ["sourceWidth", "imageWidth"])
                ?? readFiniteRoiNumber(source, ["width", "w"])
                ?? BASE_WIDTH;
            const sourceHeight = readFiniteRoiNumber(definition, ["sourceHeight", "imageHeight"])
                ?? readFiniteRoiNumber(source, ["height", "h"])
                ?? BASE_HEIGHT;
            const scaleX = BASE_WIDTH / Math.max(1, sourceWidth);
            const scaleY = BASE_HEIGHT / Math.max(1, sourceHeight);
            const slots = getMatchRoiDefinitionSlots(definition);
            for (const slot of MATCH_SLOT_KEYS) {
                if (!slots?.[slot] || typeof slots[slot] !== "object" || Array.isArray(slots[slot])) {
                    continue;
                }
                crops[slot] = normalizeRecognizedCropSlot(slots[slot], crops[slot], scaleX, scaleY);
            }
        }

        return crops;
    }

    function resolveModeMatchRois(mode) {
        return mode?.matchRois || DEFAULT_MATCH_ROIS;
    }

    function resolveModeRecognizedCrops(mode) {
        return mode?.recognizedCrops || DEFAULT_RECOGNIZED_CROP_DEFS;
    }

    function getActiveMatchRois() {
        return state.activeMatchRois || DEFAULT_MATCH_ROIS;
    }

    function getActiveMatchRoi(slot) {
        return getActiveMatchRois()[slot] || DEFAULT_MATCH_ROIS[slot];
    }

    function getActiveRecognizedCrop(slot) {
        return (state.activeRecognizedCrops || DEFAULT_RECOGNIZED_CROP_DEFS)[slot]
            || DEFAULT_RECOGNIZED_CROP_DEFS[slot];
    }

    function buildMatchedTemplateResult(slot, template, score, x, y) {
        const crop = getActiveRecognizedCrop(slot);
        return {
            slot,
            file: template.file,
            score,
            x,
            y,
            width: crop.width,
            height: crop.height
        };
    }

    function normalizeVisionAssetMap(rawAssets) {
        return rawAssets && typeof rawAssets === "object" && !Array.isArray(rawAssets) ? rawAssets : {};
    }

    function normalizeVisionAssetPack(rawPack) {
        const pack = rawPack && typeof rawPack === "object" ? rawPack : {};
        const rawModes = Array.isArray(pack.modes) ? pack.modes : [];
        const normalizedModes = rawModes.map((mode) => {
            const legacy = getLegacyModeDefinition(mode.id);
            return {
                ...legacy,
                ...mode,
                names: {
                    ...(legacy?.names || {}),
                    ...(mode.names || {})
                },
                thresholds: normalizeVisionThresholds(legacy?.thresholds, mode?.thresholds),
                turnActions: normalizeTurnActions(legacy?.turnActions, mode?.turnActions),
                matchRois: normalizeModeMatchRois(
                    legacy?.matchRois,
                    legacy?.recognitionRois,
                    mode?.matchRois,
                    mode?.recognitionRois
                ),
                recognizedCrops: normalizeModeRecognizedCrops(
                    legacy?.recognizedCrops,
                    legacy?.recognizedCropDefs,
                    mode?.recognizedCrops,
                    mode?.recognizedCropDefs
                ),
                rules: {
                    ...(legacy?.rules || {}),
                    ...(mode.rules || {})
                },
                identify: {
                    templates: [],
                    ...(legacy?.identify || {}),
                    ...(mode.identify || {})
                },
                templates: Array.isArray(mode.templates) ? mode.templates : []
            };
        });

        const modeIds = new Set(normalizedModes.map((mode) => mode.id));
        for (const legacyMode of Object.values(LEGACY_VISION_MODE_DEFINITIONS)) {
            if (!modeIds.has(legacyMode.id)) {
                normalizedModes.push({
                    ...legacyMode,
                    turnActions: normalizeTurnActions(legacyMode.turnActions),
                    matchRois: normalizeModeMatchRois(legacyMode.matchRois, legacyMode.recognitionRois),
                    recognizedCrops: normalizeModeRecognizedCrops(
                        legacyMode.recognizedCrops,
                        legacyMode.recognizedCropDefs
                    ),
                    templates: []
                });
            }
        }

        if (!modeIds.has("identify")) {
            normalizedModes.unshift({
                id: "identify",
                names: {ja: "識別モード", en: "Identify Mode"},
                picker: "identify",
                timeoutMs: 0,
                battleEmulator: null,
                thresholds: VISION_MODE_THRESHOLDS.identify,
                turnActions: normalizeTurnActions(),
                matchRois: normalizeModeMatchRois(),
                recognizedCrops: normalizeModeRecognizedCrops(),
                rules: {detections: []},
                identify: {templates: []},
                templates: []
            });
        }

        return {
            version: pack.version || 2,
            generatedAt: pack.generatedAt || null,
            modes: normalizedModes,
            numberTemplates: pack.numberTemplates || [],
            assets: normalizeVisionAssetMap(pack.assets)
        };
    }

    function getActiveMode() {
        return state.activeMode;
    }

    function getModeRuleList(mode, key) {
        const list = mode?.rules?.[key];
        return Array.isArray(list) ? list : [];
    }

    function getModeRuleMap(mode, key) {
        const value = mode?.rules?.[key];
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    }

    function modeRuleHasFile(mode, key, file) {
        if (!file) {
            return false;
        }
        return getModeRuleList(mode, key).includes(file);
    }

    function getModeDetectionEntries(mode) {
        const detections = mode?.rules?.detections;
        return Array.isArray(detections) ? detections : [];
    }

    class BattleEmulatorBridge {
        send(snapshot) {
            const activeMode = getActiveMode();
            const [h, m, s] = getBattleStartTime();
            const command = buildConsoleCommand(snapshot.history, h, m, s);
            const payload = {
                emulator: state.reader ? getOcrEmulator() : activeMode?.battleEmulator || null,
                visionMode: activeMode?.id || "identify",
                sentAt: new Date().toISOString(),
                currentTurn: snapshot.currentTurn,
                currentSlot: snapshot.currentSlot,
                command,
                history: snapshot.history
            };
            const encoded = encodeBridgePayload(payload);
            const formatted = command;
            if (state.reader || (payload.emulator && snapshot.history.every(entry => entry.damage >= 0))) {
                syncVisionInput(command, payload.emulator);
            }
            window.postMessage(
                {
                    type: "battle-emulator-vision-sync",
                    payload,
                    encoded,
                    formatted
                },
                "*"
            );
            return {
                encoded: formatted,
                key: "visionBridgeTurn"
            };
        }
    }

    class WebGpuTemplateMatcher {
        constructor(options = {}) {
            this.device = null;
            this.queue = null;
            this.pipeline = null;
            this.sampler = null;
            this.frameTexture = null;
            this.frameSize = {width: BASE_WIDTH, height: BASE_HEIGHT};
            this.onLost = options.onLost || null;
            this.deviceLostPromise = null;
        }

        async init() {
            if (!navigator.gpu) {
                throw new Error("WebGPU unavailable");
            }
            const adapter = await navigator.gpu.requestAdapter();
            if (!adapter) {
                throw new Error("WebGPU adapter unavailable");
            }
            const device = await adapter.requestDevice();
            this.device = device;
            this.queue = device.queue;
            this.deviceLostPromise = device.lost
                .then((info) => {
                    if (this.onLost) {
                        Promise.resolve(this.onLost(info)).catch((error) => {
                            console.error("WebGPU lost handler failed:", error);
                        });
                    }
                    return info;
                })
                .catch((error) => {
                    console.error("WebGPU device lost promise failed:", error);
                });
            this.sampler = device.createSampler({
                magFilter: "nearest",
                minFilter: "nearest"
            });
            this.frameTexture = device.createTexture({
                size: [BASE_WIDTH, BASE_HEIGHT, 1],
                format: "rgba8unorm",
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
            });
            const shader = device.createShaderModule({
                code: `
struct Params {
  roiX: u32,
  roiY: u32,
  roiWidth: u32,
  roiHeight: u32,
  templateWidth: u32,
  templateHeight: u32,
  scoreWidth: u32,
  scoreHeight: u32,
  penaltyWeight: f32,
  whiteWeight: f32,
  valueThreshold: f32,
  saturationMax: f32,
};

@group(0) @binding(0) var frameTex: texture_2d<f32>;
@group(0) @binding(1) var templateMaskTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> scores: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

fn hsvSaturation(rgb: vec3<f32>) -> f32 {
  let maxChannel = max(max(rgb.r, rgb.g), rgb.b);
  let minChannel = min(min(rgb.r, rgb.g), rgb.b);
  return select(0.0, (maxChannel - minChannel) / maxChannel, maxChannel > 0.0);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.scoreWidth || gid.y >= params.scoreHeight) {
    return;
  }

  var overlap = 0.0;
  var templateWhiteCount = 0.0;
  var frameWhiteCount = 0.0;

  for (var y: u32 = 0u; y < params.templateHeight; y = y + 1u) {
    for (var x: u32 = 0u; x < params.templateWidth; x = x + 1u) {
      let framePos = vec2<i32>(i32(params.roiX + gid.x + x), i32(params.roiY + gid.y + y));
      let templatePos = vec2<i32>(i32(x), i32(y));
      let sample = textureLoad(frameTex, framePos, 0);
      let value = max(max(sample.r, sample.g), sample.b);
      let saturation = hsvSaturation(sample.rgb);
      let frameWhitePixel = select(0.0, 1.0, value >= params.valueThreshold && saturation <= params.saturationMax);
      let templateWhitePixel = select(0.0, 1.0, textureLoad(templateMaskTex, templatePos, 0).r > 0.0);
      overlap = overlap + min(frameWhitePixel, templateWhitePixel);
      templateWhiteCount = templateWhiteCount + templateWhitePixel;
      frameWhiteCount = frameWhiteCount + frameWhitePixel;
    }
  }

  let unionWhite = max(templateWhiteCount + frameWhiteCount - overlap, 1.0);
  let penalty = max(frameWhiteCount - overlap, 0.0);
  let index = gid.y * params.scoreWidth + gid.x;
  scores[index] = max(0.0, (overlap * params.whiteWeight - penalty * params.penaltyWeight) / unionWhite);
}
`
            });
            this.pipeline = device.createComputePipeline({
                layout: "auto",
                compute: {
                    module: shader,
                    entryPoint: "main"
                }
            });
        }

        async createTemplate(template) {
            const texture = this.device.createTexture({
                size: [template.width, template.height, 1],
                format: template.maskBytes ? "r8unorm" : "rgba8unorm",
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING
            });
            if (template.maskBytes) {
                const packed = packTextureBytes(template.maskBytes, template.width, template.height, 1);
                this.queue.writeTexture(
                    {texture},
                    packed.data,
                    {
                        offset: 0,
                        bytesPerRow: packed.bytesPerRow,
                        rowsPerImage: template.height
                    },
                    [template.width, template.height, 1]
                );
            } else {
                this.queue.copyExternalImageToTexture(
                    {source: template.bitmap},
                    {texture},
                    [template.width, template.height]
                );
            }
            return {
                ...template,
                texture
            };
        }

        uploadFrame(source) {
            this.queue.copyExternalImageToTexture(
                {source},
                {texture: this.frameTexture},
                [BASE_WIDTH, BASE_HEIGHT]
            );
        }

        // 全スロット・全テンプレートを1回のsubmit + 1回のmapAsyncで処理する
        async match(source, templatesBySlot) {
            this.uploadFrame(source);
            const device = this.device;
            const frameView = this.frameTexture.createView();
            const thresholds = getActiveThresholds();
            const activeRois = getActiveMatchRois();
            const whiteParamsBySlot = buildWhiteParamsBySlotFromCanvas(processingContext, activeRois);

            // --- パス1: 全テンプレートのGPUジョブを1つのencoderに積む ---
            // 各テンプレートのメタ情報（オフセット・サイズ・バッファ参照）を収集
            const jobs = []; // {slot, template, scoreWidth, scoreHeight, scoreCount, scoreOffset, whiteParams}
            let totalScoreCount = 0;

            for (const slot of MATCH_SLOT_KEYS) {
                const roi = activeRois[slot] || getActiveMatchRoi(slot);
                for (const template of (templatesBySlot.get(slot) || [])) {
                    const scoreWidth = roi.width - template.width + 1;
                    const scoreHeight = roi.height - template.height + 1;
                    if (scoreWidth < 1 || scoreHeight < 1) continue;
                    const scoreCount = scoreWidth * scoreHeight;
                    jobs.push({
                        slot,
                        roi,
                        template,
                        scoreWidth,
                        scoreHeight,
                        scoreCount,
                        scoreOffset: totalScoreCount,
                        whiteParams: whiteParamsBySlot[slot]
                    });
                    totalScoreCount += scoreCount;
                }
            }

            if (totalScoreCount === 0) {
                return Object.fromEntries(MATCH_SLOT_KEYS.map(slot => [slot, emptyMatch(slot)]));
            }

            // 全スコアをまとめるreadBuffer（1回のmapAsyncのため）
            // copyBufferToBuffer の destinationOffset は 256バイトアライメントが必要
            const ALIGN = 256;
            const align256 = (n) => Math.ceil(n / ALIGN) * ALIGN;

            // 各ジョブのcopyOffsetを事前に256アライメントで計算し、readBufferサイズを確定
            let totalAlignedSize = 0;
            for (const job of jobs) {
                job.alignedOffset = totalAlignedSize;
                totalAlignedSize += align256(job.scoreCount * 4);
            }

            const readBuffer = device.createBuffer({
                size: Math.max(totalAlignedSize, ALIGN),
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
            });

            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(this.pipeline);

            const scoreBuffers = [];
            const uniformBuffers = [];

            for (const job of jobs) {
                const {roi, template, scoreWidth, scoreHeight, scoreCount, whiteParams} = job;

                const paramsBuffer = new ArrayBuffer(48);
                const paramsView = new DataView(paramsBuffer);
                paramsView.setUint32(0, roi.x, true);
                paramsView.setUint32(4, roi.y, true);
                paramsView.setUint32(8, roi.width, true);
                paramsView.setUint32(12, roi.height, true);
                paramsView.setUint32(16, template.width, true);
                paramsView.setUint32(20, template.height, true);
                paramsView.setUint32(24, scoreWidth, true);
                paramsView.setUint32(28, scoreHeight, true);
                paramsView.setFloat32(32, thresholds.matchPenaltyWeight, true);
                paramsView.setFloat32(36, thresholds.matchWhiteWeight, true);
                paramsView.setFloat32(40, whiteParams.threshold, true);
                paramsView.setFloat32(44, whiteParams.saturationMax, true);

                const uniformBuffer = device.createBuffer({
                    size: 64,
                    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
                });
                this.queue.writeBuffer(uniformBuffer, 0, paramsBuffer);

                const scoreBuffer = device.createBuffer({
                    size: scoreCount * 4,
                    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
                });

                const bindGroup = device.createBindGroup({
                    layout: this.pipeline.getBindGroupLayout(0),
                    entries: [
                        {binding: 0, resource: frameView},
                        {binding: 1, resource: template.texture.createView()},
                        {binding: 2, resource: {buffer: scoreBuffer}},
                        {binding: 3, resource: {buffer: uniformBuffer}}
                    ]
                });

                pass.setBindGroup(0, bindGroup);
                pass.dispatchWorkgroups(Math.ceil(scoreWidth / 8), Math.ceil(scoreHeight / 8));

                job.scoreBufferRef = scoreBuffer;
                scoreBuffers.push(scoreBuffer);
                uniformBuffers.push(uniformBuffer);
            }

            pass.end();

            // 全スコアバッファをreadBufferへコピー
            for (const job of jobs) {
                encoder.copyBufferToBuffer(job.scoreBufferRef, 0, readBuffer, job.alignedOffset, job.scoreCount * 4);
            }

            // 1回のsubmit
            this.queue.submit([encoder.finish()]);

            // 1回のmapAsync
            await readBuffer.mapAsync(GPUMapMode.READ);
            const allScores = new Float32Array(readBuffer.getMappedRange());

            // --- パス2: CPUで各スロットのベストを選ぶ ---
            const bestBySlot = Object.fromEntries(MATCH_SLOT_KEYS.map(slot => [slot, emptyMatch(slot)]));

            for (const job of jobs) {
                const {slot, roi, template, scoreWidth, scoreHeight, scoreCount, alignedOffset} = job;
                const byteOffset = alignedOffset / 4; // Float32Arrayインデックス（alignedOffsetはバイト単位）
                let bestScore = 0;
                let bestIndex = 0;
                const end = byteOffset + scoreCount;
                for (let i = byteOffset; i < end; i++) {
                    if (allScores[i] > bestScore) {
                        bestScore = allScores[i];
                        bestIndex = i - byteOffset;
                    }
                }
                if (bestScore > bestBySlot[slot].score) {
                    bestBySlot[slot] = buildMatchedTemplateResult(
                        slot,
                        template,
                        bestScore,
                        roi.x + (bestIndex % scoreWidth),
                        roi.y + Math.floor(bestIndex / scoreWidth)
                    );
                }
            }

            readBuffer.unmap();

            // バッファ解放
            readBuffer.destroy();
            for (const buf of scoreBuffers) buf.destroy();
            for (const buf of uniformBuffers) buf.destroy();

            return bestBySlot;
        }
    }

    class CpuTemplateMatcher {
        constructor() {
            this.frameCanvas = document.createElement("canvas");
            this.frameCanvas.width = BASE_WIDTH;
            this.frameCanvas.height = BASE_HEIGHT;
            this.frameContext = this.frameCanvas.getContext("2d", {willReadFrequently: true});
            this.frameContext.imageSmoothingEnabled = false;
        }

        async init() {
        }

        async createTemplate(template) {
            if (template.maskBytes) {
                return {
                    ...template,
                    mask: template.maskBytes
                };
            }
            const canvas = document.createElement("canvas");
            canvas.width = template.width;
            canvas.height = template.height;
            const context = canvas.getContext("2d", {willReadFrequently: true});
            context.imageSmoothingEnabled = false;
            context.drawImage(template.bitmap, 0, 0);
            return {
                ...template,
                mask: buildBinaryMask(context.getImageData(0, 0, template.width, template.height))
            };
        }

        async match(source, templatesBySlot) {
            this.frameContext.drawImage(source, 0, 0, BASE_WIDTH, BASE_HEIGHT);
            const frame = this.frameContext.getImageData(0, 0, BASE_WIDTH, BASE_HEIGHT);
            const activeRois = getActiveMatchRois();
            const whiteParamsBySlot = buildWhiteParamsBySlot(frame, {x: 0, y: 0}, activeRois);
            const matches = {};
            for (const slot of MATCH_SLOT_KEYS) {
                matches[slot] = this.matchSlot(frame, activeRois[slot] || getActiveMatchRoi(slot), templatesBySlot.get(slot) || [], slot, whiteParamsBySlot[slot]);
            }
            return matches;
        }

        matchSlot(frame, roi, templates, slot, whiteParams) {
            let best = emptyMatch(slot);
            for (const template of templates) {
                const maxX = roi.width - template.width;
                const maxY = roi.height - template.height;
                for (let offsetY = 0; offsetY <= maxY; offsetY += 1) {
                    for (let offsetX = 0; offsetX <= maxX; offsetX += 1) {
                        const score = compareMask(frame, template.mask, roi.x + offsetX, roi.y + offsetY, template.width, template.height, whiteParams);
                        if (score > best.score) {
                            best = buildMatchedTemplateResult(
                                slot,
                                template,
                                score,
                                roi.x + offsetX,
                                roi.y + offsetY
                            );
                        }
                    }
                }
            }
            return best;
        }
    }

    function buildBinaryMask(imageData) {
        const thresholds = getActiveThresholds();
        const mask = new Uint8Array(imageData.width * imageData.height);
        const data = imageData.data;
        const whiteParams = buildWhiteParamsForImageData(imageData);
        for (let index = 0; index < mask.length; index += 1) {
            const offset = index * 4;
            mask[index] = isWhitePixel(
                data[offset],
                data[offset + 1],
                data[offset + 2],
                data[offset + 3],
                thresholds.whiteThreshold,
                thresholds.templateAlphaThreshold,
                whiteParams
            ) ? 1 : 0;
        }
        return mask;
    }

    function getHsvValue(r, g, b) {
        return Math.max(r, g, b) / 255;
    }

    function getHsvSaturation(r, g, b) {
        const maxChannel = Math.max(r, g, b);
        if (maxChannel <= 0) {
            return 0;
        }
        const minChannel = Math.min(r, g, b);
        return (maxChannel - minChannel) / maxChannel;
    }

    function interpolateWhiteParamByBackground(value, darkParam, brightParam) {
        const thresholds = getActiveThresholds();
        const range = Math.max(0.001, thresholds.whiteSaturationBrightValue - thresholds.whiteSaturationDarkValue);
        const ratio = Math.max(0, Math.min(1, (value - thresholds.whiteSaturationDarkValue) / range));
        return darkParam + (brightParam - darkParam) * ratio;
    }

    function getWhiteBackgroundRatio(value) {
        const thresholds = getActiveThresholds();
        const range = Math.max(0.001, thresholds.whiteSaturationBrightValue - thresholds.whiteSaturationDarkValue);
        return Math.max(0, Math.min(1, (value - thresholds.whiteSaturationDarkValue) / range));
    }

    function getWhiteSaturationMaxForBackground(value) {
        const thresholds = getActiveThresholds();
        return interpolateWhiteParamByBackground(
            value,
            thresholds.whiteSaturationMaxDark,
            thresholds.whiteSaturationMaxBright
        );
    }

    function getMatchWhiteThresholdForBackground(value) {
        const thresholds = getActiveThresholds();
        return interpolateWhiteParamByBackground(
            value,
            thresholds.matchWhiteThresholdDark,
            thresholds.matchWhiteThresholdBright
        );
    }

    function getNumberWhiteThresholdForBackground(value) {
        const thresholds = getActiveThresholds();
        return interpolateWhiteParamByBackground(
            value,
            thresholds.numberWhiteThresholdDark,
            thresholds.numberWhiteThresholdBright
        );
    }

    function getNumberWhiteSaturationMaxForBackground(value) {
        const thresholds = getActiveThresholds();
        return interpolateWhiteParamByBackground(
            value,
            thresholds.numberWhiteSaturationMaxDark,
            thresholds.numberWhiteSaturationMaxBright
        );
    }

    function estimateBackgroundValue(imageData, area = null) {
        const x = Math.max(0, area?.x ?? 0);
        const y = Math.max(0, area?.y ?? 0);
        const width = Math.max(0, Math.min(area?.width ?? imageData.width, imageData.width - x));
        const height = Math.max(0, Math.min(area?.height ?? imageData.height, imageData.height - y));
        const sampleStep = Math.max(1, Math.floor(Math.sqrt((width * height) / 2048)));
        const values = [];

        for (let row = y; row < y + height; row += sampleStep) {
            for (let col = x; col < x + width; col += sampleStep) {
                const offset = (row * imageData.width + col) * 4;
                if (imageData.data[offset + 3] <= 0) {
                    continue;
                }
                values.push(getHsvValue(
                    imageData.data[offset],
                    imageData.data[offset + 1],
                    imageData.data[offset + 2]
                ));
            }
        }

        if (!values.length) {
            return getActiveThresholds().whiteThreshold;
        }

        values.sort((left, right) => left - right);
        return values[Math.floor(values.length / 2)];
    }

    function buildWhiteParamsForImageData(imageData, area = null) {
        const backgroundValue = estimateBackgroundValue(imageData, area);
        return {
            threshold: getMatchWhiteThresholdForBackground(backgroundValue),
            saturationMax: getWhiteSaturationMaxForBackground(backgroundValue)
        };
    }

    function buildNumberWhiteParamsForImageData(imageData, area = null) {
        const backgroundValue = estimateBackgroundValue(imageData, area);
        return {
            threshold: getNumberWhiteThresholdForBackground(backgroundValue),
            saturationMax: getNumberWhiteSaturationMaxForBackground(backgroundValue)
        };
    }

    function buildNumberWhiteDebugMetrics(imageData, area = null) {
        const thresholds = getActiveThresholds();
        const backgroundValue = estimateBackgroundValue(imageData, area);
        const threshold = getNumberWhiteThresholdForBackground(backgroundValue);
        const saturationMax = getNumberWhiteSaturationMaxForBackground(backgroundValue);
        return {
            backgroundValue,
            backgroundRatio: getWhiteBackgroundRatio(backgroundValue),
            threshold,
            thresholdMove: threshold - thresholds.numberWhiteThresholdDark,
            saturationMax,
            saturationMove: saturationMax - thresholds.numberWhiteSaturationMaxDark
        };
    }

    function buildMatchWhiteDebugMetrics(imageData, area = null) {
        const thresholds = getActiveThresholds();
        const backgroundValue = estimateBackgroundValue(imageData, area);
        const threshold = getMatchWhiteThresholdForBackground(backgroundValue);
        const saturationMax = getWhiteSaturationMaxForBackground(backgroundValue);
        return {
            backgroundValue,
            backgroundRatio: getWhiteBackgroundRatio(backgroundValue),
            threshold,
            thresholdMove: threshold - thresholds.matchWhiteThresholdDark,
            saturationMax,
            saturationMove: saturationMax - thresholds.whiteSaturationMaxDark
        };
    }

    function getNumberBackgroundArea(config) {
        return {
            x: config.x,
            y: config.y,
            width: config.width,
            height: config.height
        };
    }

    function getNumberBackgroundImageData(config) {
        const area = getNumberBackgroundArea(config);
        return processingContext.getImageData(area.x, area.y, area.width, area.height);
    }

    function getBoundsForAreas(areas) {
        let minX = BASE_WIDTH;
        let minY = BASE_HEIGHT;
        let maxX = 0;
        let maxY = 0;
        for (const area of areas) {
            minX = Math.min(minX, area.x);
            minY = Math.min(minY, area.y);
            maxX = Math.max(maxX, area.x + area.width);
            maxY = Math.max(maxY, area.y + area.height);
        }
        return {
            x: minX,
            y: minY,
            width: Math.max(0, maxX - minX),
            height: Math.max(0, maxY - minY)
        };
    }

    function buildWhiteParamsBySlot(frame, origin = {x: 0, y: 0}, rois = getActiveMatchRois()) {
        const params = {};
        for (const slot of MATCH_SLOT_KEYS) {
            const roi = rois[slot] || getActiveMatchRoi(slot);
            params[slot] = buildWhiteParamsForImageData(frame, {
                x: roi.x - origin.x,
                y: roi.y - origin.y,
                width: roi.width,
                height: roi.height
            });
        }
        return params;
    }

    function buildWhiteParamsBySlotFromCanvas(context, rois = getActiveMatchRois()) {
        const bounds = getBoundsForAreas(MATCH_SLOT_KEYS.map((slot) => rois[slot] || getActiveMatchRoi(slot)));
        if (!bounds.width || !bounds.height) {
            return Object.fromEntries(MATCH_SLOT_KEYS.map((slot) => [slot, buildWhiteParamsForImageData(new ImageData(1, 1))]));
        }
        return buildWhiteParamsBySlot(
            context.getImageData(bounds.x, bounds.y, bounds.width, bounds.height),
            bounds,
            rois
        );
    }

    function isWhitePixel(r, g, b, a, threshold, alphaThreshold, whiteParams) {
        if (a / 255 < alphaThreshold) {
            return false;
        }
        const value = getHsvValue(r, g, b);
        const valueThreshold = whiteParams?.threshold ?? threshold;
        const saturationMax = whiteParams?.saturationMax ?? getActiveThresholds().whiteSaturationMaxDark;
        return value >= valueThreshold && getHsvSaturation(r, g, b) <= saturationMax;
    }

    function isNumberWhitePixel(r, g, b, a, whiteParams) {
        if (a <= 0) {
            return false;
        }
        const thresholds = getActiveThresholds();
        const threshold = whiteParams?.threshold ?? thresholds.numberWhiteThresholdDark;
        const saturationMax = whiteParams?.saturationMax ?? thresholds.numberWhiteSaturationMaxDark;
        return getHsvValue(r, g, b) >= threshold
            && getHsvSaturation(r, g, b) <= saturationMax;
    }

    function shiftWhitePixelsToTopLeft(imageData) {
        const {width, height, data} = imageData;
        let minX = width;
        let minY = height;
        const mask = new Uint8Array(width * height);
        for (let row = 0; row < height; row += 1) {
            for (let col = 0; col < width; col += 1) {
                const index = row * width + col;
                if (data[index * 4] !== 255) {
                    continue;
                }
                mask[index] = 1;
                if (col < minX) {
                    minX = col;
                }
                if (row < minY) {
                    minY = row;
                }
            }
        }
        data.fill(0);
        for (let index = 3; index < data.length; index += 4) {
            data[index] = 255;
        }
        if (minX === width || minY === height) {
            return;
        }
        for (let row = minY; row < height; row += 1) {
            for (let col = minX; col < width; col += 1) {
                const srcIndex = row * width + col;
                if (!mask[srcIndex]) {
                    continue;
                }
                const dstX = col - minX;
                const dstY = row - minY;
                const dstOffset = (dstY * width + dstX) * 4;
                data[dstOffset] = 255;
                data[dstOffset + 1] = 255;
                data[dstOffset + 2] = 255;
            }
        }
    }

    function buildNormalizedMonochromeImageData(sourceImageData, targetWidth, targetHeight) {
        const thresholds = getActiveThresholds();
        const result = new ImageData(targetWidth, targetHeight);
        const resultData = result.data;
        for (let index = 3; index < resultData.length; index += 4) {
            resultData[index] = 255;
        }
        const sourceData = sourceImageData.data;
        const whiteParams = buildWhiteParamsForImageData(sourceImageData);
        let minX = sourceImageData.width;
        let minY = sourceImageData.height;
        const mask = new Uint8Array(sourceImageData.width * sourceImageData.height);
        for (let row = 0; row < sourceImageData.height; row += 1) {
            for (let col = 0; col < sourceImageData.width; col += 1) {
                const pixelIndex = row * sourceImageData.width + col;
                const offset = pixelIndex * 4;
                const white = isWhitePixel(
                    sourceData[offset],
                    sourceData[offset + 1],
                    sourceData[offset + 2],
                    sourceData[offset + 3],
                    thresholds.whiteThreshold,
                    0,
                    whiteParams
                );
                if (!white) {
                    continue;
                }
                mask[pixelIndex] = 1;
                if (col < minX) {
                    minX = col;
                }
                if (row < minY) {
                    minY = row;
                }
            }
        }
        if (minX === sourceImageData.width || minY === sourceImageData.height) {
            return result;
        }
        for (let row = minY; row < sourceImageData.height; row += 1) {
            for (let col = minX; col < sourceImageData.width; col += 1) {
                const sourceIndex = row * sourceImageData.width + col;
                if (!mask[sourceIndex]) {
                    continue;
                }
                const dstX = col - minX;
                const dstY = row - minY;
                if (dstX >= targetWidth || dstY >= targetHeight) {
                    continue;
                }
                const dstOffset = (dstY * targetWidth + dstX) * 4;
                resultData[dstOffset] = 255;
                resultData[dstOffset + 1] = 255;
                resultData[dstOffset + 2] = 255;
            }
        }
        return result;
    }

    function compareMask(frame, templateMask, x, y, width, height, whiteParams) {
        const thresholds = getActiveThresholds();
        const data = frame.data;
        let overlap = 0;
        let templateWhiteCount = 0;
        let frameWhiteCount = 0;
        for (let row = 0; row < height; row += 1) {
            for (let col = 0; col < width; col += 1) {
                const frameIndex = ((y + row) * frame.width + (x + col)) * 4;
                const frameWhite = isWhitePixel(
                    data[frameIndex],
                    data[frameIndex + 1],
                    data[frameIndex + 2],
                    data[frameIndex + 3],
                    thresholds.whiteThreshold,
                    0,
                    whiteParams
                ) ? 1 : 0;
                const templateWhitePixel = templateMask[row * width + col];
                if (templateWhitePixel) {
                    templateWhiteCount += 1;
                }
                if (frameWhite) {
                    frameWhiteCount += 1;
                }
                if (frameWhite && templateWhitePixel) {
                    overlap += 1;
                }
            }
        }
        const union = templateWhiteCount + frameWhiteCount - overlap;
        if (!union) {
            return 0;
        }
        const penalty = Math.max(0, frameWhiteCount - overlap);
        return Math.max(0, (overlap * thresholds.matchWhiteWeight - penalty * thresholds.matchPenaltyWeight) / union);
    }

    function computeSourceRect(source) {
        const sourceWidth = source.videoWidth || source.naturalWidth || source.width || BASE_WIDTH;
        const sourceHeight = source.videoHeight || source.naturalHeight || source.height || BASE_HEIGHT;
        return {
            sourceWidth,
            sourceHeight,
            sourceX: 0,
            sourceY: 0,
            sourceCropWidth: BASE_WIDTH,
            sourceCropHeight: BASE_HEIGHT
        };
    }

    function packTextureBytes(bytes, width, height, bytesPerPixel) {
        const unalignedBytesPerRow = width * bytesPerPixel;
        const bytesPerRow = Math.ceil(unalignedBytesPerRow / 256) * 256;
        if (bytesPerRow === unalignedBytesPerRow) {
            return {data: bytes, bytesPerRow};
        }
        const packed = new Uint8Array(bytesPerRow * height);
        for (let row = 0; row < height; row += 1) {
            const srcOffset = row * unalignedBytesPerRow;
            const dstOffset = row * bytesPerRow;
            packed.set(bytes.subarray(srcOffset, srcOffset + unalignedBytesPerRow), dstOffset);
        }
        return {data: packed, bytesPerRow};
    }

    function drawProcessingFrame(source) {
        const rect = computeSourceRect(source);
        state.captureRect = rect;
        processingContext.clearRect(0, 0, BASE_WIDTH, BASE_HEIGHT);
        processingContext.imageSmoothingEnabled = false; // ★ 追加
        processingContext.drawImage(
            source,
            rect.sourceX,
            rect.sourceY,
            rect.sourceCropWidth,
            rect.sourceCropHeight,
            0,
            0,
            BASE_WIDTH,
            BASE_HEIGHT
        );
    }

    function buildNumberWhiteMask(imageData) {
        const mask = new Uint8Array(imageData.width * imageData.height);
        const data = imageData.data;
        const whiteParams = buildNumberWhiteParamsForImageData(imageData);
        for (let index = 0; index < mask.length; index += 1) {
            const offset = index * 4;
            mask[index] = isNumberWhitePixel(
                data[offset],
                data[offset + 1],
                data[offset + 2],
                data[offset + 3],
                whiteParams
            ) ? 1 : 0;
        }
        return {
            width: imageData.width,
            height: imageData.height,
            mask
        };
    }

    function formatDebugNumber(value) {
        return Number.isFinite(value) ? value.toFixed(4) : String(value);
    }

    function formatDebugSignedNumber(value) {
        if (!Number.isFinite(value)) {
            return String(value);
        }
        return `${value >= 0 ? "+" : "-"}${Math.abs(value).toFixed(4)}`;
    }

    function formatDebugPercent(value) {
        return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : String(value);
    }

    function formatDebugArea(area) {
        if (!area) {
            return `0,0 ${BASE_WIDTH}x${BASE_HEIGHT}`;
        }
        return `${area.x},${area.y} ${area.width}x${area.height}`;
    }

    function buildWhiteParamDebugEntryFromMetrics(label, sourceArea, metrics) {
        const line = [
            label.padEnd(28, " "),
            `area=${formatDebugArea(sourceArea)}`,
            `background=${formatDebugNumber(metrics.backgroundValue)}`,
            `ratio=${formatDebugPercent(metrics.backgroundRatio)}`,
            `threshold=${formatDebugNumber(metrics.threshold)}`,
            `thresholdMove=${formatDebugSignedNumber(metrics.thresholdMove)}`,
            `saturationMax=${formatDebugNumber(metrics.saturationMax)}`,
            `saturationMove=${formatDebugSignedNumber(metrics.saturationMove)}`
        ].join("  ");
        return {line, metrics};
    }

    function buildMatchWhiteParamDebugEntry(label, imageData, area = null, sourceArea = area) {
        return buildWhiteParamDebugEntryFromMetrics(
            label,
            sourceArea,
            buildMatchWhiteDebugMetrics(imageData, area)
        );
    }

    function buildMatchWhiteParamDebugLine(label, imageData, area = null, sourceArea = area) {
        return buildMatchWhiteParamDebugEntry(label, imageData, area, sourceArea).line;
    }

    function buildNumberWhiteParamDebugEntry(label, imageData, area = null, sourceArea = area) {
        return buildWhiteParamDebugEntryFromMetrics(
            label,
            sourceArea,
            buildNumberWhiteDebugMetrics(imageData, area)
        );
    }

    function buildNumberWhiteParamDebugLine(label, imageData, area = null, sourceArea = area) {
        return buildNumberWhiteParamDebugEntry(label, imageData, area, sourceArea).line;
    }

    function toAbsoluteDamageArea(config, area) {
        return {
            x: config.x + area.x,
            y: config.y + area.y,
            width: area.width,
            height: area.height
        };
    }

    function pickNumberWhiteDebugSummary(current, label, metrics) {
        if (!current || Math.abs(metrics.thresholdMove) > Math.abs(current.thresholdMove)) {
            return {label, ...metrics};
        }
        return current;
    }

    function updateNumberWhiteDebugSummary(summary) {
        if (ui.numberWhiteThresholdMove) {
            ui.numberWhiteThresholdMove.textContent = summary
                ? `${formatDebugSignedNumber(summary.thresholdMove)} ${summary.label}`
                : "--";
        }
        if (ui.numberWhiteBackgroundRatio) {
            ui.numberWhiteBackgroundRatio.textContent = summary ? formatDebugPercent(summary.backgroundRatio) : "--";
        }
        if (ui.numberWhiteSaturationMove) {
            ui.numberWhiteSaturationMove.textContent = summary ? formatDebugSignedNumber(summary.saturationMove) : "--";
        }
    }

    function buildNumberWhiteDebugSnapshot(now) {
        const frame = processingContext.getImageData(0, 0, BASE_WIDTH, BASE_HEIGHT);
        let summary = null;
        const rows = [
            "# white parameter debug",
            `capturedAt=${new Date().toISOString()}`,
            `frameClock=${formatDebugNumber(now)}ms`,
            `mode=${state.modeId}`,
            `source=${BASE_WIDTH}x${BASE_HEIGHT}`,
            "",
            "# match slots (buildWhiteParamsForImageData)",
            buildMatchWhiteParamDebugLine("frame.full", frame)
        ];

        for (const slot of MATCH_SLOT_KEYS) {
            rows.push(buildMatchWhiteParamDebugLine(`slot.${slot}`, frame, getActiveMatchRoi(slot)));
        }

        rows.push("");
        rows.push("# damage number boxes (buildNumberWhiteParamsForImageData)");
        for (const [key, config] of Object.entries(DAMAGE_ROIS)) {
            const backgroundArea = getNumberBackgroundArea(config);
            const backgroundImageData = getNumberBackgroundImageData(config);
            // This mirrors the imageData-only call path used by buildNumberWhiteMask during number recognition.
            const backgroundEntry = buildNumberWhiteParamDebugEntry(`${key}.actualBackground`, backgroundImageData, null, backgroundArea);
            rows.push(backgroundEntry.line);
            summary = pickNumberWhiteDebugSummary(summary, key, backgroundEntry.metrics);
            rows.push(buildNumberWhiteParamDebugLine(`${key}.crop`, frame, config));
            config.actionAreas.forEach((area, index) => {
                rows.push(buildNumberWhiteParamDebugLine(`${key}.digit${index + 1}`, frame, toAbsoluteDamageArea(config, area)));
            });
        }

        rows.push("");
        rows.push("# movement summary");
        rows.push(summary
            ? `maxThresholdMove=${formatDebugSignedNumber(summary.thresholdMove)}  source=${summary.label}  backgroundRatio=${formatDebugPercent(summary.backgroundRatio)}  saturationMove=${formatDebugSignedNumber(summary.saturationMove)}`
            : "maxThresholdMove=--");

        return {
            text: rows.join("\n"),
            summary
        };
    }

    function updateNumberWhiteDebug(now, options = {}) {
        if (!ui.numberWhiteDebugOutput || !ui.numberWhiteDebugToggle?.checked) {
            return;
        }
        if (!options.force && now - state.lastNumberWhiteDebugAt < NUMBER_WHITE_DEBUG_INTERVAL_MS) {
            return;
        }
        state.lastNumberWhiteDebugAt = now;
        const snapshot = buildNumberWhiteDebugSnapshot(now);
        ui.numberWhiteDebugOutput.value = snapshot.text;
        updateNumberWhiteDebugSummary(snapshot.summary);
    }

    function cropMask(binary, area) {
        const width = Math.min(area.width, binary.width - area.x);
        const height = Math.min(area.height, binary.height - area.y);
        const mask = new Uint8Array(width * height);
        for (let row = 0; row < height; row += 1) {
            const srcOffset = (area.y + row) * binary.width + area.x;
            const dstOffset = row * width;
            mask.set(binary.mask.subarray(srcOffset, srcOffset + width), dstOffset);
        }
        return {width, height, mask};
    }

    function trimFirstPixel(binary, targetWidth, targetHeight) {
        let foundX = -1;
        let foundY = -1;

        // フェーズ1: 行方向に走査
        for (let row = 0; row < binary.height; row += 1) {
            for (let col = 0; col < binary.width - 1; col += 1) {
                const index = row * binary.width + col;
                if (binary.mask[index] && binary.mask[index + 1]) {
                    foundX = col;
                    foundY = row;
                    break;
                }
            }
            if (foundX !== -1) break;
        }

        if (foundX === -1) return {...binary, sourceX: 0, sourceY: 0};

        // フェーズ2: foundXだけ絞り込む（foundYは変更しない）
        for (let col = 0; col < foundX; col += 1) {
            for (let row = 0; row < binary.height; row += 1) {
                const index = row * binary.width + col;
                if (binary.mask[index] && binary.mask[index + 1]) {
                    foundX = Math.min(foundX, col);
                    // ← foundY の更新を削除
                    break;
                }
            }
        }

        const width = Math.min(targetWidth, binary.width - foundX);
        const height = Math.min(targetHeight, binary.height - foundY);
        const mask = new Uint8Array(targetWidth * targetHeight);
        for (let row = 0; row < height; row += 1) {
            const srcOffset = (foundY + row) * binary.width + foundX;
            const dstOffset = row * targetWidth;
            mask.set(binary.mask.subarray(srcOffset, srcOffset + width), dstOffset);
        }
        return {width: targetWidth, height: targetHeight, mask, sourceX: foundX, sourceY: foundY};
    }

    function compareBinaryImages(frameMask, templateMask) {
        if (frameMask.width !== templateMask.width || frameMask.height !== templateMask.height) {
            return 0;
        }
        let overlap = 0;
        let frameWhite = 0;
        let templateWhite = 0;
        for (let index = 0; index < frameMask.mask.length; index += 1) {
            const framePixel = frameMask.mask[index];
            const templatePixel = templateMask.mask[index];
            if (framePixel) {
                frameWhite += 1;
            }
            if (templatePixel) {
                templateWhite += 1;
            }
            if (framePixel && templatePixel) {
                overlap += 1;
            }
        }
        const union = frameWhite + templateWhite - overlap;
        if (!union) {
            return 0;
        }
        return overlap / union;
    }

    function normalizeDigitFileName(file) {
        return Number.parseInt(file.split("_")[0], 10);
    }

    function formatNumberTemplateLabel(file, digit) {
        if (typeof file === "string" && file) {
            const stem = file.replace(/\.[^.]+$/, "");
            const [name] = stem.split("_");
            if (name) {
                return name;
            }
        }
        return digit === -1 ? "?" : String(digit);
    }

    function convertMatchResults(digits) {
        if (!digits.length || digits[0] === -1) {
            return -1;
        }
        if (digits[1] === -1 && digits[2] !== -1) {
            return -1;
        }
        let value = 0;
        let found = false;
        digits.forEach((digit) => {
            if (digit !== -1) {
                value = value * 10 + digit;
                found = true;
            }
        });
        return found ? value : -1;
    }

    function recognizeDamageValue(key) {
        const thresholds = getActiveThresholds();
        const config = DAMAGE_ROIS[key];
        const cropped = processingContext.getImageData(config.x, config.y, config.width, config.height);
        const binary = buildNumberWhiteMask(cropped);
        const digits = config.actionAreas.map((area) => {
            const trimmed = trimFirstPixel(cropMask(binary, area), 26, 40);
            // サイズチェックを撤廃（trimFirstPixelが常にtargetWidth×targetHeightを返すため）
            let acceptedDigit = -1;
            let acceptedScore = 0;
            let bestDigit = -1;
            let bestScore = 0;
            let bestFile = "";
            state.numberTemplates.forEach((template) => {
                const score = compareBinaryImages(trimmed, template.mask);
                if (score >= bestScore) {
                    bestDigit = template.digit;
                    bestScore = score;
                    bestFile = template.file;
                }
                if (score >= thresholds.numberThreshold && score >= acceptedScore) {
                    acceptedDigit = template.digit;
                    acceptedScore = score;
                }
            });
            // trimFirstPixel が返す sourceX/sourceY = actionArea内での検出起点
            return {
                digit: acceptedDigit,
                score: acceptedScore,
                bestDigit,
                bestScore,
                bestLabel: formatNumberTemplateLabel(bestFile, bestDigit),
                localX: trimmed.sourceX ?? 0,
                localY: trimmed.sourceY ?? 0
            };
        });
        return {
            digits: digits.map((item) => item.digit),
            scores: digits.map((item) => item.score),
            score: digits.reduce((max, item) => Math.max(max, item.score), 0),
            bestDigits: digits.map((item) => item.bestDigit),
            bestScores: digits.map((item) => item.bestScore),
            bestLabels: digits.map((item) => item.bestLabel),
            value: convertMatchResults(digits.map((item) => item.digit)),
            // 各桁の実際の検出位置（絶対座標）。認識失敗時は null
            positions: digits.map((item, i) => {
                if (item.digit === -1) return null;
                const area = config.actionAreas[i];
                return {
                    x: config.x + area.x + item.localX,
                    y: config.y + area.y + item.localY
                };
            })
        };
    }

    function shouldRecognizeDamageValue(key) {
        if (ui.imageDebugToggle?.checked) {
            return Object.prototype.hasOwnProperty.call(DAMAGE_ROIS, key);
        }
        if (state.modeId === "identify") {
            return false;
        }
        const now = Date.now();
        if (key === "damage1") {
            return state.pendingDamage1 !== -1 && (state.pendingDamage1Enabled || now < state.pendingDamage1ConfirmUntil);
        }
        if (key === "damage2") {
            return state.pendingDamage2 !== -1 && (state.pendingDamage2Enabled || now < state.pendingDamage2ConfirmUntil);
        }
        return false;
    }

    function recognizePendingDamageValues() {
        const damageReadings = {};
        if (shouldRecognizeDamageValue("damage1")) {
            damageReadings.damage1 = recognizeDamageValue("damage1");
        }
        if (shouldRecognizeDamageValue("damage2")) {
            damageReadings.damage2 = recognizeDamageValue("damage2");
        }
        return damageReadings;
    }

    function emptyMatch(slot) {
        const roi = getActiveMatchRoi(slot);
        return {
            slot,
            file: "",
            score: 0,
            x: roi.x,
            y: roi.y,
            width: roi.width,
            height: roi.height
        };
    }

    function getDictionary() {
        const config = window.APP_CONFIG || {};
        return config.i18n ? config.i18n[state.lang] : {};
    }

    function t(key, fallback) {
        const dictionary = getDictionary();
        return dictionary[key] || fallback;
    }

    function getHistoryActionHeaderLabel(index) {
        return t(`visionAct${index}`, state.lang === "ja" ? `行動${index}` : `Act ${index}`);
    }

    function getHistoryDamageHeaderLabel(index) {
        return t(`visionDamage${index}`, state.lang === "ja" ? `ダメージ${index}` : `Damage ${index}`);
    }

    function renderHistoryStructure(force = false) {
        const columnCount = Math.max(1, state.historyActionColumnCount || getTurnActionColumnCount(state.displayTurnActions));
        const currentCount = ui.historyHeaderRow
            ? ui.historyHeaderRow.querySelectorAll("[data-vision-action-header]").length
            : 0;
        if (!force && currentCount === columnCount) {
            ui.historyHeaderRow?.querySelectorAll("[data-vision-action-header]").forEach((cell, index) => {
                cell.textContent = getHistoryActionHeaderLabel(index + 1);
            });
            ui.historyHeaderRow?.querySelectorAll("[data-vision-damage-header]").forEach((cell, index) => {
                cell.textContent = getHistoryDamageHeaderLabel(index + 1);
            });
            return;
        }

        if (ui.historyColgroup && ui.historyActionColTemplate) {
            Array.from(ui.historyColgroup.children).forEach((child, index) => {
                if (index > 0) {
                    child.remove();
                }
            });
            for (let index = 0; index < columnCount; index += 1) {
                ui.historyColgroup.appendChild(ui.historyActionColTemplate.content.cloneNode(true));
            }
        }

        if (ui.historyHeaderRow && ui.historyActionHeaderTemplate) {
            Array.from(ui.historyHeaderRow.children).forEach((child, index) => {
                if (index > 0) {
                    child.remove();
                }
            });
            for (let index = 1; index <= columnCount; index += 1) {
                const fragment = ui.historyActionHeaderTemplate.content.cloneNode(true);
                const actionHeader = fragment.querySelector("[data-vision-action-header]");
                const damageHeader = fragment.querySelector("[data-vision-damage-header]");
                if (actionHeader) {
                    actionHeader.textContent = getHistoryActionHeaderLabel(index);
                }
                if (damageHeader) {
                    damageHeader.textContent = getHistoryDamageHeaderLabel(index);
                }
                ui.historyHeaderRow.appendChild(fragment);
            }
        }

        const table = ui.historyBody?.closest("table");
        if (table) {
            table.style.minWidth = `${72 + columnCount * 300}px`;
        }
    }

    function setNumberWhiteDebugPlaceholder() {
        if (!ui.numberWhiteDebugOutput) {
            return;
        }
        ui.numberWhiteDebugOutput.placeholder = t(
            "visionNumberWhiteDebugPlaceholder",
            "Enable the switch to show throttled buildNumberWhiteParamsForImageData output for every recognition box."
        );
    }

    function formatThresholdPhpValue(value) {
        const rounded = Math.round(value * 10000) / 10000;
        let text = rounded.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
        if (!text.includes(".")) {
            text += ".0";
        }
        return text;
    }

    function buildVisionThresholdPhpSnippet() {
        const thresholds = getActiveThresholds();
        const rows = VISION_THRESHOLD_SLIDERS.map((config) => {
            const value = thresholds[config.key];
            return `        '${config.key}' => ${formatThresholdPhpValue(value)},`;
        });
        return [
            "    'thresholds' => [",
            ...rows,
            "    ],"
        ].join("\n");
    }

    function copyVisionThresholds() {
        const text = buildVisionThresholdPhpSnippet();
        if (typeof copyText === "function") {
            copyText(text);
        } else if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).catch((error) => {
                console.error("threshold copy failed:", error);
            });
        }
    }

    function createVisionImageDebugText(tagName, className, text) {
        const node = document.createElement(tagName);
        if (className) {
            node.className = className;
        }
        node.textContent = text;
        return node;
    }

    function createVisionThresholdSlider(config) {
        const thresholds = getActiveThresholds();
        const value = thresholds[config.key];
        const item = document.createElement("label");
        item.className = "vision-threshold-slider";

        const header = document.createElement("div");
        header.className = "vision-threshold-slider-header";
        const name = createVisionImageDebugText("span", "vision-threshold-name", config.key);
        const valueOutput = createVisionImageDebugText("strong", "vision-threshold-value", formatDebugNumber(value));
        header.append(name, valueOutput);

        const description = createVisionImageDebugText("p", "vision-threshold-description", config.description);

        const input = document.createElement("input");
        input.type = "range";
        input.min = String(config.min);
        input.max = String(config.max);
        input.step = String(config.step);
        input.value = String(value);
        input.setAttribute("aria-label", config.key);
        input.addEventListener("input", () => {
            const nextValue = Number.parseFloat(input.value);
            setActiveThresholdValue(config.key, nextValue);
            valueOutput.textContent = formatDebugNumber(nextValue);
        });

        item.append(header, description, input);
        state.visionThresholdSliders.set(config.key, {
            input,
            value: valueOutput
        });
        return item;
    }

    function ensureVisionImageDebugCropItem(entry) {
        let item = state.imageDebugCropItems.get(entry.key);
        if (item) {
            return item;
        }

        const card = document.createElement("div");
        card.className = "vision-image-debug-crop";
        const label = createVisionImageDebugText("div", "vision-image-debug-crop-label", entry.label);
        const canvas = document.createElement("canvas");
        canvas.width = entry.canvas.width;
        canvas.height = entry.canvas.height;
        canvas.style.width = `${entry.canvas.width * 3}px`;
        canvas.style.height = `${entry.canvas.height * 3}px`;
        card.append(canvas, label);
        state.imageDebugCropGrid?.appendChild(card);

        item = {card, label, canvas};
        state.imageDebugCropItems.set(entry.key, item);
        return item;
    }

    function renderVisionImageDebugCrops() {
        if (!state.imageDebugCropGrid) {
            return;
        }

        const crops = createRecognizedMatchCropCanvases();
        const activeKeys = new Set();
        for (const crop of crops) {
            activeKeys.add(crop.key);
            const item = ensureVisionImageDebugCropItem(crop);
            if (item.canvas.width !== crop.canvas.width || item.canvas.height !== crop.canvas.height) {
                item.canvas.width = crop.canvas.width;
                item.canvas.height = crop.canvas.height;
                item.canvas.style.width = `${crop.canvas.width * 3}px`;
                item.canvas.style.height = `${crop.canvas.height * 3}px`;
            }
            item.label.textContent = crop.displayLabel || `${crop.label} (${crop.canvas.width}x${crop.canvas.height})`;
            const context = item.canvas.getContext("2d");
            context.imageSmoothingEnabled = false;
            context.clearRect(0, 0, item.canvas.width, item.canvas.height);
            context.drawImage(crop.canvas, 0, 0);
        }

        for (const [key, item] of state.imageDebugCropItems.entries()) {
            if (!activeKeys.has(key)) {
                item.card.remove();
                state.imageDebugCropItems.delete(key);
            }
        }
    }

    function buildVisionImageDebugPanel() {
        if (!ui.imageDebugMount || state.imageDebugBuilt) {
            return;
        }

        state.imageDebugBuilt = true;
        state.imageDebugCropGrid = null;
        state.imageDebugCropItems.clear();
        state.visionThresholdSliders.clear();
        ui.imageDebugMount.textContent = "";
        ui.imageDebugMount.hidden = false;

        const shell = document.createElement("div");
        shell.className = "vision-image-debug-shell";

        const header = document.createElement("div");
        header.className = "vision-image-debug-header";
        const titleWrap = document.createElement("div");
        titleWrap.append(
            createVisionImageDebugText("h3", "", t("visionImageDebugTitle", "画像デバッグ")),
            createVisionImageDebugText(
                "p",
                "hint",
                t("visionImageDebugHint", "オンの間だけ、認識枠モノクロ保存と同じ切り抜きを500ms間隔で3倍表示します。")
            )
        );
        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "run-button run-button-secondary";
        copyButton.textContent = t("visionThresholdCopy", "しきい値をコピー");
        copyButton.addEventListener("click", copyVisionThresholds);
        header.append(titleWrap, copyButton);

        const description = createVisionImageDebugText(
            "p",
            "vision-image-debug-description",
            t(
                "visionImageDebugDescription",
                "画像を見ながら下のスライダーを動かすと、現在の認識処理で使うパラメータがその場で変わります。最適値が見つかったら、PHPの 'thresholds' => [...] 形式でコピーできます。"
            )
        );

        const cropsTitle = createVisionImageDebugText(
            "h4",
            "vision-image-debug-section-title",
            t("visionImageDebugCrops", "認識枠モノクロ画像")
        );
        const cropGrid = document.createElement("div");
        cropGrid.className = "vision-image-debug-crops";
        state.imageDebugCropGrid = cropGrid;

        const thresholdsTitle = createVisionImageDebugText(
            "h4",
            "vision-image-debug-section-title",
            t("visionThresholdControls", "リアルタイムしきい値")
        );
        const copyHint = createVisionImageDebugText(
            "p",
            "vision-threshold-copy-hint",
            t("visionThresholdCopyHint", "コピー内容は現在の全スライダー値です。モード別定義の thresholds に貼り付けて使います。")
        );
        const sliderGrid = document.createElement("div");
        sliderGrid.className = "vision-threshold-grid";
        for (const config of VISION_THRESHOLD_SLIDERS) {
            sliderGrid.appendChild(createVisionThresholdSlider(config));
        }

        shell.append(header, description, cropsTitle, cropGrid, thresholdsTitle, copyHint, sliderGrid);
        ui.imageDebugMount.appendChild(shell);
    }

    function destroyVisionImageDebugPanel() {
        if (!ui.imageDebugMount) {
            return;
        }
        ui.imageDebugMount.hidden = true;
        ui.imageDebugMount.textContent = "";
        state.imageDebugBuilt = false;
        state.imageDebugCropGrid = null;
        state.imageDebugCropItems.clear();
        state.visionThresholdSliders.clear();
        state.lastImageDebugAt = 0;
    }

    function setVisionImageDebugEnabled(enabled) {
        if (enabled) {
            buildVisionImageDebugPanel();
            updateVisionImageDebug(performance.now(), {force: true});
            return;
        }
        destroyVisionImageDebugPanel();
    }

    function refreshVisionImageDebugPanel() {
        if (!ui.imageDebugToggle?.checked) {
            return;
        }
        destroyVisionImageDebugPanel();
        buildVisionImageDebugPanel();
        updateVisionImageDebug(performance.now(), {force: true});
    }

    function updateVisionImageDebug(now, options = {}) {
        if (!ui.imageDebugToggle?.checked) {
            return;
        }
        buildVisionImageDebugPanel();
        if (!options.force && now - state.lastImageDebugAt < VISION_IMAGE_DEBUG_INTERVAL_MS) {
            return;
        }
        state.lastImageDebugAt = now;
        renderVisionImageDebugCrops();
    }

    function getActionDefinition(actionId) {
        return state.reader ? state.reader.profile?.actions[actionId] : ACTIONS_BY_ID[actionId];
    }

    function getActionLabel(actionId) {
        const action = getActionDefinition(actionId);
        if (!action) {
            return `#${actionId}`;
        }
        return action.names?.[state.lang] || action.names?.ja || action.names?.en || `#${actionId}`;
    }

    function setStatus(key) {
        state.statusKey = key;
        ui.status.textContent = t(key, key);
    }

    function setBridgeStatus(key, encoded) {
        state.bridgeStatusKey = key;
        ui.bridgeStatus.textContent = t(key, key);
        if (state.reader && key === "visionBridgeTurn") {
            const blocked = state.history.find(entry => entry.damage < 0 || getActionDefinition(entry.actionId)?.historyOnly);
            if (blocked) {
                const label = `T${blocked.turn} / A${blocked.slot} ${getActionLabel(blocked.actionId)}`;
                const unsupported = getActionDefinition(blocked.actionId)?.historyOnly;
                ui.bridgeStatus.textContent = state.lang === "ja"
                    ? `${label}：${unsupported ? "この入力形式では未対応" : "数値待ち"}（直前まで反映）`
                    : `${label}: ${unsupported ? "unsupported by this input format" : "waiting for value"} (earlier actions only)`;
            }
        }
        ui.encodedPayload.value = encoded || "";
    }

    function updateDetachButton() {
        window.whiteScreenTimer?.sync();
        if (!ui.detachButton) {
            return;
        }
        ui.detachButton.disabled = !state.stream || !state.matcher;
        ui.detachButton.classList.toggle("run-button-secondary", !state.detached);
        ui.detachButton.dataset.i18n = state.detached ? "visionResume" : "visionDetach";
        ui.detachButton.textContent = t(ui.detachButton.dataset.i18n, state.detached ? "Resume Vision" : "Detach Vision");
    }

    function setVisionDetached(detached) {
        if (!state.stream || !state.matcher || state.detached === detached) {
            updateDetachButton();
            return;
        }
        state.detached = detached;
        if (detached) {
            state.loopToken += 1;
            setStatus("visionStatusDetached");
        } else {
            state.lastFrameAt = 0;
            state.lastFpsAt = 0;
            state.processedFrames = 0;
            setStatus(state.reader || state.matcherKind === "webgpu" ? "visionStatusWatching" : "visionStatusFallback");
            startLoop();
        }
        updateDetachButton();
    }

    function updateTurnChip() {
        ui.turnChip.textContent = `T${state.displayTurnIndex} / A${state.displayActionIndex + 1}`;
    }

    function isPointerUnsafe() {
        return state.becameActive;
    }

    function scheduleMovementSafety() {
        if (state.movementTimer !== null) {
            return;
        }
        state.movementTimer = window.setTimeout(() => {
            state.becameActive = false;
            state.movementTimer = null;
        }, 1500);
    }

    function initMovementSafety() {
        const throttled = throttle(() => {
            if (state.becameActive) {
                scheduleMovementSafety();
            }
        }, 200);
        window.addEventListener("mousemove", throttled);
        document.addEventListener("mouseenter", () => {
            state.becameActive = true;
            if (state.movementTimer !== null) {
                clearTimeout(state.movementTimer);
                state.movementTimer = null;
            }
            scheduleMovementSafety();
        });
        document.addEventListener("mouseleave", () => {
            blurActiveDamageInput();
        });
    }

    function throttle(fn, wait) {
        let lastTime = 0;
        return (...args) => {
            const now = Date.now();
            if (now - lastTime >= wait) {
                lastTime = now;
                fn(...args);
            }
        };
    }

    function updateMatchCards(matches, text = "") {
        if (state.reader) {
            ui.messageText.textContent = text || "-";
            return;
        }
        ui.matches.forEach((card) => {
            const slot = card.dataset.slot;
            const match = matches[slot] || emptyMatch(slot);
            const nameNode = card.querySelector(".vision-match-name");
            const scoreNode = card.querySelector(".vision-match-score");
            nameNode.textContent = match.file || "-";
            scoreNode.textContent = `${(match.score * 100).toFixed(1)}%`;
        });
    }

    function drawOverlay(matches, damageReadings) {
        const {templateThreshold} = getActiveThresholds();
        overlayContext.clearRect(0, 0, BASE_WIDTH, BASE_HEIGHT);
        overlayContext.imageSmoothingEnabled = false;
        overlayContext.drawImage(processingCanvas, 0, 0, BASE_WIDTH, BASE_HEIGHT);

        // 数字テンプレートの固定サイズ（26x40）
        const NUM_W = 26;
        const NUM_H = 40;

        // --- 数字認識枠（実際の検出位置をオレンジで） ---
        if (damageReadings) {
            overlayContext.font = "13px Bahnschrift, sans-serif";
            for (const [key, reading] of Object.entries(damageReadings)) {
                const config = DAMAGE_ROIS[key];
                if (!config) continue;

                // ROI全体枠（薄い水色）
                overlayContext.strokeStyle = "rgba(100, 210, 255, 0.45)";
                overlayContext.lineWidth = 1;
                overlayContext.strokeRect(config.x, config.y, config.width, config.height);

                // 認識値ラベル（ROI枠の外上側）
                const valueLabel = reading.value !== -1 ? `${key}: ${reading.value}` : `${key}: --`;
                const valueLabelWidth = overlayContext.measureText(valueLabel).width;
                const valueLabelY = config.y >= 18 ? config.y - 5 : config.y + config.height + 15;
                overlayContext.fillStyle = "rgba(10, 30, 50, 0.78)";
                overlayContext.fillRect(config.x, valueLabelY - 13, valueLabelWidth + 10, 16);
                overlayContext.fillStyle = reading.value !== -1
                    ? "rgba(100, 230, 255, 0.96)"
                    : "rgba(160, 160, 160, 0.8)";
                overlayContext.fillText(valueLabel, config.x + 5, valueLabelY);

                // 桁ごと：実際の検出位置（positions[i]）をオレンジ枠で囲む
                reading.digits?.forEach((digit, index) => {
                    if (digit === -1) return;
                    const pos = reading.positions ? reading.positions[index] : null;
                    if (!pos) return;

                    const score = reading.scores ? reading.scores[index] : null;
                    const bx = pos.x;
                    const by = pos.y;

                    // 実際のマッチ位置をオレンジで囲む
                    overlayContext.strokeStyle = "rgba(255, 140, 0, 0.92)";
                    overlayContext.lineWidth = 1.5;
                    overlayContext.strokeRect(bx, by, NUM_W, NUM_H);

                    // スコアラベルを枠の外側（上）に表示
                    const digitLabel = score !== null
                        ? `${digit} (${(score * 100).toFixed(0)}%)`
                        : `${digit}`;
                    const labelWidth = overlayContext.measureText(digitLabel).width;
                    const labelY = by + NUM_H + 13;
                    overlayContext.fillStyle = "rgba(20, 10, 0, 0.78)";
                    overlayContext.fillRect(bx, labelY - 13, labelWidth + 8, 15);
                    overlayContext.fillStyle = "rgba(255, 160, 40, 0.97)";
                    overlayContext.fillText(digitLabel, bx + 4, labelY);
                });
            }
        }

        if (state.reader) {
            const {x, y, w, h} = VisionNew.crop;
            overlayContext.strokeStyle = "rgba(230, 230, 230, 0.72)";
            overlayContext.strokeRect(x, y, w, h);
            return;
        }

        // --- テンプレートマッチング枠（既存） ---
        overlayContext.font = "18px Bahnschrift, sans-serif";
        for (const slot of MATCH_SLOT_KEYS) {
            const roi = getActiveMatchRoi(slot);
            const match = matches[slot] || emptyMatch(slot);
            overlayContext.strokeStyle = "rgba(230, 230, 230, 0.72)";
            overlayContext.lineWidth = 1;
            overlayContext.strokeRect(roi.x, roi.y, roi.width, roi.height);
            if (match.file && match.score >= templateThreshold) {
                overlayContext.strokeStyle = "rgba(255, 187, 92, 0.92)";
                overlayContext.lineWidth = 2;
                overlayContext.strokeRect(match.x, match.y, match.width, match.height);
                overlayContext.fillStyle = "rgba(17, 22, 27, 0.78)";
                const label = `${slot}: ${match.file} ${(match.score * 100).toFixed(1)}%`;
                const textWidth = overlayContext.measureText(label).width;
                const labelY = match.y >= 26 ? match.y - 10 : match.y + match.height + 20;
                overlayContext.fillRect(match.x, labelY - 18, textWidth + 16, 24);
                overlayContext.fillStyle = "rgba(255, 248, 236, 0.96)";
                overlayContext.fillText(label, match.x + 8, labelY);
            }
        }
    }

    function resolveExportRect(slot, match) {
        const roi = getActiveMatchRoi(slot);
        if (!match || !match.file) {
            return {...roi, exportName: `${slot}-roi`};
        }
        return {
            x: match.x,
            y: match.y,
            width: match.width,
            height: match.height,
            exportName: `${slot}-${match.file.replace(/[^a-zA-Z0-9._-]/g, "_")}`
        };
    }

    function createMonochromeCropCanvas(slot, match) {
        const roi = getActiveMatchRoi(slot);
        const cropDef = getActiveRecognizedCrop(slot);
        const exportName = match && match.file
            ? `${slot}-${match.file.replace(/[^a-zA-Z0-9._-]/g, "_")}`
            : `${slot}-roi`;
        const canvas = document.createElement("canvas");
        canvas.width = cropDef.width;
        canvas.height = cropDef.height;
        const context = canvas.getContext("2d", {willReadFrequently: true});
        context.imageSmoothingEnabled = false;
        const roiCanvas = document.createElement("canvas");
        roiCanvas.width = roi.width;
        roiCanvas.height = roi.height;
        const roiContext = roiCanvas.getContext("2d", {willReadFrequently: true});
        roiContext.imageSmoothingEnabled = false;
        roiContext.drawImage(
            processingCanvas,
            roi.x,
            roi.y,
            roi.width,
            roi.height,
            0,
            0,
            roi.width,
            roi.height
        );
        const normalized = buildNormalizedMonochromeImageData(
            roiContext.getImageData(0, 0, roi.width, roi.height),
            cropDef.width,
            cropDef.height
        );
        context.putImageData(normalized, 0, 0);
        return {
            canvas,
            exportName
        };
    }

    function downloadCanvas(canvas, fileName) {
        const link = document.createElement("a");
        link.download = fileName;
        link.href = canvas.toDataURL("image/png");
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    function createDamageActionAreaCanvas(damageKey, areaIndex) {
        const config = DAMAGE_ROIS[damageKey];
        if (!config) return null;
        const area = config.actionAreas[areaIndex];
        if (!area) return null;

        const roiCanvas = document.createElement("canvas");
        roiCanvas.width = config.width;
        roiCanvas.height = config.height;
        const roiCtx = roiCanvas.getContext("2d", {willReadFrequently: true});
        roiCtx.imageSmoothingEnabled = false;
        roiCtx.drawImage(
            processingCanvas,
            config.x, config.y, config.width, config.height,
            0, 0, config.width, config.height
        );

        const roiImageData = roiCtx.getImageData(0, 0, config.width, config.height);
        const binary = buildNumberWhiteMask(roiImageData);
        const trimmed = trimFirstPixel(cropMask(binary, area), 26, 40);

        // Uint8Array mask → RGBA ImageData に変換
        const canvas = document.createElement("canvas");
        canvas.width = trimmed.width;
        canvas.height = trimmed.height;
        const ctx = canvas.getContext("2d");
        const imageData = ctx.createImageData(trimmed.width, trimmed.height);
        for (let i = 0; i < trimmed.mask.length; i++) {
            const v = trimmed.mask[i] ? 255 : 0;
            imageData.data[i * 4 + 0] = v;
            imageData.data[i * 4 + 1] = v;
            imageData.data[i * 4 + 2] = v;
            imageData.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(imageData, 0, 0);

        return {
            canvas,
            exportName: `${damageKey}-area${areaIndex}`
        };
    }

    function createRecognizedMatchCropCanvases() {
        const matches = state.lastMatches || {};
        const crops = [];

        // 既存: スロットの切り抜き
        for (const slot of MATCH_SLOT_KEYS) {
            const match = matches[slot];
            const crop = createMonochromeCropCanvas(slot, match);
            crops.push({
                key: slot,
                label: crop.exportName,
                displayLabel: formatMatchCropDebugLabel(slot, match, crop.canvas),
                fileName: `${crop.exportName}-mono.png`,
                canvas: crop.canvas
            });
        }

        // 追加: DAMAGE_ROISのactionAreaごとの数字切り抜き
        for (const damageKey of Object.keys(DAMAGE_ROIS)) {
            const config = DAMAGE_ROIS[damageKey];
            for (let i = 0; i < config.actionAreas.length; i++) {
                const crop = createDamageActionAreaCanvas(damageKey, i);
                if (crop) {
                    crops.push({
                        key: `${damageKey}-area${i}`,
                        label: crop.exportName,
                        displayLabel: formatDamageCropDebugLabel(damageKey, i, crop.canvas),
                        fileName: `${crop.exportName}-mono.png`,
                        canvas: crop.canvas
                    });
                }
            }
        }

        return crops;
    }

    function formatMatchCropDebugLabel(slot, match, canvas) {
        const file = match?.file || "???.png";
        const score = Number.isFinite(match?.score) ? match.score : 0;
        return `${slot}-${file} ${(score * 100).toFixed(1)}% (${canvas.width}x${canvas.height})`;
    }

    function formatDamageCropDebugLabel(damageKey, areaIndex, canvas) {
        const reading = state.lastDamageReadings?.[damageKey];
        const label = reading?.bestLabels?.[areaIndex] || "?";
        const score = Number.isFinite(reading?.bestScores?.[areaIndex])
            ? reading.bestScores[areaIndex]
            : 0;
        return `${damageKey}-area${areaIndex}: ${label} ${(score * 100).toFixed(1)}% (${canvas.width}x${canvas.height})`;
    }

    function downloadRecognizedMatchCrops() {
        const crops = createRecognizedMatchCropCanvases();
        let downloaded = 0;
        for (const crop of crops) {
            downloadCanvas(crop.canvas, crop.fileName);
            downloaded += 1;
        }
        return downloaded;
    }

    function emptyHistorySlot() {
        return {actionId: null, detail: "", score: null, damage: null, sourceTurn: null, sourceSlot: null};
    }

    function emptyTurnRow(turn, slotCount = state.historyActionColumnCount) {
        return {
            turn,
            slots: Array.from({length: Math.max(1, slotCount)}, () => emptyHistorySlot())
        };
    }

    function getTurnRows() {
        let columnCount = Math.max(1, state.historyActionColumnCount || getTurnActionColumnCount(state.displayTurnActions));
        state.history.forEach((entry) => {
            columnCount = Math.max(columnCount, entry.displaySlot || entry.slot || 1);
        });
        if (columnCount !== state.historyActionColumnCount) {
            state.historyActionColumnCount = columnCount;
            renderHistoryStructure(true);
        }
        const rows = [];
        state.history.forEach((entry) => {
            const displayTurn = entry.displayTurn || entry.turn;
            const displaySlot = entry.displaySlot || entry.slot;
            const index = Math.max(0, displayTurn - 1);
            if (!rows[index]) {
                rows[index] = emptyTurnRow(displayTurn, columnCount);
            }
            while (rows[index].slots.length < columnCount) {
                rows[index].slots.push(emptyHistorySlot());
            }
            rows[index].slots[displaySlot - 1] = {
                actionId: entry.actionId,
                detail: entry.detail,
                score: entry.score,
                damage: entry.damage,
                counterDamage: entry.counterDamage,
                sourceTurn: entry.turn,
                sourceSlot: entry.slot
            };
        });
        return rows.filter(Boolean);
    }

    function moveToNextDisplayTurn() {
        state.displayTurnIndex += 1;
        state.displayActionIndex = 0;
    }

    function normalizeDisplayPointer() {
        while (state.displayActionIndex >= getTurnActionLimit(state.displayTurnActions, state.displayTurnIndex)) {
            moveToNextDisplayTurn();
        }
    }

    function advanceDisplayPointer() {
        state.displayActionIndex += 1;
        normalizeDisplayPointer();
    }

    function resetDisplayTurnState() {
        state.displayTurnActions = state.activeTurnActions || DEFAULT_TURN_ACTIONS;
        state.displayTurnIndex = 1;
        state.displayActionIndex = 0;
        state.historyActionColumnCount = getTurnActionColumnCount(state.displayTurnActions);
        renderHistoryStructure(true);
    }

    function createTurnActionLayoutFromApiInput(oddOrDefinition, even, ally) {
        if (oddOrDefinition && typeof oddOrDefinition === "object" && !Array.isArray(oddOrDefinition)) {
            return oddOrDefinition;
        }
        return {
            enemyOdd: oddOrDefinition,
            enemyEven: even,
            ally
        };
    }

    function resolveTurnActionApiOptions(oddOrDefinition, even, options) {
        if (options && typeof options === "object" && !Array.isArray(options)) {
            return options;
        }
        if (
            oddOrDefinition &&
            typeof oddOrDefinition === "object" &&
            !Array.isArray(oddOrDefinition) &&
            even &&
            typeof even === "object" &&
            !Array.isArray(even)
        ) {
            return even;
        }
        return {};
    }

    function setVisionTurnActionCounts(oddOrDefinition, even, ally = 1, options = {}) {
        const nextLayout = normalizeTurnActions(
            state.displayTurnActions || state.activeTurnActions,
            createTurnActionLayoutFromApiInput(oddOrDefinition, even, ally)
        );
        const apiOptions = resolveTurnActionApiOptions(oddOrDefinition, even, options);
        if (apiOptions.persistReset || apiOptions.resetBaseline || apiOptions.keepOnReset) {
            state.activeTurnActions = nextLayout;
        }
        state.displayTurnActions = nextLayout;
        state.historyActionColumnCount = Math.max(
            state.historyActionColumnCount || 1,
            getTurnActionColumnCount(nextLayout)
        );
        normalizeDisplayPointer();
        renderHistoryStructure(true);
        renderHistory();
        updateTurnChip();
        return {...nextLayout};
    }

    function getScaledFpsTarget() {
        const parsed = Number.parseInt(ui.inspectRate.value, 10);
        return Math.min(12, Math.max(Number(ui.inspectRate.min), Number.isFinite(parsed) ? parsed : 3));
    }

    function updateFps(now) {
        state.processedFrames += 1;
        if (!state.lastFpsAt) {
            state.lastFpsAt = now;
            return;
        }
        const elapsed = now - state.lastFpsAt;
        if (elapsed >= 1000) {
            const fps = (state.processedFrames * 1000) / elapsed;
            ui.fpsValue.textContent = `${fps.toFixed(1)} fps`;
            state.lastFpsAt = now;
            state.processedFrames = 0;
        }
    }

    function pickIdentifyCandidate(matches) {
        const mode = getActiveMode();
        let best = null;

        for (const detection of getModeDetectionEntries(mode)) {
            for (const template of detection.templates || []) {
                const match = matches[template.slot] || emptyMatch(template.slot);
                if (match.file !== template.file || match.score < 0.50) {
                    continue;
                }
                if (!best || match.score > best.score) {
                    best = {
                        kind: "mode",
                        modeId: detection.modeId,
                        detail: `${template.slot}:${template.file}`,
                        score: match.score
                    };
                }
            }
        }

        return best;
    }

    function pickErugiosuCandidate(matches) {
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "erugioMain", main.file);

        // reset
        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.6 && sub.score >= 0.6) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }

        // 攻撃(敵) = erugio + attack
        if (erugioMain && modeRuleHasFile(mode, "enemyAttackSub", sub.file) && main.score >= templateThreshold && sub.score >= templateThreshold) {
            return {
                kind: "action",
                actionId: ACTION_IDS.ATTACK_ENEMY,
                detail: `${main.file} + ${sub.file}`,
                score: Math.min(main.score, sub.score)
            };
        }

        // 超高速連打 = erugio + uhsc
        if (erugioMain && modeRuleHasFile(mode, "uhscSub", sub.file) && main.score >= templateThreshold && sub.score >= templateThreshold) {
            return {
                kind: "action",
                actionId: ACTION_IDS.ULTRA_HIGH_SPEED_COMBO,
                detail: `${main.file} + ${sub.file}`,
                score: Math.min(main.score, sub.score)
            };
        }

        // 攻撃(味方) = a_attack.png、ActionTaken未設定かつguardなし
        if (
            !state.actionTaken &&
            modeRuleHasFile(mode, "allyAttack", ally.file) &&
            ally.score >= templateThreshold &&
            !modeRuleHasFile(mode, "uhscSub", sub.file) &&
            main.file !== "guard.png"
        ) {
            return {kind: "action", actionId: ACTION_IDS.ATTACK_ALLY, detail: `${ally.file} (${main.file || "-"})`, score: ally.score};
        }

        // 大防御 combo
        if (
            main.file === "defense_champion.png" &&
            sub.file === "defense_champion2.png" &&
            main.score >= templateThreshold &&
            sub.score >= templateThreshold
        ) {
            return {
                kind: "action",
                actionId: ACTION_IDS.DEFENDING_CHAMPION,
                detail: "defense_champion combo",
                score: Math.min(main.score, sub.score)
            };
        }

        // daibougilyo: マダンテ後のsleeping2は大防御
        if (state.daibougilyo && main.file === "sleeping2.png" && main.score >= templateThreshold) {
            return {kind: "action", actionId: ACTION_IDS.DEFENDING_CHAMPION, detail: "madannte -> sleeping2 (daibougilyo)", score: main.score};
        }

        // 麻痺回復 = Paralysis + CareParalysis
        if (
            !state.slept &&
            main.file === "Paralysis.png" &&
            ally.file === "CareParalysis.png" &&
            ally.score >= templateThreshold
        ) {
            return {
                kind: "action",
                actionId: ACTION_IDS.CURE_PARALYSIS,
                detail: "Paralysis + CareParalysis",
                score: Math.min(main.score, ally.score)
            };
        }

        // 麻痺で動けない = Paralysis単体（Paralysis2なし）
        if (
            !state.slept &&
            main.file === "Paralysis.png" &&
            main.score >= templateThreshold &&
            (!sub.file || sub.file !== "Paralysis2.png" || sub.score < templateThreshold)
        ) {
            return {kind: "action", actionId: ACTION_IDS.PARALYSIS, detail: "Paralysis", score: main.score};
        }

        // しんでしまった = sleeping2 + dead/dead2
        if (
            !state.actionTaken &&
            main.file === "sleeping2.png" &&
            modeRuleHasFile(mode, "dead", ally.file) &&
            ally.score >= templateThreshold
        ) {
            return {
                kind: "action",
                actionId: ACTION_IDS.DEAD,
                detail: `sleeping2 + ${ally.file}`,
                score: Math.min(main.score, ally.score)
            };
        }

        // 眠っている！ = sleeping2単体（slept未設定）
        if (
            !state.slept &&
            main.file === "sleeping2.png" &&
            main.score >= templateThreshold &&
            (!ally.file || (ally.file !== "dead.png" && ally.file !== "dead2.png") || ally.score < templateThreshold)
        ) {
            return {kind: "action", actionId: ACTION_IDS.SLEEPING, detail: "sleeping2", score: main.score};
        }

        // WakeUp系: Sleeping中かつ ActionIndex != 0 かつ slept未設定 → ターンスキップ
        if (
            state.sleeping &&
            !state.slept &&
            modeRuleHasFile(mode, "wakeUp", main.file) &&
            sub.file !== "inori.png" &&
            main.score >= templateThreshold &&
            state.actionIndex !== 0 &&
            !state.actionTaken
        ) {
            return {kind: "action", actionId: ACTION_IDS.TURN_SKIPPED, detail: main.file, score: main.score};
        }

        // WakeUp系: Sleeping中かつ ActionIndex == 0 → 眠り回復（sleptは問わない）
        if (
            state.sleeping &&
            modeRuleHasFile(mode, "wakeUp", main.file) &&
            sub.file !== "inori.png" &&
            main.score >= templateThreshold &&
            state.actionIndex === 0 &&
            !state.actionTaken
        ) {
            return {kind: "action", actionId: ACTION_IDS.CURE_SLEEPING, detail: main.file, score: main.score};
        }

        // ためる
        if (main.file === "tameru.png" && main.score >= templateThreshold) {
            if (modeRuleHasFile(mode, "psycheUpTarget", target.file) && target.score >= templateThreshold && !state.actionTaken) {
                return {
                    kind: "action",
                    actionId: ACTION_IDS.PSYCHE_UP_ALLY,
                    detail: `tameru + ${target.file}`,
                    score: Math.min(main.score, target.score)
                };
            }
            return {kind: "action", actionId: ACTION_IDS.PSYCHE_UP, detail: "tameru", score: main.score};
        }

        // ano.png: action記録なし、状態リセットのみ
        if (main.file === "ano.png" && main.score >= templateThreshold) {
            return {kind: "ano"};
        }

        // DIRECT_MAIN_RULES
        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }

        return null;
    }

    function pickGilyumei1Candidate(matches) {
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "gilyumeiMain", main.file);
        // reset
        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.6 && sub.score >= 0.6) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }

        if(modeRuleHasFile(mode, "kiriage", ally.file) && ally.score >= templateThreshold) {
            return {kind: "action", actionId: ACTION_IDS.UPWARD_SLICE, detail: ally.file, score: ally.score};
        }
        if(modeRuleHasFile(mode, "inactive", main.file) && main.score >= templateThreshold && !state.actionTaken) {
            return {kind: "action", actionId: ACTION_IDS.INACTIVE_ALLY, detail: main.file, score: main.score};
        }
        if(modeRuleHasFile(mode, "samidare", main.file) && main.score >= templateThreshold) {
            if(target.file === "gilyumei_target.png" && target.score >= templateThreshold) {
                return {kind: "action", actionId: ACTION_IDS.MULTISLASH, detail: main.file, score: main.score};
            }else if(target.file === "aha.png" && target.score >= templateThreshold) {
                return {kind: "action", actionId: ACTION_IDS.MULTITHRUST, detail: main.file, score: main.score};
            }
        }

        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }
    }

    function pickBaruborosuCandidate(matches){
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "Main", main.file);

        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.4 && sub.score >= 0.4) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }else if(erugioMain){
            return {kind: "action", actionId: ACTION_IDS.ATTACK_ENEMY, detail: main.file, score: main.score};
        }

        if(modeRuleHasFile(mode, "samidare", main.file) && main.score >= templateThreshold) {
            if(target.file === "aha.png" && target.score >= templateThreshold) {
                return {kind: "action", actionId: ACTION_IDS.MULTITHRUST, detail: main.file, score: main.score};
            }
        }


        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }
    }

    function pickhexagoonCandidate(matches){
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "Main", main.file);

        if(erugioMain && sub.file === "end.png"){
            return undefined;
        }

        // reset
        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.4 && sub.score >= 0.4) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }else if(erugioMain){
            return {kind: "action", actionId: ACTION_IDS.ATTACK_ENEMY, detail: main.file, score: main.score};
        }


        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }
    }

    function pickWightKnightCandidate(matches){
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "Main", main.file);

        if(erugioMain && sub.file === "end.png"){
            return undefined;
        }

        // reset
        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.4 && sub.score >= 0.4) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }else if(erugioMain && modeRuleHasFile(mode, "attack", sub.file)){
            return {kind: "action", actionId: ACTION_IDS.ATTACK_ENEMY, detail: main.file, score: main.score};
        }else if(modeRuleHasFile(mode, "star", main.file) && modeRuleHasFile(mode, "ana", target.file)){
            return {kind: "action", actionId: ACTION_IDS.ACROBATIC_STAR, detail: main.file, score: main.score};
        }


        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }
    }

    function pickGanasadaiCandidate(matches){
        const {templateThreshold} = getActiveThresholds();
        const main = matches.main || emptyMatch("main");
        const sub = matches.sub || emptyMatch("sub");
        const ally = matches.ally || emptyMatch("ally");
        const target = matches.target || emptyMatch("target");
        const mode = getActiveMode();
        const erugioMain = modeRuleHasFile(mode, "Main", main.file);

        if(erugioMain && sub.file === "end.png"){
            return undefined;
        }

        // reset
        if (erugioMain && modeRuleHasFile(mode, "resetSub", sub.file) && main.score >= 0.4 && sub.score >= 0.4) {
            return {kind: "reset", score: Math.min(main.score, sub.score), detail: `${main.file} + ${sub.file}`};
        }else if(erugioMain && sub.file !== "taosi.png"){
            return {
                kind: "action",
                actionId: ACTION_IDS.ATTACK_ENEMY,
                detail: main.file,
                score: main.score,
                maybeCritical: true
            };
        }else if(erugioMain && sub.file === "taosi.png"){
            //window.setVisionTurnActionCounts({ enemy: { odd: 3, even: 3 }, ally: 1 });
            window.setVisionTurnActionCounts(2, 2, 1, { persistReset: true });
            // window.getVisionTurnActionCounts();
        }


        const directAction = getModeRuleMap(mode, "directMainActions")[main.file];
        if (directAction && main.score >= templateThreshold) {
            return {kind: "action", actionId: directAction, detail: main.file, score: main.score};
        }
    }

    function pickCandidate(matches) {
        const mode = getActiveMode();
        const picker = mode?.picker || mode?.id || "identify";
        if (picker === "identify") {
            return pickIdentifyCandidate(matches);
        }
        if (picker === "erugiosu") {
            return pickErugiosuCandidate(matches);
        }
        if (picker === "gilyumei1") {
            return pickGilyumei1Candidate(matches);
        }
        if (picker === "hexagoon") {
            return pickhexagoonCandidate(matches);
        }
        if(picker === "baruborosu"){
            return pickBaruborosuCandidate(matches);
        }
        if(picker === "ganasadai"){
            return pickGanasadaiCandidate(matches);
        }
        if(picker === "WightKnight"){
            return pickWightKnightCandidate(matches);
        }
        return null;
    }

    function maybeResetFromCombo(candidate) {
        const {resetLatchClearScore} = getActiveThresholds();
        if (candidate && candidate.kind === "reset") {
            if (!state.resetLatched) {
                state.resetLatched = true;
                resetConsoleState({clearActions: true});
            }
            return true;
        }
        if (!candidate || candidate.score < resetLatchClearScore) {
            state.resetLatched = false;
        }
        return false;
    }

    function resetConsoleState({resetReader = true, clearActions = false} = {}) {
        window.resetVisionSearch?.({clearActions});
        if (clearActions) state.lastVisionInput = "";
        if (resetReader) state.reader?.reset();
        if (state.reader) ui.messageText.textContent = "-";
        cancelDamageEdit();
        state.history = [];
        state.turnIndex = 1;
        state.actionIndex = 0;
        resetDisplayTurnState();
        state.preAction = -1;
        state.lastDetectionAt = 0;
        state.pendingDamage1 = -1;
        state.pendingDamage1Enabled = false;
        state.pendingDamage2 = -1;
        state.pendingDamage2Enabled = false;
        state.lastDamageReadings = Object.create(null);
        state.lastDamage1 = -1;
        state.lastDamage2 = -1;
        state.pendingDamage1ConfirmUntil = 0;
        state.pendingDamage2ConfirmUntil = 0;
        state.maybeCritical = -1;
        state.lastModeHitAt = Date.now();
        // 追加
        state.actionTaken = false;
        state.sleeping = false;
        state.slept = false;
        state.daibougilyo = false;
        renderHistory();
        updateTurnChip();
        setBridgeStatus("visionBridgeReady", "");
    }

    function getModeById(modeId) {
        return state.modes.find((mode) => mode.id === modeId) || null;
    }

    function getModeLabel(mode) {
        if (!mode) {
            return "identify";
        }
        return mode.names?.[state.lang] || mode.names?.ja || mode.names?.en || mode.id;
    }

    function syncModeSelect() {
        if (!ui.modeSelect) {
            return;
        }
        ui.modeSelect.value = state.modeId;
    }

    function populateModeOptions() {
        if (!ui.modeSelect) {
            return;
        }
        ui.modeSelect.innerHTML = "";
        for (const mode of state.modes) {
            const option = document.createElement("option");
            option.value = mode.id;
            option.textContent = getModeLabel(mode);
            ui.modeSelect.appendChild(option);
        }
        syncModeSelect();
    }

    function syncModeBattleEmulator(mode) {
        if (!mode?.battleEmulator) {
            return false;
        }
        if (typeof window.selectVisionBattleEmulator !== "function") {
            return false;
        }
        return window.selectVisionBattleEmulator(mode.battleEmulator);
    }

    async function refreshTemplatesForActiveMode() {
        if (!state.matcher || !state.assetPack) {
            return;
        }
        const mode = getActiveMode();
        state.templatesBySlot = await loadTemplates(state.matcher, mode, state.assetPack);
    }

    function getOcrBattleState() {
        return {
            turn: state.turnIndex,
            slot: state.actionIndex + 1,
            history: state.history.map(entry => ({...entry}))
        };
    }

    function updateEngineLabel() {
        if (!state.reader) {
            ui.engine.textContent = state.matcherKind === "cpu" ? "CPU" : "WebGPU";
            return;
        }
        const name = state.reader.profile?.bossName || VisionNew.battleThresholds[state.reader.scene]?.[0];
        const label = name ? `OCR · ${name}` : "OCR";
        ui.engine.textContent = state.reader.profile ? label : label +
            (state.lang === "ja" ? "・ルール未登録（表示のみ）" : " · preview only (no rules)");
    }

    function getOcrEmulator() {
        // A branch-level rule can serve multiple variants. Preserve the actual selection.
        const active = window.getVisionBattleEmulator?.();
        return state.reader.profile && VisionNew.getBoss(active) === state.reader.profile
            ? active : state.reader.emulator;
    }

    function startOcrBattle() {
        // The reader already switched rules and latched this entrance. Keep that latch.
        const target = getOcrEmulator();
        if (target && target !== window.getVisionBattleEmulator?.()) {
            window.selectVisionBattleEmulator?.(target.id || target.branch);
        }
        state.activeTurnActions = resolveModeTurnActions(getActiveMode());
        resetConsoleState({resetReader: false, clearActions: true});
        updateEngineLabel();
    }

    async function setVisionMode(modeId, options = {}) {
        const {
            reset = true,
            syncEmulator = false,
            clearActions = false
        } = options;
        const nextMode = getModeById(modeId) || getModeById("identify");
        if (!nextMode) {
            return;
        }

        state.modeId = nextMode.id;
        state.activeMode = nextMode;
        state.reader = nextMode.id === "ocr"
            ? VisionNew.createBattleReader(window.getVisionBattleEmulator?.(), getOcrBattleState) : null;
        updateEngineLabel();
        ui.matchGrid.hidden = Boolean(state.reader);
        ui.messageText.hidden = !state.reader;
        // Two distinct frames within 350 ms are required even on brief messages.
        ui.inspectRate.min = state.reader ? "5" : "1";
        if (state.reader) {
            state.templateRate ??= ui.inspectRate.value;
            ui.inspectRate.value = String(getScaledFpsTarget());
        } else if (state.templateRate != null) {
            ui.inspectRate.value = state.templateRate;
            state.templateRate = null;
        }
        state.activeThresholds = resolveModeThresholds(nextMode);
        state.activeMatchRois = resolveModeMatchRois(nextMode);
        state.activeRecognizedCrops = resolveModeRecognizedCrops(nextMode);
        state.activeTurnActions = resolveModeTurnActions(nextMode);
        if (!reset) {
            state.historyActionColumnCount = Math.max(
                state.historyActionColumnCount || 1,
                getTurnActionColumnCount(state.activeTurnActions)
            );
            renderHistoryStructure(true);
        }
        syncVisionThresholdSliders();
        state.lastModeHitAt = Date.now();
        state.lastMatches = Object.create(null);
        state.lastDamageReadings = Object.create(null);
        syncModeSelect();
        if (syncEmulator) {
            syncModeBattleEmulator(nextMode);
        }
        if (reset) {
            resetConsoleState({clearActions});
        }
        await refreshTemplatesForActiveMode();
        updateMatchCards(state.lastMatches);
    }

    function modeHasActivityMatch(mode, matches) {
        const {templateThreshold} = getActiveThresholds();
        if (!mode || mode.id === "identify") {
            return false;
        }

        for (const template of mode.identify?.templates || []) {
            const match = matches[template.slot] || emptyMatch(template.slot);
            if (match.file === template.file && match.score >= templateThreshold) {
                return true;
            }
        }

        return false;
    }

    function maybeReturnToIdentifyMode(matches) {
        const mode = getActiveMode();
        if (!mode || mode.id === "identify" || state.reader) {
            return false;
        }

        if (modeHasActivityMatch(mode, matches)) {
            state.lastModeHitAt = Date.now();
            return false;
        }

        const timeoutMs = Number.isFinite(mode.timeoutMs) ? mode.timeoutMs : 4 * 60 * 1000;
        if (Date.now() - state.lastModeHitAt < timeoutMs) {
            return false;
        }

        setVisionMode("identify", {reset: true, syncEmulator: false}).catch((error) => {
            console.error("failed to return to identify mode:", error);
        });
        return true;
    }

    function getHistoryActionText(slot) {
        if (!slot.actionId) return "";
        const label = getActionLabel(slot.actionId);
        if (slot.counterDamage == null) return label;
        const counter = state.lang === "ja" ? "反撃" : "Counter";
        return `${label} → ${counter} ${slot.counterDamage < 0 ? "..." : slot.counterDamage}`;
    }

    function getHistoryDamageText(slot) {
        if (typeof slot.damage === "number" && slot.damage >= 0) {
            return String(slot.damage);
        }
        return slot.actionId ? "..." : "";
    }

    function canEditHistoryDamage(slot) {
        const action = getActionDefinition(slot.actionId);
        return Boolean(
            action?.damage &&
            typeof slot.damage === "number" &&
            (slot.damage >= 0 || state.reader) &&
            Number.isInteger(slot.sourceTurn) &&
            Number.isInteger(slot.sourceSlot)
        );
    }

    function normalizeDamageEditText(value) {
        return String(value || "").replace(/[０-９]/g, (char) =>
            String.fromCharCode(char.charCodeAt(0) - 0xfee0)
        );
    }

    function isValidDamageEditText(value) {
        if (!/^[0-9]+$/.test(value)) {
            return false;
        }
        return Number.isSafeInteger(Number(value));
    }

    function isAllowedDamageEditKey(event) {
        if (event.ctrlKey || event.metaKey) {
            return true;
        }
        if ([
            "Backspace",
            "Delete",
            "End",
            "Home",
            "ArrowLeft",
            "ArrowRight",
            "Tab"
        ].includes(event.key)) {
            return true;
        }
        return /^[0-9０-９]$/.test(event.key);
    }

    function blurActiveDamageInput() {
        const input = state.damageEdit?.input;
        if (input && typeof input.blur === "function") {
            input.blur();
        }
    }

    function flashDamageEditDeniedCursor() {
        document.body.classList.add("vision-damage-edit-denied");
        if (state.damageEditDeniedTimer !== null) {
            clearTimeout(state.damageEditDeniedTimer);
        }
        state.damageEditDeniedTimer = window.setTimeout(() => {
            document.body.classList.remove("vision-damage-edit-denied");
            state.damageEditDeniedTimer = null;
        }, 2000);
    }

    function cancelDamageEdit(input = state.damageEdit?.input) {
        if (!input || state.damageEdit?.input !== input) {
            return;
        }
        const cell = input.closest("[data-vision-field='damage']");
        const originalValue = state.damageEdit.originalValue;
        state.damageEdit = null;
        input.blur();
        input.value = originalValue;
        input.readOnly = true;
        input.hidden = true;
        cell?.removeAttribute("data-vision-damage-editing");
    }

    function clearPendingDamageForManualEdit(turn, slotIndex) {
        const pendingSlotRef = (slotIndex << 12) | (turn - 1);
        if (state.pendingDamage1 === pendingSlotRef) {
            clearPendingDamageConfirmation("damage1");
        }
        if (state.pendingDamage2 === pendingSlotRef) {
            clearPendingDamageConfirmation("damage2");
        }
        if (state.maybeCritical === pendingSlotRef) {
            state.maybeCritical = -1;
        }
    }

    function commitDamageEdit(input = state.damageEdit?.input) {
        if (!input || state.damageEdit?.input !== input) {
            return;
        }
        const edit = state.damageEdit;
        const cell = input.closest("[data-vision-field='damage']");
        const normalized = normalizeDamageEditText(input.value);
        state.damageEdit = null;
        input.readOnly = true;
        input.hidden = true;
        cell?.removeAttribute("data-vision-damage-editing");
        if (!isValidDamageEditText(normalized)) {
            flashDamageEditDeniedCursor();
            input.value = edit.originalValue;
            return;
        }
        const turn = edit.turn;
        const slot = edit.slot;
        const entry = state.history.find((item) => item.turn === turn && item.slot === slot);
        if (!entry || !getActionDefinition(entry.actionId)?.damage || (entry.damage < 0 && !state.reader)) {
            flashDamageEditDeniedCursor();
            input.value = edit.originalValue;
            return;
        }
        const damage = Number(normalized);
        clearPendingDamageForManualEdit(turn, slot - 1);
        updateHistoryDamage(turn, slot - 1, damage);
        applyResolvedDamageEffects(turn, slot - 1, damage);
    }

    function beginDamageEdit(cell) {
        if (!cell || cell.dataset.visionEditableDamage !== "true" || isPointerUnsafe()) {
            return;
        }
        const input = cell.querySelector("[data-vision-damage-input]");
        if (!input) {
            return;
        }
        if (state.damageEdit?.input === input) {
            return;
        }
        if (state.damageEdit?.input) {
            blurActiveDamageInput();
            return;
        }
        const originalValue = normalizeDamageEditText(input.value || cell.textContent || "");
        input.value = originalValue;
        input.hidden = false;
        input.readOnly = false;
        cell.dataset.visionDamageEditing = "true";
        state.damageEdit = {
            input,
            originalValue,
            turn: Number.parseInt(cell.dataset.visionTurn || "", 10),
            slot: Number.parseInt(cell.dataset.visionSlot || "", 10)
        };
        input.focus({preventScroll: true});
        input.select();
    }

    function handleDamageEditKeydown(event) {
        const input = event.target;
        if (!input.matches?.("[data-vision-damage-input]")) {
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            input.blur();
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            cancelDamageEdit(input);
            return;
        }
        if (isPointerUnsafe() || !isAllowedDamageEditKey(event)) {
            event.preventDefault();
            flashDamageEditDeniedCursor();
            cancelDamageEdit(input);
        }
    }

    function handleDamageEditInput(event) {
        const input = event.target;
        if (!input.matches?.("[data-vision-damage-input]")) {
            return;
        }
        const normalized = normalizeDamageEditText(input.value);
        if (/[^0-9]/.test(normalized)) {
            flashDamageEditDeniedCursor();
            cancelDamageEdit(input);
            return;
        }
        if (input.value !== normalized) {
            input.value = normalized;
        }
    }

    function handleDamageEditFocusout(event) {
        const input = event.target;
        if (input.matches?.("[data-vision-damage-input]")) {
            commitDamageEdit(input);
        }
    }

    function historyToMarkdown() {
        const rows = getTurnRows();
        if (!rows.length) return "";
        const columnCount = Math.max(1, state.historyActionColumnCount || rows[0]?.slots.length || 1);
        const headerCells = ["Turn"];
        for (let index = 1; index <= columnCount; index += 1) {
            headerCells.push(getHistoryActionHeaderLabel(index), getHistoryDamageHeaderLabel(index));
        }
        const header = `| ${headerCells.join(" | ")} |`;
        const sep = `| ${headerCells.map(() => "---").join(" | ")} |`;
        const lines = rows.map((row) => {
            const cells = row.slots.map((slot) => `${getHistoryActionText(slot)} | ${getHistoryDamageText(slot)}`);
            return `| T${row.turn} | ${cells.join(" | ")} |`;
        });
        return [header, sep, ...lines].join("\n");
    }

    function historyToCsv() {
        const rows = getTurnRows();
        if (!rows.length) return "";
        const columnCount = Math.max(1, state.historyActionColumnCount || rows[0]?.slots.length || 1);
        const headerCells = ["Turn"];
        for (let index = 1; index <= columnCount; index += 1) {
            headerCells.push(getHistoryActionHeaderLabel(index), getHistoryDamageHeaderLabel(index));
        }
        const header = headerCells.join(",");
        const lines = rows.map((row) => {
            const cells = row.slots.flatMap((slot) => [getHistoryActionText(slot), getHistoryDamageText(slot)]);
            return [`T${row.turn}`, ...cells].join(",");
        });
        return [header, ...lines].join("\n");
    }

    function renderHistory() {
        if (state.damageEdit) {
            return;
        }
        renderHistoryStructure();
        ui.historyBody.innerHTML = "";
        const rows = getTurnRows();
        if (!rows.length) {
            if (ui.applyFormatButton) {
                ui.applyFormatButton.disabled = true;
            }
            ui.historyEmpty.hidden = false;
            ui.historyScroll.hidden = true;
            return;
        }
        if (ui.applyFormatButton) {
            ui.applyFormatButton.disabled = Boolean(state.reader && !buildConsoleCommand());
        }
        ui.historyEmpty.hidden = true;
        ui.historyScroll.hidden = false;
        rows.forEach((rowData) => {
            const row = document.createElement("tr");
            const turnCell = document.createElement("td");
            turnCell.textContent = `T${rowData.turn}`;
            row.appendChild(turnCell);
            rowData.slots.forEach((slot, index) => {
                const fragment = ui.historyActionCellTemplate
                    ? ui.historyActionCellTemplate.content.cloneNode(true)
                    : document.createDocumentFragment();
                let actionCell = fragment.querySelector?.("[data-vision-field='action']");
                let damageCell = fragment.querySelector?.("[data-vision-field='damage']");
                if (!actionCell || !damageCell) {
                    actionCell = document.createElement("td");
                    damageCell = document.createElement("td");
                    fragment.append(actionCell, damageCell);
                }
                actionCell.textContent = getHistoryActionText(slot);
                actionCell.title = slot.detail || "";
                actionCell.dataset.visionActionIndex = String(index + 1);
                const damageText = getHistoryDamageText(slot);
                const damageValue = damageCell.querySelector?.("[data-vision-damage-value]");
                const damageInput = damageCell.querySelector?.("[data-vision-damage-input]");
                if (damageValue && damageInput) {
                    damageValue.textContent = damageText;
                    damageInput.value = damageText;
                    damageInput.hidden = true;
                    damageInput.readOnly = true;
                } else {
                    damageCell.textContent = damageText;
                }
                damageCell.dataset.visionActionIndex = String(index + 1);
                if (canEditHistoryDamage(slot)) {
                    damageCell.dataset.visionEditableDamage = "true";
                    damageCell.dataset.visionTurn = String(slot.sourceTurn);
                    damageCell.dataset.visionSlot = String(slot.sourceSlot);
                    damageCell.tabIndex = 0;
                    damageCell.title = t(
                        "visionDamageEditHint",
                        state.lang === "ja" ? "クリックしてダメージを修正" : "Click to correct damage"
                    );
                } else {
                    damageCell.dataset.visionEditableDamage = "false";
                    damageCell.removeAttribute("data-vision-turn");
                    damageCell.removeAttribute("data-vision-slot");
                    damageCell.removeAttribute("tabindex");
                    damageCell.removeAttribute("title");
                }
                row.append(actionCell, damageCell);
            });
            ui.historyBody.appendChild(row);
        });
        const el = ui.historyScroll;
        const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
        if (isAtBottom) {
            el.scrollTop = el.scrollHeight;
        }
    }

    // Only read the input prefix. Recognition does not depend on a timer anchor.
    const battleTimePrefix = /^(?:b\s+)?(\d+\s+\d+\s+\d+|\?\s+\?\s+\?|#\s+#\s+#)(?:\s+|$)/;
    function getBattleStartTime() {
        const prefix = ui.actionInput?.value.trim().match(battleTimePrefix);
        return prefix ? prefix[1].split(/\s+/) : ["?", "?", "?"];
    }

    function syncVisionInput(command, emulator) {
        const input = ui.actionInput;
        if (!command || !input) return;
        if (input.value !== command) {
            // Allow time-only edits, but never replace manually entered actions.
            const current = input.value.trim().replace(battleTimePrefix, "");
            if (current && current !== state.lastVisionInput.replace(battleTimePrefix, "")) return;
            input.value = command;
            state.lastVisionInput = command;
            input.dispatchEvent(new Event("input", {bubbles: true}));
        }
        window.requestVisionSearch?.(command, emulator);
    }

    function buildConsoleCommand(historyEntries = state.history, h, m, s) {
        if (h === undefined && m === undefined && s === undefined) {
            [h, m, s] = getBattleStartTime();
        }
        const modeId = getActiveMode()?.id;
        if (state.reader) {
            return state.reader.profile?.encode?.(historyEntries, h, m, s) || "";
        }
        if (modeId === "erugiosu") {
            return encodeDefaultBattleActionFormat(historyEntries, h, m, s);
        }
        if (modeId === "ganasadai") {
            return encodeDefaultBattleActionFormat(historyEntries, h, m, s);
        }
        if (modeId === "baruborosu") {
            return encodeDefaultBattleActionFormat(historyEntries, h, m, s);
        }
        if (modeId === "hexagoon") {
            return encodeDefaultBattleActionFormatv2(historyEntries, h, m, s);
        }
        if (modeId === "gilyumei1") {
            return encodeDefaultBattleActionFormat(historyEntries, h, m, s);
        }
        if (modeId === "WightKnight") {
            return encodeDefaultBattleActionFormatv2(historyEntries, h, m, s);
        }
        return encodeDefaultBattleActionFormat(historyEntries, h, m, s);
    }

    function encodeDefaultBattleActionFormat(historyEntries, h, m, s) {
        const enemyActions = [];
        const allyActions = [];
        const damages = [];
        historyEntries.forEach((entry) => {
            const action = ACTIONS_BY_ID[entry.actionId];
            if (!action || entry.damage === -1) {
                return;
            }
            if (action.ally) {
                allyActions.push(entry.actionId);
            } else {
                enemyActions.push(entry.actionId);
            }
            if (action.damage) {
                damages.push(entry.damage);
            }
        });
        return `b ${h} ${m} ${s} ${Math.max(0, state.turnIndex - 1)} ${enemyActions.join(" ")}-${allyActions.join(" ")}-${damages.join(" ")}-`;
    }

    function encodeDefaultBattleActionFormatv2(historyEntries, h, m, s) {
        const enemyActions = [];
        const allyActions = [];
        const damages = [];
        let count = 0;
        historyEntries.forEach((entry) => {
            const action = ACTIONS_BY_ID[entry.actionId];
            if (!action || entry.damage === -1) {
                return;
            }
            if (action.ally) {
                allyActions.push(entry.actionId);
            } else {
                enemyActions.push(entry.actionId);
            }
            if (action.damage) {
                damages.push(entry.damage);
            }
        });
        return `${h} ${m} ${s} ${enemyActions.join(" ")}-${allyActions.join(" ")}-${damages.join(" ")}-`;
    }


    function getDamageChannel(actionId) {
        if (state.reader) {
            const damage = getActionDefinition(actionId)?.damage;
            return damage === "total" ? 2 : damage ? 1 : 0;
        }
        if (actionId === ACTION_IDS.MULTISLASH || actionId === ACTION_IDS.MULTITHRUST_ENEMY || actionId === ACTION_IDS.ULTRA_HIGH_SPEED_COMBO || actionId === ACTION_IDS.MULTITHRUST || actionId === ACTION_IDS.SCEPTER_BALL) {
            return 2;
        }
        if ([
            ACTION_IDS.ATTACK_ENEMY,
            ACTION_IDS.LIGHTNING_STORM,
            ACTION_IDS.SKY_ATTACK,
            ACTION_IDS.MERA_ZOMA,
            ACTION_IDS.FREEZING_BLIZZARD,
            ACTION_IDS.DARK_BREATH,
            ACTION_IDS.ATTACK_ALLY,
            ACTION_IDS.MAGIC_BURST,
            ACTION_IDS.MERCURIAL_THRUST,
            ACTION_IDS.UPWARD_SLICE,
            ACTION_IDS.FLAME_SLASH,
            ACTION_IDS.KACRACKLE_SLASH,
            ACTION_IDS.HATCHET_MAN,
            ACTION_IDS.ATTACK_ALLY,
            ACTION_IDS.ATTACK_ENEMY,
            ACTION_IDS.RUBBLE,
            ACTION_IDS.HOLY_WATER,
            ACTION_IDS.KAZAM,
            ACTION_IDS.CLAW_SLASH,
            ACTION_IDS.LIGHTNING,
            ACTION_IDS.KASWOOSH,
            ACTION_IDS.INFERNO,
            ACTION_IDS.THIN_AIR,
            ACTION_IDS.BOLT_CUTTER,
        ].includes(actionId)) {
            return 1;
        }
        return 0;
    }

    function updateHistoryDamage(turn, slotIndex, damage) {
        const entry = state.history.find((item) => item.turn === turn && item.slot === slotIndex + 1);
        if (!entry) {
            return;
        }
        entry.damage = damage;
        renderHistory();
        const bridge = new BattleEmulatorBridge();
        const sync = bridge.send({
            currentTurn: state.turnIndex,
            currentSlot: state.actionIndex + 1,
            history: state.history.map((item) => ({
                turn: item.turn,
                slot: item.slot,
                actionId: item.actionId,
                actionLabel: getActionLabel(item.actionId),
                detail: item.detail,
                damage: item.damage,
                target: item.target
            }))
        });
        setBridgeStatus(sync.key, sync.encoded);
    }

    function applyResolvedDamageEffects(turn, slotIndex, damage) {
        if (state.reader) return; // Template action IDs have no meaning in an OCR profile.
        // C#のUpdateDamage内の処理を移植:
        // 攻撃系ダメージ確定時、Act3(slotIndex==2)またはActionTaken済みならSleepingを解除
        if (damage > 0 && state.sleeping) {
            const entry = state.history.find(
                (item) => item.turn === turn && item.slot === slotIndex + 1
            );
            if (entry) {
                const sleepBreakActions = [
                    ACTION_IDS.ATTACK_ENEMY,
                    ACTION_IDS.CRITICAL_ATTACK,
                    ACTION_IDS.LIGHTNING_STORM,
                    ACTION_IDS.ULTRA_HIGH_SPEED_COMBO,
                    ACTION_IDS.SKY_ATTACK
                ];
                if (sleepBreakActions.includes(entry.actionId)) {
                    if (state.actionTaken || slotIndex === 2) {
                        state.sleeping = false;
                    }
                }
            }
        }
    }

    function resolvePendingDamage(encodedIndex, damage) {
        if (encodedIndex < 0) {
            return;
        }
        const turn = encodedIndex & 0xfff;
        const slotIndex = (encodedIndex >> 12) & 0xf;
        updateHistoryDamage(turn + 1, slotIndex, damage);
        applyResolvedDamageEffects(turn + 1, slotIndex, damage);
    }

    function clearPendingDamageConfirmation(key) {
        if (key === "damage1") {
            state.pendingDamage1 = -1;
            state.pendingDamage1Enabled = false;
            state.pendingDamage1ConfirmUntil = 0;
        } else if (key === "damage2") {
            state.pendingDamage2 = -1;
            state.pendingDamage2Enabled = false;
            state.pendingDamage2ConfirmUntil = 0;
        }
    }

    function pickLargestDamageValue(...values) {
        return values.reduce((best, value) => {
            return typeof value === "number" && value > best ? value : best;
        }, -1);
    }

    function handlePendingDamages(matches, damageReadings, nextActionDetected) {
        const {templateThreshold} = getActiveThresholds();
        const now = Date.now();
        const main = matches.main || emptyMatch("main");
        const needsDamage1 = state.pendingDamage1 !== -1 && state.pendingDamage1Enabled;
        const needsDamage2 = state.pendingDamage2 !== -1 && state.pendingDamage2Enabled;
        const confirmingDamage1 = state.pendingDamage1 !== -1 && !state.pendingDamage1Enabled && now < state.pendingDamage1ConfirmUntil;
        const confirmingDamage2 = state.pendingDamage2 !== -1 && !state.pendingDamage2Enabled && now < state.pendingDamage2ConfirmUntil;
        const candidateDamage1 = (needsDamage1 || confirmingDamage1) ? (damageReadings.damage1?.value ?? -1) : -1;
        const candidateDamage2 = (needsDamage2 || confirmingDamage2) ? (damageReadings.damage2?.value ?? -1) : -1;
        const needsLargestDamage = needsDamage1 && needsDamage2 && state.pendingDamage1 === state.pendingDamage2;
        const confirmingLargestDamage = confirmingDamage1 && confirmingDamage2 && state.pendingDamage1 === state.pendingDamage2;
        const candidateLargestDamage = (needsLargestDamage || confirmingLargestDamage)
            ? pickLargestDamageValue(candidateDamage1, candidateDamage2)
            : -1;

        if (state.reader) {
            const entry = state.history.at(-1);
            // A counter is a result of the enemy's action, not another turn slot
            // or a damage token. Only its own following value belongs here.
            if (!needsDamage1) {
                if (entry?.counterDamage === -1 && !nextActionDetected && damageReadings.damage1) {
                    entry.counterDamage = damageReadings.damage1.value;
                    renderHistory();
                }
                return false;
            }
            if (main.counter && entry && !getActionDefinition(entry.actionId)?.ally) entry.counterDamage = -1;
            // Only specific multi-hit actions can show a single result without 合計.
            const allowSingle = getActionDefinition(entry?.actionId)?.allowSingle;
            const value = needsDamage2 && !(allowSingle && candidateDamage2 < 0) ? candidateDamage2 : candidateDamage1;
            const guarded = ["guard.png", "miss.png", "miss2.png", "mikawasi.png"].includes(main.file);
            if (value < 0 && !guarded) return false;
            const ref = state.pendingDamage1;
            clearPendingDamageConfirmation("damage1");
            clearPendingDamageConfirmation("damage2");
            if (entry && !guarded && damageReadings.damage1?.target) entry.target = damageReadings.damage1.target;
            resolvePendingDamage(ref, guarded ? 0 : value);
            return false;
        }

        // maybeCritical: critical.png検出時に攻撃(敵)→痛恨(6)に上書き
        if (state.maybeCritical !== -1) {
            if (main.file === "critical.png" && main.score >= templateThreshold) {
                const turn = (state.maybeCritical & 0xfff) + 1;
                const slotIndex = (state.maybeCritical >> 12) & 0xf;
                updateHistoryDamage(turn, slotIndex, -1); // -2は「action上書き」シグナル用
                // 実際はダメージではなくactionIdを上書きする必要があるため別途処理
                const entry = state.history.find((item) => item.turn === turn && item.slot === slotIndex + 1);
                if (entry) {
                    entry.actionId = ACTION_IDS.CRITICAL_ATTACK;
                    renderHistory();
                }
                state.maybeCritical = -1;
            }
        }

        if (needsLargestDamage) {
            if (["guard.png", "miss.png", "miss2.png", "mikawasi.png"].includes(main.file) && main.score >= templateThreshold) {
                state.pendingDamage1Enabled = false;
                state.pendingDamage2Enabled = false;
                state.maybeCritical = -1;
                state.lastDamage1 = -1;
                state.lastDamage2 = -1;
                resolvePendingDamage(state.pendingDamage1, 0);
                state.preAction = -1;
                return true;
            }
            if (candidateLargestDamage !== -1) {
                state.lastDamage1 = candidateLargestDamage;
                state.lastDamage2 = candidateLargestDamage;
                state.pendingDamage1Enabled = false;
                state.pendingDamage2Enabled = false;
                state.pendingDamage1ConfirmUntil = now + DAMAGE_CONFIRMATION_MS;
                state.pendingDamage2ConfirmUntil = state.pendingDamage1ConfirmUntil;
                resolvePendingDamage(state.pendingDamage1, candidateLargestDamage);
                state.preAction = -1;
                return true;
            }
        } else if (confirmingLargestDamage) {
            const lastLargestDamage = pickLargestDamageValue(state.lastDamage1, state.lastDamage2);
            if (candidateLargestDamage !== -1 && lastLargestDamage < candidateLargestDamage) {
                state.lastDamage1 = candidateLargestDamage;
                state.lastDamage2 = candidateLargestDamage;
                resolvePendingDamage(state.pendingDamage1, candidateLargestDamage);
            }
            if (nextActionDetected || now >= state.pendingDamage1ConfirmUntil) {
                clearPendingDamageConfirmation("damage1");
                clearPendingDamageConfirmation("damage2");
                return false;
            }
            return true;
        } else if (needsDamage1) {
            if (["guard.png", "miss.png", "miss2.png", "mikawasi.png"].includes(main.file) && main.score >= templateThreshold) {
                state.pendingDamage1Enabled = false;
                state.maybeCritical = -1;
                resolvePendingDamage(state.pendingDamage1, 0);
                state.preAction = -1;
                return true;
            }
            if (candidateDamage1 !== -1) {
                state.lastDamage1 = candidateDamage1;
                state.pendingDamage1Enabled = false;
                state.pendingDamage1ConfirmUntil = now + DAMAGE_CONFIRMATION_MS;
                resolvePendingDamage(state.pendingDamage1, candidateDamage1);
                state.preAction = -1;
                return true;
            }
        } else if (confirmingDamage1) {
            if (candidateDamage1 !== -1 && state.lastDamage1 < candidateDamage1) {
                state.lastDamage1 = candidateDamage1;
                resolvePendingDamage(state.pendingDamage1, candidateDamage1);
            }
            if (nextActionDetected || now >= state.pendingDamage1ConfirmUntil) {
                clearPendingDamageConfirmation("damage1");
                return false;
            }
            return true;
        } else if (state.pendingDamage1 !== -1 && !state.pendingDamage1Enabled) {
            clearPendingDamageConfirmation("damage1");
        } else if (needsDamage2) {
            if (["guard.png", "miss.png", "miss2.png", "mikawasi.png"].includes(main.file) && main.score >= templateThreshold) {
                state.pendingDamage2Enabled = false;
                state.maybeCritical = -1;
                state.lastDamage2 = -1;
                resolvePendingDamage(state.pendingDamage2, 0);
                state.preAction = -1;
                return true;
            }
            if (candidateDamage2 !== -1) {
                state.pendingDamage2Enabled = false;
                state.lastDamage2 = candidateDamage2;
                state.pendingDamage2ConfirmUntil = now + DAMAGE_CONFIRMATION_MS;
                resolvePendingDamage(state.pendingDamage2, candidateDamage2);
                state.preAction = -1;
                return true;
            }
        } else if (confirmingDamage2) {
            if (candidateDamage2 !== -1 && state.lastDamage2 < candidateDamage2) {
                state.lastDamage2 = candidateDamage2;
                resolvePendingDamage(state.pendingDamage2, candidateDamage2);
            }
            if (nextActionDetected || now >= state.pendingDamage2ConfirmUntil) {
                clearPendingDamageConfirmation("damage2");
                return false;
            }
            return true;
        } else if (state.pendingDamage2 !== -1 && !state.pendingDamage2Enabled) {
            clearPendingDamageConfirmation("damage2");
        }
        return false;
    }

    function acceptCandidate(candidate, matches) {
        const {templateThreshold} = getActiveThresholds();
        // ano.png: preActionリセット、actionTaken=true、slept=false のみ
        if (candidate && candidate.kind === "ano") {
            state.preAction = -1;
            state.actionTaken = true;
            state.slept = false;
            return;
        }

        if (!candidate || candidate.kind !== "action") {
            const now = Date.now();
            const elapsed = now - state.lastDetectionAt;
            // C#移植: (currentTime - LastDetection) > 閾値 && lastHit1 == ""
            // lastHit1 == "" 相当 = mainスロットでテンプレートが閾値未満（未検出）
            const mainMatch = matches && matches.main ? matches.main : null;
            const noTemplateDetected = !mainMatch || mainMatch.score < templateThreshold;
            if (elapsed > 3000 && noTemplateDetected) {
                state.preAction = -1;
            }
            // C#移植: 一定時間行動未検出でsleptをリセット（C#は4秒、ここでは3秒に統一）
            if (elapsed > 3000) {
                state.slept = false;
            }
            // C#: else節でActionIndex==0ならActionTakenリセット
            if (state.actionIndex === 0) {
                state.actionTaken = false;
            }
            return;
        }

        // A confirmed つうこん follows the attack announcement. Keep its
        // original turn, slot and pending damage instead of adding a new action.
        if (state.reader && candidate.replaces != null && state.pendingDamage1Enabled) {
            const entry = state.history.at(-1);
            if (entry?.actionId === candidate.replaces && entry.damage < 0) {
                entry.actionId = candidate.actionId;
                entry.detail = candidate.detail;
                updateHistoryDamage(entry.turn, entry.slot - 1, entry.damage);
                return;
            }
        }
        // Registry candidates are edges, not per-frame template matches.
        if (!state.reader && candidate.actionId === state.preAction) {
            // 同一アクション検知中はタイマーをリセットしない
            // → nullが3秒続いたときだけpreActionがクリアされる
            // C#: action==preActionのとき ActionIndex==0ならActionTakenリセット
            if (state.actionIndex === 0) {
                state.actionTaken = false;
            }
            return;
        }

        state.preAction = candidate.actionId;
        state.lastDetectionAt = Date.now();
        state.lastModeHitAt = state.lastDetectionAt;

        const pendingSlotRef = (state.actionIndex << 12) | (state.turnIndex - 1);
        const damageChannel = getDamageChannel(candidate.actionId);
        state.pendingDamage1 = damageChannel === 1 || damageChannel === 2 ? pendingSlotRef : -1;
        state.pendingDamage2 = damageChannel === 2 ? pendingSlotRef : -1;
        state.pendingDamage1Enabled = damageChannel === 1 || damageChannel === 2;
        state.pendingDamage2Enabled = damageChannel === 2;
        state.lastDamage1 = -1;
        state.lastDamage2 = -1;
        state.pendingDamage1ConfirmUntil = 0;
        state.pendingDamage2ConfirmUntil = 0;

        if (!state.reader) applyTemplateActionEffects(candidate, pendingSlotRef);
        appendHistoryAction(candidate, damageChannel);
    }

    function applyTemplateActionEffects(candidate, pendingSlotRef) {
        // maybeCritical: 攻撃(敵)のとき記録
        if (candidate.actionId === ACTION_IDS.ATTACK_ENEMY || candidate.maybeCritical === true) {
            state.maybeCritical = pendingSlotRef;
        } else if (!candidate.detail?.includes("attack.png")) {
            state.maybeCritical = -1;
        }

        // daibougilyo: マダンテかつActionTaken未設定のとき設定
        if (candidate.actionId === ACTION_IDS.MAGIC_BURST && !state.actionTaken) {
            state.daibougilyo = true;
        }
        // 大防御確定でdaibougilyoリセット
        if (candidate.actionId === ACTION_IDS.DEFENDING_CHAMPION) {
            state.daibougilyo = false;
        }

        // Sleeping状態の設定
        if (candidate.actionId === ACTION_IDS.LULLAB_EYE) { // あやしいひとみ
            state.sleeping = true;
        }
        if (candidate.actionId === ACTION_IDS.SLEEPING) { // 眠っている！
            state.sleeping = true;
            state.slept = true;
        }
        if (
            candidate.actionId === ACTION_IDS.CURE_SLEEPING ||
            candidate.actionId === ACTION_IDS.TURN_SKIPPED
        ) { // 眠り回復/ターンスキップ
            state.sleeping = false;
            state.slept = true;
        }

        // 麻痺系slept
        if (
            candidate.actionId === ACTION_IDS.PARALYSIS ||
            candidate.actionId === ACTION_IDS.CURE_PARALYSIS
        ) {
            state.slept = true;
        }

        // ActionTaken設定が必要なaction
        const setsActionTaken = [
            ACTION_IDS.BUFF,
            ACTION_IDS.MAGIC_MIRROR,
            ACTION_IDS.DOUBLE_UP,
            ACTION_IDS.MULTITHRUST,
            ACTION_IDS.FULLHEAL,
            ACTION_IDS.CURE_SLEEPING,
            ACTION_IDS.TURN_SKIPPED,
            ACTION_IDS.SAGE_ELIXIR,
            ACTION_IDS.ELFIN_ELIXIR,
            ACTION_IDS.MAGIC_WATER,
            ACTION_IDS.SPECIAL_MEDICINE,
            ACTION_IDS.SONG,
            ACTION_IDS.FLEE,
            ACTION_IDS.PARALYSIS,
            ACTION_IDS.CURE_PARALYSIS,
            ACTION_IDS.ATTACK_ALLY,
            ACTION_IDS.SLEEPING,
            ACTION_IDS.DEAD
        ];
        if (setsActionTaken.includes(candidate.actionId)) {
            state.actionTaken = true;
        }
    }

    function appendHistoryAction(candidate, damageChannel) {
        normalizeDisplayPointer();
        const entry = {
            turn: state.turnIndex,
            slot: state.actionIndex + 1,
            displayTurn: state.displayTurnIndex,
            displaySlot: state.displayActionIndex + 1,
            actionId: candidate.actionId,
            detail: candidate.detail,
            score: candidate.score,
            damage: damageChannel ? -1 : 0
        };
        state.history.push(entry);
        advanceDisplayPointer();

        const limit = state.reader ? getTurnActionLimit(state.displayTurnActions, state.turnIndex) : 3;
        if (state.actionIndex + 1 >= limit) {
            state.actionIndex = 0;
            state.turnIndex += 1;
            state.actionTaken = false;
            state.daibougilyo = false;
            state.slept = false;
        } else {
            state.actionIndex += 1;
        }

        renderHistory();
        updateTurnChip();
        const bridge = new BattleEmulatorBridge();
        const sync = bridge.send({
            currentTurn: state.turnIndex,
            currentSlot: state.actionIndex + 1,
            history: state.history.map((item) => ({
                turn: item.turn,
                slot: item.slot,
                actionId: item.actionId,
                actionLabel: getActionLabel(item.actionId),
                detail: item.detail,
                damage: item.damage,
                target: item.target
            }))
        });
        setBridgeStatus(sync.key, sync.encoded);
    }

    function encodeBridgePayload(payload) {
        const json = JSON.stringify(payload);
        const bytes = utf8Encode(json);
        return base64UrlEncode(bytes);
    }

    function utf8Encode(text) {
        const bytes = [];
        for (let index = 0; index < text.length; index += 1) {
            let codePoint = text.codePointAt(index);
            if (codePoint > 0xffff) {
                index += 1;
            }
            if (codePoint <= 0x7f) {
                bytes.push(codePoint);
            } else if (codePoint <= 0x7ff) {
                bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
            } else if (codePoint <= 0xffff) {
                bytes.push(
                    0xe0 | (codePoint >> 12),
                    0x80 | ((codePoint >> 6) & 0x3f),
                    0x80 | (codePoint & 0x3f)
                );
            } else {
                bytes.push(
                    0xf0 | (codePoint >> 18),
                    0x80 | ((codePoint >> 12) & 0x3f),
                    0x80 | ((codePoint >> 6) & 0x3f),
                    0x80 | (codePoint & 0x3f)
                );
            }
        }
        return bytes;
    }

    function base64UrlEncode(bytes) {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let output = "";
        for (let index = 0; index < bytes.length; index += 3) {
            const a = bytes[index] ?? 0;
            const b = bytes[index + 1] ?? 0;
            const c = bytes[index + 2] ?? 0;
            const triple = (a << 16) | (b << 8) | c;
            output += alphabet[(triple >> 18) & 0x3f];
            output += alphabet[(triple >> 12) & 0x3f];
            output += index + 1 < bytes.length ? alphabet[(triple >> 6) & 0x3f] : "";
            output += index + 2 < bytes.length ? alphabet[triple & 0x3f] : "";
        }
        return output;
    }

    function decodeBase64Bytes(value) {
        // URL-safe Base64 を標準形式へ変換
        let normalized = value
            .replace(/-/g, "+")
            .replace(/_/g, "/")
            .replace(/\s+/g, "");

        // パディング補完
        while (normalized.length % 4 !== 0) {
            normalized += "=";
        }

        const binary = atob(normalized);
        const bytes = new Uint8Array(binary.length);

        for (let index = 0; index < binary.length; index++) {
            bytes[index] = binary.charCodeAt(index);
        }

        return bytes;
    }

    async function loadPackedVisionAssets() {
        const embeddedPack = getEmbeddedVisionAssetPack();
        if (embeddedPack) {
            return normalizeVisionAssetPack(embeddedPack);
        }
        const response = await fetch(VISION_ASSET_PACK_URL);
        if (!response.ok) {
            throw new Error(`asset pack missing: ${VISION_ASSET_PACK_URL}`);
        }
        return normalizeVisionAssetPack(await response.json());
    }

    function applyVisionAssetPack(assetPack) {
        state.assetPack = assetPack;
        state.modes = Array.isArray(assetPack.modes) ? assetPack.modes : [];
        state.activeMode = getModeById(state.modeId) || getModeById("identify") || state.modes[0] || null;
        if (state.activeMode) {
            state.modeId = state.activeMode.id;
        }
        state.activeThresholds = resolveModeThresholds(state.activeMode);
        state.activeMatchRois = resolveModeMatchRois(state.activeMode);
        state.activeRecognizedCrops = resolveModeRecognizedCrops(state.activeMode);
        state.activeTurnActions = resolveModeTurnActions(state.activeMode);
        if (!state.history.length) {
            resetDisplayTurnState();
        } else {
            state.historyActionColumnCount = Math.max(
                state.historyActionColumnCount || 1,
                getTurnActionColumnCount(state.activeTurnActions)
            );
            renderHistoryStructure(true);
        }
        syncVisionThresholdSliders();
        populateModeOptions();
    }

    async function ensureVisionAssetPackLoaded() {
        if (state.assetPackLoaded && state.assetPack) {
            return state.assetPack;
        }
        if (!state.assetPackPromise) {
            state.assetPackPromise = loadPackedVisionAssets().catch((error) => {
                console.error("vision asset pack load failed:", error);
                console.warn("vision asset pack load failed, using legacy fallback:", error);
                return normalizeVisionAssetPack(null);
            });
        }
        const assetPack = await state.assetPackPromise;
        applyVisionAssetPack(assetPack);
        state.assetPackLoaded = true;
        return assetPack;
    }

    function decodePackedMask(entry, assetPack) {
        const encoded = typeof entry.mask === "string" ? entry.mask : assetPack?.assets?.[entry.maskId];
        if (typeof encoded !== "string") {
            throw new Error(`asset mask missing: ${entry.file || entry.maskId || "unknown"}`);
        }
        return decodeBase64Bytes(encoded);
    }

    function normalizePackedTemplate(entry, assetPack) {
        return {
            slot: entry.slot,
            file: entry.file,
            width: entry.width,
            height: entry.height,
            maskBytes: decodePackedMask(entry, assetPack)
        };
    }

    async function loadTemplates(matcher, mode, assetPack) {
        const templatesBySlot = new Map();
        for (const entry of mode?.templates || []) {
            const template = await matcher.createTemplate(normalizePackedTemplate(entry, assetPack));
            if (!templatesBySlot.has(template.slot)) {
                templatesBySlot.set(template.slot, []);
            }
            templatesBySlot.get(template.slot).push(template);
        }
        return templatesBySlot;
    }

    function loadNumberTemplates(assetPack) {
        return (assetPack.numberTemplates || []).map((entry) => ({
            file: entry.file,
            digit: typeof entry.digit === "number" ? entry.digit : normalizeDigitFileName(entry.file),
            mask: {
                width: entry.width,
                height: entry.height,
                mask: decodePackedMask(entry, assetPack)
            }
        }));
    }

    function openGpuWarningDialog() {
        return new Promise((resolve) => {
            if (!ui.gpuWarningDialog) {
                resolve(false);
                return;
            }
            state.gpuWarningResolver = resolve;
            ui.gpuWarningDialog.hidden = false;
        });
    }

    function closeGpuWarningDialog(accepted) {
        if (ui.gpuWarningDialog) {
            ui.gpuWarningDialog.hidden = true;
        }
        const resolver = state.gpuWarningResolver;
        state.gpuWarningResolver = null;
        if (resolver) {
            resolver(accepted);
        }
    }

    async function createMatcher(options = {}) {
        const {
            warnOnCpuFallback = true,
            onWebGpuLost = null
        } = options;
        if (navigator.gpu) {
            try {
                const matcher = new WebGpuTemplateMatcher({onLost: onWebGpuLost});
                await matcher.init();
                ui.engine.textContent = "WebGPU";
                state.matcherKind = "webgpu";
                setStatus("visionStatusReady");
                return matcher;
            } catch (error) {
                console.error("WebGPU matcher init failed:", error);
                console.warn("WebGPU matcher unavailable, falling back to CPU:", error);
                if (warnOnCpuFallback) {
                    const proceed = await openGpuWarningDialog();
                    if (!proceed) {
                        const abortError = new Error("cpu fallback declined");
                        abortError.name = "AbortError";
                        throw abortError;
                    }
                }
            }
        }
        const matcher = new CpuTemplateMatcher();
        await matcher.init();
        ui.engine.textContent = "CPU";
        state.matcherKind = "cpu";
        setStatus("visionStatusFallback");
        return matcher;
    }

    async function recoverWebGpuMatcher() {
        if (state.gpuRecoveryInProgress || !state.stream || state.matcherKind !== "webgpu") {
            return;
        }
        state.gpuRecoveryInProgress = true;
        window.whiteScreenTimer?.sync();
        state.loopToken += 1;
        try {
            await ensureVisionAssetPackLoaded();
            const matcher = await createMatcher({
                warnOnCpuFallback: false,
                onWebGpuLost: recoverWebGpuMatcher
            });
            state.matcher = matcher;
            state.templatesBySlot = await loadTemplates(matcher, getActiveMode(), state.assetPack);
            state.lastFrameAt = 0;
            state.lastFpsAt = 0;
            state.processedFrames = 0;
            if (state.stream) {
                setStatus(state.matcherKind === "webgpu" ? "visionStatusWatching" : "visionStatusFallback");
                startLoop();
            }
        } catch (error) {
            console.error("WebGPU matcher recovery failed:", error);
            console.warn("WebGPU matcher recovery failed:", error);
            state.matcher = null;
            state.matcherKind = "";
            state.templatesBySlot = new Map();
            setStatus("visionStatusError");
        } finally {
            state.gpuRecoveryInProgress = false;
            updateDetachButton();
        }
    }

    async function populateCameras() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
            throw new Error("media devices unavailable");
        }
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cameras = devices.filter((device) => device.kind === "videoinput");
        ui.cameraSelect.innerHTML = "";
        cameras.forEach((camera, index) => {
            const option = document.createElement("option");
            option.value = camera.deviceId;
            option.textContent = camera.label || `camera-${index + 1}`;
            ui.cameraSelect.appendChild(option);
        });

        // ここを追加
        const obsCamera = cameras.find((camera) =>
            camera.label.toLowerCase().includes("obs virtual camera")
        );
        if (obsCamera) {
            ui.cameraSelect.value = obsCamera.deviceId;
        }

        if (!cameras.length) {
            const option = document.createElement("option");
            option.value = "";
            option.textContent = "camera unavailable";
            ui.cameraSelect.appendChild(option);
        }
    }

    async function requestCameraPermission() {
        ui.permissionButton.disabled = true;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {width: {ideal: BASE_WIDTH}, height: {ideal: BASE_HEIGHT}}
            });
            stream.getTracks().forEach((track) => track.stop());
            await populateCameras();
            setStatus("visionStatusReady");
        } catch (error) {
            setStatus("visionStatusError");
            console.error("camera permission error:", error);
        } finally {
            ui.permissionButton.disabled = false;
        }
    }

    async function connectCamera() {
        ui.connectButton.disabled = true;
        try {
            const whiteDebugOnly = new URLSearchParams(location.search).has("whiteDebug");
            const deviceId = ui.cameraSelect.value;
            const constraints = {
                audio: false,
                video: deviceId
                    ? {deviceId: {exact: deviceId}, width: {ideal: 1920}, height: {ideal: 1080}}
                    : {width: {ideal: 1920}, height: {ideal: 1080}}
            };
            if (state.stream) {
                state.stream.getTracks().forEach((track) => track.stop());
                state.stream = null;
            }
            state.detached = false;
            updateDetachButton();
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            state.stream = stream;
            ui.video.srcObject = stream;
            await ui.video.play();
            await populateCameras();
            if (whiteDebugOnly) {
                setStatus("visionStatusWatching");
                window.whiteScreenTimer?.sync(true);
                return;
            }
            await ensureVisionAssetPackLoaded();
            if (!state.matcher) {
                state.matcher = await createMatcher({
                    warnOnCpuFallback: !state.reader,
                    onWebGpuLost: recoverWebGpuMatcher
                });
            }
            state.reader?.reset();
            updateEngineLabel();
            state.templatesBySlot = await loadTemplates(state.matcher, getActiveMode(), state.assetPack);
            state.numberTemplates = loadNumberTemplates(state.assetPack);
            state.lastFrameAt = 0;
            state.lastFpsAt = 0;
            state.processedFrames = 0;
            setBridgeStatus("visionBridgeReady", ui.encodedPayload.value);
            setStatus("visionStatusWatching");
            updateDetachButton();
            startLoop();
        } catch (error) {
            console.error("camera connection failed:", error);
            if (state.stream) {
                state.stream.getTracks().forEach((track) => track.stop());
                state.stream = null;
            }
            state.detached = false;
            ui.video.srcObject = null;
            if (error && error.name === "AbortError") {
                setStatus("visionStatusIdle");
                setBridgeStatus("visionBridgeIdle", "");
                return;
            }
            state.matcher = null;
            state.matcherKind = "";
            state.templatesBySlot = new Map();
            ui.engine.textContent = "";
            setStatus("visionStatusError");
            setBridgeStatus("visionBridgeIdle", "");
        } finally {
            ui.connectButton.disabled = false;
            updateDetachButton();
        }
    }

    function readMessagePixels() {
        const {x, y, w, h} = VisionNew.crop;
        return processingContext.getImageData(x, y, w, h).data;
    }

    function startLoop() {
        state.loopToken += 1;
        const token = state.loopToken;
        const runFrame = async (now, mediaTime) => {
            if (token !== state.loopToken || !state.stream || !state.matcher || state.detached) {
                return;
            }
            const targetInterval = 1000 / getScaledFpsTarget();
            if (!state.lastFrameAt || now - state.lastFrameAt >= targetInterval) {
                state.lastFrameAt = now;
                try {
                    drawProcessingFrame(ui.video);
                    updateNumberWhiteDebug(now);
                    const mode = getActiveMode();
                    const {actionThreshold} = getActiveThresholds();
                    const message = state.reader?.readFrame(readMessagePixels(), mediaTime);
                    const matches = message ? message.matches : await state.matcher.match(processingCanvas, state.templatesBySlot);
                    if (token !== state.loopToken || state.detached) {
                        return;
                    }
                    if (mode !== getActiveMode()) {
                        queueLoop(runFrame);
                        return;
                    }
                    if (message?.entrance) startOcrBattle();
                    state.lastMatches = matches;
                    const damageReadings = message ? message.damageReadings : recognizePendingDamageValues();
                    state.lastDamageReadings = damageReadings;
                    updateVisionImageDebug(now);
                    updateMatchCards(matches, message?.text);
                    drawOverlay(matches, damageReadings);
                    if (maybeReturnToIdentifyMode(matches)) {
                        updateFps(now);
                        queueLoop(runFrame);
                        return;
                    }
                    const candidate = message ? message.candidate : pickCandidate(matches);
                    const nextActionDetected = candidate && candidate.kind === "action" && candidate.score >= actionThreshold;
                    if (handlePendingDamages(matches, damageReadings, nextActionDetected)) {
                        updateFps(now);
                        queueLoop(runFrame);
                        return;
                    }
                    if (candidate && candidate.score < actionThreshold) {
                        updateFps(now);
                        queueLoop(runFrame);
                        return;
                    }
                    if (candidate && candidate.kind === "mode") {
                        await setVisionMode(candidate.modeId, {reset: true, syncEmulator: true, clearActions: true});
                        updateFps(now);
                        queueLoop(runFrame);
                        return;
                    }
                    if (!maybeResetFromCombo(candidate)) {
                        acceptCandidate(candidate, matches);
                    }
                } catch (error) {
                    console.error("vision matcher error:", error);
                    if (!state.reader && state.matcherKind === "webgpu") {
                        await recoverWebGpuMatcher();
                        return;
                    } else {
                        setStatus("visionStatusError");
                        return;
                    }
                }
                updateFps(now);
            }
            queueLoop(runFrame);
        };
        queueLoop(runFrame);
    }

    function queueLoop(callback) {
        if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
            ui.video.requestVideoFrameCallback((_, meta) => callback(
                meta.expectedDisplayTime || performance.now(), meta.mediaTime ?? ui.video.currentTime
            ));
        } else {
            window.requestAnimationFrame(now => callback(now, ui.video.currentTime));
        }
    }

    function syncLanguage() {
        state.lang = document.documentElement.dataset.lang || "ja";
        populateModeOptions();
        updateEngineLabel();
        setStatus(state.statusKey);
        setBridgeStatus(state.bridgeStatusKey, ui.encodedPayload.value);
        updateDetachButton();
        setNumberWhiteDebugPlaceholder();
        refreshVisionImageDebugPanel();
        renderHistory();
    }

    function openResetDialog() {
        if (state.becameActive) {
            scheduleMovementSafety();
        }
        ui.resetDialog.hidden = false;
    }

    function closeResetDialog() {
        ui.resetDialog.hidden = true;
    }

    function initEvents() {
        ui.permissionButton.addEventListener("click", () => {
            requestCameraPermission();
        });
        ui.connectButton.addEventListener("click", () => {
            connectCamera();
        });
        ui.detachButton?.addEventListener("click", () => {
            if (isPointerUnsafe()) {
                scheduleMovementSafety();
                return;
            }
            setVisionDetached(!state.detached);
        });
        ui.resetButton.addEventListener("click", () => {
            openResetDialog();
        });
        window.addEventListener("vision-emulator-change", () => {
            if (!state.reader) return;
            // Selecting the detected boss also fires this event synchronously.
            if (state.reader.profile && state.reader.profile === VisionNew.getBoss(window.getVisionBattleEmulator?.())) return;
            setVisionMode("ocr").catch(error => console.error("OCR profile change failed:", error));
        });
        ui.modeSelect?.addEventListener("change", (event) => {
            setVisionMode(event.target.value, {reset: true, syncEmulator: true}).catch((error) => {
                console.error("vision mode change failed:", error);
            });
        });
        ui.debugExportButton.addEventListener("click", () => {
            downloadRecognizedMatchCrops();
        });
        ui.resetCancel.addEventListener("click", () => {
            closeResetDialog();
        });
        ui.resetConfirm.addEventListener("click", () => {
            closeResetDialog();
            resetConsoleState({clearActions: true});
        });
        ui.gpuWarningCancel?.addEventListener("click", () => {
            closeGpuWarningDialog(false);
        });
        ui.gpuWarningStart?.addEventListener("click", () => {
            closeGpuWarningDialog(true);
        });
        ui.gpuWarningDialog?.addEventListener("click", (event) => {
            if (event.target === ui.gpuWarningDialog) {
                closeGpuWarningDialog(false);
            }
        });
        navigator.mediaDevices?.addEventListener?.("devicechange", () => {
            populateCameras().catch((error) => {
                console.error("camera list refresh failed:", error);
            });
        });
        ui.copyMarkdown?.addEventListener("click", (event) => {
            event.preventDefault();
            if (!state.history.length) return;
            const text = historyToMarkdown();
            if (typeof copyText === "function") copyText(text);
        });
        ui.copyCsv?.addEventListener("click", (event) => {
            event.preventDefault();
            if (!state.history.length) return;
            const text = historyToCsv();
            if (typeof copyText === "function") copyText(text);
        });
        ui.applyFormatButton?.addEventListener("click", () => {
            const [h, m, s] = getBattleStartTime();
            const formatText = buildConsoleCommand(state.history, h, m, s);
            if (!formatText.trim()) {
                return;
            }
            if (typeof window.applyVisionBattleFormat === "function") {
                const target = state.reader && getOcrEmulator();
                const applied = window.applyVisionBattleFormat(formatText, {
                    battleEmulator: state.reader ? target?.id || target?.branch : getActiveMode()?.battleEmulator || null
                });
                if (applied) state.lastVisionInput = formatText;
            }
        });
        ui.numberWhiteDebugToggle?.addEventListener("change", () => {
            state.lastNumberWhiteDebugAt = 0;
            if (!ui.numberWhiteDebugToggle.checked && ui.numberWhiteDebugOutput) {
                ui.numberWhiteDebugOutput.value = "";
                updateNumberWhiteDebugSummary(null);
            }
        });
        ui.numberWhiteDebugCopy?.addEventListener("click", () => {
            const text = ui.numberWhiteDebugOutput?.value || "";
            if (text && typeof copyText === "function") {
                copyText(text);
            }
        });
        ui.imageDebugToggle?.addEventListener("change", () => {
            setVisionImageDebugEnabled(ui.imageDebugToggle.checked);
        });
        ui.historyBody?.addEventListener("click", (event) => {
            const cell = event.target.closest?.("[data-vision-field='damage']");
            if (cell && ui.historyBody.contains(cell)) {
                beginDamageEdit(cell);
            }
        });
        ui.historyBody?.addEventListener("keydown", (event) => {
            if (event.target.matches?.("[data-vision-damage-input]")) {
                handleDamageEditKeydown(event);
                return;
            }
            const cell = event.target.closest?.("[data-vision-field='damage']");
            if (cell && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                beginDamageEdit(cell);
            }
        });
        ui.historyBody?.addEventListener("input", handleDamageEditInput);
        ui.historyBody?.addEventListener("focusout", handleDamageEditFocusout);
        window.addEventListener("blur", () => {
            blurActiveDamageInput();
        });
        const observer = new MutationObserver(() => {
            syncLanguage();
        });
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-lang"]
        });
    }

    async function init() {;
        state.activeMode = null;
        state.lastModeHitAt = Date.now();
        window.whiteScreenTimer?.attach({
            video: ui.video,
            isActive: () => Boolean(state.stream
                && (state.matcher || new URLSearchParams(location.search).has("whiteDebug"))
                && !state.detached && !state.gpuRecoveryInProgress),
            getRect: () => computeSourceRect(ui.video)
        });
        window.setVisionTurnActionCounts = setVisionTurnActionCounts;
        window.setVisionTurnActionCountsForMode = (oddOrDefinition, even, ally = 1) =>
            setVisionTurnActionCounts(oddOrDefinition, even, ally, {persistReset: true});
        window.getVisionTurnActionCounts = () => ({...(state.displayTurnActions || DEFAULT_TURN_ACTIONS)});
        // Make OCR selectable before camera permission or template download.
        state.modes = normalizeVisionAssetPack(null).modes.filter(mode =>
            mode.id === "identify" || mode.id === "ocr");
        populateModeOptions();
        updateTurnChip();
        renderHistory();
        setNumberWhiteDebugPlaceholder();
        if (ui.applyFormatButton) {
            ui.applyFormatButton.disabled = true;
        }
        updateDetachButton();
        initMovementSafety();
        initEvents();
        try {
            if (navigator.mediaDevices?.getUserMedia) {
                setStatus("visionStatusIdle");
            }
            await populateCameras();
            if (new URLSearchParams(location.search).has("whiteDebug")) {
                await connectCamera();
            }
        } catch (error) {
            console.error("initial camera list load failed:", error);
            setStatus("visionStatusIdle");
        }
    }

    init();
})();
