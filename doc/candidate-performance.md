# 候補選択の性能と再現性

## 変更した範囲

基準は `215f396` である。次問選択と誤答候補の選択では、全候補をshuffleした後に先頭の1件しか使っていなかった。通常の誤答生成には、同じ状態の `remaining()` をwhile条件と本体で2回filterする箇所もあった。

次の3点を変更した。

1. `shuffledFirst` で全shuffleの先頭と最終乱数状態だけを求める。sessionの候補、正答variant、誤答候補の選択に使う。表示する選択肢全体のshuffleは維持する。
2. 誤答を追加するループでremaining集合を1回だけ作り、その結果を選択に渡す。usedText、usedRows、最近の概念、混同候補の優先順位は変更しない。
3. candidateIdsとunseenConceptsの集合は必要な通常studyの分岐内で作る。testと明示retryでは使わないschedule索引の全件走査も行わない。

新しい永続cache、設定、保存DTO、DB version、時刻・乱数の入力は追加しない。新規・復習・補修の配分、due待ち、再挑戦、groupField、listkeyの解釈は維持する。

## 乱数の互換性

既存のinside-out shuffleで先頭が変わるのは、新要素の挿入先が0のときだけである。`shuffledFirst` も同じ入力順で同じ回数の `drawRandom` を呼び、`floor(value * length) === 0` の要素を保持する。先頭が決まっても途中で乱数消費を打ち切らない。n候補ならn回消費し、全shuffleと同じ最終状態を返す。

空入力はNone、undefined自体が要素の場合はSome(undefined)として区別する。補助的な保持量はO(1)だが、時間はO(n)のままである。draw結果やOptionの短命objectがすべてなくなる変更ではない。全体には候補filterなどのO(n)配列も残る。

unitでは空配列から20,000要素まで、境界seed、1,000通りのseed、同値・重複・undefined要素を含む入力で、全shuffleとの参照同一性と最終状態を比較する。通常の誤答生成では、時間閾値を使わず、誤答poolからremaining等を作るfilterの延べ入力数を計数し、同じ集合を二重に作らないことを確認する。test/retryではschedule読取が0、候補のconcept読取が集合サイズに比例しないことも検査する。

## 測定条件

Windows、Node 24.14.1で、採取済みの公開16題庫と、100 / 1,000 / 5,000 / 20,000行の合成題庫を使った。実題庫は6〜137候補、合成題庫は1行1候補・すべて異なる答えとした。外部配信元や利用者のDBへのアクセスは行わない。

旧random・quiz-engine・sessionをgitからtmpへ複写し、その他の同一core moduleを参照するようimport先だけを変更した。各条件3seed、最大30回のnextQuestionを旧版・変更後で交互の順番に実行する。合成題庫ではtest、通常study、due・混同を混ぜたstudy、明示retryを比較した。正答、誤答、IDKを混ぜて回答確定し、待ち状態ではdue時刻へ進める。

全32条件で、出題ID、選択肢の順序、正答ID、乱数状態、stage、served、補修回数、短期再挑戦、全commit DTO、最後のretry対象IDが旧版と一致した。これは実装変更の互換性検査であり、出題方針の妥当性を新たに評価した試験ではない。

時間はnextQuestion呼出し前後の `performance.now()` の差である。同期処理中のGC・OSの割込みも含む経過時間であり、CPUの命令数ではない。parse、prepare、createSession、answer/confirm、IDB、DOM描画をこの時間から除外する。実題庫にはwaiting等への遷移も含む。p95は観測値の経験的分位点であり、3seedから得た値を独立した多数の利用者の分布とは扱わない。

## Nodeの結果

単位はms、各合成条件90回である。

| 候補数 | mode | 旧中央値 | 新中央値 | 旧p95 | 新p95 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 100 | test | 0.21 | 0.14 | 0.44 | 0.32 |
| 1,000 | test | 1.59 | 0.82 | 2.86 | 1.54 |
| 5,000 | test | 11.28 | 5.77 | 16.42 | 9.08 |
| 5,000 | study | 13.05 | 10.98 | 20.17 | 18.93 |
| 20,000 | test | 78.29 | 24.68 | 146.31 | 41.77 |
| 20,000 | study | 84.76 | 64.84 | 135.78 | 107.58 |
| 20,000 | mixed | 70.40 | 38.72 | 122.35 | 69.83 |
| 20,000 | retry | 62.36 | 22.47 | 104.49 | 38.57 |

実16題庫の中央値は旧0.019〜0.170ms、新0.021〜0.203msだった。6題庫では微増も観測し、最大はchemistryの0.170→0.203msだった。現在の小さな実題庫で、候補選択が表示遅延の主因であることや、体感差が得られることは示していない。大きな候補集合での不要な作業を減らす変更として扱う。

## browserとUX

