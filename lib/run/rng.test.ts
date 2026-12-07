import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rngOf, sample } from './rng';

const take = (rng: () => number, n: number) => Array.from({ length: n }, () => rng());

test('rngOf: 같은 부분이면 같은 수열', () => {
	assert.deepEqual(take(rngOf(1, 'a'), 10), take(rngOf(1, 'a'), 10));
	assert.notDeepEqual(take(rngOf(1, 'a'), 10), take(rngOf(2, 'a'), 10));
	for (const v of take(rngOf(1, 'a'), 100)) assert.ok(v >= 0 && v < 1);
});

test('sample: 입력 순서를 뒤집어도 같은 결과', () => {
	const items = ['p5', 'p1', 'p9', 'p3', 'p7', 'p2'];
	const a = sample(items, 3, rngOf(1, 'x'));
	const b = sample([...items].reverse(), 3, rngOf(1, 'x'));
	assert.deepEqual(a, b);
	assert.equal(new Set(a).size, 3);
});

test('sample: k > n 이면 n 개', () => {
	assert.equal(sample(['a', 'b'], 5, rngOf(1)).length, 2);
	assert.deepEqual(sample([], 3, rngOf(1)), []);
});
