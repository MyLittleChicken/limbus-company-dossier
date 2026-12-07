import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AbilityCond } from '@/lib/engine/v2/ability';
import { fakeDeck, fakeWorld } from './fake-world';
import { compareRanked, expectedBest, margin, rankGiftOffers, rankPackOffers, scoreBand, type Ranked } from './rank';
import { RULES } from './rules';

test('expectedBest — 뽑기 k 번 최댓값의 기댓값(복원 근사)', () => {
	assert.equal(expectedBest([{ score: 1, weight: 1 }, { score: 0, weight: 1 }], 1), 0.5);
	assert.equal(expectedBest([{ score: 1, weight: 1 }, { score: 0, weight: 1 }], 3), 1 - 0.5 ** 3);
	// 무게 3:1 이면 한 번 뽑아 1 이 나올 확률 3/4
	assert.equal(expectedBest([{ score: 1, weight: 3 }, { score: 0, weight: 1 }], 1), 0.75);
	assert.equal(expectedBest([], 3), 0);
});

test('합성 몫 — 레시피 여럿에 걸린 재료는 합이 아니라 가장 큰 하나, 결과물 점수(값 × 켜짐)의 자', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	// g4 는 R1(진동 4등급) · R2(진동 4등급) 둘의 재료다
	w.data.recipes.push({ giftId: 'R2', slots: [['g4'], ['g6']] });
	w.fusionResults.add('R2');
	w.resultKeyword.set('R2', 'Vibration');
	w.resultTier.set('R2', 4);
	w.resultNames.set('R2', '진동 결과 둘');
	const [g4] = rankGiftOffers(w, deck, [], 'P6', ['g4']);
	const one = rankGiftOffers(fakeWorld(), fakeDeck(fakeWorld()), [], 'P6', ['g4'])[0]!;
	assert.ok(g4!.fusion > 0);
	assert.equal(g4!.fusion, one.fusion, '두 레시피여도 하나만큼');
	// 도달 0 → 0.5(2칸 중 1칸) × 결과물 점수(덱 키워드라 켜짐 ×1)
	assert.ok(g4!.fusion <= 0.5 + 1e-9);
});

test('합성 몫 — 덱에서 안 쓰는 결과물(덱 밖 키워드 · 공급 0)은 몫이 0 이다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	w.resultKeyword.set('R1', 'Laceration');
	const [g4] = rankGiftOffers(w, deck, [], 'P6', ['g4']);
	assert.equal(g4!.fusion, 0);
	assert.ok(g4!.why.some((s) => s.includes('진동 결과 재료 1/2(덱에서 안 쓰는 결과물)')), g4!.why.join(' · '));
});

test('팩 점수 = 보상 후보 3개 중 최고 기프트 점수의 기댓값(덱 키워드 무게 ×3) — 근거는 「왜 이 팩이 내 덱에」', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const r = rankPackOffers(w, deck, [], ['P2', 'P3', 'P6', 'P7']);
	for (const p of r) {
		const pool = (w.packGifts.get(p.packId) ?? []).filter((g) => !w.fusionResults.has(g));
		const gifts = rankGiftOffers(w, deck, [], p.packId, pool);
		const weight = (id: string) => (w.gifts.get(id)?.keywordId?.toUpperCase() === 'VIBRATION' ? RULES.keywordWeight : 1);
		const want = expectedBest(gifts.map((g) => ({ score: g.score, weight: weight(g.giftId) })), RULES.giftOffers);
		assert.ok(Math.abs(p.score - want) < 1e-8, `${p.packId} ${p.score} ${want}`);
		assert.equal(p.score, Math.round(p.score * 1e9) / 1e9, '1e-9 로 자른다');
		assert.ok(p.why.at(-1)!.startsWith('(점수 = 보상 후보 3개 중 최고 기프트 점수의 기댓값'), p.why.at(-1));
	}
	for (let i = 1; i < r.length; i++) assert.ok(r[i - 1]!.score >= r[i]!.score);
	// P6 은 진동 g4 가 있다 — 진동 기프트 수와 기대 최고를 적는다
	const p6 = r.find((p) => p.packId === 'P6')!;
	assert.ok(p6.why.some((s) => /^진동 기프트 1\/3 · 기대 최고 \d\.\d\d$/.test(s)), p6.why.join(' · '));
	// 덱 키워드 몫은 뽑기 무게로 — 3/(3+1+1) 을 세 번: 1 − 0.4³ = 94%
	assert.ok(p6.why.includes('보상 후보에 덱 키워드가 낄 확률 94%'), p6.why.join(' · '));
	// P7(범용 · EX)은 덱 키워드가 없다
	const p7 = r.find((p) => p.packId === 'P7')!;
	assert.ok(['덱 키워드 기프트 없음 — 등급으로 차선', '팩 풀이 사실상 같음'].includes(p7.why[0]!), p7.why[0]);
});

