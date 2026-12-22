import { isPrecacheDiagnostic, precacheErrorName } from './core/precache-diagnostic.ts';
import type { PrecacheDiagnostic, PrecacheStage } from './core/precache-diagnostic.ts';
declare const self: ServiceWorkerGlobalScope;
declare const __APP_VERSION__: string;
declare const __PRECACHE__: readonly Readonly<{ url: string; sha256: string; size: number }>[];

const scope = new URL(self.registration.scope);
const prefix = `quiz-web:${encodeURIComponent(scope.pathname)}:`;
const shellPrefix = `${prefix}static:`;
const shellName = `${shellPrefix}${__APP_VERSION__}`;
const dataName = `${prefix}data:v1`;
const indexUrl = new URL('index.html', scope).href;
const versionUrl = new URL('app-version.json', scope).href;
const knownAssets = new Set(__PRECACHE__.map(asset => new URL(asset.url, scope).href));
const knownHtml = new Set([...knownAssets].filter(asset => {
    const url = new URL(asset);
    return url.origin === scope.origin && url.pathname.startsWith(scope.pathname) && url.pathname.endsWith('.html');
}));
const MAX_DATA_ENTRIES = 32;
const MAX_DATA_BYTES = 4 * 1024 * 1024;

function digestHex(buffer: ArrayBuffer): Promise<string> {
    return crypto.subtle.digest('SHA-256', buffer).then(value => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join(''));
}
/** buildのhashだけでは、正しい本文を誤MIMEで返す配信設定を検出できない。 */
function validStaticMime(url: string, contentType: string): boolean {
    const mime = contentType.split(';').at(0)?.trim().toLowerCase() ?? '';
    const pathname = new URL(url, scope).pathname.toLowerCase();
    const extension = pathname.slice(pathname.lastIndexOf('.'));
    switch (extension) {
        case '.js': return mime === 'text/javascript' || mime === 'application/javascript';
        case '.css': return mime === 'text/css';
        case '.html': return mime === 'text/html';
        case '.json': return mime === 'application/json';
        case '.webmanifest': return mime === 'application/manifest+json' || mime === 'application/json';
        case '.svg': return mime === 'image/svg+xml';
        case '.wasm': return mime === 'application/wasm';
        case '.woff2': return mime === 'font/woff2';
        case '.woff': return mime === 'font/woff';
        case '.ttf': return mime === 'font/ttf';
        default: return false;
    }
}
async function notifyInstallFailure(diagnostic: PrecacheDiagnostic): Promise<void> {
    // 診断の失敗・遅延によってinstallの失敗やcleanupを置き換えない。
    let accepting = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = async (): Promise<void> => {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (!accepting) return;
        for (const client of clients) if (client.url.startsWith(scope.href)) {
            try { client.postMessage(diagnostic); } catch { /* 通知不能なclientは他のclientを妨げない。 */ }
        }
    };
    try {
        await Promise.race([send().catch(() => undefined), new Promise<void>(resolve => { timer = setTimeout(resolve, 1000); })]);
    } finally { accepting = false; if (timer !== undefined) clearTimeout(timer); }
}
async function install(): Promise<void> {
    let stage: PrecacheStage = 'cache-open'; let assetPath = ''; let status = 0; let opened = false;
    try {
        const cache = await caches.open(shellName); opened = true;
        for (const asset of __PRECACHE__) {
            stage = 'fetch'; status = 0;
            const url = new URL(asset.url, scope);
            assetPath = url.origin === scope.origin && url.pathname.startsWith(scope.pathname) ? url.pathname.slice(scope.pathname.length) : '';
            // 画面で取得済みのフォントなどはHTTPキャッシュを再検証し、変更がなければ本文を再利用する。
            // 304でもfetchが返す本文とMIMEを新しいmanifestに対して毎回検査する。
            const request = new Request(url, { cache: 'no-cache', credentials: 'same-origin' });
            const response = await fetch(request);
            stage = 'http'; status = response.status;
            if (!response.ok || response.type === 'opaque') throw new Error(`Precache HTTP error: ${asset.url}`);
            stage = 'mime';
            if (!validStaticMime(asset.url, response.headers.get('Content-Type') ?? '')) throw new Error(`Precache MIME error: ${asset.url}`);
            stage = 'body';
            const body = await response.clone().arrayBuffer();
            stage = 'integrity';
            if (body.byteLength !== asset.size || await digestHex(body) !== asset.sha256) throw new Error(`Precache integrity error: ${asset.url}`);
            stage = 'cache-put';
            await cache.put(request, response);
        }
    } catch (error) {
        const diagnostic: PrecacheDiagnostic = { type: 'QUIZ_PRECACHE_FAILURE', version: __APP_VERSION__, stage, asset: assetPath, status, name: precacheErrorName(error) };
        if (isPrecacheDiagnostic(diagnostic)) await notifyInstallFailure(diagnostic);
        if (opened) await caches.delete(shellName);
        throw error;
    }
    // 更新はwaitingに留め、利用者が保存中・学習中でない時だけUIから適用する。
}
async function activate(): Promise<void> {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const active = clients.some(client => client.url.startsWith(scope.href));
    if (!active) {
        for (const name of await caches.keys()) if (name.startsWith(shellPrefix) && name !== shellName) await caches.delete(name);
    }
    await self.clients.claim();
}
async function findStatic(request: Request): Promise<Response | undefined> {
    // 配信サーバーのVary: Originによりmodule用Originヘッダーで欠落扱いにしない。
    // ここでは同一scopeのhash検証済み静的資産だけをURLで照合する。
    const current = await (await caches.open(shellName)).match(request, { ignoreVary: true });
    if (current) return current;
    for (const name of await caches.keys()) {
        if (name.startsWith(shellPrefix) && name !== shellName) {
            const response = await (await caches.open(name)).match(request, { ignoreVary: true });
            if (response) return response;
        }
    }
    return undefined;
}
type DataTicket = Readonly<{ current(): boolean; finish(): void }>;
const dataTickets = new Map<string, DataTicket>();
let dataWrites: Promise<void> = Promise.resolve();
function beginData(request: Request): DataTicket {
    const url = new URL(request.url); url.hash = '';
    const key = url.href;
    const previous = dataTickets.get(key);
    // Requests still reach the network when retention is saturated.
    if (!previous && dataTickets.size >= 128) return { current: () => false, finish() {} };
    previous?.finish();
    const ticket: DataTicket = {
        current: () => dataTickets.get(key) === ticket,
        finish() { clearTimeout(expiry); if (dataTickets.get(key) === ticket) dataTickets.delete(key); }
    };
    dataTickets.set(key, ticket);
    // Fetch and body reads each have an 8s budget; orphaned work cannot retain
    // URL keys forever, even if a platform operation ignores cancellation.
    const expiry = setTimeout(() => ticket.finish(), 20_000);
    return ticket;
}
function mutateData(ticket: DataTicket, action: () => Promise<void>): Promise<void> {
    const task = dataWrites.then(async () => { if (ticket.current()) await action(); });
    dataWrites = task.catch(() => undefined);
    return task;
}

