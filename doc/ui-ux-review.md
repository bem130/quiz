# 軽量化とUI/UXのレビュー

2026-12-23。基準は `29da581b84078d91036653e01c5c585f166a6a26`。継続改善は [M5](https://github.com/bem130/quiz/milestone/6)、全体計画は [#38](https://github.com/bem130/quiz/issues/38) で追跡する。以下の測定はWindows上のNode／desktopブラウザーとCPU制限の結果であり、実機の120fps達成やアクセシビリティ適合の認証ではない。

## デザインの要件

現在のスマートフォン向け配置、配色、利用者のUIスケールを維持する。レスポンシブな配置変更と本人が指定する倍率は併用し、画面回転や更新を理由に倍率を戻さない。狭幅、低い画面、拡大表示では、情報を隠す代わりに必要なスクロールで操作へ到達できるようにする。

[NCG 2D LUT](https://neknaj.github.io/ncg2dlut_web/) は作者の参考例として確認した。黒を基調にした面、細い境界とアクセント、簡潔な操作群、用途ごとの区切りを参考にする。別アプリのスタイルや外部フォント・実行基盤をそのまま追加する方針ではない。

## 公式ガイドラインと適用

| 根拠 | このアプリでの判断 |
| --- | --- |
| [WCAG 2.2 Target Size Minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) | Webの基準は24×24 CSS pxと例外条件。小さなcheckboxの見た目だけで判断せず、labelを含む実際の操作領域と隣接間隔を測る。44未満を一律に違反とは呼ばない。 |
| [Apple HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons)／[Android accessibility defaults](https://developer.android.com/develop/ui/compose/accessibility/api-defaults) | ネイティブの44pt／48dpを操作快適性の参考にする。CSS pxと同一の単位とは扱わず、見た目とhit areaを分けて検討する。重なる不可視targetで誤操作を増やさない。 |
| [Pointer Cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html) | 通常のclickによる離した時の確定を保つ。スクロール・cancelを回答にせず、最初の有効な操作は遅らせない。250msのtouch抑止は製品側の経験的設定であり、規格指定値ではない。 |
| [Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow)／[Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) | 320 CSS px相当の幅、200%の文字拡大、横向きや低い高さを確認する。意味上必要な図・数式の二次元性は保ち、ページ全体のはみ出しと混同しない。 |
| [Focus Not Obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum) | キーボードfocusを更新で失わず、固定header/footerや解説の下に操作を隠さない。実際のhit-testとキーボード到達性を確認する。 |
| [Android adaptive layouts](https://developer.android.com/develop/adaptive-apps/guides/support-different-display-sizes)／[Material lists](https://m3.material.io/components/lists/guidelines) | 端末名だけで配置を決めず、使える領域と内容に合わせる。表示形式の変更でも入力、展開、選択、位置を保持する。 |
| [web.dev Rendering performance](https://web.dev/articles/rendering-performance)／[INP](https://web.dev/articles/inp) | JS時間だけでなくstyle・layout・paintも区別して測る。120Hzの8.33ms/frameと、離散操作の応答指標INPを同じ指標とは扱わない。idleのFPSでは入力やスクロールの滑らかさを証明しない。 |

## 全体レビューで確認した問題

| 優先度・追跡 | 根拠と改善内容 |
| --- | --- |
| P1 [#106](https://github.com/bem130/quiz/issues/106) | touchの重複入力と、前の問題のchoice/next callbackが新しい問題へ作用し得る。共通のleading抑止とsession/phase/promptの照合を追加する。保存の冪等性とは別に保護する。 |
| P1 [#107](https://github.com/bem130/quiz/issues/107) | checkbox1回で163 DOM要素を破棄し、scroll・details・未確定URL/名前を失う。選択更新を差分化し、全面更新も意味のあるkeyと表示anchorで状態を保持する。IME中はDOMを交換しない。 |
| P1 [#114](https://github.com/bem130/quiz/issues/114) | 長いユーザー名で320pxのdocumentが1836pxへ拡大。390×260の拡大表示でviewが0pxになる。320×640では解説が次問ボタンを覆い操作不能。幅の制約と必要時のscroll／最低領域を修正する。 |
| P2 [#110](https://github.com/bem130/quiz/issues/110) | Service Workerが4MiB判定前に16MiB応答を全量読み、ページへの返却も待たせる。上限付きの背景保存へ変更する。 |
| P2 [#109](https://github.com/bem130/quiz/issues/109) | 1.36KBの共有参照DAGに約170msかかり、深さ上限内でも出力が指数膨張する。参照検証を再利用し、展開量を明示的な資源制約で拒否する。 |
| P2 [#113](https://github.com/bem130/quiz/issues/113) | 結果に`wrong`、終了理由に`target`が露出する。表示を自然な日本語へ変換し、保存・JSON・replayのenumは維持する。 |
| 性能 [#108](https://github.com/bem130/quiz/issues/108) | 同じSVGを反復検査・構築し、SVG主体の題庫でもRDKit glueを初回entryに含める。検査済みtemplateの有界再利用、ID・palette分離、SMILES専用コードの必要時読込を行う。 |
| 性能 [#112](https://github.com/bem130/quiz/issues/112) | 同じ式を毎回KaTeXで解析し直す。初回・二回目・反復を分けて測定し、MathML・安全性・倍率追従を保つ有界再利用を行う。 |
| 保守 [#115](https://github.com/bem130/quiz/issues/115) | npm auditに開発依存とDOMPurifyの指摘がある。開発serverと公開bundleの到達性を分け、Monaco同梱の実体まで確認して更新する。overrideだけで同梱版も直ったと扱わない。 |

## 計測の条件と第一反復

`quiz-data`のentry-v3にある7題庫と、追加のstandalone題庫を検証に使う。主な構造式は生成済みSVGであり、SMILESの実行時生成だけを速くしてこのデータへの効果と主張しない。7題庫には167種類のSVGがある。数式の抽出は全8題庫で159出現・148種類だった。

| 対象 | 修正前 | 修正後・解釈 |
| --- | --- | --- |
| menu checkboxの除去DOM | 163要素 | capacity文字node1件。desktop両paneと320/390pxの位置・入力・focusを回帰で確認する。 |
| SVG反復、4倍CPU制限 | median 20.2ms、p95 95.9ms | median 1.3ms、p95 5.5ms。同じ実SVG3サイズを各90回。SVG検査部分の比較であり全frameや初回unique一覧の時間ではない。 |
| 数式hot90回、4倍CPU制限 | 中央値1259.9ms | 229.9ms（約5.5倍）。実3式×30、6samples。MathMLを含むDOM構築CPUで、ネットワーク・layout・paint・FPSは含まない。 |
| 数式2回目3式、4倍CPU制限 | 41.4ms | 51.1ms。private template準備の費用がある。初出148式はnative直描画を維持し、大きい分散のため初回高速化を強く主張しない。 |
| SW 16MiB応答の返却前読取 | 16MiB | 256KiB。上限超過でcache枝を終了し、pageは全本文を受け取る。teeの先読みもあるため総heapを4MiBに保証するという意味ではない。 |
| schema 50k行、追加制約あり | 制約導入直後209.48ms | 調整後154.60ms。元mainの73.10msよりは遅く、安全な展開量検査の費用が残る。高速化だけを報告しない。 |
| schemaの実化学題庫 | 元main中央値6.89ms | 最終中央値10.92ms。実8題庫の正規化結果は同じ。膨張を拒否するための費用と、再parseを減らす今後の最適化を分ける。 |

SVGはsource／paletteの厳密一致、64件・source/key100万UTF-16単位・12,000要素を上限とするworking setである。呼出元には独立したDOMと内部IDを返す。SMILESも64件・source/SVG合計100万UTF-16単位までとし、分子のnative資源を描画後に解放する。これらの計数上限は実heap bytesそのものではない。

数式は初出を直接描画し、2回目にだけprivate templateを作って以降を再利用する。保持は128式・20,000 DOM nodes・262,144 serialized UTF-16単位まで。初出履歴も別途上限を持つ。巨大な式は保持せず、KaTeX自体の例外は当該式の失敗表示と全文の元式へ隔離して、次の式やクイズ全体を壊さない。

## メニュー・問題・編集画面の改善

[継続レビュー #111](https://github.com/bem130/quiz/issues/111) では、最初に不便が生じる操作を決め、変更前後で同じ手順を比較した。

| 場面 | 改善内容 | 確認する点 |
| --- | --- | --- |
| 長い問題一覧を移動する | [狭幅では履歴等を折りたたみ](compact-menu.md)、「出題設定へ」と「出題範囲へ」で移動できる。 | 画面を回転しても自分で決めた開閉状態を保つ。 |
| メニューを再読み込みする | [表示位置と開閉](menu-reload.md)、[手動選択と全解除](menu-selection-reload.md)を同じ履歴項目に保存する。[フォントの読み込み](font-reload-scroll.md)で一時的に縮んだ表示領域も考慮する。 | 明示された共有範囲と新しい操作を優先する。入力途中の文字やフォーカスを再現しない。 |
| 小さな画面で操作する | [全体を50〜170%の範囲で1%ずつ変更](ui-scale.md)できる。[操作領域](touch-targets.md)の下限を文字の倍率から切り離した。 | 選択行のラベルと入力欄の大きさを実測し、隣の操作に触れず目的の項目を選べることを確かめる。 |
| 設問の図を読む | [SVG・構造式の拡大](figure-zoom.md)を解答操作から分離した。 | 図の表示だけでは採点されない。拡大と画面回転後に注目位置を保ち、閉じると元の操作へ戻る。 |
| 問題を作る | [ソース文字サイズ](editor.md)は本文と独立して変更できる。 | 変換中の入力とカーソルを維持し、書き換えたファイルとプレビューを対応させる。 |
| 結果を共有する | [短いJSON](compact-results.md)に出典をまとめ、問題は先頭24書記素、選択肢は各12書記素を収録する。 | 出題時の版を使い、Gitの照合ができない場合は未確認として扱う。 |

## 操作別の測定結果

各行は別々の試験である。時間は特記のない限りデスクトップ版Chromiumの中央値。比較の基準、試行回数、測定区間は各記録に示した。数値を加算してアプリ全体の待ち時間とはしない。

| 操作と条件 | 変更前 | 変更後 | 解釈と残る課題 |
| --- | ---: | ---: | --- |
| [問題一覧の再読み込み](entry-performance.md)・外部16ファイルの応答を固定 | 10,117ms | 1,110ms | 起動時の重複取得と再解析を減らした。外部通信の待ち時間を含まない。変更後も最大110〜123msの長い処理を観測した。 |
| [問題ファイルの並列取得](entry-prefetch.md)・各応答を100ms遅延させて再読み込み | 3,376.5ms | 2,562.3ms | 前の行とは別の測定。最大2件まで同時に受け取り、保存順序と競合の検査を維持した。 |
| [草稿プレビュー](editor-performance.md)・300行、JSONタブを開く前の要素数 | 14,268 | 0 | JSONタブを開いてから40回カーソルを移動したときも、同タブの子要素の総入れ替えは40回から0回に減った。 |
| [化学の解答保存](session-replay-validation.md)・137候補、50回答 | 44.9ms | 6.0ms | CPUを4倍遅延させた別試行では330.0msから17.0ms。次問の描画は含まない。 |
| [バックアップの取得・検証](session-history-validation.md)・同じ化学問題集を使った過去50セッション | 1,354.1ms | 327.5ms | 同じ版の検証で索引を共有する。過去1セッションでは113.1msから117.5msに増えた。 |
| [次問抽選と選択肢作成](candidate-performance.md)・合成2万候補、テスト | 73.9ms | 36.6ms | 学習では81.6msから39.1ms。乱数の消費順と出題列を維持した。小規模な実題庫では処理時間が増えた例もある。 |
| [結果画面](result-performance.md)・数式と図を含む100回答、最初の同期処理 | 140.4ms | 35.7ms | 先頭10件を表示し、以降は自動で追加する。最終的には全件を表示するため、一覧全体のメモリーは必要になる。 |

[セッション終了時の調査](session-history-review.md)では、履歴の一部だけを読む方式にすると他のタブからの変更や破損を見落とす条件を確認した。保存形式とトランザクションを維持した結果、[過去の回答が1万件ある試行](session-history-validation.md)の終了時間は414.0msで、全件取得が大半を占めた。今後、実際の履歴と端末で発生頻度を確認する価値がある。

## 配信とオフライン

当初の公開ファイルには約7.39MBのRDKit WASMと約3.92MBのMonaco本体が含まれる。必要な画面でだけコードを実行しても、オフライン準備では両方を取得する。[KaTeXのフォント](katex-font-delivery.md)をWOFF2に絞り、未使用だった40ファイル、816,780バイトをオフライン準備から除いた。通常表示で使う数式の書体は維持した。

標準書体の [Klee One](klee-one-font.md) は2,864,144バイトのWOFF2を同じサイトから配信する。読み込み中は代替フォントを使い、外部の題庫や草稿でも収録文字をオフラインで表示できる。保存容量、通信量、初回表示に必要な処理量は別々に評価する。

初回表示で取得したファイルは、オフライン準備時に変更の有無をサーバーに問い合わせる。ローカルで同じ公開ファイルを使った比較では、ChromiumとFirefoxで初回表示と準備の合計が約10.20MBから約7.18MBになった。WebKitでは同じ本文が2回転送された。各条件1回で、サーバーの応答やブラウザーのキャッシュに依存する。保存前にファイルの種類・長さ・内容の検査を毎回行う。

自動試験と公開版の記録は各Issue、PR、CI、Pagesの実行結果を参照する。[Windows版WebKitの保存先のパス長による失敗](webkit-precache.md)と、実際のiOS Safariでの確認を区別する。実機のタッチ・画面キーボード・日本語IME・読み上げ・フレーム時間は [#72](https://github.com/bem130/quiz/issues/72) と[実機の手順](mobile-acceptance.md)で追跡する。

## 縦持ちの解説の表示領域

`1a63a27`を基準に、320×568、UIスケール170%（内部のtext-scaleは1.02）、800×400のSVGを含む4択と長い解説で追加確認した。Chromium・Firefox・WebKitとも、回答後の解説本文が高さ0px、scrollHeight約775pxとなった。問題パネルと解説を最下端までscrollしても本文は見えない。主領域の`min-height: min-content`と、縦配置の補助領域のflex縮小が競合するためだ。選択肢へ通常のscrollで到達できることとは別の、情報を読めないP1の不具合である。

縦持ちでは解説と補助領域の自然な高さを保持し、問題パネルのscrollで本文全体へ到達する。解説内に同方向のscrollを重ねない。誤答履歴は既存の開閉を維持し、開いた一覧だけを40dvh以内の内部scrollへ制限する。長いsessionで履歴が伸び続けることを避けるための例外であり、本文は高さ0へ縮めない。横持ち・desktopのpane比率は変更しない。

回帰試験は320×568の100%・170%、390×844の140%で、4図選択肢、回答後の解説末尾の実hit-test、解説の内部scroll不要、履歴の開閉と実表示高・高さ上限、次問から結果への到達、全体の横はみ出しを確認する。3ブラウザーの既存レイアウト試験（横向き、低い画面、editorを含む）も併用する。これはdesktopブラウザー上の小画面検証であり、スマートフォン実機の指操作の証明とは区別する。

320×568・360×640・390×844、UIスケール100/140/170%を含む15条件で、4枚の図がある選択肢までスクロールし、解答から結果へ進めた。調査時に見つかった常駐欄の占有、図の拡大方法、選択行の押しにくさは、上記のメニュー、図、操作領域の改善で扱った。

検証結果は`npm run check`成功（unit 192件）、新規9件と既存15件の計24ブラウザー試験成功。`tmp/phone-survey/explanation-before.json`と`*-explanation-before.png`は元のportrait規則をページへ再適用して再採取した対照であり、3ブラウザーとも本文高0pxを再現する。修正後は774〜776pxとなり、内部scrollなしで末尾へ到達する。元の失敗と修正後の記録は混同しない。
