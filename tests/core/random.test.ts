import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawRandom, seedRandom, shuffle, shuffledFirst } from '../../src/core/random.ts';

await test('同じseedと状態から常に同じ乱数列を生成し、値は[0,1)を保つ', () => {
    let state = seedRandom('日本語 seed');
    for (let count = 0; count < 1000; count += 1) {
        const first = drawRandom(state);
        assert.deepEqual(first, drawRandom(state));
        assert.ok(first.value >= 0 && first.value < 1);
        assert.ok(Number.isInteger(first.state));
        state = first.state;
    }
    assert.notEqual(seedRandom('first'), seedRandom('second'));
});

await test('先頭だけの選択も全shuffleと同じ参照・乱数消費・最終状態を保つ', () => {
    for (const length of [0, 1, 2, 3, 4, 10, 31, 100, 1000, 20_000]) {
        const input = Object.freeze(Array.from({ length }, (_, index) => Object.freeze({ index })));
        for (const seed of [0, 1, 0xffff_ffff, 123456789, seedRandom('日本語 seed')]) {
            const full = shuffle(input, seed); const first = shuffledFirst(input, seed);
            assert.equal(first.state, full.state);
            let state = seed; for (let i = 0; i < length; i++) state = drawRandom(state).state;
            assert.equal(first.state, state);
            if (input.length === 0) assert.deepEqual(first.item, { kind: 'none' });
            else { assert.equal(first.item.kind, 'some'); if (first.item.kind === 'some') assert.equal(first.item.value, full.items.at(0)); }
        }
    }
});

await test('空入力とundefined要素を区別し、同値・重複の要素も順序を変えない', () => {
    assert.deepEqual(shuffledFirst([], 42), { item: { kind: 'none' }, state: 42 });
    assert.deepEqual(shuffledFirst([undefined], 42).item, { kind: 'some', value: undefined });
    for (let seed = 0; seed < 1000; seed++) {
        const items = [undefined, 'same', undefined, 'same', null, 0, false];
        const first = shuffledFirst(items, seed); const full = shuffle(items, seed);
        assert.deepEqual(first.item, { kind: 'some', value: full.items.at(0) });
        assert.equal(first.state, full.state);
    }
});

await test('shuffleは入力集合を変更せず、空配列を含め再現可能である', () => {
    const input = Object.freeze(Array.from({ length: 30 }, (_, index) => index));
    const first = shuffle(input, seedRandom('order'));
    assert.deepEqual(first, shuffle(input, seedRandom('order')));
    assert.deepEqual([...first.items].sort((left, right) => left - right), input);
    assert.notDeepEqual(first.items, input);
    assert.deepEqual(shuffle([], 42), { items: [], state: 42 });
});
