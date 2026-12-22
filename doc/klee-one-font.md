# Klee One

既定の書体にKlee One Regular（400）の全glyph版WOFF2を自己配信する。2,864,144 bytes、1ファイル。Google CDNへの接続は不要で、font-display: swapにより取得中はsystem fontで表示する。既存の明朝体への切替、KaTeXの数式用font、JSON入力のmonospace指定は維持する。

配布するweightは400だけである。600/700の見出し・強調はブラウザーによる合成太字になる場合がある。日本語等10,178 codepointsを収録するが、絵文字・Hangulや未収録文字はsystem fontへfallbackする。字体の変更は120fps達成を保証しない。

fontはViteがhash付きassetへ出力し、既存precacheのsize/hash検査を通して保存する。追加font assetと静的cache使用量は約2.73MiB。実際の転送量はCSSとSW installによる取得やcache条件に依存する。全glyph版なので取得済みの特定題庫の文字に限定せず、任意の外部題庫でもoffline時に収録字体を利用できる。ライセンス全文は[src/web/fonts/OFL.txt](../src/web/fonts/OFL.txt)からbuild時に`licenses/klee-one.html`へHTMLescapeして生成する。HTMLは既存workerが受理するMIMEであり、.txtを公開出力へ入れずMIME対応も追加しない。

## 出典と変換

- Google Fonts: [ofl/kleeone](https://github.com/google/fonts/tree/df1ce1a4e498fbb05723e2c91fc3804a104a307a/ofl/kleeone)
- 変換元commit: `df1ce1a4e498fbb05723e2c91fc3804a104a307a`
- 元ファイル: `KleeOne-Regular.ttf`（8,724,204 bytes）
- 元TTF SHA256: `bf4063f030cc2ae6adf0a11424a1888e5c0eb4438f1f6d02f52294af868e9b3a`
- WOFF2 SHA256: `d3468bcfa3c580e2c183e76b0e47a18efc41528633186c52a48cb5d91a5eb67b`
- SIL OFL 1.1。著作権表示とライセンス全文を公開HTMLへ収録する。

元TTFを上記commitの固定URLから取得し、SHA256を確認した後、FontTools 4.69.1とBrotli 1.2.1で変換した。glyphの削除や字体の変更はしていない。生成時のhead.modifiedを固定して再生成する例:

```sh
python -m pip install fonttools==4.69.1 brotli==1.2.1
python -c "from fontTools.ttLib import TTFont; f=TTFont('KleeOne-Regular.ttf', recalcTimestamp=False); f['head'].modified=3880800361; f.flavor='woff2'; f.save('KleeOne-Regular.woff2')"
```

フォント導入後の確認は、実fontのload完了、狭幅・文字拡大・ruby/annoとKaTeXの表示、production precacheへのfont/license収録、offline再起動時のfont取得を対象とする。低性能実機のdecode/raster時間は別途確認する。

## 長い注記baseの空白

Klee OneのFirefox/32px表示では、中央揃えした長い英語baseの`pre-wrap`行末空白がhangし、160/260pxの領域がscrollWidthで162/264pxになった。`.gloss > .gloss-base`に限って`white-space: break-spaces`を指定し、160/260pxへ収める。改行・連続空白は維持し、切り落としや検査閾値の緩和は行わない。[CSS Text Level 3](https://www.w3.org/TR/css-text-3/#valdef-white-space-break-spaces)が定める、保存した空白の幅を行末でも確保し空白の後で折り返す性質を使う。共有rich-text stylesheet自体は変更しない。
