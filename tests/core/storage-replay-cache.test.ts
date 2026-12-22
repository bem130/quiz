import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { packageIdentity, parseUserId, parseSessionId, questionId } from '../../src/core/identity.ts';
import { parseQuiz, serializeQuiz } from '../../src/core/schema.ts';
import { prepareQuiz } from '../../src/core/quiz-engine.ts';
import { createSession, nextQuestion, answerSession } from '../../src/core/session.ts';
import { none } from '../../src/core/result.ts';
import type { Result } from '../../src/core/result.ts';
import { openQuizStorage } from '../../src/web/storage/database.ts';
import { isStoreRecord } from '../../src/web/storage/validation.ts';
import { ReplayValidationCache } from '../../src/web/storage/replay-validation-cache.ts';

function value<T,E>(result: Result<T,E>): T { if (!result.ok) assert.fail(JSON.stringify(result.error)); return result.value; }
function fixture(id = 'cache-a', changed = false) {
    const quiz = value(parseQuiz({ version: 3, title: changed ? 'Changed' : 'Initial', description: 'Replay cache boundary',
        table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }],
        patterns: ['p', 'other'].map(pattern => ({ id: pattern, tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })) }));
    const packageId = value(packageIdentity({ kind: 'draft', id })); const revision = serializeQuiz(quiz);
    const prepared = prepareQuiz(quiz, packageId, revision);
    const candidates = prepared.candidates.filter(candidate => candidate.pattern.id === 'p');
    const state = value(createSession({ id: value(parseSessionId('session')), userId: value(parseUserId('user')), mode: 'test', completion: { kind: 'questions', count: 1 },
        candidates, allowedPatternIds: candidates.map(candidate => candidate.patternId), seed: 'cache', now: 0, schedules: [], confusions: [], conceptStats: [] }));
    return { id, packageId, revision, state };
}

await test('索引はpackage IDとrevision全文の完全一致だけを再利用し、不正canonicalを受理しない', () => {
    const cache = new ReplayValidationCache(); const original = fixture(); const changed = fixture('cache-a', true); const other = fixture('cache-b');
    const first = cache.read(original.packageId, original.revision); const repeated = cache.read(original.packageId, original.revision);
    assert.ok(first.kind === 'some' && repeated.kind === 'some'); assert.equal(first.value, repeated.value);
    const updated = cache.read(changed.packageId, changed.revision); const separate = cache.read(other.packageId, original.revision);
    assert.ok(updated.kind === 'some' && separate.kind === 'some');
    assert.notEqual(first.value, updated.value); assert.notEqual(first.value, separate.value);
    assert.equal(separate.value.questions.has(questionId(original.packageId, 'p', 'a')), false);
    assert.equal(separate.value.questions.has(questionId(other.packageId, 'p', 'a')), true);
    for (const malformed of [undefined, null, {}, '{', JSON.stringify(JSON.parse(original.revision)), `${original.revision}\n`]) {
        assert.equal(cache.read(original.packageId, malformed).kind, 'none');
    }
    assert.equal(cache.read('invalid package', original.revision).kind, 'none');
});

await test('LRU件数・推定保持量に上限を設け、超過した入力も切り捨てず検証する', () => {
    const a = fixture('cache-a'); const b = fixture('cache-b'); const c = fixture('cache-c'); const cache = new ReplayValidationCache(2);
    const first = cache.read(a.packageId, a.revision); const second = cache.read(b.packageId, b.revision); assert.ok(first.kind === 'some' && second.kind === 'some');
    cache.read(a.packageId, a.revision); cache.read(c.packageId, c.revision);
    assert.equal(cache.usage.entries, 2);
    const retained = cache.read(a.packageId, a.revision); assert.ok(retained.kind === 'some'); assert.equal(retained.value, first.value);
    const replaced = cache.read(b.packageId, b.revision); assert.ok(replaced.kind === 'some'); assert.notEqual(replaced.value, second.value);
    const one = new ReplayValidationCache(); one.read(a.packageId, a.revision); const charge = one.usage.estimatedBytes;
    const bounded = new ReplayValidationCache(32, charge); bounded.read(a.packageId, a.revision); bounded.read(b.packageId, b.revision);
    assert.ok(bounded.usage.entries <= 1 && bounded.usage.estimatedBytes <= charge);
    const disabled = new ReplayValidationCache(32, charge - 1);
    assert.equal(isStoreRecord('sessions', a.state.record, disabled), true);
    assert.deepEqual(disabled.usage, { entries: 0, estimatedBytes: 0 });
    cache.clear(); assert.deepEqual(cache.usage, { entries: 0, estimatedBytes: 0 });
});

