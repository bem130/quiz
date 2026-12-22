import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packageIdentity, patternId } from '../../src/core/identity.ts';
import { readMenuReload, menuReloadSelection } from '../../src/web/menu-reload.ts';

const source = packageIdentity({ kind: 'remote', url: 'https://example.test/a.json' });
assert.ok(source.ok);
const first = patternId(source.value, 'first'); const second = patternId(source.value, 'second');
const href = 'https://example.test/quiz/?entry=https%3A%2F%2Fexample.test%2Fentry.json';
const base = { version: 1, href, userId: 'user', details: [], scroll: [], windowX: 0, windowY: 0 };
const available = new Set([first, second]);

await test('旧checkpointの未指定と手動の全解除を区別し、削除されたIDも全選択へ戻さない', () => {
    assert.equal(menuReloadSelection(readMenuReload({ quizMenuReload: base }, href), 'user', available), null);
    const empty = readMenuReload({ quizMenuReload: { ...base, selection: [] } }, href);
    assert.deepEqual(menuReloadSelection(empty, 'user', available), []);
    const saved = readMenuReload({ quizMenuReload: { ...base, selection: [first, second, first] } }, href);
    assert.deepEqual(menuReloadSelection(saved, 'user', new Set([second])), [second]);
    assert.deepEqual(menuReloadSelection(saved, 'user', new Set()), []);
    assert.equal(menuReloadSelection(saved, 'other-user', available), null);
    assert.equal(readMenuReload({ quizMenuReload: { ...base, selection: [first] } }, `${href}&scope=[]`), null);
});

await test('履歴の選択は型と資源上限を検証し、追加のフォーム値や本文を読み取らない', () => {
    for (const selection of ['invalid', [null], ['plain-local-id'], Array.from({ length: 1025 }, () => first)]) {
        assert.equal(readMenuReload({ quizMenuReload: { ...base, selection } }, href), null);
    }
    const long = patternId(source.value, 'x'.repeat(4000));
    assert.equal(readMenuReload({ quizMenuReload: { ...base, selection: Array.from({ length: 9 }, () => long) } }, href), null);
    const saved = readMenuReload({ quizMenuReload: { ...base, selection: [first], text: '秘密', draft: '本文', focus: 'input' } }, href);
    assert.ok(saved); assert.equal(JSON.stringify(saved).includes('秘密'), false); assert.equal(JSON.stringify(saved).includes('本文'), false);
    assert.deepEqual(saved.selection, [first]);
});
