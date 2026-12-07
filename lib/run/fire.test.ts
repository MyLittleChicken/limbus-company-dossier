import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { rankPacksPure } from '@/lib/engine/v2/pack-rank';
import { allDeckSpecs, buildDeck } from './deck';
import { UNIVERSAL_KEYWORD_GIFTS } from './rules';
import { loadWorld } from './world';
import type { AbilityCond } from '@/lib/engine/v2/ability';
import { axisSupplyOf } from '@/lib/engine/v2/score';
import { fakeDeck, fakeWorld } from './fake-world';
import { runFireOf } from './fire';
import type { World } from './world';

function cond(giftId: string, refKind: string, refId: string, extra: Partial<AbilityCond> = {}): AbilityCond {
	return {
		giftId, level: 0, ordinal: 0, group: 0, idx: 0,
		refKind, refId, op: 'has', threshold: null,
		scope: refKind === 'deployment' ? 'slot' : 'field', supply: 'tag',
		slot: refKind === 'deployment' ? Number(refId.slice(4)) : null, runtime: false, resonanceMode: null,
		...extra,
	};
}

/** 기프트 하나에 능력 0(ordinal 0) 하나 · 조건들을 단다 */
function withGift(w: World, giftId: string, keywordId: string | null, conds: AbilityCond[]): void {
	w.gifts.set(giftId, { keywordId, tier: 2, name: giftId });
	w.data.abilities.set(giftId, [{ giftId, level: 0, ordinal: 0, unconditional: false, refines: null }]);
	w.data.abilityConds.set(giftId, new Map([['0', conds.map((c, idx) => ({ ...c, idx }))]]));
}

// 진동 5/7 · 출혈 0 · 파열 0
const supply = axisSupplyOf([{ refKind: 'axis', refId: 'VIBRATION', count: 5 }, { refKind: 'axis', refId: 'BURST', count: 1 }], 7);

test('런 켜짐: 자리 조건만 있는 범용 기프트는 켜짐이 아니다(조건 데이터 없음 → 가능)', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	withGift(w, 'slot', 'None', [cond('slot', 'deployment', 'slot1'), cond('slot', 'deployment', 'slot2')]);
	const f = runFireOf(w, deck, supply, 'slot', 'None');
	assert.equal(f.clause, 'nodata');
	assert.equal(f.fire, 'possible');
	assert.equal(f.slotsDropped, 2);
	assert.equal(f.slotSatisfied, true);
	assert.deepEqual(f.reasons, []);
});

test('런 켜짐: 「1번 자리 또는 출혈」 — 자리를 빼면 출혈 0 이라 꺼짐', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	withGift(w, 'awe', 'Laceration', [cond('awe', 'deployment', 'slot1'), cond('awe', 'axis', 'LACERATION')]);
	const f = runFireOf(w, deck, supply, 'awe', 'Laceration');
	assert.equal(f.clause, 'off');
	assert.equal(f.keyword, 'off');
	assert.equal(f.fire, 'off');
});

test('런 켜짐: 「X 전투 중」은 출격 공급으로 푼다 — 진동 있음 → 충족, 파열 tag 0 → 미충족', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	withGift(w, 'vrt', 'Vibration', [cond('vrt', 'axis', 'VIBRATION', { runtime: true })]);
	withGift(w, 'brt', 'None', [cond('brt', 'axis', 'BURST', { runtime: true })]);
	const v = runFireOf(w, deck, supply, 'vrt', 'Vibration');
	assert.equal(v.reasons[0]!.resolved, true);
	assert.equal(v.reasons[0]!.verdict, 'satisfied');
	assert.equal(v.reasons[0]!.have, 5);
	assert.equal(v.fire, 'on');
	const b = runFireOf(w, deck, supply, 'brt', 'None');
	assert.equal(b.reasons[0]!.verdict, 'unsatisfied');
	assert.equal(b.fire, 'off');
});

test('런 켜짐: 키워드 판정 — 덱 키워드 켜짐 · 덱 밖 공급 있음 가능 · 공급 0 꺼짐, 조건 데이터 없음이면 키워드가 정한다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	// g4(진동) · g5(파열) 는 판정 행이 없다
	assert.equal(runFireOf(w, deck, supply, 'g4', 'Vibration').fire, 'on');
	assert.equal(runFireOf(w, deck, supply, 'g5', 'Burst').fire, 'possible');
	assert.equal(runFireOf(w, deck, axisSupplyOf([], 7), 'g5', 'Burst').fire, 'off');
	// 키워드 없는 것은 그대로(가능)
	assert.equal(runFireOf(w, deck, supply, 'g2', 'None').keyword, null);
	assert.equal(runFireOf(w, deck, supply, 'g2', 'None').fire, 'possible');
	// 절이 켜짐이어도 덱 밖 키워드면 min → 가능
	withGift(w, 'bon', 'Burst', [cond('bon', 'axis', 'VIBRATION')]);
	const f = runFireOf(w, deck, supply, 'bon', 'Burst');
	assert.equal(f.clause, 'on');
	assert.equal(f.keyword, 'possible');
	assert.equal(f.fire, 'possible');
});

test('런 켜짐: 보유자 한정이 아닌 키워드 기프트(네뷸라이저 등)는 키워드 판정에서 빼고, 조건 데이터가 없으면 켜짐', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	// 덱 밖(호흡 공급 0)이어도 · 제 키워드 덱이어도 켜짐 — 범용이라 ×0.5 로 깎지 않는다
	const f = runFireOf(w, deck, axisSupplyOf([], 7), '9066', 'Breath');
	assert.equal(f.keyword, null);
	assert.equal(f.clause, 'nodata');
	assert.equal(f.fire, 'on');
	const breath = { ...deck, keywords: ['BREATH' as const] };
	assert.equal(runFireOf(w, breath, axisSupplyOf([], 7), '9070', 'Breath').fire, 'on');
	// 절 조건이 있으면 절이 정한다(키워드 판정만 빠진다)
	withGift(w, '9056', 'Breath', [cond('9056', 'axis', 'LACERATION')]);
	assert.equal(runFireOf(w, deck, supply, '9056', 'Breath').fire, 'off');
});

// ── 실 DB ─────────────────────────────────────────────────

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };

test('런 켜짐(실 DB): 보유자 한정 아닌 키워드 기프트 id 는 이름과 맞고, 자리 조건만으로 켜지는 기프트는 없다', DB, async () => {
	const world = await loadWorld();
	for (const [id, name] of Object.entries(UNIVERSAL_KEYWORD_GIFTS)) assert.equal(world.gifts.get(id)?.name, name, id);
	for (const spec of allDeckSpecs()) {
		const deck = buildDeck(world, spec);
		if ('infeasible' in deck) continue;
		const { axisSupply } = rankPacksPure({
			data: world.data, squad: deck.squad, heldGiftIds: [], verdicts: new Map(), chainDepth: new Map(),
			packs: [], gifts: world.gifts, exclusive: world.exclusive, resultKeyword: world.resultKeyword,
		});
		for (const [id, g] of world.gifts) {
			const f = runFireOf(world, deck, axisSupply, id, g.keywordId);
			// 덱 키워드라 켜짐 · 보유자 한정 아닌 키워드 기프트(데이터 없음 → 켜짐)는 자리 조건 탓이 아니다
			if (f.fire !== 'on' || f.keyword === 'on' || (id in UNIVERSAL_KEYWORD_GIFTS && f.clause === 'nodata')) continue;
			assert.ok(f.reasons.some((r) => r.verdict === 'satisfied'), `${deck.key} ${id} ${g.name} 자리 조건만으로 켜짐`);
		}
	}
});
