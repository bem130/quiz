# 結果コピーの形式

結果画面の「結果JSONをコピー」は `format: "quiz-result"`、`version: 2` の短いJSONを出力する。`sources` は出題時の題庫IDとrevisionの組ごとに一度だけ記録し、各 `answers[].source` がその0始まりの位置を参照する。同じURLでも内容が異なる出題snapshotは別の出典として扱う。

各回答には出題順、行ID、pattern ID、snapshot内の行番号、問題の先頭24書記素、選択肢ごとの先頭12書記素、選択位置、正答位置、近い回答位置、判定、回答時間を記録する。出題順・行番号・選択位置は1始まりで、未選択は `null` とする。本文全体、題庫の表、SVG本体、replay、Ruby Bufferは含めない。Ruby Bufferは専用のコピー操作を引き続き利用する。これは結果を共有する形式であり、バックアップやreplayの形式は変更しない。

出典は現在のentryや最新の保存内容から置き換えず、実際に回答したquestionの題庫IDとrevisionから求める。entryから読み込んだ題庫、共有範囲、草稿も同じ境界を通る。特定のリポジトリや題庫名には依存しない。

結果は描画後にGitの出典を背景で照合する。コピーは照合中も直ちに利用でき、ボタンを押した時点で準備済みのJSONをclipboardへ書き込む。画面には確認中か確認済みの件数を表示する。上限5秒、通信失敗、対象外の配信元、照合不能な内容は `git.kind: "unknown"` のままコピーできる。草稿にも根拠のないcommitを付けない。画面の再描画時には古い照合を中止し、同一snapshotの照合結果はアプリ内の有界cacheで再利用する。

`verified` は固定commit URLまたは取得したcommitの内容と出題snapshotの一致を表す。GitHub Pagesへ実際に配信されたcommitの証明ではない。画面離脱後に照合が終わっても古い結果画面やコピー内容を更新しない。clipboardの拒否は画面へ通知し、結果自体は保持する。

`tests/e2e/compact-results.spec.ts` は即時コピー、同一出典の重複排除、短いsnippet、照合後の更新、画面離脱、照合時間上限、clipboard拒否を検査する。ネットワークを制御する試験であり、実公開リポジトリの可用性や物理端末のclipboard権限を保証するものではない。

短い結果JSONの作成には [Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter) による書記素判定を使う。このAPIが無い環境でも起動、出題、回答、結果の表示を維持し、コピー操作だけを無効にして理由を表示する。Unicodeを途中で切る代替処理や大きなpolyfillは使わない。API欠落を注入した3ブラウザー試験は機能の分離を検査するもので、特定の旧端末における対応状況や実機動作を保証しない。
