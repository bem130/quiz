# Quiz

問題を選んで学習・テストができる、TypeScript製のWebアプリ。

**[クイズを開く](https://bem130.github.io/quiz/)**　[公開問題集 quiz-data を読み込んで開く](https://bem130.github.io/quiz/?entry=https%3A%2F%2Fbem130.github.io%2Fquiz-data%2Fentry-v3.json)

## 使い方

- 通常のメニューを新しく開くと、出題範囲は0問から始まる。サンプルや登録済みの問題集から使いたい項目だけを選ぶ。同じタブで再読み込みすると手動で選んだ範囲が戻る。問題集や範囲を指定したリンクを開くと、その指定が反映される。
- 「出題設定へ」から学習方法と問題数を決めて開始する。「共有URL・QRを表示」で同じ出題範囲を共有できる。端末内の草稿は相手に送られない。
- 画面上部の「表示 100%」から、問題を解いている途中でも50〜170%の範囲で1%ずつ表示サイズを変えられる。標準の書体は Klee One。配色や書体はメニューから、草稿の「ソース文字サイズ」は編集画面から変更できる。
- 選択肢の図を詳しく見たいときは「選択肢1の図を拡大」などのボタンを使う。図の拡大だけで解答が確定することはない。
- 「結果JSONをコピー」は問題と選択肢を短く抜粋し、確認できた場合は出典のGitコミットを含める。端末を移るときはメニューの「バックアップ・復元」から完全バックアップを保存する。

## 自分の問題集を使う

アプリと問題集は独立している。[v3の問題ファイルと一覧](doc/questionJSON.v3.md)を GitHub Pages などで公開し、「ユーザー・表示・問題一覧」の「問題一覧のURL」に一覧のURLを入力して「問題一覧を読み込む」を押す。別のオリジンで公開する場合はアプリからの読み取りをCORSで許可する。

一覧を指定したリンクは `https://bem130.github.io/quiz/?entry=` の後ろに、URLエンコードした一覧のURLを付ける。特定の問題だけを指定したい場合はアプリで範囲を選び「共有URLをコピー」を使う。問題を公開せずに試すには「JSONを新規草稿へ取り込む」を使う。

## 開発

Node.js 24.14.1を使用する。ソースとドキュメントはUTF-8。

```sh
npm ci
npm run dev
npm run check
npx playwright install chromium firefox webkit
npm run test:e2e
npm run test:pwa
```

開発URLは `http://127.0.0.1:5173/quiz/`。`npm run build` が `dist/` を生成し、`npm run preview` で本番形式を確認する。PHPサーバーや素のファイル配信はTypeScriptの開発経路として使用しない。

`src/core/` は入力検証・識別子・出題・学習・セッションの純粋な処理、`src/web/` はDOM・IndexedDB・通信・エディターを持つ。時刻・乱数はcoreへの入力とし、回答保存は一つのトランザクションが完了してから画面へ反映する。取得済みの題庫・SVG・草稿・ユーザー・学習履歴・設定を新形式バックアップで保存できる。

## 仕様と検証

- [設計・規範契約](doc/domain-contract.md)
- [TypeScript化の計画と変換棚卸し](doc/typescript-web-plan.md)
- [問題ファイルv3](doc/questionJSON.v3.md)、[ruby・gloss記法](doc/ruby.md)
- [SVG安全化と図のレイアウト](doc/svg-subset.md)
- [図の拡大](doc/figure-zoom.md)、[表示サイズ](doc/ui-scale.md)、[Klee One](doc/klee-one-font.md)
- [メニューの位置](doc/menu-reload.md)と[出題範囲の復元](doc/menu-selection-reload.md)、[結果コピーの形式](doc/compact-results.md)
- [草稿エディター](doc/editor.md)、[開発補助CLI](doc/cli-usage.md)
- [草稿取込・Ruby Buffer・共有と出典](doc/web-tools.md)
- [配信範囲・更新・公開手順](doc/deployment.md)
- [UIと性能の測定結果](doc/ui-ux-review.md)、[スマートフォンでの確認方法](doc/mobile-acceptance.md)
- [OGP専用PHP配信と検証](doc/ogp.md)、[要件別の受け入れ状況](doc/acceptance.md)
- [全体計画と公開後の残件](https://github.com/bem130/quiz/issues/38)

型検査・単体検証・build・Chromium/Firefox/WebKitの検証はそれぞれ独立して実行する。Pagesは検証後に手動ワークフローで公開し、iOS SafariとAndroid Chromeの実機確認・読み上げは公開URLで行う。OGP画像生成の `https://bem130.com/quiz/ogp-card.php` は管理者が別途配信し、PHP/GDの実環境で確認する。旧サイトのデータ移行は行わない。
