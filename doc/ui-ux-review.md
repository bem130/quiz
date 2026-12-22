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

## 次の反復

[#111](https://github.com/bem130/quiz/issues/111)で、非表示JSONタブとカーソル移動による編集preview全文生成、refreshごとの全題庫再parse/prepare、session履歴の全走査、大きな候補poolのfilter/shuffleを継続評価する。mobile常駐widgetsの占有、手動倍率の自由入力、操作targetとソースの可読性も、現表示密度の好みを維持して比較する。

最初の公開入力は約14.1MBで、RDKit WASM約7.39MB、Monaco本体約3.92MBを含む。コードの必要時読込は初回entryの解析負荷を減らすが、全資産をofflineへ準備する契約ではそれらも取得する。初回entryの削減とoffline転送総量の削減を同一視しない。

測定JSON・画像・途中失敗は`tmp/`へ保存し、共有可能な正本は各issue／PR／CI／Pages runとする。変更後は必須検査と公開版で確認する。実機touch、OS IME、画面キーボード、読み上げ、120Hzは別証拠として [#72](https://github.com/bem130/quiz/issues/72) で追跡する。WebKitの特定profileでの初回install不成立 [#89](https://github.com/bem130/quiz/issues/89) は成功profileの結果で閉じない。

## 縦持ちの解説の表示領域

`1a63a27`を基準に、320×568、UIスケール170%（内部のtext-scaleは1.02）、800×400のSVGを含む4択と長い解説で追加確認した。Chromium・Firefox・WebKitとも、回答後の解説本文が高さ0px、scrollHeight約775pxとなった。問題パネルと解説を最下端までscrollしても本文は見えない。主領域の`min-height: min-content`と、縦配置の補助領域のflex縮小が競合するためだ。選択肢へ通常のscrollで到達できることとは別の、情報を読めないP1の不具合である。

縦持ちでは解説と補助領域の自然な高さを保持し、問題パネルのscrollで本文全体へ到達する。解説内に同方向のscrollを重ねない。誤答履歴は既存の開閉を維持し、開いた一覧だけを40dvh以内の内部scrollへ制限する。長いsessionで履歴が伸び続けることを避けるための例外であり、本文は高さ0へ縮めない。横持ち・desktopのpane比率は変更しない。

回帰試験は320×568の100%・170%、390×844の140%で、4図選択肢、回答後の解説末尾の実hit-test、解説の内部scroll不要、履歴の開閉と実表示高・高さ上限、次問から結果への到達、全体の横はみ出しを確認する。3ブラウザーの既存レイアウト試験（横向き、低い画面、editorを含む）も併用する。これはdesktopブラウザー上の小画面検証であり、スマートフォン実機の指操作の証明とは区別する。

専用作業ディレクトリの`tmp/phone-survey/report.json`に、320×568・360×640・390×844、UIスケール100/140/170%の調査を保持する。全15条件で4図選択肢へscrollしてtapし、回答・結果へ到達した。`tmp/phone-survey/explanation-after.json`と`*-explanation-after.png`に解説の追加確認を保持する。常駐widget、図の独立拡大導線、25px程度の行label targetなどのP2候補は引き続き比較し、この修正で全体の表示密度や倍率は変えない。

検証結果は`npm run check`成功（unit 192件）、新規9件と既存15件の計24ブラウザー試験成功。`tmp/phone-survey/explanation-before.json`と`*-explanation-before.png`は元のportrait規則をページへ再適用して再採取した対照であり、3ブラウザーとも本文高0pxを再現する。修正後は774〜776pxとなり、内部scrollなしで末尾へ到達する。元の失敗と修正後の記録は混同しない。
