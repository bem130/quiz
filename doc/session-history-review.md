# セッション終了時の履歴読取り調査（#111）

結論は、DB v3への即時変更を保留し、既存v2と旧タブの動作を維持することである。indexは対象行の取得量を大きく減らすが、現行の旧コードをDB v3へ接続できなくする。起動時snapshotやキー差分だけを正本にする代替も、現行APIの正当な操作を見落とす。今回は実装を変更していない。

調査対象は `d199ed5b72651af0dfb8f636c256d9871b721c46`。#131の`sessionGuard`追加は別作業であり、この調査には含まない。

## 現在の処理と守る境界

- `src/web/storage/database.ts` の `finishSession` は、保存世代とsessionを読み、全attemptを`getAll`して一件ずつ検証し、対象sessionの時刻と集計を確認して終了を保存する。
- 全処理は同じreadwrite transaction内にある。検証と終了書込みを別transactionへ分割すると、その間に別タブの回答が増える余地が生じる。
- `AttemptRecord.id`は`operationId`である。UIは`crypto.randomUUID()`を使うが、保存APIは任意の非空IDを受け付ける。主キーからuser、session、回答時刻を求める契約はない。
- `__storage-generation`はバックアップ復元と全削除で変わる。通常のユーザー・題庫削除や回答追加の全変更を記録するカウンターではない。
- 現処理は無関係なsessionの構造不正も拒否する。対象sessionだけを取得する変更では、この全体検査の意味が変わる。取得した対象行の検証を省かず、全体検査をどこで行うか別途決める必要がある。

## native IndexedDBでの実測

WindowsのPlaywright Chromium / Firefox / WebKit、CPU減速なし。他sessionのattempt 10,000件と対象sessionの5件を用いた。各処理を6回実行し、最初を除く5回の中央値を示す。index構築は一回の時間。物理スマートフォン、120fps、実機Safariの結果ではない。

| browser | 現finishSession全体 | 全件取得＋検証 | index取得5件＋検証 | index初回構築 |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 757.7 ms | 827.3 ms | 2.2 ms | 1,324.5 ms |
| Firefox | 322 ms | 255 ms | 2 ms | 1,786 ms |
| WebKit | 326 ms | 129 ms | 27 ms | 3,102 ms |

index列はDB問合せの試作測定であり、新しい`finishSession`の全体時間ではない。sessionの読取り・検証・世代確認・終了書込みを含む完成実装は作成していない。browser間、別試行間の値を直接の速度比として扱わない。

## index追加のリスク

候補は`attempts.createIndex('bySessionId', 'sessionId', { unique: false })`である。session IDはDB全体のsession主キーなので、userとの複合indexは必須ではない。session IDだけで取得すれば、対象sessionを指す不正な別userの行も検証対象に含められる。

