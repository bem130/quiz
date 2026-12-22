import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { isPrecacheDiagnostic, precacheErrorName } from '../../src/core/precache-diagnostic.ts';

const valid = { type: 'QUIZ_PRECACHE_FAILURE', version: 'source-0123456789abcdef01234567', stage: 'cache-put', asset: 'assets/font.woff2', status: 200, name: 'InvalidStateError' };
await test('診断DTOは任意のmessageやURL、path traversal、未定義stage/nameを受理しない', () => {
    assert.equal(isPrecacheDiagnostic(valid), true);
    assert.equal(isPrecacheDiagnostic({ ...valid, stage: 'cache-open', asset: '', status: 0 }), true);
    for (const override of [{ message: 'private' }, { name: 'private-user-data' }, { stage: 'unknown' }, { status: 999 }, { version: 'private\ntext' },
        ...['https://example.test/a', '/a', '../a', 'assets/%2e%2e/a', 'assets/%2fuser', 'a?user=secret', 'a#secret', 'a\\b', 'a\n'].map(asset => ({ asset }))]) {
        assert.equal(isPrecacheDiagnostic({ ...valid, ...override }), false, JSON.stringify(override));
    }
    assert.equal(precacheErrorName({ name: 'private-user-data', message: 'secret' }), 'OtherError');
    assert.equal(precacheErrorName(new DOMException('private', 'QuotaExceededError')), 'QuotaExceededError');
    assert.equal(precacheErrorName(new DOMException('private', 'OperationError')), 'OperationError');
    assert.equal(precacheErrorName({ get name() { throw new Error('private getter'); } }), 'OtherError');
});

await test('clientは指定workerの診断だけconsoleへ表示しwindowや別workerの偽装を拒否する', async () => {
    const contract = stripTypeScriptTypes(await readFile(new URL('../../src/core/precache-diagnostic.ts', import.meta.url), 'utf8')).replace(/\bexport\s+/gu, '');
    const listener = stripTypeScriptTypes(await readFile(new URL('../../src/web/precache-diagnostics.ts', import.meta.url), 'utf8')).replace(/^import .+;\r?$/gmu, '').replace(/\bexport\s+/gu, '');
    const callbacks: Array<(event: unknown) => void> = []; const logs: unknown[] = [];
    class Worker { readonly scriptURL: string; constructor(scriptURL: string) { this.scriptURL = scriptURL; } }
    const context = vm.createContext({ ServiceWorker: Worker, URL, navigator: { serviceWorker: { addEventListener(_type: string, callback: (event: unknown) => void) { callbacks.push(callback); } } }, console: { warn(...values: unknown[]) { logs.push(values); } } });
    vm.runInContext(`${contract}\n${listener}\ninstallPrecacheDiagnostics(new URL('https://example.test/quiz/sw.js'));`, context);
    const callback = callbacks[0]; assert.ok(callback);
    callback({ source: new Worker('https://example.test/other/sw.js'), data: valid });
    callback({ source: { scriptURL: 'https://example.test/quiz/sw.js' }, data: valid });
    callback({ source: new Worker('https://example.test/quiz/sw.js'), data: { ...valid, message: 'private' } });
    assert.equal(logs.length, 0);
    callback({ source: new Worker('https://example.test/quiz/sw.js'), data: valid });
    assert.equal(logs.length, 1);
    assert.doesNotThrow(() => callback({ source: new Worker('https://example.test/quiz/sw.js'), get data() { throw new Error('private diagnostic getter'); } }));
    const blocked = vm.createContext({ URL, navigator: { get serviceWorker() { throw new DOMException('blocked origin', 'SecurityError'); } } });
    assert.doesNotThrow(() => vm.runInContext(`${contract}\n${listener}\ninstallPrecacheDiagnostics(new URL('https://example.test/quiz/sw.js'));`, blocked));
});
