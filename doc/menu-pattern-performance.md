# メニューのpattern索引

`renderMenu`はpatternごとに全候補をfilterし、選択容量も候補配列を作って`includes`で調べていた。題庫・フォルダ選択と公開共有先の判定には、各候補から同じpattern IDを繰り返し生成していた。公開中の小さいデータでは支配的な負荷ではないが、大きい合法題庫では再描画が長くなる。

アプリinstance専用のWeakMapを使い、不変な`PreparedQuiz`ごとにlocal pattern IDからscoped ID・実候補数への索引と、初出順の一意なID配列を作る。候補オブジェクトや候補配列を複製しない。索引の要素数は出題可能なpattern数に比例し、80,017候補のfixtureでも405組である。preparedが別instanceになる更新とは共有せず、削除済みpreparedをWeakMapのkeyだけで保持しない。DBやpreferencesに別の正本を追加しない。

描画ではこの索引と選択IDのSetで件数・checkboxを決め、フォルダには一意なIDをSetで追加する。候補のないpatternは引き続き0問・無効である。別題庫の同local IDを統合しない。全選択・題庫選択・widget選択・共有先判定に使うIDの順番は、従来の候補から重複を除いた初出順と同じである。出題・回答履歴・明示scopeの判定や永続化方式は変更しない。

## 測定

比較元は`411448e`。WindowsのChromium、390×844 CSS px、専用Viteサーバーを使い、fontの準備と2回のanimation frameを待った。同じブラウザーで新しいcontextを使って比較元と実装後を順に測定し、各操作の最初の2回を除く5回の中央値を採った。通信と初回schema/prepare時間を除外し、全体の再描画と`renderMenu`の同期CPU時間、選択、共有を分けて測った。比較元の変換済みmoduleを応答差替えする計測wrapperだけを使用し、公開サーバーやデータは変更していない。

[公開問題一覧](https://bem130.github.io/quiz-data/entry-v3.json)を2026-12-23 JSTに再取得し、全16ファイルを実schemaで検証して本文を固定した（合計2,277,292 UTF-8 bytes）。同梱3題庫を含め、19題庫・32pattern・384候補だった。合成fixtureは実schema/prepareで受理した二つの題庫に同じlocal row/pattern IDを与え、出題不能の0件patternと共通の深いフォルダを含めた。

| データ（同梱を含む） | 全選択時renderMenu | 再描画全体 | 索引未作成時のrenderMenu |
| --- | --- | --- | --- |
| 同梱3題庫・17候補 | 3.2 → 1.4ms | 21.6 → 10.1ms | 1.2ms |
| 公開16＋同梱・384候補 | 2.4 → 1.8ms | 15.2 → 14.5ms | 2.1ms |
| 100行×100pattern×2＋同梱・20,017候補 | 55.5 → 3.1ms | 71.7 → 18.7ms | 4.9ms |
| 200行×200pattern×2＋同梱・80,017候補 | 238.4 → 4.8ms | 270.8 → 29.3ms | 8.9ms |

索引未作成時は、候補配列を共有する同内容の新しいprepared wrapperに置換し、索引を作る費用も含めた。再parseやprepareを速くした結果ではない。公開データや同梱の小さい差は実行順・GC・OS負荷等の変動と区別できず、有意な改善とは扱わない。採用根拠は大きい合法fixtureでの反復走査の削減である。

80,017候補での選択の中央値は、全選択5.2→0.4ms、先頭題庫の選択2.1→0.1ms、フォルダ選択0.2→0.2msだった。単一checkboxと解除は既存の差分更新を維持する。仮の一致する公開registryを与えた共有先判定は2.2→0.1ms未満だった。実公開16ファイルの題庫別OGPページがあるという意味ではない。共有URL本文、全選択・フォルダの順番と集合、0件checkboxを比較元と実装後で照合した。

計測は120fpsや古いスマートフォン実機の保証ではなく、総メモリー量・通信量の削減も測っていない。DOM生成・レイアウトとメニュー状態の復元費用は残る。原記録は専用worktreeの`tmp/menu-public-snapshot.json`（取得日時・URL・本文hash）、`tmp/profile-menu-final.mjs`、`tmp/menu-profile-final.json`、`tmp/menu-profile-summary.json`に保持する。

## 回帰と統合

core試験は初出順・件数・0件・更新instance・別題庫の同local ID・候補の非変更性を検証する。専用browser試験は実IndexedDBと合法fixtureで選択・folder・共有・小さい明示scopeへの再入・全解除・更新後の容量を検証する。80 IDの全範囲共有URLは文字列を照合し、ローカルHTTPサーバーのheader長制限に依存しない小scopeで再入する。既存の履歴復元・明示scope・caret/focus・IME・開閉・独立scrollの回帰も併用する。

#166の`de492d7`をgitで確認した。menuActivationのreset/isActiveと、checkbox changeのuserId・prepared同一性guardには手を加えていない。同時進行の同期は別途行う。

検証結果: 専用6件と既存18件、計24件がChromium・Firefox・WebKitですべて成功（unexpected/flaky 0）。`npm run check`も成功（unit 240件、型検査、lint、build）。追加docを含むsource auditは194件で成功した。sourceとbuildは`source-1c83003235dc97eecdaee58b`で一致する。記録は`tmp/menu-index-results.json`と`tmp/menu-index-check.log`。実機のgesture・IME・読み上げと公開先のHTTP長制限の実証は、このローカル試験には含めない。
