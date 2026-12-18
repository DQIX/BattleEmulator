# ゲルニック camera 分岐・総当たり・探索改修（2026-10-01）
## 対象
本体は `C:\Users\owner\Documents\tunnelworkspace\br\BattleEmulator`。今回の目的は、camera分岐を含むゲルニック総当たりの高速化と、300〜1500ms帯を想定した探索改善である。
## 総当たり
`BattleEmulator::CameraContinuation` を使い、1ターンの戦闘処理を一度だけ進めた後、必要になったcamera候補だけを同じcamera直前状態から評価する。戦闘計算・camera計算そのものは既存 `Main` / `camera::Main` を使い、独自近似へ置換しない。
`BruteForceObservationMatcher` は観測不一致を可能な限りcamera処理前に落とし、必要になった境界でのみ actor × param5 を展開する。幅上限によるseed候補の無言切捨ては行わず、完全一致stateだけを統合する。
## 探索
勝利条件は主人公生存かつ敵3slotのHPが0。同じ安全性の勝利候補では、未確認の分岐でユーザーに確認する回数を `BattleResult.position` や装備変更回数より先に最小化する。候補数や再生回数ではなく、確認が必要なターン単位で数える。
探索・総当たりとその再生では、ターン先頭の `1100` や後続の `1111` を今回の `row+4` の観測値とみなさない。セットアップ中の `021E2904` による明示書き込みは既知のまま、未確定の行が実際に読まれたときだけ分岐する。通常のトレースは従来どおり。
探索内部では勝利まで先読みするが、公開する表と `GENE` は最初の未確認ターンの直前まで。`CAMERA_BOUNDARY` で確認を求め、未実行ならカメラ仮説を除いた `NEXT_INPUT` だけを提示する。回帰確認は `python3 tests/gerunikku_row4.py <Release版gerunikkuのパス>`。
装備あり／素手を探索対象に含め、装備変更回数は実際に変更が成立した箇所で数える。
探索予算の既定値は1500ms。CLIの既存milliseconds引数で300〜1500ms帯を評価できる。WASM専用の新しい設定・保護exportは追加しない。
## debug.h の DEBUG3（引数なし）
`main.cpp` 末尾の `time1` と `actions` を指定して実行する。確認回数の少ない勝利経路を優先する。ターン T のカメラが未確定なら T の戦闘行まで表示し、全候補で選択可能かつ生存できる T+1 の共通手を1回だけ実行する。探索は各候補で同じ入力を試し、最も不利な候補での戦況も評価する。全候補の最終勝利を保証するものではない。

`dumpTable` は、T+1 の行動順・ダメージ・主人公の残りHPごとに `├── [1]`、`└── [2]` のように表示する。`observations[] = {2, 1, 0}` なら最初の実測は2番、次は1番、0で次の選択待ち。表示が同じ候補はすべて保持し、1種類しかなければ番号を消費せず次の共通手を探す。番号の再現性のため引数なし DEBUG3 は時間ではなく固定回数のビーム探索を使う。seedや初期行動を変えたら配列を `{0}` に戻す。

## CLI での分岐再現（補助）
`--debug3 0x3ebb94 300` では最初の未確認ターンの `DEBUG3_OPTION` を表示する。既存の actor × param5 を評価し、完全一致した状態だけを統合する。`selected=1` は探索の選択であって実機での確定ではない。`NEXT_INPUT` は仮説を含まない実操作用なので、再現には `DEBUG3_OPTION` の `packed` を使う。

- `--debug3 0x3ebb94 0 71:1`：1ターンだけ調べる。`0` は入力列の再生のみ。
- `--debug3 0x3ebb94 0 73799`：1ターン目を actor=0, param5=0 に固定して再生。`DEBUG3_BRANCH` の `fixed=1` を確認する。
- `--debug3 0x3ebb94 300 73799`：固定した続きから探索し、次の未確定分岐で止まる。
- `DEBUG3_GENE` の数列を丸ごと `--debug3 <同じseed> 0` の後ろに渡すと、条件付き経路全体を固定再生できる。初期位置を指定していたら同じ `--initial-position` を使う。通常の `--search` ではこの数列を出力せず、packed 値を渡しても観測済みとはみなさない。

## seed入力
初期seedの入口は既存経路を維持する。フロントエンドではUI入力文字列を `parseInput()` し、先頭の時刻部分からseed探索範囲を作り、総当たりで一意になったseedを既存Searchへ渡す。
seedを別の新規API引数として再投入する経路は追加しない。
## WASM API
既存exportのみを維持する。
`wasm_prepare_input`
`wasm_get_last_error`
`wasm_bruteforce_range`
`wasm_get_turn_processed`
`wasm_get_found_seeds`
`wasm_search_dump`
今回追加してしまった未承認のWASM保護・観測用exportは全て撤去した。
## 実行確認
`issue.txt` の現指示に従い、今回の修正後ビルド、ROM実測、benchmarkは実行していない。速度倍率や複数seedでの一致は未測定であり、静的差分確認のみ。
