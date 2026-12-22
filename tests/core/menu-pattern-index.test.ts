import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packageIdentity } from '../../src/core/identity.ts';
import { prepareQuiz } from '../../src/core/quiz-engine.ts';
import { parseQuiz, serializeQuiz } from '../../src/core/schema.ts';
import { createMenuPatternIndex } from '../../src/web/menu-pattern-index.ts';

function prepared(url: string, count = 3) {
    const id = packageIdentity({ kind: 'remote', url }); assert.ok(id.ok);
    const parsed = parseQuiz({ version: 3, title: 'index', description: '試験',
        table: Array.from({ length: count }, (_, index) => ({ id: `r${index}`, term: `answer${index}` })),
        patterns: [
            { id: 'b', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] },
            { id: 'empty', tokens: [{ type: 'hide', id: 'h', value: ['同じ'], answer: { mode: 'choice_from_entities' } }] },
            { id: 'a', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }
        ] }); assert.ok(parsed.ok, JSON.stringify(parsed));
    return prepareQuiz(parsed.value, id.value, serializeQuiz(parsed.value));
}

await test('候補の初出順と実件数だけを保持し、出題不能patternを作らない', () => {
    const quiz = prepared('https://example.com/a.json'); const original = [...quiz.candidates];
    const cache = createMenuPatternIndex(); const index = cache.get(quiz);
    assert.deepEqual([...index.patterns.keys()], ['b', 'a']);
    assert.deepEqual([...index.patterns.values()].map(group => group.count), [3, 3]);
    assert.deepEqual(index.ids, [...new Set(quiz.candidates.map(candidate => candidate.patternId))]);
    assert.equal(index.patterns.get('empty'), undefined); assert.equal(index.ids.length, 2);
    assert.equal(cache.get(quiz), index); assert.deepEqual(quiz.candidates, original);
});

await test('同local IDの別題庫・更新prepared・0件を隔離し、以前の索引を変更しない', () => {
    const cache = createMenuPatternIndex(); const old = prepared('https://example.com/a.json');
    const a = cache.get(old); const b = cache.get(prepared('https://example.com/b.json'));
    assert.ok(a.ids.every(id => !b.ids.includes(id)));
    const changed = cache.get(prepared('https://example.com/a.json', 4));
    assert.notEqual(changed, a); assert.deepEqual([...changed.patterns.values()].map(group => group.count), [4, 4]);
    assert.deepEqual([...a.patterns.values()].map(group => group.count), [3, 3]);
    const empty = cache.get(prepared('https://example.com/a.json', 1));
    assert.deepEqual(empty.ids, []); assert.equal(empty.patterns.size, 0);
});
