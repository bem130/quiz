# 出題中の図の拡大

問題文と選択肢（回答後の選択肢別プレビューを含む）のSVG・SMILESは、縮小表示されている場合、または直接表示するSVG文字の表示高が16 CSS px未満の場合に拡大操作を表示する。ボタンには「問題文の図を拡大」「選択肢1の図を拡大」等、対象を示す。文字高の閾値は読みやすさの経験的な値であり、規格指定ではない。定義用の未使用text、文字だけの問題、自然寸法で収まる小さな図を理由に操作を増やさない。ResizeObserverで画面幅・回転・UI倍率に追従する。

選択肢の拡大操作は回答buttonと兄弟に置き、拡大では採点しない。描画済みのsafe SVGを開く時にだけ1枚複製し、内部ID・href・url参照を独立させる。原図は変更しない。再fetch、SVG再検証、KaTeX/RDKitの再実行を行わない。file SVGの保存済み表示と取得後の表示にも適用し、更新時に古い操作を残さない。ダイアログは開いた時点の表示のsnapshotである。

native dialogは背景をinertにする。[HTML dialog](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)と[WAI APG](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)を参照し、最初に閉じるbuttonへfocusし、Tab/Shift+Tabを中で循環させる。Escapeまたは「拡大を閉じる」で終了し、元の拡大buttonへfocusを戻す。画面回転でbuttonが不要になった場合は元の図の領域へ戻す。出題の状態が変わった時はダイアログと監視を破棄する。拡大中は数字・Enterによる背景の回答操作を止める。既存hostのtouch連打guardを共有する。

倍率は表示領域に収まる100%から400%まで。rangeの矢印キー、拡大/縮小buttonで変更できる。「画面に合わせる」は100%とscroll位置を戻す。回転時は選択倍率を維持したまま表示領域を再計算する。拡大した図だけを二次元scrollし、テーマ・palette・alt・元のviewBox比率を保持する。UIの全体倍率や出題のfont設定は変更しない。

試験は実IndexedDBの保存待ちをreadonly transactionで作り、拡大中も回答buttonがlockされたままであること、解除後の回答が1件だけであることを確認する。SVG/SMILES、保存済みfile SVGと取得更新、自然寸法の小図、文字だけの問題、touch操作、keyboard、Escape、focus、Tab循環、dark theme、170% UI倍率、回転、内部ID衝突、RDKitの追加通信なしを3ブラウザーで検証する。既存のportrait/landscape/低い画面/editor試験も併用する。スマートフォン実機、OS gesture、読み上げの実測とは区別する。

検証結果: `npm run check`成功（unit 192件、source audit 150件、型検査、lint、本番ビルド）。sourceを固定した拡大機能15件＋既存レイアウト24件の計39件がChromium・Firefox・WebKitで成功した（unexpected/flaky各0）。原記録は専用作業ディレクトリの`tmp/figure-check-final.log`、`tmp/figure-results.json`。320×568と568×320、dark theme・170% UI倍率の画像は`tmp/zoom-portrait.png`と`tmp/zoom-landscape.png`に保持する。#130の解説領域修正とは別の変更である。