await test('warm cacheでも可変replay範囲・重複・user・summaryの不正を毎回拒否する', () => {
    const f = fixture(); const cache = new ReplayValidationCache(); assert.equal(isStoreRecord('sessions', f.state.record, cache), true);
    const mutations: readonly unknown[] = [
        { ...f.state.record, replay: { ...f.state.record.replay, questionIds: [questionId(f.packageId, 'other', 'a')] } },
        { ...f.state.record, replay: { ...f.state.record.replay, questionIds: [questionId(f.packageId, 'p', 'missing')] } },
        { ...f.state.record, replay: { ...f.state.record.replay, questionIds: [...f.state.record.replay.questionIds, ...f.state.record.replay.questionIds] } },
        { ...f.state.record, replay: { ...f.state.record.replay, packages: [...f.state.record.replay.packages, ...f.state.record.replay.packages] } },
        { ...f.state.record, userId: '' }, { ...f.state.record, summary: { kind: 'some', value: { answered: 0, correct: 0, idk: 0, durationMs: 0 } } }
    ];
    for (const entry of mutations) assert.equal(isStoreRecord('sessions', entry, cache), false);
    assert.equal(isStoreRecord('sessions', f.state.record, cache), true);
});

async function rawRecord(factory: IDBFactory, name: string, record: unknown, store: 'sessions' | 'attempts' = 'sessions'): Promise<void> {
    await new Promise<void>((resolve,reject) => { const request = factory.open(name); request.onerror = () => reject(request.error ?? new Error('IDB open failed'));
        request.onsuccess = () => { const db = request.result; const transaction = db.transaction(store, 'readwrite'); transaction.objectStore(store).put(record);
            transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onabort = () => { db.close(); reject(transaction.error ?? new Error('IDB aborted')); }; }; });
}

await test('接続cacheをwarmにした後のIDB改変と不正backupを非破壊で拒否する', async context => {
    const f = fixture(); const factory = new IDBFactory(); const name = 'replay-cache-unknown-boundary'; const storage = value(await openQuizStorage(name, factory)); context.after(() => storage.close());
    value(await storage.createUser({ id: f.state.record.userId, name: 'user', createdAt: 0 }));
    value(await storage.replacePackage({ id: f.packageId, source: f.id, json: f.revision, revision: f.revision, updatedAt: 0 }, none));
    value(await storage.startSession(f.state.record)); value(await storage.listSessions());
    const before = value(await storage.exportBackup()); const active = value(nextQuestion(f.state, 1)); assert.equal(active.phase.kind, 'question'); if (active.phase.kind !== 'question') return;
    const saving = value(answerSession(active, { operationId: 'answer', selection: { kind: 'option', optionId: active.phase.question.correctOptionId }, now: 10 })); assert.equal(saving.phase.kind, 'saving'); if (saving.phase.kind !== 'saving') return;
    const invalid = { ...f.state.record, replay: { ...f.state.record.replay, questionIds: [questionId(f.packageId, 'other', 'a')] } };
    const unavailable = serializeQuiz(value(parseQuiz({ version: 3, title: 'Unavailable', description: 'No distractors', table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'A' }],
        patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] })));
    for (const malformed of [invalid, ...[unavailable, `${f.revision}\n`].map(revision => ({ ...f.state.record, replay: { ...f.state.record.replay, packages: [{ id: f.packageId, revision }] } }))]) {
        await rawRecord(factory, name, malformed);
        assert.equal((await storage.listSessions()).ok, false);
        assert.equal((await storage.commitAnswer(saving.phase.commit)).ok, false);
        assert.deepEqual(value(await storage.listAttempts()), []);
        await rawRecord(factory, name, f.state.record);
        assert.deepEqual(value(await storage.exportBackup()), before);
    }
    assert.equal((await storage.restoreBackup({ ...before, records: { ...before.records, sessions: [invalid] } })).ok, false);
    assert.deepEqual(value(await storage.exportBackup()), before);
    value(await storage.commitAnswer(saving.phase.commit)); assert.equal(value(await storage.listAttempts()).length, 1);
});

