# touchからkeyboardへ切り替える操作

## 確認した不具合

Pages run `51176509905`、main `6e88e3b` のChromiumで、選択行をtapした直後のfocus＋Spaceによるcheckboxの切り替えに失敗した。CIのtraceは保存されていなかった。Windowsで既存touch関連を5周した25件と、3engineの単独tap→Spaceは成功したため、CIの単発失敗の原因までは断定しない。

一方、Spaceのkeydownとkeyupの間に非同期の一覧更新が完了すると、アプリがmenuのDOM全体を交換する実害を再現した。focusを同じ設定の新checkboxへ戻しても、押し始めたnative要素が失われるため標準clickが発生しない。renderなしの対照では同じSpace操作でclickとchangeが発生した。

回帰では実IDBで別の題庫を削除し、完了済みのlistPackagesの返却だけを保留する。その間に残る題庫をtapしてSpaceを押し、返却を再開すると、state更新・削除通知に伴うrenderが起こる。変更前はnative要素の交換とSpace activationの喪失を確認できる。試験用にIDB transactionの寿命や保存結果を書き換えない。

## 実装

`menu-activation.ts` は、題庫patternを選択するnative checkboxのSpace操作をkeydownからkeyupまで追跡する。同じmenuのDOM交換を保留し、keyupの標準clickが完了した後の最初のanimation frameで、最新stateを使って保留中のrenderを行う。データの更新と保存、通知は先に完了する。

repeatのkeydownでは世代を進めない。次の独立したkeydownは世代を進め、前のkeyupのcallbackが新しい操作の保留を解除しないようにする。window blurとdocument hiddenでは操作をcancel扱いで即時解放し、非表示中のanimation frame再開を待たない。画面変更、起動・エラー、busy、設定置換、user切替などmenuの保持を破棄する場合も解除する。

既存のIME compositionの保留と協調する。文字入力やrange、button等はこのSpace境界の対象に含めない。保留中に別controlがclickされた場合は最新menuの描画を先に完了し、DOM交換で失効した旧targetのcallbackを止める。menu以外のeditorの移動・保存を保留しない。touchの250ms連打防止は変更せず、keyboardのclickはnative動作を利用する。

操作対象の題庫自体が削除・更新された場合に、古いpatternを選択へ戻さない。checkboxのchangeは、同じuserで、現在の題庫一覧に同じprepared参照がある場合だけ受理する。readDataは同package ID・canonical revision全文・JSONが一致したときだけpreparedを再利用するため、無関係な題庫の削除では正当な操作を保ち、対象の削除や版変更では拒否できる。全候補の再走査や新しいcacheは追加しない。

[Pointer Events](https://www.w3.org/TR/pointerevents/#the-click-auxclick-and-contextmenu-events) は非pointer入力のclickをpointerType空・pointerId -1として区別する。[UI Events](https://www.w3.org/TR/uievents/#event-type-keydown) の標準activationを維持し、テストのイベント記録でもSpace clickのdetail 0とpointerType空を確認した。

## 検証と境界

関連browser回帰では、touch直後のSpace、repeat、非同期一覧更新、blur・hiddenからの復帰、touchの250ms境界、旧callbackの拒否、各倍率の操作領域を確認する。menuの入力・caret・focus・IME保持と表示サイズの回帰も継続する。

`touch-targets.spec.ts` はSpace失敗時にkeydown / keyup / click / change / focusの短い記録を添付する。要素にはWeakMapで識別番号を付け、同じ設定でもDOMが交換された場合を区別する。待機時間や判定許容の変更によって成功扱いにはしない。

診断の対照結果は専用worktreeの `tmp/touch-keyboard-events.json` と `tmp/touch-held-space-before.json`、変更前の回帰traceは `tmp/touch-keydown-before-evidence/` に保持する。CI元失敗と今回再現の因果、物理端末でのkeyboard・touch切替は未検証である。

最終ソースで `npm run check` の234 unit、型・lint・build・UTF-8検査に成功した。touch activation / touch targets / menu state / UI scaleの回帰はChromium・Firefox・WebKitの計69件が成功した。CIの元traceはなく、Windowsで修正前の元touch関連5周も25件成功したため、CI再実行での確認と失敗時の診断収集は継続する。