test('팩: 기프트 데이터가 없는 팩은 0.00 이 아니라 「기프트 데이터 없음(미수집)」 — 뒤로 간다', () => {
	const w = fakeWorld();
	w.packGifts.set('P0', []);
	w.packNames.set('P0', '빈팩');
	const r = rankPackOffers(w, fakeDeck(w), [], ['P0', 'P7']);
	assert.equal(r[0]!.packId, 'P7');
	assert.equal(r[1]!.packId, 'P0');
	assert.equal(r[1]!.noData, true);
	assert.equal(r[1]!.why[0], '기프트 데이터 없음(미수집)');
	assert.equal(r[0]!.noData, undefined);
});

test('팩: 점수 차가 0.01 미만이면 첫 줄이 「팩 풀이 사실상 같음」, 같은 풀이면 사실상 동점과 가른 키', () => {
	const w = fakeWorld();
	w.packGifts.set('PA', ['g2', 'g6']);
	w.packGifts.set('PB', ['g2', 'g6']);
	w.packNames.set('PA', '팩A');
	w.packNames.set('PB', '팩B');
	const r = rankPackOffers(w, fakeDeck(w), [], ['PB', 'PA']);
	assert.deepEqual(r.map((p) => p.packId), ['PA', 'PB']);
	for (const p of r) assert.equal(p.why[0], '팩 풀이 사실상 같음');
	assert.ok(r[0]!.why.includes('2위 팩B와 사실상 동점 — id 순으로 갈림'), r[0]!.why.join(' · '));
});

test('기프트: 첫 줄은 한 줄 판정 · 점수식은 끝 괄호 · 동점은 덱 키워드 적합 → 값 → id', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const r = rankGiftOffers(w, deck, [], 'P1', ['g1', 'g3']);
	const g1 = r.find((g) => g.giftId === 'g1')!;
	assert.equal(g1.why[0], '덱 키워드 핵심');
	assert.match(g1.why.at(-1)!, /^\(점수 0\.\d\d×1 = 0\.\d\d\)$/);
	assert.equal(r.find((g) => g.giftId === 'g3')!.why[0], '꺼짐 — 이 편성에서 안 켜짐');
	// 덱 키워드가 없는 후보
	const none = rankGiftOffers(w, deck, [], 'P7', ['g2', 'g6']);
	for (const g of none) assert.equal(g.why[0], '후보에 덱 키워드 없음 — 등급으로 차선');
	// 같은 꼴 둘 — id 로 갈린다
	w.gifts.set('g7', { keywordId: 'None', tier: 2, name: '범용 둘' });
	w.gifts.set('g8', { keywordId: 'None', tier: 2, name: '범용 둘 다시' });
	const tie = rankGiftOffers(w, deck, [], 'P7', ['g8', 'g7']);
	assert.deepEqual(tie.map((g) => g.giftId), ['g7', 'g8']);
	assert.ok(tie[0]!.why.includes('2위 범용 둘 다시와 사실상 동점 — id 순으로 갈림'), tie[0]!.why.join(' · '));
	// 덱 키워드 적합이 먼저 — 같은 점수면 진동이 앞선다
	w.gifts.set('gv', { keywordId: 'Vibration', tier: 1, name: '진동 하나' });
	w.gifts.set('gn', { keywordId: 'None', tier: 1, name: '범용 하나 둘' });
	const kw = rankGiftOffers(w, deck, [], 'P7', ['gn', 'gv']);
	assert.equal(kw[0]!.giftId, 'gv');
});