indexはupgrade transactionで追加する必要がある。[createIndexの制約](https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/createIndex)と[IndexedDB仕様](https://www.w3.org/TR/IndexedDB/)を確認した。既存行からの索引作成はブラウザーが行い、通常のput・delete・clearでも自動更新される。バックアップのdomain形式`version: 2`を物理DBの版と一緒に変える必要はない。

3ブラウザーで次を確認した。

- v2へindexだけを追加してv3へ更新でき、重複するsession IDも非unique indexに格納される。
- upgradeを明示abortすると、DBはv2へ戻り、indexは存在せず、既存recordは保持される。実容量不足を起こした試験ではない。
- `sessionId`欠損行はindexに含まれない。全10,006行に対してindexは10,005行となった。対象session IDを持つ不正行は問合せに含まれ、既存guardで拒否できた。
- 現行`QuizStorage`は`versionchange`で接続を閉じる。その後の旧handleは`closed`を返し、旧版の`open(name, 2)`はv3へ`VersionError`を返す。
- 閉じない旧接続がある場合は`versionchange → blocked → 接続close → upgrade`となる。現在のopen処理はblockedを返してもopen要求自体は継続するため、後で旧接続が閉じるとupgradeが進み得る。

追加indexの構造上のリスクは低い。一方、旧タブと公開版の切替には相応の運用リスクがある。保存済みrecordがindex更新で消えるという結果ではないが、閉じた旧handleでは次の回答・草稿保存を開始できない。未保存テキストは旧タブのメモリに残るため、解決のために再読み込みや終了を強いると失う恐れがある。編集中テキスト消失そのものは実機再現していない。

新しいJSを取り下げても、commit済みのDB v3はv2へ戻らない。将来indexを導入する場合は、既知のv3構造を旧互換版でも開けること、versionchange後に未保存bufferを捨てず再接続できること、未対応の旧タブが残る場合の公開手順を先に設計する。[旧タブとの更新調整](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB)を省略して単に版番号を上げない。

## v2のまま使う案の評価

| 案 | 判断 |
| --- | --- |
| `startedAt`以降・該当userだけをfilter | 全件getAllの後にfilterしてもclone量は減らない。現在の主キーで時刻やuserの範囲指定はできない。 |
| 起動時の全履歴を保持し、終了時はSessionStateの回答IDだけをget | 未知の別タブ回答を見落とす。UI履歴だけを保存内容の正本にしない。 |
| 起動時snapshot＋getAllKeys差分 | キー再利用を検出できない。下記の正常API反例があるため、そのまま採用しない。 |
| 永続のsession別カウンター・回答ID一覧 | v2にfieldやsettingは追加できるが、旧writerは更新しない。物理schema変更がなくても整合性の契約が必要となる。 |
| 別DBの索引cache | 元DBと同じtransactionで更新できない。旧タブ・復元・途中終了を含めた正本にはできない。 |
| 全件検証と集計を一回のloopにまとめる | 既存契約を保ちやすい最小案。中間配列を減らせるが全件cloneは残る。効果は未測定。 |
| 全件を小さなbatchで取得・検証 | schema・旧タブ・全体検証を維持できる。作業中のJS配列を小さくできるが、今回の終了待ち時間は改善しなかった。 |
| 終了transaction全体をDedicated Workerへ移す | DB v2を維持して全件clone・検証をmain threadから外す候補。総I/Oは減らない。#131のguard・取消し・返却DTO・復元後の接続更新を先に設計する。未実装・未計測。 |

### snapshot・キー差分の反例

現行Storage APIだけを使い、別userの回答を作り、そのuserを削除してから、削除済み回答IDを対象sessionの新回答に再利用した。

| 観測 | 結果 |
| --- | --- |
| 全attempt件数 | 10,006 → 10,006 |
| 全主キー集合 | 同じ |
| storage generation | 同じ |
| 対象sessionの回答数 | 5 → 6 |
| 全体backup検証 | 成功 |
| 現finishSessionへ旧5件summaryを渡す | conflictで拒否 |

したがって、件数・キー集合・generationが同じなら回答の所属も同じとは判断できない。UUID形式への制限だけでも、削除済みIDの再利用は防げない。raw IndexedDBへ不正書込みした反例ではない。

### v2問合せの試作測定

全履歴の検証済みsnapshotを作った後、他sessionへ25件、対象へ1件追加し、別の1件を削除した。10,030個のキー差分から31件をgetし、対象6件を取り出す試作を測定した。これは上記のキー再利用問題を解決した実装ではない。

| browser | 全件取得＋検証 | getAllKeysのみ | キー差分＋31点get |
| --- | ---: | ---: | ---: |
| Chromium | 404.1 ms | 20 ms | 17.5 ms |
| Firefox | 227 ms | 25 ms | 34 ms |
| WebKit | 113 ms | 28 ms | 503 ms |

少数のgetへ分解すれば必ず速くなるわけでもない。全10,005件の検証を保つ256件batch・40要求の別試行も次の結果だった。

| browser | 一括取得＋検証 | batch取得＋検証 |
| --- | ---: | ---: |
| Chromium | 487.3 ms | 559.2 ms |
| Firefox | 196 ms | 197 ms |
| WebKit | 140 ms | 640 ms |

batch案を終了時間の高速化として採用する根拠はない。frame停止やメモリの改善量は別途測る必要がある。

## 次の判断

1. DB版と回答キーを維持し、世代確認・session検証・全attempt検証・集計・終了保存を同じtransaction内に残す。#131の`sessionGuard`を統合する際もこの境界を維持する。
2. 小さい変更なら単一パス集計の割当て削減を先に測る。終了時間を大幅に減らせるとは約束しない。
3. main threadの停止が問題ならWorker案を独立して評価する。[WorkerでもIndexedDBを利用できる](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/indexedDB)が、検証だけをWorkerへ送り、書込みを別transactionへ戻す分割はしない。全履歴をWindowへpostMessageで戻す案もclone量を再び増やす。現在のUIはfinishSessionの返却recordを使わず成否だけを見るが、既存API互換と#131のlive guardを保つ設計合意が必要である。
4. session単位のI/O削減が必要ならindexを長期候補に残す。旧互換reader・未保存テキスト・offline旧版・rollback時の再接続を先に解決し、target検証と全体検査の役割を明記してから導入する。

計測用scriptとJSONは専用worktreeの`tmp/history-index-probe.json`、`tmp/history-keys-probe.json`、`tmp/history-key-reuse-probe.json`、`tmp/history-batch-probe.json`、`tmp/history-review-summary.json`に保存した。DBの変更は新しい一時browser context内の調査用DBに限り、アプリのsource・公開先・ユーザーデータには変更を加えていない。
