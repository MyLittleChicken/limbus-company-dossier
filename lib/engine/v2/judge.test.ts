import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeGiftsPure } from './judge';
import { evaluateGifts } from './evaluate';
import { fakeDeck, fakeWorld } from '../../run/fake-world';

test('judgeGiftsPure — 절 판정을 기프트 id 로 묶고, 보유가 없으면 연쇄는 비었다', () => {
	const w = fakeWorld();
	const squad = fakeDeck(w).squad;
	const { verdicts, chainDepth } = judgeGiftsPure(w.data, squad, []);
	const direct = evaluateGifts({ squad, abilities: w.data.abilities, abilityConds: w.data.abilityConds, supply: w.data.supply });
	assert.deepEqual([...verdicts.keys()].sort(), direct.map((v) => v.giftId).sort());
	assert.equal(verdicts.get('g1')!.fireable, true);
	assert.equal(verdicts.get('g3')!.fireable, false);
	assert.equal(chainDepth.size, 0);
});