await test('exportはcollection内の同一revision索引を共有し、backup境界では独立して検証する', async context => {
    const f = fixture(); const factory = new IDBFactory(); const storage = value(await openQuizStorage('history-collection-cache', factory));
    context.after(() => storage.close());
    value(await storage.createUser({ id: f.state.record.userId, name: 'user', createdAt: 0 }));
    value(await storage.replacePackage({ id: f.packageId, source: f.id, json: f.revision, revision: f.revision, updatedAt: 0 }, none));
    for (let i = 0; i < 4; i++) value(await storage.startSession({ ...f.state.record, id: value(parseSessionId(`session-${i}`)) }));
    const read = context.mock.method(ReplayValidationCache.prototype, 'read');
    assert.equal(value(await storage.exportBackup()).records.sessions.length, 4);
    const seen = read.mock.calls.flatMap(call => call.result?.kind === 'some' ? [call.result.value] : []);
    assert.equal(seen.length, 8);
    assert.equal(new Set(seen.slice(0, 4)).size, 1);
    assert.equal(new Set(seen.slice(4)).size, 1);
    assert.notEqual(seen[0], seen[4]);
});

await test('全件読取は別接続の追加と末尾の不正sessionを毎回検出し、削除を原子的に拒否する', async context => {
    const f = fixture(); const factory = new IDBFactory(); const name = 'history-fresh-collection';
    const storage = value(await openQuizStorage(name, factory)); const other = value(await openQuizStorage(name, factory));
    context.after(() => { storage.close(); other.close(); });
    value(await storage.createUser({ id: f.state.record.userId, name: 'user', createdAt: 0 }));
    value(await storage.replacePackage({ id: f.packageId, source: f.id, json: f.revision, revision: f.revision, updatedAt: 0 }, none));
    value(await storage.startSession(f.state.record));
    const active = value(nextQuestion(f.state, 1)); assert.equal(active.phase.kind, 'question'); if (active.phase.kind !== 'question') return;
    const saving = value(answerSession(active, { operationId: 'before-delete', selection: { kind: 'option', optionId: active.phase.question.correctOptionId }, now: 10 }));
    assert.equal(saving.phase.kind, 'saving'); if (saving.phase.kind !== 'saving') return;
    value(await storage.commitAnswer(saving.phase.commit));
    assert.equal(value(await storage.exportBackup()).records.sessions.length, 1);
    const last = { ...f.state.record, id: value(parseSessionId('zz-other')) };
    value(await other.startSession(last));
    const before = value(await storage.exportBackup()); assert.equal(before.records.sessions.length, 2);
    await rawRecord(factory, name, { ...last, replay: { ...last.replay, questionIds: [questionId(f.packageId, 'p', 'missing')] } });
    assert.equal((await storage.exportBackup()).ok, false);
    assert.equal((await storage.deletePackage(f.packageId, 1)).ok, false);
    assert.equal(value(await storage.listPackages()).length, 1);
    assert.equal(value(await storage.listAttempts()).length, 1);
    await rawRecord(factory, name, last);
    assert.deepEqual(value(await storage.exportBackup()), before);
});

await test('終了処理は無関係なsessionの不正attemptも全件検証し、終了状態を書き込まない', async context => {
    const f = fixture(); const factory = new IDBFactory(); const name = 'history-invalid-foreign-attempt';
    const storage = value(await openQuizStorage(name, factory)); context.after(() => storage.close());
    value(await storage.createUser({ id: f.state.record.userId, name: 'user', createdAt: 0 }));
    value(await storage.replacePackage({ id: f.packageId, source: f.id, json: f.revision, revision: f.revision, updatedAt: 0 }, none));
    value(await storage.startSession(f.state.record)); const before = value(await storage.listSessions());
    const active = value(nextQuestion(f.state, 1)); assert.equal(active.phase.kind, 'question'); if (active.phase.kind !== 'question') return;
    const saving = value(answerSession(active, { operationId: 'foreign-invalid', selection: { kind: 'option', optionId: active.phase.question.correctOptionId }, now: 10 }));
    assert.equal(saving.phase.kind, 'saving'); if (saving.phase.kind !== 'saving') return;
    await rawRecord(factory, name, { ...saving.phase.commit.attempt, sessionId: 'foreign', answerMs: -1 }, 'attempts');
    assert.equal((await storage.finishSession(f.state.record.id, { answered: 0, correct: 0, idk: 0, durationMs: 1 }, 1)).ok, false);
    assert.deepEqual(value(await storage.listSessions()), before);
});
