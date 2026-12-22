import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

class MemoryCache {
    readonly entries = new Map<string, Response>();
    readonly requestHeaders = new Map<string, Headers>();
    match(request: Request | string, options: Readonly<{ ignoreVary?: boolean }> = {}): Promise<Response | undefined> {
        const actual = typeof request === 'string' ? new Request(request) : request;
        const cached = this.entries.get(actual.url);
        if (!cached) return Promise.resolve(undefined);
        if (!options.ignoreVary) {
            for (const header of (cached.headers.get('Vary') ?? '').split(',').filter(Boolean)) {
                if (actual.headers.get(header.trim()) !== this.requestHeaders.get(actual.url)?.get(header.trim())) return Promise.resolve(undefined);
            }
        }
        return Promise.resolve(cached.clone());
    }
    put(request: Request | string, response: Response): Promise<void> {
        const actual = typeof request === 'string' ? new Request(request) : request;
        const retained = response.clone();
        // Native Cache.put atomically replaces and appends the matching entry.
        this.entries.delete(actual.url); this.entries.set(actual.url, retained);
        this.requestHeaders.set(actual.url, new Headers(actual.headers)); return Promise.resolve();
    }
    delete(request: Request | string): Promise<boolean> {
        const url = typeof request === 'string' ? request : request.url;
        this.requestHeaders.delete(url); return Promise.resolve(this.entries.delete(url));
    }
    keys(): Promise<Request[]> { return Promise.resolve([...this.entries.keys()].map(key => new Request(key))); }
}
class MemoryCaches {
    readonly values = new Map<string, MemoryCache>();
    open(name: string): Promise<MemoryCache> {
        const existing = this.values.get(name);
        if (existing) return Promise.resolve(existing);
        const created = new MemoryCache(); this.values.set(name, created); return Promise.resolve(created);
    }
    delete(name: string): Promise<boolean> { return Promise.resolve(this.values.delete(name)); }
    keys(): Promise<string[]> { return Promise.resolve([...this.values.keys()]); }
}
type Listener = (event: unknown) => void;
type StaticFixture = Readonly<{ url: string; body: string; type: string }>;
type TimerFixture = Readonly<{ setTimeout(callback: () => void, delay: number): number; clearTimeout(id: number): void }>;
function isListener(value: unknown): value is Listener { return typeof value === 'function'; }
type WorkerOptions = Readonly<{ urls?: readonly string[]; failMatch?: boolean; failPost?: boolean; hangMatch?: boolean; timers?: TimerFixture }>;
async function workerHarness(version = 'v1', storage = new MemoryCaches(), activeClients = true, extra: readonly StaticFixture[] = [], fetchOverride?: (request: Request | string) => Promise<Response>, notification: WorkerOptions = {}): Promise<Readonly<{
    caches: MemoryCaches; events: Map<string, Listener>; requests: string[];
    messages: readonly unknown[]; clientQueries: readonly unknown[];
    setOffline(value: boolean): void; setCorrupt(value: boolean): void;
    skipped(): boolean; request(request: Request): Promise<Response>; install(): Promise<void>; activate(): Promise<void>;
    pendingData(): number;
}>> {
    const body = '<!doctype html><title>Quiz</title>';
    const files = [{ url: '/quiz/index.html', body, type: 'text/html' }, ...extra];
    const events = new Map<string, Listener>();
    const requests: string[] = [];
    const messages: unknown[] = []; const clientQueries: unknown[] = [];
    let offline = false; let corrupt = false; let skipped = false;
    const source = await readFile(new URL('../../src/service-worker.ts', import.meta.url), 'utf8');
    const diagnostic = await readFile(new URL('../../src/core/precache-diagnostic.ts', import.meta.url), 'utf8');
    const code = stripTypeScriptTypes(diagnostic).replace(/\bexport\s+/gu, '') + '\n' + stripTypeScriptTypes(source).replace(/^import .+;\r?$/gmu, '');
    const { timers } = notification;
    const context = vm.createContext({
        URL, Request, Response, AbortController, setTimeout: timers?.setTimeout ?? setTimeout, clearTimeout: timers?.clearTimeout ?? clearTimeout, crypto: webcrypto,
        __APP_VERSION__: version,
        __PRECACHE__: files.map(file => ({ url: file.url, size: Buffer.byteLength(file.body), sha256: createHash('sha256').update(file.body).digest('hex') })),
        caches: storage,
        self: {
            registration: { scope: 'https://example.test/quiz/' },
            clients: { matchAll(options: unknown) {
                clientQueries.push(options);
                if (notification.failMatch) return Promise.reject(new Error('private matchAll failure'));
                if (notification.hangMatch) return new Promise<readonly Readonly<{ url: string; postMessage(data: unknown): void }>[]>(() => undefined);
                const urls = notification.urls ?? (activeClients ? ['https://example.test/quiz/'] : []);
                return Promise.resolve(urls.map(url => ({ url, postMessage(data: unknown) { if (notification.failPost) throw new Error('private postMessage failure'); messages.push(data); } })));
            }, claim() { return Promise.resolve(); } },
            skipWaiting() { skipped = true; return Promise.resolve(); },
            addEventListener(type: string, handler: unknown) { if (!isListener(handler)) throw new Error('listener'); events.set(type, handler); }
        },
        fetch: (request: Request | string): Promise<Response> => {
            if (fetchOverride) return fetchOverride(request);
            const url = typeof request === 'string' ? request : request.url;
            requests.push(url);
            if (offline) return Promise.reject(new Error('offline'));
            const file = files.find(file => new URL(file.url, 'https://example.test/quiz/').href === url);
            if (file) return Promise.resolve(new Response(corrupt ? '<h1>not found</h1>' : file.body, { headers: { 'Content-Type': file.type, Vary: 'Origin' } }));
            return Promise.resolve(new Response(JSON.stringify({ version, url }), { headers: { 'Content-Type': 'application/json' } }));
        }
    });
    vm.runInContext(code, context);
    function lifetime(type: string): Promise<void> {
        let completion = Promise.resolve();
        events.get(type)?.({ waitUntil(promise: Promise<void>) { completion = promise; } });
        return completion;
    }
    return {
        caches: storage, events, requests, messages, clientQueries, setOffline(value) { offline = value; }, setCorrupt(value) { corrupt = value; }, skipped() { return skipped; },
        async request(request) {
            let response = Promise.resolve(Response.error());
            let background = Promise.resolve();
            events.get('fetch')?.({ request, respondWith(value: Promise<Response>) { response = value; }, waitUntil(value: Promise<void>) { background = value; } });
            const result = await response; await background; return result;
        },
        install() { return lifetime('install'); }, activate() { return lifetime('activate'); },
        pendingData() { const count: unknown = vm.runInContext('dataTickets.size', context); if (typeof count !== 'number') throw new Error('counter'); return count; }
    };
}

