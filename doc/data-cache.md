# 題庫キャッシュと出典照合

通常の題庫とSVGは既存のnetwork-first経路を使い、応答をページへ返した後に上限4MiB・32件のCache Storageへ保存する。取得失敗や5xxでは保存済みの応答を利用できる。任意のHTTP(S)出典を扱い、特定の題庫リポジトリを前提にしない。

取得元のRequestが `cache: 'no-store'` を指定したデータは、このCache Storageの検索・保存・オフラインfallbackを使わずネットワークへ渡す。結果コピーのcommit照合もこの境界を通る。通常の題庫取得は既定のRequest cache modeを使うため、出典照合の分離によってオフライン利用を失わない。SWがネットワーク取得時に内部で付ける `no-store` と、呼出し元のRequestの指定を区別する。

保存の置換には `Cache.put` を単独で使う。保存前の `delete` は行わない。[Cache API](https://developer.mozilla.org/en-US/docs/Web/API/Cache)はHTTPのキャッシュヘッダーを自動で尊重しないため、アプリの方針をSWが判断する。[Cache.put](https://developer.mozilla.org/en-US/docs/Web/API/Cache/put)は一致する応答を上書きし、[仕様のbatch操作](https://w3c.github.io/ServiceWorker/#batch-cache-operations)では失敗時に変更を戻す。置換前に別操作として削除すると、その保護を使えない。

変更前の実行harnessでは、通常題庫32件の後にJSON MIMEのno-store API/raw応答を読むと先頭の題庫が消え、照合用応答が32枠へ入ることを確認した。rawサーバーのMIMEが `text/plain` の場合は、既存のMIME判定によって保存されない。この再現はすべてのGitHub raw応答が保存されるという主張ではない。putの容量エラーを注入した試験では、ネットワークの新応答は読める一方、旧キャッシュが失われた。

単体試験では32枠、no-storeの非保存・非fallback、通常題庫とSVGのオフライン利用、put失敗時の旧値保持を確認する。native SWの試験はローカルHTTP fixtureで実際のCache APIを使い、`Vary: *`によるput拒否で旧値が保持されることを確認する。これは実端末の空き容量不足を再現した試験ではない。空のprecacheと完了通知の観測だけを試験用に追加し、ネットワーク取得やCache操作はブラウザーのAPIをそのまま呼ぶ。
