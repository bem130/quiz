import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { CompactSourceInput } from '../../src/core/compact-result.ts';
import { packageIdentity } from '../../src/core/identity.ts';
import { parseQuiz, serializeQuiz } from '../../src/core/schema.ts';
import { createResultProvenanceResolver, resolveResultProvenance } from '../../src/web/result-provenance.ts';

const SHA = 'a'.repeat(40);
const quiz = { version: 3, title: '題庫', description: '説明', table: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'name' }], answer: { mode: 'choice_from_entities' } }] }] };
function source(url: string, wire: unknown = quiz): CompactSourceInput {
    const parsed = parseQuiz(wire); const id = packageIdentity({ kind: 'remote', url });
    if (!parsed.ok || !id.ok) throw new Error(JSON.stringify({ parsed, id }));
    return { packageId: id.value, revision: serializeQuiz(parsed.value), source: { kind: 'remote', url }, git: { kind: 'unknown' } };
}
function response(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status }); }
function deferred<T>(): Readonly<{ promise: Promise<T>; resolve(value: T): void }> {
    let resolve: (value: T) => void = () => { throw new Error('Promiseの準備が終わっていない'); };
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

await test('任意project Pagesの同repository照合はAPIを一回共有し、canonical一致だけ採用する', async () => {
    const calls: string[] = [];
    const input = [source('https://someone.github.io/my-data/dir/a.json'), source('https://someone.github.io/my-data/b.json')];
    const result = await resolveResultProvenance(input, { fetch: (url, options) => {
        calls.push(url); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
        return Promise.resolve(url.startsWith('https://api.github.com/') ? response([{ sha: SHA }]) : response(quiz));
    } });
    assert.equal(calls.filter(url => url.startsWith('https://api.github.com/')).length, 1);
    assert.equal(calls.length, 3);
    assert.ok(calls.includes(`https://raw.githubusercontent.com/someone/my-data/${SHA}/dir/a.json`));
    assert.deepEqual(result.map(item => item.git), input.map(() => ({ kind: 'verified', repository: 'someone/my-data', commit: SHA, verification: 'content-matches-commit' })));
    assert.deepEqual(input.map(item => item.git), [{ kind: 'unknown' }, { kind: 'unknown' }]);
});

await test('fullSHA rawも本文一致後にpinned、可変branch・root・独自domain・一般URL・草稿はunknown', async () => {
    const draft = packageIdentity({ kind: 'draft', id: 'local.json' }); if (!draft.ok) throw new Error('draft');
    const template = source('https://example.com/quiz.json');
    let calls = 0;
    const result = await resolveResultProvenance([
        source(`https://raw.githubusercontent.com/user/repo/${SHA}/a.json`),
        source('https://raw.githubusercontent.com/user/repo/main/a.json'),
        source('https://raw.githubusercontent.com/user/repo/abcdef/a.json'),
        source('https://user.github.io/a.json'), source('https://user.github.io/user.github.io/a.json'),
        template, { ...template, source: { kind: 'remote', url: 'https://another.github.io/repo/a.json' } },
        { ...template, packageId: draft.value, source: { kind: 'draft', id: 'local.json' } }
    ], { fetch: url => { calls++; assert.equal(url, `https://raw.githubusercontent.com/user/repo/${SHA}/a.json`); return Promise.resolve(response(quiz)); } });
    assert.equal(result.at(0)?.git.kind, 'verified');
    assert.equal(calls, 1);
    assert.ok(result.slice(1).every(item => item.git.kind === 'unknown'));
    const mismatch = await resolveResultProvenance([source(`https://raw.githubusercontent.com/user/repo/${SHA}/a.json`)], { fetch: () => Promise.resolve(response({ ...quiz, title: 'backupと本文が不一致' })) });
    assert.equal(mismatch.at(0)?.git.kind, 'unknown');
});

await test('HEAD本文不一致・不正schema・不正SHA・offline・403/429はunknownへ落ちる', async () => {
    const input = [source('https://user.github.io/repo/a.json')];
    for (const mode of ['mismatch', 'schema', 'sha', 'offline', '403', '429']) {
        let calls = 0;
        const result = await resolveResultProvenance(input, { fetch: url => {
            calls++;
            if (mode === 'offline') return Promise.reject(new Error('offline'));
            if (mode === '403' || mode === '429') return Promise.resolve(response({}, Number(mode)));
            if (url.startsWith('https://api.github.com/')) return Promise.resolve(response([{ sha: mode === 'sha' ? 'short' : SHA }]));
            return Promise.resolve(response(mode === 'schema' ? {} : { ...quiz, title: '違う版' }));
        } });
        assert.equal(result.at(0)?.git.kind, 'unknown', mode);
        assert.equal(calls, mode === 'schema' || mode === 'mismatch' ? 2 : 1);
    }
});

await test('同時通信は2件までで、一件の完了ごとに待機中の次の通信を開始する', async context => {
    // Dateとtimerを同じ時計で止め、OS負荷をbatch期限と混同しない。
    // https://nodejs.org/docs/latest-v24.x/api/test.html#mocking-timers
    context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    // この試験は通信枠を検証する。digestの非同期完了順だけをmicrotaskへ固定する。
    // 本文照合・実digestの経路は他の正例/不一致試験で検証する。
    context.mock.method(globalThis.crypto.subtle, 'digest', () => Promise.resolve(new ArrayBuffer(32)));
    let active = 0; let peak = 0;
    const input = [1, 2, 3, 4].map(i => source(`https://raw.githubusercontent.com/user/repo/${SHA}/${i}.json`));
    const second = deferred<void>(); const third = deferred<void>(); const fourth = deferred<void>();
    const releases: Array<() => void> = [];
    const pending = resolveResultProvenance(input, { fetch: () => {
        active++; peak = Math.max(peak, active);
        const reply = deferred<Response>();
        releases.push(() => { active--; reply.resolve(response(quiz)); });
        if (releases.length === 2) second.resolve();
        if (releases.length === 3) third.resolve();
        if (releases.length === 4) fourth.resolve();
        return reply.promise;
    } });
    await second.promise;
    assert.equal(active, 2); assert.equal(peak, 2); assert.equal(releases.length, 2);
    const firstReply = releases.at(0); assert.ok(firstReply); firstReply();
    await third.promise;
    assert.equal(active, 2); assert.equal(peak, 2); assert.equal(releases.length, 3);
    const secondReply = releases.at(1); assert.ok(secondReply); secondReply();
    await fourth.promise;
    assert.equal(active, 2); assert.equal(peak, 2); assert.equal(releases.length, 4);
    for (const release of releases.slice(2)) release();
    const result = await pending;
    assert.equal(active, 0); assert.equal(peak, 2);
    assert.ok(result.every(item => item.git.kind === 'verified'));
});

await test('Abort無視fetchも15msの仮想期限でunknownを返し、後着値を結果やcacheへ適用しない', async context => {
    context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const resolver = createResultProvenanceResolver();
    const input = [1, 2, 3, 4].map(index => source(`https://raw.githubusercontent.com/user/repo/${SHA}/${index}.json`));
    const started = deferred<void>(); const replies: ReturnType<typeof deferred<Response>>[] = [];
    const signals: AbortSignal[] = []; let settled = false; let calls = 0;
    const pending = resolver.resolve(input, { timeoutMs: 15, fetch: (_url, options) => {
        calls++; assert.ok(options.signal); signals.push(options.signal);
        const reply = deferred<Response>(); replies.push(reply); if (calls === 2) started.resolve(); return reply.promise;
    } }).then(result => { settled = true; return result; });
    await started.promise;
    context.mock.timers.tick(14);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(settled, false); assert.equal(calls, 2); assert.ok(signals.every(signal => !signal.aborted));
    context.mock.timers.tick(1);
    const result = await pending;
    assert.equal(settled, true); assert.ok(signals.every(signal => signal.aborted)); assert.equal(calls, 2);
    assert.ok(result.every(item => item.git.kind === 'unknown'));
    // 期限後もfetchを成功させる。stream/microtaskを実event loopへ渡してから確認する。
    for (const reply of replies) reply.resolve(response(quiz)); await setImmediate();
    assert.ok(result.every(item => item.git.kind === 'unknown')); assert.equal(calls, 2);
    // 正当なunknownの30秒TTL後に再取得する。後着positiveがcacheへ入る退行も拒否する。
    context.mock.timers.tick(30_000);
    const retried = await resolver.resolve(input, { fetch: () => { calls++; return Promise.resolve(response(quiz)); } });
    assert.equal(calls, 6); assert.ok(retried.every(item => item.git.kind === 'verified'));
});

await test('5MBを超えるrawは採用せずstreamを終了し、既知結果を入力から無条件継承しない', async () => {
    const input = source('https://user.github.io/repo/a.json');
    let cancelled = false; let readBytes = 0;
    const result = await resolveResultProvenance([{ ...input, git: { kind: 'verified', repository: 'forged/repo', commit: SHA, verification: 'content-matches-commit' } }], {
        fetch: url => Promise.resolve(url.startsWith('https://api.github.com/') ? response([{ sha: SHA }]) : new Response(new ReadableStream<Uint8Array>({
            pull(controller) {
                if (readBytes >= 6_000_000) controller.close();
                else { readBytes += 100_000; controller.enqueue(new Uint8Array(100_000).fill(120)); }
            }, cancel() { cancelled = true; }
        })))
    });
    assert.equal(result.at(0)?.git.kind, 'unknown');
    assert.equal(cancelled, true);
    assert.ok(readBytes < 6_000_000);
});

await test('同snapshotは通信ゼロで再利用し、異revisionと不正identityは証拠を共有しない', async () => {
    const resolver = createResultProvenanceResolver(); const input = source('https://user.github.io/repo/a.json');
    let calls = 0;
    const fetch = (url: string): Promise<Response> => { calls++; return Promise.resolve(response(url.startsWith('https://api.github.com/') ? [{ sha: SHA }] : quiz)); };
    assert.equal((await resolver.resolve([input], { fetch }))[0]?.git.kind, 'verified');
    assert.equal(calls, 2);
    assert.equal((await resolver.resolve([{ ...input }], { fetch }))[0]?.git.kind, 'verified');
    assert.equal(calls, 2);
    const changed = source('https://user.github.io/repo/a.json', { ...quiz, title: '新しいsnapshot' });
    assert.equal((await resolver.resolve([changed], { fetch }))[0]?.git.kind, 'unknown');
    assert.equal(calls, 4);
    const wrongIdentity = source('https://user.github.io/other/a.json');
    assert.equal((await resolver.resolve([{ ...input, packageId: wrongIdentity.packageId }], { fetch }))[0]?.git.kind, 'unknown');
    assert.equal(calls, 4);
});

await test('unknownは30秒だけ再試行を抑制し、TTL後は再照合する', async context => {
    const resolver = createResultProvenanceResolver(); const input = source('https://user.github.io/repo/a.json');
    let now = 1000; let calls = 0;
    context.mock.method(Date, 'now', () => now);
    const fetch = (): Promise<Response> => { calls++; return Promise.resolve(response({}, 429)); };
    await resolver.resolve([input], { fetch });
    now += 29_999; await resolver.resolve([input], { fetch }); assert.equal(calls, 1);
    now += 1; await resolver.resolve([input], { fetch }); assert.equal(calls, 2);
});

await test('positive LRUは32件、最近利用したsnapshotを保持し古いものだけ再取得する', async () => {
    const resolver = createResultProvenanceResolver(); let calls = 0;
    const inputs = Array.from({ length: 33 }, (_, index) => source(`https://raw.githubusercontent.com/user/repo/${SHA}/${index}.json`));
    const fetch = (): Promise<Response> => { calls++; return Promise.resolve(response(quiz)); };
    await resolver.resolve(inputs.slice(0, 32), { fetch }); assert.equal(calls, 32);
    const first = inputs[0]; const second = inputs[1]; const last = inputs[32];
    assert.ok(first); assert.ok(second); assert.ok(last);
    await resolver.resolve([first], { fetch });
    await resolver.resolve([last], { fetch }); assert.equal(calls, 33);
    await resolver.resolve([first], { fetch }); assert.equal(calls, 33);
    await resolver.resolve([second], { fetch }); assert.equal(calls, 34);
});

await test('外部abortはfetch無視でも直ちに返り、後着値やunknownをcacheへ残さない', async () => {
    const resolver = createResultProvenanceResolver(); const input = source(`https://raw.githubusercontent.com/user/repo/${SHA}/a.json`);
    const controller = new AbortController();
    let release: ((response: Response) => void) | undefined;
    let started: (() => void) | undefined;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const pending = resolver.resolve([input], { signal: controller.signal, fetch: () => {
        started?.(); return new Promise<Response>(resolve => { release = resolve; });
    } });
    await ready; controller.abort();
    const result = await pending; assert.equal(result[0]?.git.kind, 'unknown');
    release?.(response(quiz));
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    assert.equal(result[0]?.git.kind, 'unknown');
    let calls = 0;
    assert.equal((await resolver.resolve([input], { fetch: () => { calls++; return Promise.resolve(response(quiz)); } }))[0]?.git.kind, 'verified');
    assert.equal(calls, 1);
    const aborted = new AbortController(); aborted.abort();
    assert.equal((await resolver.resolve([input], { signal: aborted.signal, fetch: () => { throw new Error('must not fetch'); } }))[0]?.git.kind, 'unknown');
});
