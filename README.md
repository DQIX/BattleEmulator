## dq9BattleEmulatorCollection.cpp

dq9のRTA用バトルエミュレーター  


## how to build
Please build with [jetBrains clion](https://www.jetbrains.com/ja-jp/clion/) using cmake, ninja, or mingw.  
[jetBrains clion](https://www.jetbrains.com/ja-jp/clion/)のデフォルト設定(mingw)向けで作られています。なのでclionとかいうペイウォールさえ突破できればビルドできます。  

[稀に不安定なバージョンを無料で使えたりする](https://www.jetbrains.com/ja-jp/clion/nextversion/)ので、それでビルドするのはありかもしれません。ストレージめっちゃ食うけど

## burudoga_v9_new_arugo

本番用の `burudoga_lv2_tate_soldier`（Lv2・兵士の剣・盾あり・聖水1個・薬草3個）で、初手を装備攻撃に固定して50戦を集計する例：

```sh
cmake -S . -B build-lv2-soldier -DCMAKE_BUILD_TYPE=Release
cmake --build build-lv2-soldier --config Release --target burudoga_lv2_tate_soldier
./build-lv2-soldier/burudoga_lv2_tate_soldier --benchmark
```

通常は `CMakeLists.txt` で手動指定した本番用と旧5ターゲットを生成する。`burudoga_lv2_tate` は従来どおり扇・盾あり・薬草7個。`-DBURUDOGA_ALL_MODES=ON` で `BurudogaModes.txt` の全24構成の自動生成に切り替わる（この場合はLv2の兵士の剣も薬草の既定値は7個）。

- レベル：`lv1` / `lv2` / `lv3` / `lv4`（省略時Lv4）
- 武器：`ougi`（扇＋9）/ `heisi`（兵士の剣＋13）/ `dou`（どうのつるぎ＋7）。省略時はLv1・2が扇、Lv3・4が兵士の剣。
- 盾：`tate`（守備力＋3）/ `no_tate`（省略時は盾なし）
- 聖水：`-Dno_seisui=ON` で全レベル使用禁止。未指定または `-Dno_seisui=OFF` ならLv1〜4で各1個。`--benchmark` の `waterLimit` に有効な上限が出る。
- 薬草：コンパイル時に `-Dyakusou=N` で探索開始後に使える個数の上限を指定する。探索前の固定行動で使った薬草は上限に含めず、`-Dyakusou=0` でも固定行動では使用できる。未指定または `-Dyakusou=` はモード既定値。`--benchmark` の `herbLimit` に有効な上限が出る。

例えば `-Dlv2=ON -Dheisi=ON -Dtate=ON -Dyakusou=4 -Dno_seisui=ON` はLv2・兵士の剣・盾あり・薬草4個・聖水なし。薬草・聖水の2フラグは `webassembly/build.sh` にも渡せる。

レベル・武器・盾のどれかを指定すると、手動指定や全24構成に代わり `burudoga` だけを生成する。各区分で複数を有効にすると `static_assert` でコンパイルを拒否する。薬草・聖水の指定は本番用を含む全ターゲットに優先する。CMakeの設定はキャッシュされるので、切替時は前の指定を解除するか別のビルド先を使う。

WebAssemblyは `bash webassembly/build.sh` でLv2・兵士の剣・盾あり・薬草3個の聖水あり／なし2構成と、Lv4・兵士の剣の盾あり／なし2構成を出力する。聖水なしのIDは `burudoga_lv2_tate_soldier_no_seisui`。`-Dno_seisui` を明示した場合は指定した所持数のみを出力する。Lv2の薬草3個はLv4には適用しない。`--all-modes` はLv4の扇・どうのつるぎを除く20構成を各モードの既定値でビルドする。Lv4の扇・どうのつるぎはCMake専用。明示した薬草・聖水フラグは全出力に優先する。

日本版 `data/prm/level6.bin` の旅芸人の値に、既存ルートのHP＋3・守備力＋6と選択した装備を反映する。戦闘開始時の使用可能MPはLv1・2が0、Lv3・4が6（ホイミ3回分）。薬草の既定値はLv1・2と全レベルの扇で7個、Lv3・4の兵士の剣とどうのつるぎで0個。扇は探索開始後の薬草使用数を最小化してから最短手順を選ぶ。

`--benchmark` は `0x029d6394` から連続50シードを使う。`meanTurns` は初手を含めた勝利時のみの平均。薬草（`Herbs`）とホイミ（`Heals`）は、勝利時の実行記録から使用回数の合計・平均・最小・最大と、使用可能な上限まで使った戦闘数（`atLimit`）を集計する。使用0回の勝利も平均・最小に含む。`incomplete` は時間切れなどで探索が完了しなかった件数。

[50戦比較一覧（CSV）](burudoga_benchmark.csv) は同じ行の左側が聖水1個、右側が聖水なし。兵士の剣は薬草上限0〜7個を個別にビルドし、他の武器は既定値で測定。`—` は勝利なしで集計対象外。

## branches
ブランチ紹介

### yo2
イシュダルの旅芸人レベル11 一人旅RTA装備用バトルエミュです。このブランチは最新のバグパッチが適応されています。  
デフォルトで総当たりモードになってたりなかったりします。総当たりモードにするには、debug.hのフラグを全て折ってください。   
i7 6700kでは総当たり(+-1.5秒)に0.3秒かかります。最新のcpuだと0.15秒程度しかかからないらしいです(最適化で爆速化に成功した)  

#### 引数解説
```
0 3 48 18 10 9 18 10 17 17 18 10 h 
```

- 1個目: X時間 (戦闘開始時の画面がひねるエフェクトが発生した時のリアルタイムタイマー、ライブスピリットとの誤差-15秒+-1秒想定です。)  
- 2個目: Y分  
- 3個目: Z秒  
- 4個目以降: ダメージ値。0ダメージの場合入力せず、ホイミはhです。

※2時間15分を越えるとバグって絶対に特定できない仕様があります。どちらかというとバグですが、あんまり影響ないのであえて放置します。  


### Q
VS版を実行しようとすると`VCRUNTIME140.dll`がなんちゃらって言われて動かないんだけど

### A
これを入れてください。virtual studio 22(MsBuild)でビルドしたc++実行可能バイナリはこれないと動きません。
mingw版(非公開)を実行する場合不要です。
```
https://aka.ms/vs/17/release/vc_redist.x64.exe
```


https://github.com/DaisukeDaisuke/dq9BattleEmulatorCollection.cpp/tree/yo2


### buru_BruteForce

ブルドーガのバトルエミュレーターです。yo2では修正されたバグを何個か抱えてますが、動作に問題ないので放置してます。  
レベル1討伐とかで役に立つのに完全にリアルタイムタイマーとの誤差特定用になってます。  

https://github.com/DaisukeDaisuke/dq9BattleEmulatorCollection.cpp/tree/buru_BruteForce


### 追加要件

- 許可なく自作発言禁止(自作発言は一部の人のみ許可しています)
- これを使用したことによる実行したコンピーターやds、またはバグなどのミスによる不利益、損傷、または意図した通りに動作するかどうかについては一切保証せず、現状のままでの提供になります。これはバグ報告を制限するものではなく、自由にissueで報告することができます。
  - また、mingw版は悪意のあるプログラムと誤検知されるため配布する予定はありません。フォークしてvs版をGithub Actionsでビルドするか、クローンしてclionを使って各自でビルドしてください。
  - exeをVenusTotalにかけるなど、万全を期していますが、vs版や、mingw版(非公開)を実行した場合、プログラムに悪意のあるプログラムが混じっている可能性があることに同意することとします。