await test('大きな本文を読み終える前に応答し、cache上限超過時も未消費teeのcancelを待たない', async () => {
    let pulled = 0;
    const size = 16 * 1024 * 1024;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
            if (pulled >= size) controller.close();
            else { pulled += 65536; controller.enqueue(new Uint8Array(65536)); }
        }
    }), { headers: { 'Content-Type': 'application/json' } })));
    let response = Promise.resolve(Response.error()); let background = Promise.resolve();
    worker.events.get('fetch')?.({ request: new Request('https://external.test/large.json'),
        respondWith(value: Promise<Response>) { response = value; }, waitUntil(value: Promise<void>) { background = value; } });
    const received = await response;
    assert.ok(pulled < size, `応答前に${pulled}byteを全量読み込んだ`);
    await background;
    // キャッシュ側の先読みは上限＋stream/teeの小さな先読み分に留まる。
    assert.ok(pulled < 5 * 1024 * 1024, `${pulled}byteまで不要に先読みした`);
    assert.equal([...worker.caches.values.values()].flatMap(cache => [...cache.entries.keys()]).length, 0);
    assert.equal((await received.arrayBuffer()).byteLength, size);
});

await test('背景cache保存後も500とofflineは保存値を返し、404で削除した値を復活させない', async () => {
    let status = 200; let offline = false;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => {
        if (offline) return Promise.reject(new Error('offline'));
        return Promise.resolve(new Response('{"saved":true}', { status, headers: { 'Content-Type': 'application/json' } }));
    });
    const request = new Request('https://external.test/cache.json');
    assert.equal(await (await worker.request(request)).text(), '{"saved":true}');
    status = 500;
    assert.equal((await worker.request(request)).status, 200);
    offline = true;
    assert.equal((await worker.request(request)).status, 200);
    offline = false; status = 404;
    assert.equal((await worker.request(request)).status, 404);
    offline = true;
    assert.equal((await worker.request(request)).type, 'error');
});

