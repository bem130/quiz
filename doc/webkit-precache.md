# Windows版WebKitのprecache失敗と検証用profileのパス長

## 確認した原因と範囲

Issue [#89](https://github.com/bem130/quiz/issues/89) で観測した初回install失敗を、Windows版Playwright WebKitのCacheStorage書き込みで再現した。同じ配信内容でも、検証用persistent profileの絶対パス長が62文字なら成功し、63文字なら先頭資産の `cache.put` が失敗した。アプリとService Workerを実行しない独立したCache APIの試験でも同じ境界を確認した。

確認環境はWindows、Node.js 24.14.1、`@playwright/test` 1.65.0、同梱WebKit revision 2388（browser version 27.2）である。対象は診断実装commit `dc559a7` から生成したローカルの固定dist、版 `source-31db738422aa15ca7ed2f567` で、専用Vite previewの `http://127.0.0.1:5197/quiz/` を使用した。比較中にsource、dist、OS設定を変更していない。

| profileの絶対パス長 | 同一artifactの初回install |
| --- | --- |
| 43文字 | 2回とも成功、85資産をprecache |
| 62文字 | 2回とも成功、85資産をprecache |
| 63文字 | 2回とも失敗 |
| 64文字 | 4回とも失敗、各UI再試行も30秒以内に回復せず |
| 64文字の失敗profileを62文字の場所へ複製 | 同じoriginで成功、85資産をprecache |

失敗時は未制御windowへ次の診断が届いた。HTTP、MIME、本文サイズとSHA-256の検査を通過した後の書き込み失敗であり、controllerの待機時間を延ばすことでは回復しなかった。

```json
{
  "type": "QUIZ_PRECACHE_FAILURE",
  "version": "source-31db738422aa15ca7ed2f567",
  "stage": "cache-put",
  "asset": "assets/KaTeX_AMS-Regular-BQhdFMY1.woff2",
  "status": 200,
  "name": "TypeError"
}
```

## Cache APIだけの比較

SW scope外の同一loopback originの404ページで、scriptが0件、controllerがないことを確認してからnative CacheStorageを操作した。各条件は独立した新規profileで実行した。

| profileの絶対パス長 | fetchしたResponse | 検証済みArrayBufferから作ったResponse |
| --- | --- | --- |
| 62文字 | 保存成功、1件、28,076 bytesをreadback | 保存成功、1件、28,076 bytesをreadback |
| 63文字 | TypeError、0件、readbackなし | TypeError、0件、readbackなし |

両条件の取得結果はHTTP 200で、サイズとSHA-256がmanifestに一致した。長いパスでのnative例外は `Failed writing data to the file system` だった。Responseのcloneやstreamの扱いを変更する回避策には根拠がない。

成功時のCacheStorage blobは、profileの下にhashとUUIDからなる197文字の階層を作った。profileが62文字のとき実ファイルの絶対パスは259文字、63文字なら同じ構造が260文字となる。この境界は、NULを含むlegacy Win32の `MAX_PATH = 260` と一致する。[Microsoftの公式資料](https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation)は、長いパスの利用にOSとアプリ双方の対応が必要であると説明している。

ここで確認したのは同梱Windows WebKitのfile I/Oの制約である。NTFS自体の普遍的な上限、全WebKit版や実iOS Safariの仕様とは扱わない。browser内部の具体的なWindows APIやOS error codeは採取していない。

## 最小の再現手順

リポジトリのrootで `npm ci --no-audit`、`npx playwright install webkit`、`npm run build` を実行し、別の端末で `npm run preview -- --port 5197 --strictPort` を起動する。以下をUTF-8の `tmp/wk89-repro.mjs` として保存し、rootから `node tmp/wk89-repro.mjs` で実行する。既存profileやOS設定を変更せず、新しいprofileと記録を `tmp` 内に残す。

```js
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { webkit } from '@playwright/test';

const base = path.resolve('tmp');
await mkdir(base, { recursive: true });
const evidence = await mkdtemp(path.join(base, 'wk89-evidence-'));
const origin = 'http://127.0.0.1:5197';
const manifest = JSON.parse(await readFile('dist/precache-manifest.json', 'utf8'));
const asset = manifest.assets.find(item => /\/KaTeX_.*\.woff2$/u.test(item.url));
assert.ok(asset);
const results = [];

for (const size of [62, 63]) {
  const label = `wk89-${randomUUID().slice(0, 8)}-`;
  const padding = size - base.length - 1 - label.length;
  assert.ok(padding >= 0, 'この再現試験には短い作業場所が必要である');
  const profile = path.join(base, label + 'x'.repeat(padding));
  assert.equal(profile.length, size);
  const context = await webkit.launchPersistentContext(profile, {
    headless: true, viewport: { width: 1280, height: 800 }
  });
  try {
    await context.setOffline(false);
    const page = context.pages()[0] ?? await context.newPage();
    // Viteの既存404応答を利用する。SWのscope外でapp JSは動かさない。
    await page.goto(`${origin}/wk89-inert`);
    const probe = await page.evaluate(async ({ origin, asset }) => {
      if (document.scripts.length || navigator.serviceWorker.controller)
        throw new Error('制御されていないscriptなしのページが必要である');
      const url = new URL(asset.url, origin).href;
      const response = await fetch(url, { cache: 'reload' });
      const body = await response.clone().arrayBuffer();
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))]
        .map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (response.status !== 200 || body.byteLength !== asset.size || hash !== asset.sha256)
        throw new Error('先に配信内容の不一致を解決する必要がある');
      const cache = await caches.open('wk89-path-probe');
      let failure = null;
      try { await cache.put(url, response); }
      catch (error) { failure = { name: error.name, message: error.message }; }
      const saved = await cache.match(url);
      return { failure, entries: (await cache.keys()).length,
        readbackBytes: saved ? (await saved.arrayBuffer()).byteLength : 0 };
    }, { origin, asset });
    results.push({ profile, size, version: manifest.version, asset: asset.url, probe });
  } finally { await context.close(); }
}
await writeFile(path.join(evidence, 'report.json'), JSON.stringify(results, null, 2), 'utf8');
console.log(evidence);
```

アプリの初回installを確認する場合も、各条件に別の新規profileを作る。`/quiz/` へ遷移し、開始ボタン表示後にcontrollerまたは既存の失敗案内を待つ。登録とcacheの事前照会は行わず、先に `navigator.serviceWorker` の `message` listenerを登録すれば失敗DTOを採取できる。診断の前後でprofileの場所を変えた場合は、パス長と複製元を必ず記録する。

## 公開確認と記録の扱い

- 検証用profileは、長い証拠フォルダの下に入れず、短い専用pathへ分離する。起動前に絶対パス長を確認する。今回のengineで観測した62文字の境界へ依存せず、十分な余裕を残す。
- 旧失敗profileはそのまま保持し、確認には複製を使う。今回確認した旧公開失敗profileの65文字、旧ローカル失敗profileの74文字という長さは、この制約と整合する。
- 短いprofileでの公開URL確認は、期待するアプリ版、controller、全precache、実browser再起動後のoffline動作まで確認する。単に `cache.put` のPromiseがresolveしたことを保存成功とはせず、件数とreadbackも確認する。
- 成功profileの結果で元の失敗記録を置き換えない。Windowsの検証profile制約、別の配信・通信・整合性の失敗、未検証の実iOS/Androidを分けて記録する。
- SWの整合性検査やライフサイクルを緩める必要はない。診断DTOはscope内clientの開発者consoleに限定し、例外message、利用者データ、外部への送信を追加しない。

今回の証拠は専用worktreeの `tmp/wk89-local-{tZTBMk,6KbrYF,BjqxXO,5PIrJn,efPbXh}/report.json` と `tmp/wk89-cache-api-h18ZHf/report.json` に保存した。これらはローカル検証用であり、リポジトリの配信物には含めない。
