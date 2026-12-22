import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CompactSourceInput } from '../../src/core/compact-result.ts';
import { packageIdentity } from '../../src/core/identity.ts';
import { parseQuiz, serializeQuiz } from '../../src/core/schema.ts';
import { resolveResultProvenance } from '../../src/web/result-provenance.ts';

const SHA = 'a'.repeat(40);
const quiz = { version: 3, title: '題庫', description: '説明', table: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'name' }], answer: { mode: 'choice_from_entities' } }] }] };
function source(url: string, wire: unknown = quiz): CompactSourceInput {
    const parsed = parseQuiz(wire); const id = packageIdentity({ kind: 'remote', url });
    if (!parsed.ok || !id.ok) throw new Error(JSON.stringify({ parsed, id }));
    return { packageId: id.value, revision: serializeQuiz(parsed.value), source: { kind: 'remote', url }, git: { kind: 'unknown' } };
}
function response(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status }); }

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

await test('同時通信は2件まで、Abort無視fetchでもbatch期限でunknownを返し後着値を適用しない', async () => {
    let active = 0; let peak = 0;
    const input = [1, 2, 3, 4].map(i => source(`https://user.github.io/repo${i}/a.json`));
    const releases: Array<() => void> = [];
    const result = await resolveResultProvenance(input, { timeoutMs: 15, fetch: () => {
        active++; peak = Math.max(peak, active);
        return new Promise<Response>(resolve => { releases.push(() => { active--; resolve(response([{ sha: SHA }])); }); });
    } });
    assert.equal(peak, 2); assert.equal(releases.length, 2);
    assert.ok(result.every(item => item.git.kind === 'unknown'));
    for (const release of releases) release();
    await Promise.resolve(); await Promise.resolve();
    assert.ok(result.every(item => item.git.kind === 'unknown'));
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
