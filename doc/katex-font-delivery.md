# KaTeXのWOFF2配信

KaTeX 0.19.1の公式SCSSを使用し、`$use-woff2: true`、`$use-woff: false`、`$use-ttf: false`でビルドする。全書体・全glyph・font-display・診断用version・数式のスタイルは維持する。`src/web/katex.scss`だけをsource auditの追加許可対象とした。Vite設定、Service Worker、出題データの形式は変更しない。distの後加工やフォントの再生成は行わない。

[KaTeX公式](https://katex.org/docs/font.html)はSCSS変数による形式の選択を提供している。npm配布のCSSにはWOFF2専用の別ファイルがない。[Vite](https://vite.dev/guide/features.html#css-pre-processors)の標準SCSS処理を使い、互換範囲`^1.70.0`を満たすSass 1.109.0を開発依存として固定した。Sass 2系はこのVite版のpeer範囲外なので採用しない。

## 閲覧互換性

[W3C WOFF2仕様](https://www.w3.org/TR/WOFF2/)は主要ブラウザーの実装を記録している。[対応表](https://caniuse.com/woff2)ではChrome 36以降、Firefox 39以降、Safari/iOS Safari 10以降が対応する。Safari初期版の一部制限があるフォントコレクションは使用しない。今回の変更は既存のES2022アプリを実行できるChromium・Firefox・WebKitを対象に検証した。旧IE等への新たな対応や、スマートフォン実機の動作保証は行っていない。

FontTools 4.69.1で配布済みTTF・WOFF・WOFF2を復号し、全20書体、計2,255 glyphのglyph順序、Unicode対応表、字幅、unitsPerEm、分解した輪郭が一致することを確認した。文字の部分集合化は行わない。任意の外部題庫で使われるAMS・Calligraphic・Fraktur・Main・Math・SansSerif・Script・Typewriter・Size1〜4も引き続き使える。

## 配信量

比較元は`6319878`、同じWindows環境での本番ビルド。数値は圧縮前の資産本文サイズであり、実際の転送量はHTTP圧縮・cache・同時取得条件に依存する。

| 対象 | 変更前 | 変更後 |
| --- | ---: | ---: |
| precache登録数 | 85 | 45 |
| 全precache本文サイズ | 17,003,095 B | 16,183,583 B |
| 外部KaTeXフォント数 | 59 | 19 |
| 実ブラウザーの静的cache内KaTeXフォント本文 | 1,072,948 B | 256,168 B |

WOFF/TTF計40資産・816,780 Bを初回Service Worker installの取得対象から除外した。CSS等を含む全体では819,512 B減る。WOFF2全20書体の合計は259,792 Bで、そのうち3,624 Bの1書体は従来どおりCSS内に埋め込まれる。通常のページ表示では変更前からWOFF2が優先されていたため、表示に必要なフォントそのものの転送量は同じである。主な削減対象はオフライン準備時に取得していたfallback形式だ。

## 検証と限界

- 型検査・lint・UTF-8/source audit・unit 193件・本番ビルドに成功。SCSSの全20書体、WOFF2専用参照、MathMLスタイル、固定依存と診断用versionの一致を回帰試験にした。
- Ubuntu 24.04 / Node 24.14.1でも独立した`npm ci`と本番ビルドに成功。WSLからregistryへのTLS接続が失敗したため、lockのintegrityを検証するnpm cacheを使ったoffline installで実施した。GitHub CIの実行結果とは区別する。
- Chromium・Firefox・WebKitで全20 FontFaceのload、12種類の数式、全書体系統、MathML、独立した別origin HTTP entryの読み込みを確認した。CSSOMのセレクター別宣言はフォントURL以外が一致し、数式パネルの変更前後PNGもピクセル単位で一致した。
- 全3ブラウザーでnative Service Workerのprecache、制御取得、ブラウザプロセスの終了・再起動後のオフライン出題、全20フォント、MathMLを確認した。再起動前の回答では保存完了後に次へ進めることも確認した。
- WebKitは最初の長いprofileパスでは変更前baselineの初回installに失敗した。30秒時点はregistration/cacheなし、登録Promise拒否の観測なしで、UI再試行後も制御を取得できなかった。Windows WebKitのユーザーデータパス長の問題（#89）を分離し、絶対パス30文字の専用profileで再実施したところ、変更前後ともnative install・実再起動・offline検証に成功した。短profileの前後PNGとCSSも一致する。アプリやService Workerを変更して解消したものではない。最初の失敗profileと、Service Workerをblockして先行した表示比較も原記録として保持する。

比較元 `6319878` の既存依存経路には `npm audit` で13件の指摘があった。依存更新 #125 を取り込んだ `1a63a27` 上で、Sass を含めて `npm ci`、`npm audit`、`npm run check` を実行した。指摘は0件で、193件の単体テストとビルドが成功した。

原記録は専用作業ディレクトリの`tmp/katex-glyph-comparison.json`、`tmp/katex-browser/report-chromium-firefox.json`、`tmp/katex-browser/report-webkit-short-native.json`、比較PNG、`tmp/katex-check-final.log`、`tmp/linux-build-cached.log`に保持する。短profileは`C:/projects/quiz/tmp/k4-94b540`（変更前）と`k4-801abc`（変更後）で、各30文字。baselineのWebKit失敗profileは`tmp/katex-browser/webkit-before-1797963254326`、追加観測は`sw-failure-*.json`にある。ブラウザー操作は`tmp/verify-katex.mjs`で、`ONLY=webkit SHORT_PROFILE=1`を指定するとnativeの短profile比較を行う。別originの題庫はそのスクリプト内の読取専用HTTP fixtureで再現できる。利用者の外部題庫や公開先には書き込まない。
