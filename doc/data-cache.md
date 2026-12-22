# 題庫キャッシュと出典照合

通常の題庫とSVGは既存のnetwork-first経路を使い、応答をページへ返した後に上限4MiB・32件のCache Storageへ保存する。取得失敗や5xxでは保存済みの応答を利用できる。任意のHTTP(S)出典を扱い、特定の題庫リポジトリを前提にしない。

取得元のRequestが `cache: 'no-store'` を指定したデータは、このCache Storageの検索・保存・オフラインfallbackを使わずネットワークへ渡す。結果コピーのcommit照合もこの境界を通る。通常の題庫取得は既定のRequest cache modeを使うため、出典照合の分離によってオフライン利用を失わない。SWがネットワーク取得時に内部で付ける `no-store` と、呼出し元のRequestの指定を区別する。

保存の置換には `Cache.put` を単独で使う。保存前の `delete` は行わない。[Cache API](https://developer.mozilla.org/en-US/docs/Web/API/Cache)はHTTPのキャッシュヘッダーを自動で尊重しないため、アプリの方針をSWが判断する。[Cache.put](https://developer.mozilla.org/en-US/docs/Web/API/Cache/put)は一致する応答を上書きし、[仕様のbatch操作](https://w3c.github.io/ServiceWorker/#batch-cache-operations)では失敗時に変更を戻す。置換前に別操作として削除すると、その保護を使えない。

変更前の実行harnessでは、通常題庫32件の後にJSON MIMEのno-store API/raw応答を読むと先頭の題庫が消え、照合用応答が32枠へ入ることを確認した。rawサーバーのMIMEが `text/plain` の場合は、既存のMIME判定によって保存されない。この再現はすべてのGitHub raw応答が保存されるという主張ではない。putの容量エラーを注入した試験では、ネットワークの新応答は読める一方、旧キャッシュが失われた。

単体試験では32枠、no-storeの非保存・非fallback、通常題庫とSVGのオフライン利用、put失敗時の旧値保持を確認する。native SWの試験はローカルHTTP fixtureで実際のCache APIを使い、`Vary: *`によるput拒否で旧値が保持されることを確認する。これは実端末の空き容量不足を再現した試験ではない。試験用のprecacheには小さな固定JSONをhash付きで登録し、実際のinstallで整合性を確認する。FetchEventの完了を観測し、通常の取得とCache操作はブラウザーのAPIをそのまま使う。storage障害の専用試験ではdata cacheのopen・match・delete失敗だけを注入する。

同じworker内のnetwork-first開始順でURLごとの最新ticketを管理し、putと404/410による削除の直前に確認する。先行応答の本文が遅くても、後続の更新・削除後に旧内容を保存しない。ネットワーク取得と本文読取を直列化せず、put・delete・件数整理だけを順番に実行する。保存処理が失敗しても後続の処理を続ける。

追跡するURLは同時128件までとし、完了・次の同一URL要求・20秒のlease満了でticketを破棄する。上限やleaseに達した取得もネットワーク応答と既存キャッシュのfallbackを維持し、その要求による保存・削除は省く。単体試験は旧body/旧headerの後着、新200・404・410・5xx、進行中putの成功/失敗、追跡上限とlease後の後着を確認する。native試験も旧bodyを開いたまま後続応答を完了させ、更新・削除・5xx後の巻戻りがないことを確認する。

この順序制御は一つのworker内のcache mutationを対象とする。別の版のworkerや別コードが同じCache Storageへ書く場合、既に開始したブラウザーのCache操作の取消し、完全なHTTP同時性は保証しない。

network-firstではHTTP取得を先に開始し、data cacheを開けなくても取得できた応答をそのまま返す。404/410の削除に失敗しても旧200へ置き換えない。5xxと通信失敗ではdata cache、静的cacheの順に個別に試し、一方のstorage障害で他方のfallbackまで失わない。両方使えない場合は、取得できた5xxを保持し、通信失敗はnetwork errorとして返す。data cacheの削除自体に失敗した場合、保存済みの旧entryが消えたとは保証しない。
