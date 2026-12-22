# 長いセッションの結果表示

結果の表現と全履歴を維持し、初回の同期DOM生成を減らす。10回答以下は従来どおり全件を生成する。11回答以上は先頭10件を生成し、残りは描画機会を挟んだ短いtaskで自動追加する。後続taskの生成予算は約8msで、単一回答の途中では分割しないため、複雑な一問やDOM追加の処理により超過することがある。最終的なDOM量と総処理量を削減する変更ではない。

追加中は「結果の詳細を準備中…」と「すべて表示」を一覧の上に置く。通常は操作不要で全回答が表示される。明示操作では残りを同期生成する。完了後も操作位置とfocusを保ち、buttonを`aria-disabled`にする。一覧は順番を変えず、問題、正答、選んだ解答、近い選択肢、ルビ・注記・数式・SVG・SMILES、読みの収集・出典操作を同じrendererで生成する。コピーと再挑戦は画面上の件数を参照せず、元の全履歴を使う。

一覧の`aria-busy`と完了通知で準備状態を示す。追加は一覧の末尾だけに行い、既存の項目やfocusを再生成しない。結果画面を離れる時は、予約中のanimation frame・timerと検索・印刷listenerを破棄する。図の非同期描画は既存の画面世代検査を使う。

## 検索・印刷の境界

Ctrl/Meta+Fでは残りを同期生成してから、ブラウザーの既定動作へ渡す。キーの既定動作は抑止しない。`beforeprint`も残りのDOMを同期生成する。[HTMLの印刷手順](https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#printing)が対象とするのは、このイベント処理時点の文書である。SVGの取得・SMILES worker等の非同期描画の完了を待つ仕組みは今回追加しない。図が準備できた後の印刷が必要な点は従来と同じである。

ブラウザーメニューからの検索開始を検知する共通Web APIはない。自動追加が完了する前は、未生成の回答を検索できない。この間は「すべて表示」で即時展開できる。完了後の文書は全件を含む。[HTMLのfind-in-page](https://html.spec.whatwg.org/multipage/interaction.html#find-in-page)や`hidden="until-found"`も、未生成の本文を検索可能にはしない。

## 計測

Windows上のPlaywright Chromium、390×844 CSS px、Vite開発サーバーで測定した。変更前は`8c4e211`の実装である。実画面から実IndexedDBに10/100回答を保存し、結果を開く。同じローカルHTTP fixtureに、各問で異なるKaTeX式、インラインSVG、SMILESを一つずつ含めた。`renderResult`の同期処理を計測する一時wrapperのみを入れ、変更後はhelper内にもtask時間の記録を加えた。ブラウザーは各試行で新しいcontextを使い、出題seedは固定していない。端末固有の120fpsや、古いスマートフォンの実測を示す値ではない。

| 回答数 | 変更前の同期処理3回 / 中央値 | 変更後の同期処理3回 / 中央値 | 初回一覧内DOM要素数 |
| --- | --- | --- | --- |
| 10 | 12.1 / 15.5 / 10.0ms → 12.1ms | 11.7 / 9.7 / 8.8ms → 9.7ms | 1,882 → 1,882 |
| 100 | 190.1 / 91.3 / 140.4ms → 140.4ms | 37.7 / 35.7 / 28.3ms → 35.7ms | 18,982 → 約1,900 |

100回答の初回同期処理は、この測定の中央値で約75%短縮した。後続taskは多くが約8〜11msで、最初の10件は約11〜16msだった。DOM追加を終えた時点で全100回答が存在する。図の非同期描画が進むとDOM数も増えるため、表の要素数は同期描画直後同士を比較している。総CPU時間、レイアウト・描画・通信、最終メモリー量の削減や全taskの8ms以内を保証しない。OSの他プロセスや試験負荷の変動も含むローカル測定である。

計測用scriptとJSONは専用worktreeの`tmp/profile-result-samples.mjs`、`tmp/result-before-samples.json`、`tmp/profile-result-after.mjs`、`tmp/result-after-samples.json`に保持する。これらは配信しない。

## 回帰試験

`tests/e2e/result-list.spec.ts`は実UIと実IndexedDBで10/100問の自動全表示、順序と全表現、準備中の全体コピー、明示全表示のkeyboard/focus/scroll、320×568・170%倍率の操作領域、出典、dark theme、新規再挑戦、離脱時の打切りを確認する。描画taskだけを止めるfixtureで準備中の状態を決定的に作る。検索キーと`beforeprint`は合成イベントでDOM生成と既定動作非抑止を確認し、ブラウザーUIの検索ダイアログ・OS印刷・実機読み上げの検証とは区別する。

検証結果: 新規18件と既存application/studyの結果コピー・再挑戦関連9件が、Chromium・Firefox・WebKitですべて成功した。`npm run check`最終実行も成功（unit 227件、source audit 175件、型検査、lint、build）。sourceとbuildは`source-bba3e629f2ce3dfcdd13f92b`で一致する。原記録は`tmp/result-list-results.json`、`tmp/result-list-regression-results.json`、`tmp/result-list-check-final.log`。初回の並行検査では既存provenanceテストの15ms期限と通信開始数のassertionが1件失敗した。該当source/testは変更せず、ブラウザーを止めた最終検査で全227件が成功した。