test('근거: 축 조건은 공급 층을 이름에 넣는다 — 「진동 인격 5/7」 과 「진동 스킬 3명」을 한 이름 아래 두지 않는다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	w.data.supply.axisSkill.set('VIBRATION', new Set(['i1', 'i2', 'i3']));
	const c: AbilityCond = {
		giftId: 'g4', level: 0, ordinal: 0, group: 0, idx: 0, refKind: 'axis', refId: 'VIBRATION', op: 'has', threshold: null,
		scope: 'field', supply: 'skill', slot: null, runtime: false, resonanceMode: null,
	};
	w.data.abilities.set('g4', [{ giftId: 'g4', level: 0, ordinal: 0, unconditional: false, refines: null }]);
	w.data.abilityConds.set('g4', new Map([['0', [c]]]));
	const [g4] = rankGiftOffers(w, deck, [], 'P6', ['g4']);
	const text = g4!.why.join(' · ');
	assert.ok(text.includes('진동 적합(인격 5/7)'), text);
	assert.ok(text.includes('진동 스킬 3명(≥1)'), text);
	assert.ok(!/진동 출격 \d/.test(text), text);
});

test('순서: 점수 0.001 칸이 같으면 다음 키가 순서를 정하고, 근거는 그 키를 댄다', () => {
	const pack = (name: string, score: number, share: number, id: string): Ranked => ({
		name, score, keys: [['점수', scoreBand(score)], ['덱 키워드 비율', share], ['평균 값', 0.3], ['기프트 수', 70], ['id 순', id]],
	});
	// 실측 1/BREATH+CHARGE 11층 꼴 — 날 점수는 A 가 크지만 같은 칸이라 덱 키워드 비율이 B 를 앞세운다
	const a = pack('팩A', 0.32002852, 0.2, '1');
	const b = pack('팩B', 0.319976817, 0.3, '2');
	const list = [a, b].sort(compareRanked);
	assert.deepEqual(list.map((x) => x.name), ['팩B', '팩A']);
	assert.equal(margin(0, list), '2위 팩A와 사실상 동점 — 덱 키워드 비율로 갈림');
	assert.equal(margin(1, list), '1위 팩B와 사실상 동점 — 덱 키워드 비율로 갈림');
	// 칸이 다르면 점수가 정하고 차를 적는다(0.001 미만이면 넷째 자리)
	const c = pack('팩C', 0.3196, 0.1, '3');
	const d = pack('팩D', 0.3194, 0.9, '4');
	const cd = [d, c].sort(compareRanked);
	assert.deepEqual(cd.map((x) => x.name), ['팩C', '팩D']);
	assert.equal(margin(0, cd), '2위 팩D보다 +0.0002');
});

test('순서: 1e-9 자름을 넘어온 미세한 차(0.108843538 · 0.108843537)는 동점 키가 가른다', () => {
	const gift = (name: string, score: number, fit: number, id: string): Ranked => ({
		name, score, keys: [['점수', scoreBand(score)], ['덱 키워드 적합', fit], ['값', 0.2], ['id 순', id]],
	});
	const list = [gift('가', 0.108843538, 0, '1'), gift('나', 0.108843537, 0.4, '2')].sort(compareRanked);
	assert.deepEqual(list.map((x) => x.name), ['나', '가']);
	assert.equal(margin(0, list), '2위 가와 사실상 동점 — 덱 키워드 적합으로 갈림');
});
