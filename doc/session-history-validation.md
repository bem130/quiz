# 学習履歴の検証負担

## 対象と変更

基準は `f8daa43`（#126と#131統合後）である。IndexedDBのバージョンは2を維持する。[回答保存時の再利用](session-replay-validation.md)に続き、履歴をまとめて読む経路を調べた。[セッション終了時の履歴索引の調査](session-history-review.md)は #131 統合前の別の測定である。

`isStoreRecord` はsessionsの場合だけ `ReplayValidationCache` を生成する実装に既に変わっている。attemptsの検証が毎回このcacheを生成する問題は基準版にはない。一方、`readAll('sessions')` のguard未指定経路では、レコードごとに新cacheを生成していた。同じ題庫snapshotを持つ履歴でもcanonical JSONの検証、parse、全出題候補の準備を繰り返す。

guardがないsessions集合の読取では、一時的なcacheを集合内で共有する。題庫削除・更新に伴うsessionの読取と書込には、既存の接続用guardを渡す。再利用する値はpackage IDとrevision全文に対応する検証済み派生索引だけである。32件・推定8 MiBの上限とLRU、超過時の通常検証は既存の契約を継承する。

未知のIDBレコード、候補範囲、user、summaryなどの可変メタデータは全件、毎回検証する。バックアップの全参照検証は、読取用とは独立した一時cacheで行う。取得結果の世代間再利用、レコード数・キー一覧による差分判定、未知値の型検査省略は導入しない。

## native IndexedDBの比較

Windowsのdesktop Chromiumをheadlessで実行した。同じpageで旧database module（`git show f8daa43:src/web/storage/database.ts` の複写、importのパスだけ調整）と変更後を交互に呼び、各条件5回測定した。毎回使い捨てDBを作り、計測対象外で履歴を準備し、終了後に削除した。実利用者のDBは扱わない。

小fixtureは6行、実題庫fixtureは採取済みの `chemistry-2017-2026-v3.json`（137行、元JSON 784,160 bytes、SHA-256 `207be5e60dfc3c6a2dcc5509ed3c9a9bde545d91461140bdf33b74750a43c9a2`）である。同じrevisionの過去sessionを1 / 10 / 50件追加し、現在sessionの正常な回答5件も保存した。session snapshotは省略しない。`exportBackup()` の呼出し開始から、全件取得・型検査・参照検証を終えて結果が返るまでを測る。JSONのダウンロードやファイル書込は含めない。

| 題庫 | 過去session数 | 変更前の中央値 ms | 変更後の中央値 ms |
| --- | ---: | ---: | ---: |
| 6行 | 1 | 5.7 | 6.0 |
| 6行 | 10 | 10.2 | 6.1 |
| 6行 | 50 | 23.5 | 12.0 |
| chemistry 137行 | 1 | 113.1 | 117.5 |
| chemistry 137行 | 10 | 473.7 | 157.3 |
| chemistry 137行 | 50 | 1,354.1 | 327.5 |

最後の条件で観測した50ms以上のlong taskの最長時間は1,570msから242msへ減った。小fixtureでは前後ともlong taskはなかった。少量の過去1sessionでは0.3 / 4.4msの中央値増加も観測した。5回の測定範囲は前後で重なり、この差の原因や少量履歴の速度改善は確定しない。処理は同期的な検証や大きいsnapshotの転送を依然含み、大量履歴で入力応答性が十分になった証拠にはならない。5回の最大値をp95として扱わない。実機スマートフォン、120fps、公開版を測った結果ではない。

計測用scriptは専用worktreeの `tmp/history-bench.{html,mjs}`、`tmp/build-history-before.mjs`、`tmp/run-history-ab.mjs`、`tmp/summarize-history.mjs`、結果は `tmp/history-ab{,-summary}.json` に置いた。旧moduleの複写後はViteを再起動する。tmpはwatch対象外であり、再起動前に変更したfixtureの変換cacheを使った試行は棄却した。Firefox/WebKitの独立試行も取得したが、並列実行でCPU条件が揃わないため比較表には使わない。

## 終了処理に残る待ち時間

`finishSession` は同じreadwrite transactionで全attemptを取得・検証し、その後で対象sessionの集計と保存を行う。現在sessionの回答5件に無関係な合成履歴を追加した別試行では、終了時間の中央値は過去0 / 100 / 1,000 / 10,000件でそれぞれ2.3 / 9.1 / 45.4 / 414.0msだった（各3回）。1万件の別の読取分解では、native `getAll` が381.0〜390.5ms、全件のguardが1.1〜2.1ms、配列のコピーが0.1〜0.2msだった。これらの終了試行にlong taskは観測しなかった。

attemptの型検査を省略しても支配的なI/O待ちは解消しないため、今回その経路は変えない。全件取得を複数batchに分けても総待ち時間が改善する根拠はない。別sessionの壊れたレコードも検出する契約と、[IndexedDBのtransactionの寿命](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)を維持する必要がある。

次に検討するなら、実履歴分布でのnative読取量と最大長時間タスクを測り、全処理を同じtransaction内で行うWorkerへの移動などを評価する。索引追加にはversion移行、旧タブの保存、rollbackへの設計が必要である。今回、独自のindex・補助counter・DB version変更は行わない。全更新が世代検査でsettingsを共有するため、[transaction scopeの変更](https://www.w3.org/TR/IndexedDB-3/)だけで競合待ちが解消するとは限らない。

## 回帰検査

`tests/core/storage-replay-cache.test.ts` は、時間閾値によらず派生索引の参照同一性で集合内の共有を確認する。バックアップ検証では別索引を作ることも確認する。別接続からのsession追加、末尾の不正session、削除失敗時のrollback、無関係な不正attemptによる終了拒否を確認し、可変レコードや取得結果をcacheして全件検証を飛ばしていないことを検査する。

ローカルの `npm run check` は227 unit、型・lint・build・UTF-8検査に成功した。保存・結果画面の既存E2EはChromiumとFirefox各18件、ソース固定後のWebKit18件が成功した。最初の54件実行ではWebKitの先頭1件が回答途中でmenuへ戻り失敗し、同時期にこちらの編集によるViteのreloadを記録した。ソース固定後にWebKit全18件を再実行して成功した結果を採用する。fake-indexeddbによる負例検証、desktop browserのnative IDB計測、実機・実公開の確認はそれぞれ別の証拠である。
