import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderedPrefetch } from '../../src/web/ordered-prefetch.ts';

function deferred<T>() {
    let finish: (value: T) => void = () => { throw new Error('not initialized'); };
    const promise = new Promise<T>(resolve => { finish = resolve; });
    return { promise, finish };
}

await test('取得は最大2本、逆順応答も入力順に消費し、保存中は次の本文を開始しない', async () => {
    const first = deferred<string>(); const second = deferred<string>(); const saving = deferred<void>();
    const started: number[] = []; const consumed: string[] = [];
    const run = orderedPrefetch([0, 1, 2], item => {
        started.push(item); return item === 0 ? first.promise : item === 1 ? second.promise : Promise.resolve('third');
    }, async text => { consumed.push(text); if (text === 'first') await saving.promise; }, () => true);
    assert.deepEqual(started, [0, 1]);
    second.finish('second'); await Promise.resolve(); assert.deepEqual(consumed, []);
    first.finish('first'); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(consumed, ['first']); assert.deepEqual(started, [0, 1]);
    saving.finish(); await run;
    assert.deepEqual(started, [0, 1, 2]); assert.deepEqual(consumed, ['first', 'second', 'third']);
});

await test('世代交代後は新規取得と消費を始めず、未消費のrejectも処理済みにする', async () => {
    const first = deferred<number>(); const started: number[] = []; const consumed: number[] = []; let current = true;
    const run = orderedPrefetch([0, 1, 2, 3], item => {
        started.push(item); return item === 0 ? first.promise : Promise.reject(new Error('late network failure'));
    }, value => { consumed.push(value); return Promise.resolve(); }, () => current);
    current = false; first.finish(0); await run;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, [0, 1]); assert.deepEqual(consumed, []);
    await orderedPrefetch([4], item => { started.push(item); return Promise.resolve(item); }, () => Promise.resolve(), () => false);
    assert.deepEqual(started, [0, 1]);
});

await test('消費中の世代交代と例外でも後続取得を開始しない', async () => {
    const started: number[] = []; let current = true;
    await orderedPrefetch([0, 1, 2], item => { started.push(item); return Promise.resolve(item); }, () => { current = false; return Promise.resolve(); }, () => current);
    assert.deepEqual(started, [0, 1]);
    await assert.rejects(orderedPrefetch([0, 1, 2], item => {
        if (item === 0) throw new Error('first failed'); return Promise.resolve(item);
    }, () => { assert.fail('failed result must not be consumed'); }, () => true), /first failed/u);
});

await test('大量の入力と上限近い本文でも、保存待ちに保持する応答を2件に限定する', async () => {
    const saving = deferred<void>(); let started = 0; let consumed = 0; let current = true;
    const run = orderedPrefetch(Array.from({ length: 100_000 }, (_, i) => i), () => {
        started++; return Promise.resolve('x'.repeat(5_000_000));
    }, async text => { assert.equal(text.length, 5_000_000); consumed++; await saving.promise; }, () => current);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(started, 2); assert.equal(consumed, 1);
    current = false; saving.finish(); await run;
    assert.equal(started, 2); assert.equal(consumed, 1);
});