await test('installは全資産のhashを確認し、HTMLが200で返る欠損assetも拒否する', async () => {
    const worker = await workerHarness();
    worker.setCorrupt(true);
    await assert.rejects(worker.install(), /Precache integrity/u);
    assert.equal((await worker.caches.keys()).length, 0);
    assert.equal(worker.skipped(), false);
});

await test('install診断は未制御を含むscope内windowだけへ最小情報を送り、利用者データを含めない', async () => {
    const worker = await workerHarness('v2', new MemoryCaches(), true, [], undefined, { urls: [
        'https://example.test/quiz/', 'https://example.test/quiz/editor?private=user-data',
        'https://example.test/another/', 'https://example.test/quiz-foreign/', 'https://foreign.test/quiz/'
    ] });
    worker.setCorrupt(true); await assert.rejects(worker.install(), /Precache integrity/u);
    assert.equal(worker.messages.length, 2);
    const copied: unknown = JSON.parse(JSON.stringify(worker.messages[0]));
    assert.deepEqual(copied, { type: 'QUIZ_PRECACHE_FAILURE', version: 'v2', stage: 'integrity', asset: 'index.html', status: 200, name: 'Error' });
    assert.equal(JSON.stringify(worker.messages).includes('private'), false);
    assert.equal(JSON.stringify(worker.clientQueries[0]), JSON.stringify({ type: 'window', includeUncontrolled: true }));
});

await test('Cache API open失敗も診断し、旧版cacheを消さず元の例外を返す', async () => {
    class OpenFailure extends MemoryCaches {
        override open(name: string): Promise<MemoryCache> {
            return name.endsWith(':v2') ? Promise.reject(new DOMException('private secret', 'QuotaExceededError')) : super.open(name);
        }
    }
    const storage = new OpenFailure(); await storage.open('quiz-web:%2Fquiz%2F:static:old');
    const worker = await workerHarness('v2', storage);
    await assert.rejects(worker.install(), /private secret/u);
    assert.deepEqual(JSON.parse(JSON.stringify(worker.messages[0])), { type: 'QUIZ_PRECACHE_FAILURE', version: 'v2', stage: 'cache-open', asset: '', status: 0, name: 'QuotaExceededError' });
    assert.equal(JSON.stringify(worker.messages).includes('secret'), false);
    assert.deepEqual(await storage.keys(), ['quiz-web:%2Fquiz%2F:static:old']);
});

await test('HTTP/MIME/body/cache-putの失敗段階を区別し、通知失敗でも旧版と元のinstall拒否を維持する', async () => {
    for (const kind of ['http', 'mime', 'body', 'cache-put'] as const) {
        const storage = new MemoryCaches(); await storage.open('quiz-web:%2Fquiz%2F:static:old');
        if (kind === 'cache-put') {
            class PutFailure extends MemoryCache { override put(): Promise<void> { return Promise.reject(new DOMException('private put detail', 'InvalidStateError')); } }
            storage.values.set('quiz-web:%2Fquiz%2F:static:v2', new PutFailure());
        }
        const worker = await workerHarness('v2', storage, true, [], () => {
            if (kind === 'http') return Promise.resolve(new Response('', { status: 503 }));
            if (kind === 'mime') return Promise.resolve(new Response('<!doctype html><title>Quiz</title>', { headers: { 'Content-Type': 'text/plain' } }));
            if (kind === 'body') return Promise.resolve(new Response(new ReadableStream({ start(controller) { controller.error(new Error('private body detail')); } }), { headers: { 'Content-Type': 'text/html' } }));
            return Promise.resolve(new Response('<!doctype html><title>Quiz</title>', { headers: { 'Content-Type': 'text/html' } }));
        });
        await assert.rejects(worker.install());
        assert.ok(JSON.stringify(worker.messages[0]).includes(`"stage":"${kind}"`));
        assert.equal(JSON.stringify(worker.messages).includes('private'), false);
        assert.deepEqual(await storage.keys(), ['quiz-web:%2Fquiz%2F:static:old']);
    }
    for (const notification of [{ failMatch: true }, { failPost: true }, { hangMatch: true }]) {
        const worker = await workerHarness('v2', new MemoryCaches(), true, [], undefined, notification);
        worker.setCorrupt(true); await assert.rejects(worker.install(), /Precache integrity/u);
        assert.deepEqual(await worker.caches.keys(), []); assert.equal(worker.skipped(), false);
    }
});