同じcoreをlocalhostの専用harnessで実行し、headless desktop Chromiumで比較した。各問の間に別taskを挟み、通常studyとtestを比較する。DOM・CSS・ネットワーク・IDBは含めない。通常は3seed×30回、20,000候補の4倍遅延だけは試験コストを抑えるため1seed×15回とした。こちらでも各条件の出題列と乱数状態の一致を確認した。

CDPの[CPU遅延係数](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setCPUThrottlingRate)を1 / 4に設定した。4はデスクトップCPUの遅延指定であり、特定の古いスマートフォンの再現ではない。

| 候補数 | 遅延係数 | mode | 旧中央値 ms | 新中央値 ms | 旧p95 ms | 新p95 ms |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 5,000 | 1 | test | 15.4 | 9.4 | 26.4 | 12.4 |
| 5,000 | 1 | study | 15.5 | 12.3 | 19.0 | 15.5 |
| 5,000 | 4 | test | 90.1 | 49.6 | 117.8 | 65.7 |
| 5,000 | 4 | study | 91.3 | 78.6 | 123.9 | 98.6 |
| 20,000 | 1 | test | 73.9 | 36.6 | 110.2 | 43.8 |
| 20,000 | 1 | study | 81.6 | 39.1 | 109.8 | 61.1 |

20,000候補・4倍遅延では中央値がtest 390.0→152.4ms、study 371.5→286.9msだった。ただし15回だけの試行で、studyの最大値は465.1→479.3msと増えた。tailの改善を保証する根拠にはしない。

20,000候補・通常速度の50ms以上のlong taskは、testが79→1件、studyが85→15件だった。このcase全体の観測は、同じtaskに含まれるcreateSessionやanswer/confirmも含み、次問選択だけの件数ではない。4倍遅延では多数のlong taskが残る。準備処理と明示GCは別taskで実行した。

120fpsの1frameは約8.33msである。5,000候補の通常速度でも次問選択だけで中央値9.4 / 12.3msとなった。DOM描画や保存も加わるため、この変更を120fpsの達成証拠としない。大きい集合の処理はO(n)であり、実際の画面・実機の入力遅延は別に確認する必要がある。

## メモリと残る負担

先頭しか使わないshuffleで、長さnの配列2本とn個のwrapperを保持する必要がなくなる。重複したremaining配列、test/retryで未使用だった全候補の集合も削減する。題庫そのもの、候補、過去の質問をcacheとして新たに保持しない。

これとプログラム全体のheap使用量は区別する。Nodeではcase前にGCし、各nextQuestion後のheapUsedを採取した。20,000候補testの観測増分の最大は約105→90MBだったが、通常studyは約104→132MBとなった。これは各呼出し後の採取点での最大値であり、実行中の連続したpeakでも総割当量でもない。GC周期やJITが変わるため、短命配列の削減からheap peakの低下を断定しない。

browserの[Runtime.getHeapUsage](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#method-getHeapUsage)はisolate全体のJavaScript heapを返す。通常速度・20,000候補studyのcase後の最大増分は約21.8→12.3MB、明示GC後の増分は全条件で約0.13MB以下だった。DOM・GPU・プロセス全体・端末の残メモリの測定ではなく、低メモリ端末のOOMが解消した証拠にはしない。

残る負担は候補・誤答poolの線形走査、通常studyのschedule・候補集合、履歴と描画・保存である。乱数の消費回数を減らす変更、方針を変える近似選択、無制限の候補cache、未測定の索引追加は行わない。

## 証拠の場所

専用worktreeの `tmp/make-candidate-baseline.mjs`、`tmp/profile-candidate.mjs`、`tmp/candidate-bench.{html,mjs}`、`tmp/profile-candidate-browser.mjs` が測定用scriptである。Nodeの最終結果は `tmp/candidate-branch-local.json`、browserは `tmp/candidate-browser.json`、集約は `tmp/candidate-summary.json` に保存した。途中段階のshuffleのみの比較は最終表に混ぜない。tmp内のharness変更後はwatch対象外の変換cacheを避けるためViteを再起動した。

Nodeの実行は `node tmp/make-candidate-baseline.mjs`、環境変数LABELを `branch-local` にした `node --expose-gc tmp/profile-candidate.mjs` で行う。browserは5227の専用Viteを先に起動し、`node tmp/profile-candidate-browser.mjs`、集約は `node tmp/summarize-candidate.mjs` で行う。GCの条件や20,000候補・4倍遅延の試行数を変えた結果を同じ測定条件として比較しない。

最終ソースで `npm run check` の231 unit、型・lint・build・UTF-8検査に成功した。保存・結果画面の既存E2EはChromium / Firefox / WebKitの計54件が成功した。物理端末、実公開での入力遅延やFPS、browserの総メモリは未検証である。
