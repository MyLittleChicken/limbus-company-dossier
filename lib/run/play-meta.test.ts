import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDeck, fakeWorld } from './fake-world';
import { RULES } from './rules';
import { DECK_DIFF } from './compare';
import { RULES_HASH, deckSnapshot, engineSourceHash, metaDiff, playMeta, sha256 } from './play-meta';

test('playMeta — 저장 꼴 1 · 던전 버전 · 규칙 · 체급 해시 · 덱 편성', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const m = playMeta(w, deck, 'abc');
	assert.equal(m.schema, 1);
	assert.equal(m.dungeonVersion, 'MD-가짜');
	assert.equal(m.rulesHash, sha256(JSON.stringify(RULES)));
	assert.equal(m.rulesHash, RULES_HASH);
	assert.match(m.strengthHash, /^[0-9a-f]{64}$/);
	assert.equal(m.engineHash, 'abc');
	assert.deepEqual(m.deck, deckSnapshot(deck));
	assert.deepEqual(m.deck.slots[0], { identityId: 'i1', role: 'gate' });
	assert.deepEqual(m.deck.gate, { VIBRATION: 5 });
	assert.equal('engineHash' in playMeta(w, deck), false);
});

test('metaDiff — 같으면 빈 목록, 다른 항목을 이름으로 · 덱이 다르면 덱 편성', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const now = playMeta(w, deck, 'e1');
	assert.deepEqual(metaDiff(now, now), []);
	assert.deepEqual(metaDiff(undefined, now), ['meta 없음(옛 저장)']);
	assert.deepEqual(metaDiff({ ...now, dungeonVersion: 'MD6', rulesHash: 'x' }, now), ['던전 버전 MD6→MD-가짜', '규칙']);
	assert.deepEqual(metaDiff({ ...now, strengthHash: 'x', engineHash: 'e0' }, now), ['체급 표', '엔진']);
	// 엔진 해시는 양쪽에 다 있을 때만 견준다
	const { engineHash: _e, ...noEngine } = now;
	assert.deepEqual(metaDiff(noEngine, now), []);
	const swapped = { ...now, deck: { ...now.deck, slots: [...now.deck.slots].reverse() } };
	assert.deepEqual(metaDiff(swapped, now), [DECK_DIFF]);
});

test('engineSourceHash — 엔진 소스가 바뀌면 바뀐다 · 시험 파일은 안 본다 · 없으면 undefined', () => {
	const root = mkdtempSync(join(tmpdir(), 'engine-hash-'));
	try {
		assert.equal(engineSourceHash(root), undefined);
		mkdirSync(join(root, 'lib/run'), { recursive: true });
		mkdirSync(join(root, 'lib/engine/v2/sub'), { recursive: true });
		for (const f of ['craft', 'deck', 'fire', 'offers', 'rank', 'rng', 'rules', 'run', 'world']) writeFileSync(join(root, `lib/run/${f}.ts`), f);
		writeFileSync(join(root, 'lib/engine/v2/a.ts'), 'a');
		writeFileSync(join(root, 'lib/engine/v2/sub/b.ts'), 'b');
		const h1 = engineSourceHash(root);
		assert.match(h1 ?? '', /^[0-9a-f]{64}$/);
		writeFileSync(join(root, 'lib/engine/v2/a.test.ts'), 'test');
		writeFileSync(join(root, 'lib/run/play-api.ts'), 'not engine');
		assert.equal(engineSourceHash(root), h1);
		writeFileSync(join(root, 'lib/engine/v2/sub/b.ts'), 'b2');
		assert.notEqual(engineSourceHash(root), h1);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
	// 이 저장소에서는 읽힌다
	assert.match(engineSourceHash(process.cwd()) ?? '', /^[0-9a-f]{64}$/);
});