await test('waitingを自動解除せず、明示messageだけでskipWaitingする', async () => {
    const worker = await workerHarness();
    await worker.install();
    assert.equal(worker.skipped(), false);
    worker.events.get('message')?.({ data: { type: 'SKIP_WAITING' }, waitUntil() { /* immediate fake Promise */ } });
    assert.equal(worker.skipped(), true);
});

await test('拡張子なしのdataをnetworkfirstで保存しworker再起動後もoffline取得する', async () => {
    const original = await workerHarness();
    const request = new Request('https://external.test/api/quiz');
    const fetched = await original.request(request);
    assert.equal(fetched.status, 200);
    const restarted = await workerHarness('v1', original.caches);
    restarted.setOffline(true);
    const fallback = await restarted.request(request);
    assert.equal(await fallback.text(), await fetched.text());
});

await test('version metadataはcacheへ入れずofflineでは旧値を返さない', async () => {
    const worker = await workerHarness();
    const request = new Request('https://example.test/quiz/app-version.json');
    assert.equal((await worker.request(request)).status, 200);
    worker.setOffline(true);
    await assert.rejects(worker.request(request), /offline/u);
});

await test('hash検証済みstatic資産はVary Origin付きでもmoduleのoffline要求へ返せる', async () => {
    const worker = await workerHarness();
    await worker.install(); worker.setOffline(true);
    const response = await worker.request(new Request('https://example.test/quiz/index.html', { headers: { Origin: 'https://example.test' } }));
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('Quiz'));
});

await test('旧tabがある間は旧hashedassetを残し、別appのcacheを削除しない', async () => {
    const storage = new MemoryCaches();
    await storage.open('quiz-web:%2Fquiz%2F:static:old');
    await storage.open('another-app-cache');
    const active = await workerHarness('new', storage, true);
    await active.activate();
    assert.ok((await storage.keys()).includes('quiz-web:%2Fquiz%2F:static:old'));
    const idle = await workerHarness('new', storage, false);
    await idle.activate();
    assert.equal((await storage.keys()).includes('quiz-web:%2Fquiz%2F:static:old'), false);
    assert.ok((await storage.keys()).includes('another-app-cache'));
});

await test('データcache件数を上限内へ保つ', async () => {
    const worker = await workerHarness();
    for (let index = 0; index < 34; index += 1) await worker.request(new Request(`https://external.test/data/${index}.json`));
    const dataCache = [...worker.caches.values.entries()].find(([name]) => name.endsWith('data:v1'))?.at(1);
    assert.ok(dataCache instanceof MemoryCache);
    assert.equal((await dataCache.keys()).length, 32);
});

await test('current manifestにない旧hashedassetもdestination空で旧shellから返す', async () => {
    const storage = new MemoryCaches();
    const old = await storage.open('quiz-web:%2Fquiz%2F:static:old');
    const request = new Request('https://example.test/quiz/assets/old-hash.js');
    await old.put(request, new Response('old application code', { headers: { 'Content-Type': 'text/javascript' } }));
    const worker = await workerHarness('new', storage, true);
    assert.equal(await (await worker.request(request)).text(), 'old application code');
});

/** NodeのRequestはnavigateを生成できないため、ここだけFetchEventの読取専用属性を模擬する。 */
function navigation(url: string): Request {
    const request = new Request(url, { headers: { Origin: 'https://example.test' } });
    Object.defineProperties(request, { mode: { value: 'navigate' }, destination: { value: 'document' } });
    return request;
}
const mathPage: StaticFixture = { url: '/quiz/share/data/sample/math-v3.html', type: 'text/html',
    body: '<!doctype html><title>Math</title><meta property="og:title" content="Math quiz"><main>math shell</main>' };
const svgPage: StaticFixture = { url: '/quiz/share/data/sample/svg-v3.html', type: 'text/html',
    body: '<!doctype html><title>SVG</title><meta property="og:title" content="SVG quiz"><main>svg shell</main>' };

