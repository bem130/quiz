# 出題中の図の拡大

問題文と選択肢（回答後の選択肢別プレビューを含む）のSVG・SMILESは、縮小表示されている場合、または直接表示するSVG文字の表示高が16 CSS px未満の場合に拡大操作を表示する。ボタンには「問題文の図を拡大」「選択肢1の図を拡大」等、対象を示す。文字高の閾値は読みやすさの経験的な値であり、規格指定ではない。定義用の未使用text、文字だけの問題、自然寸法で収まる小さな図を理由に操作を増やさない。ResizeObserverで画面幅・回転・UI倍率に追従する。

選択肢の拡大操作は回答buttonと兄弟に置き、拡大では採点しない。描画済みのsafe SVGを開く時にだけ1枚複製し、内部ID・href・url参照を独立させる。原図は変更しない。再fetch、SVG再検証、KaTeX/RDKitの再実行を行わない。file SVGの保存済み表示と取得後の表示にも適用し、更新時に古い操作を残さない。ダイアログは開いた時点の表示のsnapshotである。

native dialogは背景をinertにする。[HTML dialog](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)と[WAI APG](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)を参照し、最初に閉じるbuttonへfocusし、Tab/Shift+Tabを中で循環させる。Escapeまたは「拡大を閉じる」で終了し、元の拡大buttonへfocusを戻す。画面回転でbuttonが不要になった場合は元の図の領域へ戻す。出題の状態が変わった時はダイアログと監視を破棄する。拡大中は数字・Enterによる背景の回答操作を止める。既存hostのtouch連打guardを共有する。

倍率は表示領域に収まる100%から400%まで。rangeのドラッグ・矢印キー、拡大/縮小buttonで変更できる。倍率変更前に見えている図と表示領域の交差部分の中心を、図内の正規化座標として保持する。下側に図のない空き領域がある場合も、図自体の中心から拡大する。手動scroll後は移動先の中心を使い、回転時も選択倍率と中心を維持する。図より表示領域が広い軸と図の端では、到達可能なscroll範囲へ収める。「画面に合わせる」は100%とscroll位置を初期化する。

図のviewBox内の余白は作者の図の一部として維持し、描画要素の位置へ自動移動・切取りを行わない。このため、何もない部分を中心に拡大すれば余白が表示される。拡大した図だけを二次元scrollし、テーマ・palette・alt・元のviewBox比率を保持する。UIの全体倍率や出題のfont設定は変更しない。中心を自前で調整する領域は[scroll anchoring](https://www.w3.org/TR/css-scroll-anchoring-1/)を無効にし、[CSSOM View](https://www.w3.org/TR/cssom-view-1/)のscroll範囲に従って位置を制限する。

試験は実IndexedDBの保存待ちをreadonly transactionで作り、拡大中も回答buttonがlockされたままであること、解除後の回答が1件だけであることを確認する。SVG/SMILES、保存済みfile SVGと取得更新、自然寸法の小図、文字だけの問題、touch操作、keyboard、Escape、focus、Tab循環、dark theme、170% UI倍率、回転、内部ID衝突、RDKitの追加通信なしを3ブラウザーで検証する。既存のportrait/landscape/低い画面/editor試験も併用する。スマートフォン実機、OS gesture、読み上げの実測とは区別する。

検証結果: `npm run check`成功（unit 192件、source audit 150件、型検査、lint、本番ビルド）。sourceを固定した拡大機能15件＋既存レイアウト24件の計39件がChromium・Firefox・WebKitで成功した（unexpected/flaky各0）。原記録は専用作業ディレクトリの`tmp/figure-check-final.log`、`tmp/figure-results.json`。320×568と568×320、dark theme・170% UI倍率の画像は`tmp/zoom-portrait.png`と`tmp/zoom-landscape.png`に保持する。#130の解説領域修正とは別の変更である。

#135の追加回帰は、倍率変更・手動scroll・回転前後の表示中心、Fit後の再拡大、右下端までの到達、余白の多いSVG、rangeのドラッグとnative wheelを確認する。余白の多い図を「文字が常に見える」とは判定せず、元viewBox・本文を維持したまま中心を保つことを確認する。

追加検証結果: `npm run check`成功（unit 224件、source audit 170件、型検査、lint、本番ビルド）。拡大機能21件が3ブラウザーですべて成功し、回転の縦方向clampのassertion追加後も中心回帰3件が成功した。実装sourceとbuild版は`source-89cc952a4cf902aaa3bacf91`で一致する。記録は`tmp/zoom-position-check.log`、`tmp/zoom-position-results.json`、`tmp/zoom-position-rotation-final.json`、画像は`tmp/zoom-position-final-results/`内の`fit.png`と`center-400.png`に保持する。

## 図の再配置

拡大ボタンの出現で縦スクロールバーが増えると、表示中の図に使える幅も変わる。[ResizeObserver の通知](https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver#observation_errors)の途中でボタンを表示すると、同じ描画周期にさらに図の寸法が変わり、通知が完了しないことがある。#156 の回帰試験ではボタン出現時に図を220pxから204pxに縮め、Windows 版 WebKit で変更前のエラーを再現した。

通知を受けた図を集め、次のフレームでまとめて計測する。全ての読み取り後に、表示状態が変わるボタンだけを更新する。拡大中の枠の寸法が変わったときも再配置は次のフレームで行う。図の差し替え、画面の終了、ダイアログを閉じる操作では対応する予約を破棄する。試験では回転と閉じる操作まで行い、フォーカス復帰、回答保存0件、実行時エラー0件を確認する。
