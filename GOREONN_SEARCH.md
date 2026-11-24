# ゴレオン：実エミュレータ駆動の1500ms探索
## 最適化対象
既存 `BattleResult.position` を第一目的として最小化し、同じ `position` なら実際の装備変更回数を最小化する。`position` は記録された行動イベントの累積数であり、ターン数や乱数カーソルを代用しない。既存prefixは再生して固定し、その直後の状態から探索する。敵HP・MP・装備・テンション・状態異常などは正規 `BattleEmulator::Main` の出力をそのまま使用する。
## 採用アルゴリズム
ガドンゴ等の装備対応ビーム、レオコーンの実攻撃先読み、病魔等の段階拡幅・末尾修復を組み合わせたanytime portfolio。小幅48のビームから開始して勝利列を確保し、幅128～8192を複数の評価関数で繰り返す。探索枠は即時評価だけでなく、低イベント数状態とテンション段階ごとの枠にも割り当てる。短い決着には実遷移のイベント数制限DFSも最大65ms投入する。さらに、実エミュレータを使った短い「ためる→さみだれづき」などの先読みと、既存勝利列の末尾再探索を行う。全探索、DFS、ビームを一律に禁止せず、問題の深さと時間制限に応じて併用する。
近似ダメージやテンション評価は**候補の並び順のためだけ**に使用し、実戦闘状態や実ダメージは変更しない。ダメージの楽観上限による枝刈りや、誤った最短性証明・即時終了は使用しない。時間制限内に見つかった候補は毎回、初期状態から固定prefixを含めて再生し、敵HP0・状態・`position`・装備変更回数が一致したときだけ採用する。1500ms内にすべての入力で世界最短を保証するものではないので、**最短性未証明**をログへ明記する。
## 戦術と合法手
主戦術はテンション蓄積、すてみ、さみだれづき。探索の行動候補には既存の通常攻撃、防御、スカラ、ベホイミ、特やくそう、まほうのせいすい、逃げるを含める。さみだれづきは槍装備かつMP4以上、ベホイミはMP4以上、スカラはMP3以上のときだけ**探索側**で合法と判定する。装備変更はターン開始時にだけ行い、同ターンにさみだれづきを使用できる。装備あり攻撃力306、素手161。装備変更の履歴は本来の味方行動イベントにフラグを付け、別イベントとして増加させない。
## 変更範囲
`BattleEmulator.cpp/.h` には上記装備切替・攻撃力再計算・装備変更フラグ・フラグ分離に必要な差分だけを加えた。MPチェック、さみだれの合法判定、探索スコア、追加観測は `BattleEmulator.cpp` に加えていない。新探索は `GoreonnSearch.cpp/.h`。`main.cpp` では通常・DEBUG3・既存のWASM exportを共通の探索へ接続する。`CMakeLists.txt` と `webassembly/build.sh` で新ソースをビルド対象へ追加し、WASMスタック設定は2MiB。C++テストコード・サニタイザを追加していない。
## 実測（Linux GCC Release、2026-11-24）
単回測定のため所要時間は実行環境に依存する。いずれも既存の実行入口で実行し、勝利列の一括再生が一致した。
| seed | prefix | 入力条件 | position | 装備変更 | elapsed_ms | 結果 |
|---|---|---|---:|---:|---:|---|
| `0x6b9778a6` | `30,62` | 標準 | 13 | 2 | 1481.18 | 敵HP0、検証成功 |
| `0x6b9778a6` | `30,62` | 敵HP1 | 5 | 0 | 1480.30 | 3ターン目撃破 |
| `0x6b9778a6` | `30,62,62` | 敵HP100 | 7 | 0 | 1480.45 | 4ターン目撃破 |
| `0x6b9778a6` | なし | 味方MP0 | 13 | 0 | 1480.71 | 魔法の聖水を使用 |
| `0x6b9778a6` | なし | 味方HP20 | 15 | 0 | 1480.93 | 特やくそうを使用 |
`30,62` からの最良行動列は `30,62,65598,33,62,62,34`。`65598` は素手への変更＋ためる、次の `33` で槍を再装備＋すてみ。最終さみだれづきで敵を撃破する。同じ入力での旧Enhanced A*は `position=15`、新方式は `position=13`。同じ `position` の装備変更数を少なくできる候補がないか、探索時間内は継続して探す。
通常CLIから `0 57 42 b t63 at 183 h 0 t0 at at p at 0` を受け付け、既存のseed総当たりにより `0x6b9778a6` の1件に絞り、固定prefix6手から `position=15`・装備変更0・敵HP0を確認済み。
## 実行方法
```sh
cmake -S . -B build-debug -DCMAKE_BUILD_TYPE=Release -Ddebug3=ON
cmake --build build-debug --config Release --target ebe_lv21_v2
./build-debug/ebe_lv21_v2 --seed 0x6b9778a6 --prefix 30,62
./build-debug/ebe_lv21_v2 --seed 0x6b9778a6 --prefix 30,62 --enemy-hp 1
./build-debug/ebe_lv21_v2 --seed 0x6b9778a6 --prefix 30,62,62 --enemy-hp 100
./build-debug/ebe_lv21_v2 --seed 0x6b9778a6 --prefix "" --ally-mp 0
cmake -S . -B build-normal -DCMAKE_BUILD_TYPE=Release -Ddebug3=OFF
cmake --build build-normal --config Release --target ebe_lv21_v2
./build-normal/ebe_lv21_v2 0 57 42 b t63 at 183 h 0 t0 at at p at 0
bash webassembly/build.sh --branch goreonn_new_arugo
```
## WASM確認範囲
`webassembly/build.sh` のshell構文、ソース一覧、export指定、`-sSTACK_SIZE=2097152` を確認した。以前のnative export経路の実行記録はあるが、今回の更新版の実WebAssemblyコンパイル・ブラウザ動作は **未確認**。この実行環境には `emcc` がなく、WASM生成・実行を成功したとは記載しない。