await test('既知共有HTMLはscope queryを外したexact登録pathから専用headをofflineで返す', async () => {
    const worker = await workerHarness('v1', new MemoryCaches(), true, [mathPage, svgPage]);
    await worker.install(); worker.setOffline(true);
    const requestedBefore = worker.requests.length;
    const math = await worker.request(navigation('https://example.test/quiz/share/data/sample/math-v3.html?scope=%5B%22math%22%5D'));
    const svg = await worker.request(navigation('https://example.test/quiz/share/data/sample/svg-v3.html?scope=other&entry=https%3A%2F%2Fexternal.test'));
    assert.equal(await math.text(), mathPage.body);
    assert.equal(await svg.text(), svgPage.body);
    assert.equal(worker.requests.length, requestedBefore);
    const restarted = await workerHarness('v1', worker.caches, true, [mathPage, svgPage]);
    restarted.setOffline(true);
    assert.equal(await (await restarted.request(navigation('https://example.test/quiz/share/data/sample/math-v3.html'))).text(), mathPage.body);
});

await test('root/indexと未知app routeのnavigationは従来のindex shellへfallbackする', async () => {
    const worker = await workerHarness('v1', new MemoryCaches(), true, [mathPage]);
    await worker.install(); worker.setOffline(true);
    for (const route of ['', '?scope=math', 'index.html?scope=math', 'lesson/unknown?scope=math', 'share/data/sample/math-v3.html/extra', 'share/data/sample/unregistered.html?scope=math']) {
        const response = await worker.request(navigation(`https://example.test/quiz/${route}`));
        assert.equal(await response.text(), '<!doctype html><title>Quiz</title>', route);
    }
});

await test('共有HTMLのquery無視を通常fetch・JSON/SVG navigation・metadataへ広げない', async () => {
    const worker = await workerHarness('v1', new MemoryCaches(), true, [mathPage,
        { url: '/quiz/data/sample.json', type: 'application/json', body: '{"cached":true}' },
        { url: '/quiz/data/figure.svg', type: 'image/svg+xml', body: '<svg/>' },
        { url: '/quiz/assets/app-hash.js', type: 'text/javascript', body: 'export {}' }]);
    await worker.install();
    for (const file of ['data/sample.json', 'data/figure.svg']) {
        const url = `https://example.test/quiz/${file}?variant=one`;
        const first = await worker.request(navigation(url));
        const body = await first.text();
        const decoded: unknown = JSON.parse(body);
        assert.ok(typeof decoded === 'object' && decoded !== null && 'url' in decoded);
        assert.equal(decoded.url, url);
        worker.setOffline(true);
        assert.equal(await (await worker.request(navigation(url))).text(), body);
        assert.equal((await worker.request(navigation(`https://example.test/quiz/${file}?variant=two`))).type, 'error');
        worker.setOffline(false);
    }
    worker.setOffline(true);
    await assert.rejects(worker.request(navigation('https://example.test/quiz/app-version.json?check=next')), /offline/u);
    assert.equal(worker.requests.at(-1), 'https://example.test/quiz/app-version.json?check=next');
    assert.equal(await (await worker.request(navigation('https://example.test/quiz/assets/app-hash.js'))).text(), 'export {}');
    await assert.rejects(worker.request(navigation('https://example.test/quiz/assets/app-hash.js?revision=other')), /offline/u);
    // 同じHTMLでもnavigateでなければquery違いをcanonical cacheへ丸めない。
    assert.equal((await worker.request(new Request('https://example.test/quiz/share/data/sample/math-v3.html?scope=other'))).type, 'error');
});

await test('他originやscope外のHTML navigationをローカルindex/共有HTMLへ置き換えない', async () => {
    const worker = await workerHarness('v1', new MemoryCaches(), true, [mathPage]);
    await worker.install();
    for (const url of ['https://external.test/quiz/share/data/sample/math-v3.html?scope=math', 'https://example.test/other/share/data/sample/math-v3.html?scope=math']) {
        let intercepted = false;
        worker.events.get('fetch')?.({ request: navigation(url), respondWith() { intercepted = true; } });
        assert.equal(intercepted, false);
    }
});

