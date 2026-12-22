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
            const request = new Request(new URL(asset.url, scope), { cache: 'reload', credentials: 'same-origin' });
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
async function cacheData(request: Request, response: Response): Promise<void> {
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
            if (size > MAX_DATA_BYTES) { cancel(); return; }
        }
    } finally { clearTimeout(timeout); if (!complete) cancel(); reader.releaseLock(); }
    if (!complete || expired) return;
    const cache = await caches.open(dataName);
    await cache.delete(request); await cache.put(request, cachedResponse);
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DATA_ENTRIES))) await cache.delete(key);
}
async function networkFirst(request: Request, background: (task: Promise<void>) => void): Promise<Response> {
    const cache = await caches.open(dataName);
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); }, 8000);
    const abort = (): void => { controller.abort(); };
    request.signal.addEventListener('abort', abort, { once: true });
    try {
        const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
        if (response.status >= 500) {
            const fallback = await cache.match(request) ?? await findStatic(request);
            if (fallback) return fallback;
        }
        if (response.status === 404 || response.status === 410) await cache.delete(request);
        // 応答本文をページへ直ちに渡し、上限付き保存だけをevent lifetime内で継続する。
        background(cacheData(request, response).catch(() => undefined));
        return response;
    } catch {
        return await cache.match(request) ?? await findStatic(request) ?? Response.error();
    } finally {
        clearTimeout(timeout); request.signal.removeEventListener('abort', abort);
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
        const retained = await findStatic(request);
        if (retained) return retained;
    }
    const data = documentData || (request.destination === '' && !knownAssets.has(url.href));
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
