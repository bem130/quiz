import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCompactResult, formatCompactResult } from '../../src/core/compact-result.ts';
import type { CompactSourceInput } from '../../src/core/compact-result.ts';
import { packageIdentity, parseSessionId, parseUserId } from '../../src/core/identity.ts';
import type { PackageSource } from '../../src/core/identity.ts';
import { prepareQuiz } from '../../src/core/quiz-engine.ts';
import { parseQuiz, serializeQuiz } from '../../src/core/schema.ts';
import { answerSession, confirmAnswer, createSession, nextQuestion } from '../../src/core/session.ts';
import type { Selection, SessionState } from '../../src/core/session.ts';
import { some } from '../../src/core/result.ts';
import type { Result } from '../../src/core/result.ts';

function value<T, E>(result: Result<T, E>): T { if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.value; }
function fixture(source: PackageSource, rows: readonly string[] = ['a', 'b', 'c'], extra: readonly unknown[] = [], label: (id: string) => unknown = id => `[${id}/よみ]😀`) {
    const quiz = value(parseQuiz({ version: 3, title: '題庫', description: '説明',
        table: rows.map(id => ({ id, label: label(id) })),
        patterns: [{ id: 'p', tokens: [...extra, '問題[漢字/かんじ] ', { type: 'hide', id: 'h',
            value: [{ type: 'key', field: 'label' }], answer: { mode: 'choice_from_entities' } }] }] }));
    const packageId = value(packageIdentity(source)); const revision = serializeQuiz(quiz);
    const prepared = prepareQuiz(quiz, packageId, revision);
    const state = value(createSession({ id: value(parseSessionId('session')), userId: value(parseUserId('guest')), mode: 'test',
        completion: { kind: 'questions', count: 3 }, candidates: prepared.candidates,
        allowedPatternIds: prepared.candidates.map(candidate => candidate.patternId), seed: 'fixed', now: 0,
        schedules: [], confusions: [], conceptStats: [] }));
    const metadata: CompactSourceInput = { packageId, revision, source, git: { kind: 'unknown' } };
    return { state, metadata };
}
function answer(state: SessionState, selection?: (state: SessionState) => Selection): SessionState {
    const active = value(nextQuestion(state, state.clockAt + 1));
    if (active.phase.kind !== 'question') throw new Error('question required');
    const input = selection ? selection(active) : { kind: 'option', optionId: active.phase.question.correctOptionId } satisfies Selection;
    const operationId = `answer-${state.history.length}`;
    return value(confirmAnswer(value(answerSession(active, { operationId, selection: input, now: active.clockAt + 25 })), operationId));
}

await test('実出題の順序と選択肢位置を保ち、IDK近傍を回答と区別する', () => {
    const f = fixture({ kind: 'draft', id: '日本語/題庫.json' });
    let state = answer(f.state);
    state = answer(state, active => {
        if (active.phase.kind !== 'question') throw new Error('question required');
        return { kind: 'idk', nearestOptionId: some(active.phase.question.correctOptionId) };
    });
    state = answer(state, () => ({ kind: 'timeout' }));
    const dto = value(buildCompactResult(state.history, [f.metadata]));
    assert.equal(dto.sources.length, 1);
    assert.deepEqual(dto.answers.map(entry => entry.number), [1, 2, 3]);
    for (const [index, entry] of state.history.entries()) {
        const output = dto.answers[index]; assert.ok(output);
        assert.equal(output.rowId, entry.question.row.id);
        assert.equal(output.patternId, 'p');
        assert.equal(output.rowNumber, ['a', 'b', 'c'].indexOf(entry.question.row.id) + 1);
        assert.deepEqual(output.choices, entry.question.options.map(option => `${option.row.id}😀`));
        assert.equal(output.correct, entry.question.options.findIndex(option => option.id === entry.question.correctOptionId) + 1);
        assert.equal(output.answerMs, 25);
    }
    assert.equal(dto.answers[0]?.selected, dto.answers[0]?.correct);
    assert.equal(dto.answers[1]?.selected, null); assert.equal(dto.answers[1]?.nearby, dto.answers[1]?.correct);
    assert.equal(dto.answers[2]?.selected, null); assert.equal(dto.answers[2]?.nearby, null);
    assert.equal(dto.answers[2]?.result, 'timeout');
    assert.equal(dto.answers[0]?.question, '問題漢字 ＿＿＿');
});