await test('出典照合のno-store API/rawは32枠を使わず通常題庫とSVGのofflineを保持する', async () => {
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], request => {
        const url = typeof request === 'string' ? request : request.url;
        return Promise.resolve(new Response(url.endsWith('.svg') ? '<svg/>' : '{"retained":true}',
            { headers: { 'Content-Type': url.endsWith('.svg') ? 'image/svg+xml' : 'application/json' } }));
    });
    for (let index = 0; index < 31; index++) await worker.request(new Request(`https://arbitrary.test/quiz/${index}.json`));
    const svg = new Request('https://arbitrary.test/diagram.svg'); await worker.request(svg);
    const data = [...worker.caches.values.values()].at(0); assert.ok(data);
    const before = (await data.keys()).map(request => request.url);
    for (const url of ['https://api.github.com/repos/example/repo/commits?per_page=1', `https://raw.githubusercontent.com/example/repo/${'a'.repeat(40)}/quiz.json`]) {
        assert.equal((await worker.request(new Request(url, { cache: 'no-store' }))).status, 200);
    }
    assert.deepEqual((await data.keys()).map(request => request.url), before);
    const offline = await workerHarness('v1', worker.caches); offline.setOffline(true);
    assert.equal(await (await offline.request(new Request(before[0] ?? 'https://arbitrary.test/missing'))).text(), '{"retained":true}');
    assert.equal(await (await offline.request(svg)).text(), '<svg/>');
    assert.equal((await offline.request(new Request(before[0] ?? 'https://arbitrary.test/missing', { cache: 'no-store' }))).type, 'error');
});

await test('put失敗でも前回の有効dataを失わず、成功時だけ内容を置き換える', async () => {
    let revision = 1;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => Promise.resolve(new Response(JSON.stringify({ revision }), { headers: { 'Content-Type': 'application/json' } })));
    const request = new Request('https://arbitrary.test/replacement.json'); await worker.request(request);
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    const put = cache.put.bind(cache);
    cache.put = () => Promise.reject(new DOMException('injected quota failure', 'QuotaExceededError'));
    revision = 2;
    assert.equal(await (await worker.request(request)).text(), '{"revision":2}');
    assert.equal(await (await cache.match(request))?.text(), '{"revision":1}');
    cache.put = put;
    await worker.request(request);
    assert.equal(await (await cache.match(request))?.text(), '{"revision":2}');
});

await test('put単独の置換でも更新した題庫を末尾として32枠の削除対象から保護する', async () => {
    const worker = await workerHarness();
    for (let index = 0; index < 32; index++) await worker.request(new Request(`https://arbitrary.test/${index}.json`));
    await worker.request(new Request('https://arbitrary.test/0.json'));
    await worker.request(new Request('https://arbitrary.test/32.json'));
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    assert.ok(await cache.match('https://arbitrary.test/0.json'));
    assert.equal(await cache.match('https://arbitrary.test/1.json'), undefined);
    assert.equal((await cache.keys()).length, 32);
});

await test('既知共有HTMLのcurrent cacheが失われてもindexや旧版headで成功を偽装しない', async () => {
    const storage = new MemoryCaches();
    const old = await storage.open('quiz-web:%2Fquiz%2F:static:old');
    await old.put('https://example.test/quiz/share/data/sample/math-v3.html', new Response('<title>Old math</title>'));
    const worker = await workerHarness('new', storage, true, [mathPage]);
    await worker.install();
    const current = await storage.open('quiz-web:%2Fquiz%2F:static:new');
    await current.delete('https://example.test/quiz/share/data/sample/math-v3.html');
    worker.setOffline(true);
    await assert.rejects(worker.request(navigation('https://example.test/quiz/share/data/sample/math-v3.html?scope=math')), /offline/u);
});

function dispatchData(worker: Awaited<ReturnType<typeof workerHarness>>, request: Request) {
    let response = Promise.resolve(Response.error()); let finished = Promise.resolve();
    worker.events.get('fetch')?.({ request, respondWith(value: Promise<Response>) { response = value; }, waitUntil(value: Promise<void>) { finished = value; } });
    return { response, finished };
}

