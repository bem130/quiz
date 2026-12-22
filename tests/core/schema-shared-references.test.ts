import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { MAX_EXPANDED_TEXT_UNITS, MAX_EXPANDED_TOKEN_VISITS, parseQuiz } from '../../src/core/schema.ts';

function hide(field: string): unknown {
    return { type: 'hide', id: 'h', value: [{ type: 'key', field }], answer: { mode: 'choice_from_entities' } };
}
function dag(depth: number, doubled: boolean): Record<string, unknown> {
    const row: Record<string, unknown> = { id: 'row', k0: 'A' };
    for (let index = 1; index <= depth; index += 1) {
        const key = { type: 'key', field: `k${index - 1}` };
        row[`k${index}`] = doubled ? [key, key] : key;
    }
    return row;
}
function quiz(rows: readonly unknown[], patterns: readonly unknown[]): unknown {
    return { title: 'Shared reference regression', description: 'Schema only; do not render exponentially expanded output', table: rows, patterns };
}

await test('40段の共有DAGを指数再検証せず、variant数1でも展開資源超過として拒否する', { timeout: 15_000 }, async context => {
    // A worker lets the test runner terminate the old exponential traversal;
    // this is not a millisecond performance threshold on a normal workload.
    const worker = new Worker(`const {parentPort,workerData}=require('node:worker_threads');
        import(workerData.schema).then(({parseQuiz})=>parentPort.postMessage(parseQuiz(workerData.input)));`, {
        eval: true,
        workerData: { schema: new URL('../../src/core/schema.ts', import.meta.url).href,
            input: quiz([dag(40, true)], [{ id: 'p', tokens: [hide('k40')] }]) }
    });
    context.after(async () => { await worker.terminate(); });
    const result: unknown = await new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); });
    assert.ok(typeof result === 'object' && result !== null && 'ok' in result && result.ok === false);
    assert.ok('error' in result && typeof result.error === 'object' && result.error !== null && 'detail' in result.error);
    assert.match(String(result.error.detail), /expanded resource budget/u);
});

await test('展開予算の境界を受理し、文字数超過と参照DAGの訪問数超過を場所付きで拒否する', () => {
    for (const extra of [0, 1]) {
        const result = parseQuiz(quiz([{ id: 'a', name: 'A' }], [{ id: 'p', tokens: ['x'.repeat(MAX_EXPANDED_TEXT_UNITS - 1 + extra), hide('name')] }]));
        assert.equal(result.ok, extra === 0);
        if (!result.ok) { assert.match(result.error.path, /tokens/u); assert.match(result.error.detail, /UTF-16/u); }
    }
    assert.equal(parseQuiz(quiz([dag(14, true)], [{ id: 'p', tokens: [hide('k14')] }])).ok, true);
    assert.equal(parseQuiz(quiz([dag(15, true)], [{ id: 'p', tokens: [hide('k15')] }])).ok, false);
    for (const extra of [0, 1]) {
        const tokens = [...Array.from({ length: MAX_EXPANDED_TOKEN_VISITS - 3 + extra }, () => ''), hide('name')];
        assert.equal(parseQuiz(quiz([{ id: 'a', name: 'A' }], [{ id: 'p', tokens }])).ok, extra === 0);
    }
});

await test('1024通り以内でも直積後の合計token量が予算を超える場合は拒否する', () => {
    const input = quiz([{ id: 'a', variants: Array.from({ length: 32 }, () => ['A']) }], [{ id: 'p', tokens: [{
        type: 'hide', id: 'h', value: [{ type: 'listkey', field: 'variants' }, { type: 'listkey', field: 'variants' }, ...Array.from({ length: 64 }, () => 'x')], answer: { mode: 'choice_from_entities' }
    }] }]);
    const result = parseQuiz(input);
    assert.equal(result.ok, false);
    if (!result.ok) { assert.equal(result.error.code, 'invalid-value'); assert.match(result.error.path, /answer/u); }
});

await test('浅い経路で検証済みの参照も深い経路では深さ上限を検査する', () => {
    for (const depth of [62, 63]) {
        const result = parseQuiz(quiz([dag(depth, false)], [
            { id: 'shallow', tokens: [hide('k0')] }, { id: 'deep', tokens: [hide(`k${depth}`)] }
        ]));
        assert.equal(result.ok, depth === 62);
        if (!result.ok) assert.equal(result.error.code, 'too-deep');
    }
});

await test('共有参照の成功memoを別行へ流用せず欠損・循環を拒否する', () => {
    const missing = parseQuiz(quiz([{ id: 'a', name: 'A' }, { id: 'b', other: 'B' }], [{ id: 'p', tokens: [hide('name')] }]));
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.error.code, 'invalid-reference');
    const cycle = parseQuiz(quiz([{ id: 'a', shared: 'A', x: [{ type: 'key', field: 'shared' }, { type: 'key', field: 'y' }],
        y: [{ type: 'key', field: 'shared' }, { type: 'key', field: 'x' }] }], [
        { id: 'first', tokens: [hide('shared')] }, { id: 'second', tokens: [hide('x')] }
    ]));
    assert.equal(cycle.ok, false);
    if (!cycle.ok) assert.equal(cycle.error.code, 'cyclic-reference');
    const counts = parseQuiz(quiz([2, 33].map(size => ({ id: String(size), choices: Array.from({ length: size }, () => ['A']) })), [{
        id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'listkey', field: 'choices' }, { type: 'listkey', field: 'choices' }], answer: { mode: 'choice_from_entities' } }]
    }]));
    assert.equal(counts.ok, false);
    if (!counts.ok) assert.equal(counts.error.code, 'too-many-variants');
});