await test('大きなSVG原文やsnapshotをコピーせず、表示用altと書記素だけを出す', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><!--${'秘密'.repeat(100_000)}--></svg>`;
    const f = fixture({ kind: 'remote', url: 'https://example.net/任意.json?version=3' }, ['a', 'b', 'c'],
        [{ type: 'svg', value: svg, alt: '図😀' }, '👨‍👩‍👧‍👦'.repeat(30)],
        id => [{ type: 'svg', value: svg, alt: `${id}${'e\u0301'.repeat(20)}` }]);
    const dto = value(buildCompactResult(answer(f.state).history, [f.metadata]));
    const text = value(formatCompactResult(dto));
    assert.ok(text.length < 2000);
    for (const forbidden of ['秘密', '<svg', 'revision', 'schedules', 'rubyBuffer', 'tokens', 'fields']) assert.ok(!text.includes(forbidden), forbidden);
    assert.equal(dto.answers[0]?.question, `図😀${'👨‍👩‍👧‍👦'.repeat(22)}`);
    const output = dto.answers[0]; assert.ok(output);
    for (const choice of output.choices) assert.match(choice, /^[abc](?:e\u0301){11}$/u);
    assert.equal(dto.sources[0]?.file, '任意.json');
});

await test('同じURLの異revisionと局所IDが同じ別題庫を混同せず、出題時行順を使う', () => {
    const source: PackageSource = { kind: 'remote', url: 'https://host.test/quiz.json' };
    const old = fixture(source); const updated = fixture(source, ['c', 'b', 'a']);
    const other = fixture({ kind: 'draft', id: 'quiz.json' });
    const oldHistory = answer(old.state).history; const newHistory = answer(updated.state).history;
    const verified: CompactSourceInput = { ...old.metadata, git: { kind: 'verified', repository: 'owner/repo', commit: 'a'.repeat(40), verification: 'content-matches-commit' } };
    const dto = value(buildCompactResult([...oldHistory, ...newHistory, ...answer(other.state).history], [verified, other.metadata]));
    assert.equal(dto.sources.length, 3);
    assert.deepEqual(dto.answers.map(entry => entry.source), [0, 1, 2]);
    assert.equal(dto.sources[0]?.git.kind, 'verified');
    assert.equal(dto.sources[1]?.git.kind, 'unknown');
    assert.equal(dto.sources[2]?.kind, 'draft');
    assert.equal(dto.answers[0]?.rowNumber, ['a', 'b', 'c'].indexOf(oldHistory[0]?.question.row.id ?? '') + 1);
    assert.equal(dto.answers[1]?.rowNumber, ['c', 'b', 'a'].indexOf(newHistory[0]?.question.row.id ?? '') + 1);
});

await test('重複した出典主張・短縮SHA・出典不一致をverifiedとして採用しない', () => {
    const f = fixture({ kind: 'remote', url: 'https://example.net/quiz.json' }); const history = answer(f.state).history;
    const verified: CompactSourceInput = { ...f.metadata, git: { kind: 'verified', repository: 'owner/repo', commit: 'b'.repeat(40), verification: 'pinned-url' } };
    assert.equal(value(buildCompactResult(history, [verified])).sources[0]?.git.kind, 'verified');
    assert.equal(value(buildCompactResult(history, [verified, verified])).sources[0]?.git.kind, 'unknown');
    assert.equal(value(buildCompactResult(history, [{ ...verified, git: { ...verified.git, kind: 'verified', repository: 'owner/repo', commit: 'abc', verification: 'pinned-url' } }])).sources[0]?.git.kind, 'unknown');
    assert.equal(value(buildCompactResult(history, [{ ...verified, source: { kind: 'draft', id: 'forged' } }])).sources[0]?.git.kind, 'unknown');
});

await test('過大な結合書記素は途中切断せず明示的失敗にする', () => {
    const f = fixture({ kind: 'draft', id: 'long' }, ['a', 'b', 'c'], ['a' + '\u0301'.repeat(5000)]);
    const result = buildCompactResult(answer(f.state).history, []);
    assert.equal(result.ok, false); if (!result.ok) assert.equal(result.error.kind, 'text-budget');
});

await test('有効な長文・反復tokenは十分な接頭辞で止め、全文投影の予算で拒否しない', () => {
    for (const extra of [['文'.repeat(200_000)], Array.from({ length: 5000 }, () => '反復')]) {
        const f = fixture({ kind: 'draft', id: 'long-valid' }, ['a', 'b', 'c'], extra);
        const dto = value(buildCompactResult(answer(f.state).history, []));
        assert.equal(dto.answers[0]?.question, extra.length === 1 ? '文'.repeat(24) : '反復'.repeat(12));
    }
});

await test('token境界をまたぐ結合文字・ZWJの書記素を途中で切らない', () => {
    const f = fixture({ kind: 'draft', id: 'joined' }, ['a', 'b', 'c'],
        ['あ'.repeat(23), '👨', '\u200d', '👩', '\u200d', '👧', '\u200d', '👦', '続き']);
    assert.equal(value(buildCompactResult(answer(f.state).history, [])).answers[0]?.question, `${'あ'.repeat(23)}👨‍👩‍👧‍👦`);
});
