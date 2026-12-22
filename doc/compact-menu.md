# 狭い画面のメニュー

`e2f3a20`を基準に、4つのwidgetをnative detailsへまとめた。見出しは「お気に入り / 更新 / 学習 / ミス」。横幅900px以下または縦持ちでは初期状態を閉じ、閉じた面積は44pxにする。desktopは初期状態で4項目を表示する。見出しはdesktopにも残し、利用者が開閉でき、回転でfocusを隠さない。表示幅が変わっても、本人が指定した開閉を自動で変更しない。

狭幅の上部には選択件数と「出題設定へ」を同じ行に置く。長い出題一覧の末尾を毎回辿らず、設定paneへscrollしてfocusを移せる。「出題範囲へ」で一覧の見出しへ戻る。移動自体で開始や保存を行わず、開始buttonは従来の1つのまま。UI倍率、配色、学習条件、選択内容を変更しない。既存のtouch activation guardを共有する。

開閉とscrollは既存のmenu UI/reload checkpointを使う。gridのDIVとuiKeyを維持し、4つのcardには安定したanchorを付け、項目追加時の位置を補正する。新しい永続設定やstorageは作らない。同じ履歴項目のreload/更新で復元し、別タブ・別URL・別ユーザーへ転記しない。reload時の未確定入力とfocusを復元しない既存方針も保つ。明示した「出題設定へ」「出題範囲へ」による移動は、位置保持とは区別する。

同梱3題庫、Klee One読込後、Chromiumで320×568・170%と390×844・100%の画像を確認した。閉じた要約欄44px、移動の行44px、一覧/設定用の表示領域はそれぞれ約306px/661pxだった。原記録は専用作業ディレクトリの`tmp/phone-survey/default-menu.json`、`default-320-170.png`、`default-390-100.png`。スマートフォン実機・画面キーボード・OS gesture・読み上げの試験とは区別する。

回帰試験は60patternの長い一覧から設定・唯一の開始buttonへの移動、選択件数の差分更新、44px、desktop初期表示、widgetの追加更新とfocus、展開とscrollの同じタブreload、回転、閉じた状態の復元を3ブラウザーで確認する。既存のメニュー入力・合成IME・更新/削除・リロード・復元/reset・低い画面・editor試験も併用する。

検証結果は`npm run check`成功（unit 218件、型検査、lint、本番ビルド）。固定sourceの新規12件＋既存63件、計75件がChromium・Firefox・WebKitで成功した（unexpected/flaky各0）。暗色テーマの320×568・170%でも要約欄は44pxで、文字色と背景色は既存変数を継承した。原記録は`tmp/compact-check.log`、`tmp/compact-results.json`、`tmp/compact-dark.json`、`tmp/compact-dark-320-170.png`。実Service Workerの版切替を含む公開後の検証とは区別する。