async function cacheData(request: Request, response: Response, ticket: DataTicket): Promise<void> {
    if (!ticket.current()) return;
    const directives = response.headers.get('Cache-Control') ?? '';
    if (!response.ok || response.type === 'opaque' || /(?:no-store|private)/iu.test(directives)) return;
    if (!/(?:application\/(?:[^;]+\+)?json|image\/svg\+xml)/iu.test(response.headers.get('Content-Type') ?? '')) return;
    const cachedResponse = response.clone();
    const body = cachedResponse.clone().body;
    if (!body) return;
    const reader = body.getReader();
    let size = 0;
    let complete = false;
    let expired = false;
    const cancel = (): void => {
        // teeの他方をページが読み終えるまでcancelのPromiseは未完了になり得る。
        reader.cancel().catch(() => undefined);
        cachedResponse.body?.cancel().catch(() => undefined);
    };
    const timeout = setTimeout(() => { expired = true; cancel(); }, 8000);
    try {
        for (;;) {
            const chunk = await reader.read();
            if (chunk.done) { complete = true; break; }
            size += chunk.value.byteLength;
            if (size > MAX_DATA_BYTES || !ticket.current()) { cancel(); return; }
        }
    } finally { clearTimeout(timeout); if (!complete) cancel(); reader.releaseLock(); }
    if (!complete || expired) return;
    await mutateData(ticket, async () => {
        const cache = await caches.open(dataName);
        if (!ticket.current()) return;
        // put replaces atomically; a preceding delete would lose the old value
        // if replacement fails. Only cache mutations enter this queue.
        await cache.put(request, cachedResponse);
        const keys = await cache.keys();
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DATA_ENTRIES))) await cache.delete(key);
    });
}
async function dataFallback(request: Request): Promise<Response | undefined> {
    try {
        const retained = await (await caches.open(dataName)).match(request);
        if (retained) return retained;
    } catch { /* Data storage failure must not hide a usable shell fallback. */ }
    try { return await findStatic(request); } catch { return undefined; }
}
async function networkFirst(request: Request, background: (task: Promise<void>) => void): Promise<Response> {
    const ticket = beginData(request);
    let saving = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); }, 8000);
    const abort = (): void => { controller.abort(); };
    request.signal.addEventListener('abort', abort, { once: true });
    try {
        const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
        if (response.status >= 500) {
            const fallback = await dataFallback(request);
            if (fallback) return fallback;
        }
        if (response.status === 404 || response.status === 410) await mutateData(ticket, async () => {
            const cache = await caches.open(dataName);
            if (ticket.current()) await cache.delete(request);
        }).catch(() => undefined);
        // 応答本文をページへ直ちに渡し、上限付き保存だけをevent lifetime内で継続する。
        saving = true;
        background(cacheData(request, response, ticket).catch(() => undefined).finally(() => ticket.finish()));
        return response;
    } catch {
        return await dataFallback(request) ?? Response.error();
    } finally {
        clearTimeout(timeout); request.signal.removeEventListener('abort', abort);
        if (!saving) ticket.finish();
    }
}
async function route(request: Request, background: (task: Promise<void>) => void): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin === scope.origin && url.pathname === new URL(versionUrl).pathname) return fetch(request, { cache: 'no-store' });
    const documentData = /\.(?:json|svg)$/iu.test(url.pathname);
    if (request.mode === 'navigate' && url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
        const canonical = new URL(url);
        canonical.search = ''; canonical.hash = '';
        if (knownHtml.has(canonical.href)) {
            // 同梱HTML固有のhead/OGPを保持する。queryの正規化はこの分岐だけに限定する。
            return await (await caches.open(shellName)).match(canonical.href, { ignoreVary: true }) ?? fetch(request);
        }
        // JSON/SVGや既知の非HTML資産は、queryを保持した通常の取得経路へ進める。
        if (!documentData && !knownAssets.has(canonical.href)) return await (await caches.open(shellName)).match(indexUrl, { ignoreVary: true }) ?? fetch(request);
    }
    if (!documentData) {
        const retained = await findStatic(request).catch(() => undefined);
        if (retained) return retained;
    }
    const data = documentData || (request.destination === '' && !knownAssets.has(url.href));
    // Provenance checks explicitly request fresh, non-retained responses.
    // Ordinary quiz/SVG fetches keep the existing network-first offline path.
    if (data && request.cache === 'no-store') return fetch(request).catch(() => Response.error());
    if (data) return networkFirst(request, background);
    return await findStatic(request) ?? fetch(request);
}
self.addEventListener('install', event => { event.waitUntil(install()); });
self.addEventListener('activate', event => { event.waitUntil(activate()); });
self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || (url.protocol !== 'https:' && url.protocol !== 'http:')) return;
    const local = url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
    if (local || request.destination === '' || /\.(?:json|svg)$/iu.test(url.pathname)) {
        const pending: Promise<void>[] = [];
        const response = route(request, task => pending.push(task)).catch(() => fetch(request, { cache: 'no-store' }));
        event.respondWith(response);
        // 最初のwaitUntilは同期イベント処理内で登録する。
        event.waitUntil(response.then(() => Promise.all(pending)).then(() => undefined, () => undefined));
    }
});
self.addEventListener('message', event => {
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null || !('type' in data)) return;
    if (data.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});
