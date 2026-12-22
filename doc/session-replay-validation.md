# 回答保存時のreplay検証と再利用

## 対象と契約

回答保存は、IDBから読んだsessionのreplayを毎回検証していた。その中で同じ題庫revisionを再parseし、canonical JSONとの一致を確認し、全出題候補を再生成していた。回答数より題庫の行数やSVGを含むsnapshotの大きさが保存時間に影響する。

`ReplayValidationCache` は、厳密に検証したpackage IDとrevision文字列の全文一致をキーに、次の派生索引を接続内で再利用する。

- 出題可能なquestion IDと、そのscoped pattern IDの対応
- 題庫内に存在するpattern IDとconcept IDの集合

初回はcanonical revisionの検証と通常の `prepareQuiz` を通す。別package IDや異なるrevisionには同じ索引を使わない。候補の順序、問題文、選択肢、乱数の消費、保存DTOは変更しない。

sessionの可変メタデータは保持しない。IDBから読むたびにID・mode・終了状態・summary・候補範囲・重複・scheduleや概念統計の所属を検証する。cached候補に存在し、現在の許可patternにも属するquestionだけを受理する。cached候補は検証済み題庫の実在行から生成されるため、候補への完全一致によって行とIDの整合も確認できる。

`readOne`、`readAll`、`put` の通常の検証境界は維持し、session用のguardだけが接続のcacheを使う。接続を閉じたとき、またはバックアップ復元・全削除が成功したときにcacheを消去する。バックアップの全レコード検証は独立した一時cacheを使い、接続内の可変状態を信頼して省略しない。

## 保持量

接続ごとの上限は32件、推定課金量8 MiBで、超過時はLRUから除去する。UTF-16文字列の長さと索引項目の管理領域を課金する。これはJavaScript engineの実heap byte数を測定した値ではなく、検証中の一時作業領域とも区別する。

上限を超える単体revisionは通常通り検証し、索引を保持しない。容量不足を理由に題庫を拒否したり、候補を切り捨てたりしない。canonical revision文字列とIDの索引を保持し、`PreparedQuiz` 全体、行やtokenのオブジェクト、DOM、可変のreplay入力は保持しない。

調査で固定した実題庫16ファイルは合計課金量4,811,640 bytesで全件が入り、2巡目も16件の索引を再利用した。将来の題庫数・内容が異なればevictionが発生し得る。

## 計測

基準は `main 1a63a27`、Windowsのdesktop Chromiumとnative IndexedDBである。同じローカルfixtureと使い捨てDBで、問題生成、回答確定、`commitAnswer`、確定後の状態更新を分けて測った。実題庫は取得した同一JSON bytesをbefore/afterで使用した。各行は50回答、表示した数値はmsの中央値 / p95である。

| 題庫・条件 | commitAnswer変更前 | 変更後 |
| --- | --- | --- |
| 単純な1,000候補 | 32.6 / 46.4 | 3.7 / 5.5 |
| 単純な5,000候補 | 140.6 / 168.9 | 7.3 / 10.3 |
| chemistry-2017-2026、137候補・約780k UTF-16のrevision | 44.9 / 54.5 | 6.0 / 8.1 |
| 同chemistry、CDPでCPUを4倍遅延 | 330.0 / 463.5 | 17.0 / 24.0 |

最後の条件のcase全体では、50ms以上のlong taskが54件から2件へ減った。この件数は初期化・開始・終了処理も含む。描画や実機の入力遅延を測った試験ではなく、CDPによる遅延も古いスマートフォンや120fpsの証明にはならない。

別の30回答のCPU samplingでは、変更前のprofile全体の約59%に `isStoreRecord`、約53%にreplay検証が含まれた。fixture準備・開始・終了も含むinclusive比率であり、各比率を足し合わせない。

調査用scriptと生データは専用worktreeの `tmp/session-bench.{html,mjs}`、`tmp/run-session-native.mjs`、`tmp/session-native-{before,after,comparison}.json`、`tmp/session-pure-{before,after}.json`、`tmp/session-native.cpuprofile`、`tmp/replay-cache-working-set.json` に保存した。配信物や通常のテスト入力には含めない。

## 次の優先順位

1. **今回対応した同一snapshotの再検証・再準備。** 実題庫でも保存の支配的な処理だった。warm cacheでも未知のIDB値と可変メタデータの検証を続ける。
2. **session終了時の無関係な全回答走査。** `finishSession` は全ユーザー・全sessionのattemptを `getAll` で読み、検証後に対象を絞る。基準版で、終了するsessionの回答が0件でも他sessionの合成履歴0 / 1,000 / 10,000件により終了時間の中央値は7.5 / 100.8 / 776.9msだった。各条件3回で、履歴は隔離DBへ直接投入した検証済み形の合成レコードである。sessionId indexなどで読取対象を限定する案は、移行と対象レコードの厳密検証を含め別件で扱う。
3. **大きな出題範囲でのfilterと全shuffleの一時配列。** 基準版の5,000候補では次問生成が中央値7.9 / p95 10.9msだった。別の決定的な処理計数では、調査用の未学習状態からの `nextQuestion` はfilterの入力延べ54,997要素、mapの入力延べ30,006要素を扱った。先頭一件だけが必要なshuffleの割当を減らす場合も、乱数の消費数・最終状態・再生結果の一致を必須にする。

履歴のmedian計算や回答確定後の配列生成は、Nodeの1,000回答時点でもそれぞれ中央値約0.35ms、0.07msであり、先に変更する根拠は小さい。

全storeをscopeに含めるreadwrite transactionの待機も観測した。assetsだけのtransactionを150ms保持すると回答保存は約154ms待った。ただし世代検証のsettingsも全更新が共有しており、scopeを狭めるだけで競合が消えるとは限らない。[IndexedDBの仕様](https://www.w3.org/TR/IndexedDB-3/)が定めるscopeの競合と、既存の世代CAS・原子的保存を維持して検討する。別taskへ非同期処理を挟む場合は、[transactionのactive/inactiveと自動commit](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)にも注意する。

## 回帰検査

`storage-replay-cache.test.ts` ではIDとrevisionの分離、LRUと課金上限、超過時の通常検証、warm cache後の範囲改変・異revision・非canonical入力・重複・summary改変を確認する。fake-indexeddbを使うunitでIDBを直接改変し、不正バックアップの復元も拒否して、既存データと正常な回答保存を保持する。これらの負例検査と、native IndexedDBの性能計測は別の証拠として扱う。

既存の保存冪等性、CAS、バックアップ、出題不能replayの拒否の検査も継続する。cacheによって保存先の世代や可変のsessionを正本として保持しない。

ローカルの `npm run check` は196 unit、型・lint・buildに成功した。既存のapplication/result-displayの保存・結果回帰はdesktop Chromium/Firefox/WebKitの計54件で成功した。実公開・実機の検証とは区別する。