for (const later of [200, 404, 410, 500]) await test(`遅い旧bodyより後の${later}を優先し、旧body読了を待たず応答する`, async () => {
    let mode: 'seed' | 'slow' | 'later' = 'seed'; let release = (): void => undefined;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => {
        if (mode === 'slow') return Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start(controller) {
            controller.enqueue(new TextEncoder().encode('{"old":true}')); release = () => controller.close();
        } }), { headers: { 'Content-Type': 'application/json' } }));
        return Promise.resolve(new Response(mode === 'seed' ? '{"seed":true}' : '{"new":true}',
            { status: mode === 'seed' ? 200 : later, headers: { 'Content-Type': 'application/json' } }));
    });
    const request = new Request('https://arbitrary.test/race.json'); await worker.request(request);
    mode = 'slow'; const slow = dispatchData(worker, request); assert.equal((await slow.response).status, 200);
    mode = 'later'; const response = await worker.request(request);
    assert.equal(response.status, later === 500 ? 200 : later);
    release(); await slow.finished;
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    const retained = await cache.match(request);
    if (later === 404 || later === 410) assert.equal(retained, undefined);
    else assert.equal(await retained?.text(), later === 500 ? '{"seed":true}' : '{"new":true}');
    assert.equal(worker.pendingData(), 0);
});

for (const failed of [false, true]) for (const latestStatus of [200, 404]) await test(`進行中putの${failed ? '失敗' : '成功'}後に${latestStatus}を確定し、queueを止めない`, async () => {
    let revision = 1; let status = 200;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => Promise.resolve(new Response(JSON.stringify({ revision }), { status, headers: { 'Content-Type': 'application/json' } })));
    const request = new Request('https://arbitrary.test/put-order.json'); await worker.request(request);
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    let release = (): void => undefined; let started = (): void => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; }); const entered = new Promise<void>(resolve => { started = resolve; });
    const original = cache.put.bind(cache); let delayed = false;
    cache.put = async (key, response) => {
        if (!delayed) { delayed = true; started(); await gate; if (failed) throw new DOMException('quota', 'QuotaExceededError'); }
        await original(key, response);
    };
    revision = 2; const old = dispatchData(worker, request); await entered;
    revision = 3; status = latestStatus; const fresh = dispatchData(worker, request);
    if (latestStatus === 200) assert.equal(await (await fresh.response).text(), '{"revision":3}');
    else await new Promise<void>(resolve => setImmediate(resolve));
    release(); await Promise.all([old.finished, fresh.finished]);
    assert.equal(await (await cache.match(request))?.text(), latestStatus === 404 ? undefined : '{"revision":3}'); assert.equal(worker.pendingData(), 0);
});

await test('旧404のheader到着が新200より遅れても保存した新応答を削除しない', async () => {
    let mode: 'seed' | 'old' | 'new' = 'seed'; let release = (): void => undefined;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => {
        if (mode === 'old') return new Promise<Response>(resolve => { release = () => resolve(new Response('{}', { status: 404 })); });
        return Promise.resolve(new Response(JSON.stringify({ mode }), { headers: { 'Content-Type': 'application/json' } }));
    });
    const request = new Request('https://arbitrary.test/header-order.json'); await worker.request(request);
    mode = 'old'; const old = dispatchData(worker, request); await new Promise<void>(resolve => setImmediate(resolve));
    mode = 'new'; await worker.request(request); release(); await old.finished;
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    assert.equal(await (await cache.match(request))?.text(), '{"mode":"new"}'); assert.equal(worker.pendingData(), 0);
});

await test('完了しない取得でも追跡URLは128件以下で、lease後の後着応答を保存しない', async () => {
    let nextTimer = 0; const callbacks = new Map<number, Readonly<{ callback: () => void; delay: number }>>();
    const timers: TimerFixture = { setTimeout(callback, delay) { const id = ++nextTimer; callbacks.set(id, { callback, delay }); return id; }, clearTimeout(id) { callbacks.delete(id); } };
    const releases: Array<() => void> = [];
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => new Promise<Response>(resolve => {
        releases.push(() => resolve(new Response('{"late":true}', { headers: { 'Content-Type': 'application/json' } })));
    }), { timers });
    const pending = Array.from({ length: 140 }, (_, index) => dispatchData(worker, new Request(`https://arbitrary.test/pending/${index}.json`)));
    assert.equal(worker.pendingData(), 128);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(releases.length, 140);
    for (const timer of [...callbacks.values()]) if (timer.delay === 20_000) timer.callback();
    assert.equal(worker.pendingData(), 0);
    for (const release of releases) release();
    await Promise.all(pending.map(item => item.finished));
    assert.equal([...worker.caches.values.values()].flatMap(cache => [...cache.entries]).length, 0);
    assert.equal(callbacks.size, 0);
});

