# 一覧内の題庫取得を最大2本で重ねる

## 順序と停止条件

`loadEntry` は一覧を取得・検証した後、題庫のネットワーク取得だけを最大2本まで先行させる。本文の検証、canonical化、CAS保存、editorFilesと選択範囲の確定は一覧の順序を維持する。取得・保存を全件 `Promise.all` で開始しない。

`orderedPrefetch` は2件の待ち行列を持ち、先頭を消費し終えた後で次の取得を補充する。先頭の保存が遅い間に、後続の取得済み本文が一覧全件分たまることを防ぐ。先頭より2件目が早く届いても保存順序を変えない。同じ最終URLへの別名redirectは、先に保存したrevisionを次のCASに使い、後の一覧項目が最後に確定する。

無効URLと削除済みの直接URLを取得前に判定し、redirect後の最終URLが削除済みなら保存しない。各取得の開始と結果の消費の前後で `loadingGeneration` を照合する。世代交代後は新しい取得・結果消費を始めない。既に始めた最大2件は既存の `fetchText` の上限・20秒timeoutで終了する。即時の通信取消を実装した変更ではない。消費されなかった失敗promiseも処理し、unhandled rejectionにしない。

並行取得では、外部サーバーへ到着する順序や、更新途中の各GETが返す時点までは固定できない。複数ファイルの原子的なsnapshot取得を保証する機能は従来もない。応答の内容が同じ条件では、保存の順序、同一URLへの後勝ち、CAS、成功・失敗の扱い、既存版の保持を維持する。

## 件数とメモリ

現行の `parseEntry` にはfilesの独立した件数上限がない。entry自体の取得上限は5,000,000 bytes、各文字列の上限は1,000,000 UTF-16単位、同じfile文字列の重複は拒否する。短いURLを並べた大きな一覧は多数の項目を持ち得る。今回、受理済み形式を変更する件数上限は追加しない。

題庫本文の既存の上限も5,000,000 bytes（約4.77 MiB）を維持する。4 MiBへの引き下げは、従来受理したファイルを拒否するため行わない。追加の取得状態は一覧件数に比例せず2件に限定する。既存の入力配列を複製せず、iteratorで順に参照する。

2本文のネットワーク上限の合計は10,000,000 bytesである。これはJavaScript heapの上限ではない。復号した文字列をUTF-16で見積もると合計で最大約20 MBになり、readerのchunk、TextDecoder、文字列の連結・平坦化、JSONのparse、canonical化、DBへのclone、既存の全題庫・候補などは別に必要となる。parse・候補準備・DB保存は並行化しないが、処理中の本文に加えて次の本文を持つため、従来より最大1本文分の保持が増える。ブラウザーの通信内部bufferやGC時期も含む実heapの厳密上限は保証しない。

その増分とネットワーク待ちの短縮の釣り合いから2本に制限する。大きな一覧全体の保持量、長い同期parse、低メモリ端末でのOOMや120fpsを、この変更だけで解決したとは扱わない。

## 検証

unitでは逆順の応答、保存待ち中の取得数、100,000項目と5,000,000文字の合成本文、世代交代、未消費の失敗を、時間閾値なしで確認する。browser回帰では遅い先頭の間に2件目だけが取得されること、保存の一覧順、無効URL、5MB直前の正常本文、上限超過時の旧版保持、削除済みの直接URLとredirect先の扱いを確認する。既存の一覧再取得・同一版の書込抑止・同一最終URLの回帰も継続する。

性能比較のfixtureは `C:/projects/quiz-entry-refresh/tmp/entry-snapshot.json` の固定16題庫である。外部配信元へ実リクエストは送らず、localhost内の試験URLへ参照を置き換え、固定した応答を返す。各応答の遅延0 / 100ms、初回 / reloadを分ける。service workerを無効にした使い捨てbrowser contextで、変更前 `90a5418` のapplication moduleと変更後を比較する。画面の確定までの時間、取得の最大同時数、要求数、題庫数、選択数、packageの書込数、canonical revisionのSHA-256を記録する。SHA-256は内容同一性の検査である。

計測用scriptと生データは専用worktreeのtmpに保持する。実公開のCORS、service worker、物理スマートフォンの性能を確認した試験ではない。

## 本番ビルドの比較結果

Windowsのheadless desktop Chromiumで各条件3回測定した。baselineはViteの試験専用load hookで `90a5418` のapplication moduleを読み込み、別outDirに本番buildした。変更後は通常の本番buildを使う。双方を同じ5227のpreviewで順に配信し、測定中に型検査や他のbrowser検査を並走させなかった。service workerの登録を呼ぶ直前を起動完了時点とし、登録自体はbrowser context側でblockした。アプリをservice worker成功状態に偽装する試験ではない。

固定応答はentryを含め2,277,959 bytes、最大の題庫は784,160 bytesである。以下は中央値であり、3回の最大値をp95として扱わない。

| 各応答の追加遅延 | 起動 | 逐次取得 ms | 最大2本 ms |
| --- | --- | ---: | ---: |
| 0ms | 初回 | 1,287.9 | 1,177.3 |
| 0ms | reload | 1,357.3 | 1,216.1 |
| 100ms | 初回 | 3,176.5 | 2,386.7 |
| 100ms | reload | 3,376.5 | 2,562.3 |

100ms遅延では初回・reloadとも約24%短縮した。遅延なしの測定範囲は前後で重なるため、CPU処理自体の高速化や同程度の短縮が常に得られるとは主張しない。検証・候補準備の総作業量を減らした変更ではない。

全24runでfixtureへの要求は17件、題庫cardは19件、選択checkboxは27件、packagesへのputは初回19件・reload 0件だった。全19packageのsourceとcanonical revisionのSHA-256も前後で一致し、pageerrorはなかった。fixture取得の最大同時数は前1、後2だった。初回・reloadともリクエスト数を減らす変更ではない。

scriptは `tmp/vite.entry.config.mts`、`tmp/build-bounded-before.mjs`、`tmp/profile-bounded-entry.mjs`、`tmp/summarize-bounded-entry.mjs`、証拠は `tmp/bounded-entry-production-{before,after}.json` と `tmp/bounded-entry-comparison.json` に置いた。開発serverでの予備測定、完了通知がservice worker失敗表示で上書きされた待機条件の試行は、この比較表に含めない。

ローカルの `npm run check` は228 unit、型・lint・build・UTF-8検査に成功した。最後のHTTP redirect fixture変更後も型検査と担当fileのlintを再確認した。browser回帰は既存2caseと追加2caseの3browser計12件、削除済みURLの追加1caseの3browser計3件が成功した。redirectの検査はlocalhostの実HTTP 302応答を使い、routeの模擬redirectの失敗を製品の不具合と扱わない。
