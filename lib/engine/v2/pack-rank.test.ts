import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../../db-canonical';
import { canonicalReachable, NO_DB } from '../../../src/v2/canonical/db-available';
import { loadEngineData } from './load';
import { rankPacksPure } from './pack-rank';
import type { Squad } from './types';
import {
	HWAJIN_DECK,
	judgeGifts,
	rangeCovers,
	recommendForSquadDetailed,
} from '../../queries/canonical/recommend';

const reachable = await canonicalReachable(canonical);
after(async () => { await canonical.$disconnect(); });

const squad: Squad = {
	roster: HWAJIN_DECK.map((id) => ({ identityId: String(id), egoIds: [] })),
	field: HWAJIN_DECK.map(String),
};

async function pure(heldGiftIds: string[]) {
	const data = await loadEngineData(canonical);
	const { verdicts, chainDepth } = await judgeGifts({ squad, heldGiftIds, data });
	const floorRows = await canonical.floorPack.findMany({
		where: { difficulty: 'hard' },
		select: { floorRange: true, packId: true },
	});
	const packIds = [...new Set(floorRows.filter((r) => rangeCovers(r.floorRange, 3)).map((r) => r.packId))];
	const packRows = await canonical.pack.findMany({
		where: { id: { in: packIds } },
		orderBy: { id: 'asc' },
		include: { gifts: { include: { gift: true } } },
	});
	const ex = await canonical.giftExclusivePack.findMany({
		where: { packId: { in: packIds } },
		select: { giftId: true, packId: true },
	});
	const results = await canonical.gift.findMany({
		where: { id: { in: [...new Set(data.recipes.map((r) => r.giftId))] } },
		select: { id: true, keywordId: true },
	});
	return rankPacksPure({
		data, squad, heldGiftIds, verdicts, chainDepth,
		packs: packRows.map((p) => ({ id: p.id, giftIds: p.gifts.map((g) => g.giftId) })),
		gifts: new Map(packRows.flatMap((p) => p.gifts.map((g) => [g.giftId, { keywordId: g.gift.keywordId, tier: g.gift.tier }] as const))),
		exclusive: new Set(ex.map((r) => `${r.giftId}|${r.packId}`)),
		resultKeyword: new Map(results.map((g) => [g.id, g.keywordId])),
	});
}

test('rankPacksPure matches recommendForSquadDetailed', { skip: reachable ? false : NO_DB }, async () => {
	const some = (
		await canonical.pack.findMany({ include: { gifts: true }, take: 1, orderBy: { id: 'asc' } })
	)[0]!.gifts.slice(0, 3).map((g) => g.giftId);
	for (const held of [[], some]) {
		const { recommendation: rec } = await recommendForSquadDetailed('ko', {
			squad, floor: 3, difficulty: 'hard', heldGiftIds: held,
		});
		const out = await pure(held);
		assert.deepEqual(out.packs.map((p) => p.id), rec.packs.map((p) => p.id));
		for (const [i, p] of out.packs.entries()) {
			assert.equal(p.score.score, rec.packs[i]!.score);
			assert.equal(p.score.fit, rec.packs[i]!.fit);
			assert.equal(p.fusion, rec.packs[i]!.fusion);
			assert.deepEqual(p.gifts.map((g) => g.id), rec.packs[i]!.gifts.map((g) => String(g.id)));
		}
		assert.equal(out.rankable, rec.rankable);
	}
});