await test('data cacheのopen失敗より先にHTTPを取得し、成功応答を返す', async () => {
    const storage = new MemoryCaches(); const events: string[] = [];
    const open = storage.open.bind(storage);
    storage.open = name => { if (name.endsWith(':data:v1')) { events.push('cache'); return Promise.reject(new Error('cache unavailable')); } return open(name); };
    const worker = await workerHarness('v1', storage, true, [], () => { events.push('http'); return Promise.resolve(new Response('{"live":true}', { headers: { 'Content-Type': 'application/json' } })); });
    const response = await worker.request(new Request('https://arbitrary.test/live.json'));
    assert.equal(await response.text(), '{"live":true}'); assert.equal(events[0], 'http'); assert.equal(worker.pendingData(), 0);
});

for (const status of [404, 410]) await test(`delete失敗を${status}のHTTP応答から分離し旧200へ置き換えない`, async () => {
    let current = 200;
    const worker = await workerHarness('v1', new MemoryCaches(), true, [], () => Promise.resolve(new Response('wire', { status: current, headers: { 'Content-Type': 'application/json' } })));
    const request = new Request('https://arbitrary.test/deleted.json'); await worker.request(request);
    const cache = [...worker.caches.values.values()].at(0); assert.ok(cache);
    cache.delete = () => Promise.reject(new Error('cache delete unavailable'));
    current = status;
    assert.equal((await worker.request(request)).status, status); assert.equal(worker.pendingData(), 0);
});

for (const failure of ['open', 'match'] as const) await test(`data ${failure}失敗時も5xxとofflineで静的fallbackを使う`, async () => {
    const storage = new MemoryCaches(); let unavailable = false;
    const worker = await workerHarness('v1', storage, true, [], () => unavailable ? Promise.reject(new Error('offline')) : Promise.resolve(new Response('unavailable', { status: 503 })));
    const request = new Request('https://example.test/quiz/bundled.json');
    await (await storage.open('quiz-web:%2Fquiz%2F:static:v1')).put(request, new Response('{"bundled":true}', { headers: { 'Content-Type': 'application/json' } }));
    const data = await storage.open('quiz-web:%2Fquiz%2F:data:v1'); const open = storage.open.bind(storage);
    if (failure === 'open') storage.open = name => name.endsWith(':data:v1') ? Promise.reject(new Error('data unavailable')) : open(name);
    else data.match = () => Promise.reject(new Error('data match unavailable'));
    assert.equal(await (await worker.request(request)).text(), '{"bundled":true}');
    unavailable = true;
    assert.equal(await (await worker.request(request)).text(), '{"bundled":true}');
    assert.equal(worker.pendingData(), 0);
});

await test('全cache障害でも5xxは元のHTTPを返し、offlineは一回の取得失敗で終える', async () => {
    const storage = new MemoryCaches(); storage.open = () => Promise.reject(new Error('all caches unavailable'));
    let offline = false; let calls = 0;
    const worker = await workerHarness('v1', storage, true, [], () => { calls++; return offline ? Promise.reject(new Error('offline')) : Promise.resolve(new Response('server down', { status: 503 })); });
    const request = new Request('https://arbitrary.test/failure.json');
    assert.equal((await worker.request(request)).status, 503); assert.equal(calls, 1);
    offline = true;
    assert.equal((await worker.request(request)).type, 'error'); assert.equal(calls, 2); assert.equal(worker.pendingData(), 0);
});

await test('拡張子なしdataはstatic lookup失敗後もdata fallbackを使う', async () => {
    const storage = new MemoryCaches(); const request = new Request('https://arbitrary.test/api/resource');
    await (await storage.open('quiz-web:%2Fquiz%2F:data:v1')).put(request, new Response('{"data":true}'));
    const open = storage.open.bind(storage);
    storage.open = name => name.includes(':static:') ? Promise.reject(new Error('shell unavailable')) : open(name);
    const worker = await workerHarness('v1', storage, true, [], () => Promise.resolve(new Response('down', { status: 503 })));
    assert.equal(await (await worker.request(request)).text(), '{"data":true}');
});
