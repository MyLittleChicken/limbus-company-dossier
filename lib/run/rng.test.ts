import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rngOf, sample, weightedSample } from './rng';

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

test('weightedSample: 결정적 · 비복원 · 무게 0 은 안 뽑힌다 · 무게 큰 쪽이 더 자주', () => {
	const items = ['a', 'b', 'c', 'd'];
	const w = (x: string) => (x === 'a' ? 3 : x === 'd' ? 0 : 1);
	assert.deepEqual(weightedSample(items, w, 2, rngOf(1, 'w')), weightedSample([...items].reverse(), w, 2, rngOf(1, 'w')));
	assert.deepEqual(weightedSample(items, w, 9, rngOf(1)).sort(), ['a', 'b', 'c']);
	let firstA = 0;
	for (let s = 0; s < 600; s++) if (weightedSample(items, w, 1, rngOf(s, 'w'))[0] === 'a') firstA++;
	// a 의 몫 3/5 = 0.6
	assert.ok(firstA > 300 && firstA < 420, String(firstA));
});
