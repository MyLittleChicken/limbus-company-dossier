import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld } from './world';
import { buildDeck, type Deck } from './deck';
import { offerGifts, offerPacks, offerStartGifts } from './offers';
import { autoFuse } from './craft';
import { rankGiftOffers, rankPackOffers } from './rank';
import { engineChooser, scriptedChooser, simulateRun, type Chooser } from './run';
import { fakeDeck, fakeWorld } from './fake-world';
import { RULES } from './rules';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

// ── 가짜 세계: 경계 ─────────────────────────────────────────

test('가짜 세계: 0층(시작 기프트) + 층 수만큼 걷고, 풀이 바닥나면 「후보 없음」으로 넘어간다', () => {
	const w = fakeWorld();
	const run = simulateRun(w, fakeDeck(w), 1, engineChooser());
	assert.equal(run.steps.length, 7);
	assert.deepEqual(run.steps.map((s) => s.floor), [0, 1, 2, 3, 4, 5, 6]);

	// 0층 — 시작 키워드(진동)의 시작 풀 g4 · s1. g4 는 합성 재료라 앞선다
	const f0 = run.steps[0]!;
	assert.equal(f0.note, '시작');
	assert.equal(f0.shop, undefined);
	assert.deepEqual(f0.offeredPacks, []);
	assert.equal(f0.gifts.length, 1);
	assert.equal(f0.gifts[0]!.kind, 'start');
	assert.deepEqual(f0.gifts[0]!.offered, ['g4', 's1']);
	assert.equal(f0.gifts[0]!.chosen, 'g4');
	assert.deepEqual(f0.heldAfter, ['g4']);

	// 1층 P1 → 2층은 P1 뿐이라 후보 0
	assert.equal(run.steps[1]!.chosenPack, 'P1');
	const f2 = run.steps[2]!;
	assert.deepEqual(f2.offeredPacks, []);
	assert.equal(f2.chosenPack, null);
	assert.deepEqual(f2.gifts, []);
	assert.equal(f2.note, '후보 없음');
	assert.deepEqual(f2.heldAfter, run.steps[1]!.heldAfter);

	// 3층 후보는 있는 만큼(2)
	assert.deepEqual([...run.steps[3]!.offeredPacks].sort(), ['P2', 'P3']);
});

test('가짜 세계: 팩을 고르면 보상 3회 — 회마다 후보 ≤ 3 → 1, 풀이 바닥나면 그 회부터 「기프트 후보 없음」', () => {
	const w = fakeWorld();
	const run = simulateRun(w, fakeDeck(w), 1, engineChooser());
	// 1층 P1(g1 · g3 · g4) — g4 는 시작에 집었다. 2회까지 집고 3회는 빈다
	const f1 = run.steps[1]!;
	assert.deepEqual(f1.gifts.map((r) => r.chosen), ['g1', 'g3', null]);
	assert.deepEqual(f1.gifts.map((r) => r.kind), ['reward', 'reward', 'boss']);
	assert.deepEqual(f1.shop, []);
	assert.deepEqual(f1.gifts[2]!.offered, []);
	assert.equal(f1.gifts[2]!.note, '기프트 후보 없음');
	assert.equal(f1.note, '보상 3회부터 기프트 후보 없음');
	for (const r of f1.gifts) assert.ok(r.offered.length <= RULES.giftOffers);
	// 4층 P4 — 합성 결과물만 있다 · 5층 P5 — g1 을 이미 가졌다
	for (const n of [4, 5]) {
		const s = run.steps[n]!;
		assert.equal(s.gifts.length, 1);
		assert.deepEqual(s.gifts[0]!.offered, []);
		assert.deepEqual(s.gifts[0]!.ranking, []);
		assert.equal(s.gifts[0]!.chosen, null);
		assert.equal(s.note, '기프트 후보 없음');
	}
});

test('가짜 세계: 합성은 보스 직전 상점에서만 — 결과물을 얻고 재료는 빠지며 다시 안 나온다', () => {
	const w = fakeWorld();
	const run = simulateRun(w, fakeDeck(w), 1, engineChooser());
	// 3층 보상에서 g5 를 집으면 시작 기프트 g4 와 함께 상점에서 R1
	const at = run.steps.findIndex((s) => (s.shop ?? []).length > 0);
	assert.ok(at > 0, '합성이 없다');
	const f = run.steps[at]!;
	assert.deepEqual(f.shop, [{ resultId: 'R1', consumed: ['g4', 'g5'] }]);
	assert.ok(f.heldAfter.includes('R1'));
	assert.ok(!f.heldAfter.includes('g4'));
	// 재료는 그 층 보상 회(보스 전)에 집었다 — 상점 전에는 합성하지 않는다
	assert.ok(f.gifts.some((r) => r.kind !== 'boss' && r.chosen === 'g5'));
	// 쓴 재료는 뒤 층 후보에 다시 안 나온다
	for (const s of run.steps.slice(at + 1)) {
		for (const r of s.gifts) assert.ok(!r.offered.includes('g4') && !r.offered.includes('g5'), `${s.floor}층`);
	}
	assert.equal(run.steps.flatMap((s) => s.shop ?? []).length, 1);
});

test('합성: 레시피 재료가 다 있으면 만들고, 결과물을 이미 가졌거나 재료가 모자라면 안 만든다', () => {
	const w = fakeWorld();
	const held = ['g1', 'g4'];
	assert.deepEqual(autoFuse(w, held), []);
	held.push('g5');
	assert.deepEqual(autoFuse(w, held), [{ resultId: 'R1', consumed: ['g4', 'g5'] }]);
	assert.deepEqual(held, ['g1', 'R1']);
	held.push('g4', 'g5');
	assert.deepEqual(autoFuse(w, held), []);
});

test('가짜 세계: 기프트 점수 = 값 × 켜짐 가중 + 합성 증분, 근거는 비지 않는다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const r = rankGiftOffers(w, deck, [], 'P1', ['g1', 'g2', 'g3', 'g4']);
	const by = new Map(r.map((g) => [g.giftId, g]));
	assert.equal(by.get('g1')!.fire, 'on');
	assert.equal(by.get('g2')!.fire, 'possible');
	assert.ok(by.get('g2')!.why.some((s) => s.includes('발동 조건 데이터 없음')));
	// 판정 행이 없는 진동 기프트는 덱 키워드라 켜짐(×0.5 로 깎지 않는다)
	assert.equal(by.get('g4')!.fire, 'on');
	assert.equal(by.get('g3')!.fire, 'off');
	assert.equal(by.get('g3')!.score, 0);
	const weight = { on: 1, possible: 0.5, off: 0 } as const;
	for (const g of r) {
		assert.ok(Math.abs(g.score - (g.value * weight[g.fire] + g.fusion)) < 1e-8, g.giftId);
		assert.ok(g.why.length > 0 && g.why.every((s) => s.length > 0), g.giftId);
	}
	// g4 는 R1(진동) 재료 — 합성 증분이 있다
	assert.ok(by.get('g4')!.fusion > 0);
	assert.ok(by.get('g4')!.why.some((s) => s.includes('진동 결과 재료 1/2')), by.get('g4')!.why.join(' · '));
	// 점수 내림차순
	for (let i = 1; i < r.length; i++) assert.ok(r[i - 1]!.score >= r[i]!.score);
	assert.equal(r[0]!.giftId, 'g4');
	assert.ok(r[0]!.why.some((s) => s.includes('진동 적합(인격 5/7)')));
	assert.ok(by.get('g1')!.why.some((s) => s.includes('팩 전용')));
	assert.ok(by.get('g1')!.why.some((s) => s.startsWith('켜짐(진동 인격 5명(≥1)')), by.get('g1')!.why.join(' · '));
});

test('가짜 세계: 팩 순위는 근거를 단다', () => {
	const w = fakeWorld();
	const r = rankPackOffers(w, fakeDeck(w), [], ['P2', 'P3', 'P6', 'P7']);
	assert.equal(r.length, 4);
	for (const p of r) assert.ok(p.why.length > 0 && p.name.startsWith('팩'), p.packId);
	for (let i = 1; i < r.length; i++) assert.ok(r[i - 1]!.score >= r[i]!.score);
});

test('고르는 쪽: 후보 밖 id 를 돌려주면 멈춘다', () => {
	const w = fakeWorld();
	const bad: Chooser = { pickPack: () => 'P9', pickGift: () => null };
	assert.throws(() => simulateRun(w, fakeDeck(w), 1, bad), /P9/);
	const badGift: Chooser = { pickPack: () => null, pickGift: () => 'g9' };
	assert.throws(() => simulateRun(w, fakeDeck(w), 1, badGift), /시작 기프트 g9/);
});

test('고르는 쪽: 기록된 선택을 그대로 재생한다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const run = simulateRun(w, deck, 1, scriptedChooser([
		{ floor: 0, pack: null, gifts: ['g4'] },
		{ floor: 1, pack: 'P1', gifts: ['g3', null] },
		{ floor: 3, pack: 'P3', gifts: [] },
	]), 'B');
	assert.equal(run.kind, 'B');
	assert.equal(run.steps[1]!.gifts[0]!.chosen, 'g3');
	assert.equal(run.steps[1]!.gifts[1]!.chosen, null);
	assert.equal(run.steps[1]!.gifts[1]!.note, '선택 안 함');
	assert.equal(run.steps[3]!.chosenPack, 'P3');
	assert.ok(run.steps[3]!.gifts.every((r) => r.chosen === null));
	// 기록에 없는 층은 고르지 않는다
	assert.equal(run.steps[6]!.chosenPack, null);
	assert.equal(run.steps[6]!.note, '선택 안 함');
});

test('후보: 같은 visited 면 같은 결과, 이미 간 팩 · 보유 · 결과물은 빠진다', () => {
	const w = fakeWorld();
	assert.deepEqual(offerPacks(w, 1, 6, new Set(['P2'])), offerPacks(w, 1, 6, new Set(['P2'])));
	assert.ok(!offerPacks(w, 1, 6, new Set(['P2'])).includes('P2'));
	assert.equal(offerPacks(w, 1, 6, new Set()).length, 3);
	const kw = ['VIBRATION'] as const;
	assert.deepEqual(offerGifts(w, 1, 4, 'P4', 0, new Set(), kw), []);
	assert.deepEqual(offerGifts(w, 1, 1, 'P1', 0, new Set(['g1', 'g2']), kw).sort(), ['g3', 'g4']);
	// 회가 다르면 다른 뽑기다(같은 회면 같다)
	assert.deepEqual(offerGifts(w, 1, 6, 'P6', 1, new Set(), kw), offerGifts(w, 1, 6, 'P6', 1, new Set(), kw));
});

test('후보: 덱 키워드 기프트는 무게 ×3 — 하나만 뽑으면 그쪽이 더 자주 나온다', () => {
	const w = fakeWorld();
	// 풀 4 = g4(진동) · g2 · g5 · g6. 첫 뽑기에서 g4 의 몫은 3/6 — 무게가 없으면 1/4
	w.packGifts.set('PX', ['g2', 'g4', 'g5', 'g6']);
	let g4 = 0;
	const n = 900;
	for (let seed = 0; seed < n; seed++) {
		const offered = offerGifts(w, seed, 1, 'PX', 0, new Set(), ['VIBRATION']);
		assert.equal(offered.length, 3);
		if (offered[0] === 'g4') g4++;
	}
	assert.ok(g4 / n > 0.42 && g4 / n < 0.58, String(g4 / n));
});

test('시작 기프트: 고른 키워드의 시작 풀 전부, 이미 고른 것은 빠진다', () => {
	const w = fakeWorld();
	assert.deepEqual(offerStartGifts(w, 'VIBRATION', new Set()), ['g4', 's1']);
	assert.deepEqual(offerStartGifts(w, 'VIBRATION', new Set(['g4'])), ['s1']);
	assert.deepEqual(offerStartGifts(w, 'CHARGE', new Set()), []);
});

test('은총: 팩 후보 · 시작 기프트 고르는 수 · 3등급 고르기 · 받는 기프트가 런에 붙는다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	w.gifts.set('t3', { keywordId: 'Vibration', tier: 3, name: '진동 3등급' });
	w.gifts.set('9991', { keywordId: 'None', tier: 1, name: '어두운 잔영' });
	w.gifts.set('t1', { keywordId: 'None', tier: 1, name: '범용 1등급' });
	const config = { graces: { 'star-of-the-beginning': 1, 'star-shower': 1, 'perfected-possibility': 1, 'moon-star-shop': 1 } };
	const run = simulateRun(w, deck, 1, engineChooser(), 'A', config);
	assert.equal(run.config.startKeyword, 'VIBRATION');
	const f0 = run.steps[0]!;
	// 완전한 가능성 1 — 9991 받음 · 시작 기프트 1 + 2(유성우 · 가능성) · 3등급 고르기 1
	assert.deepEqual(f0.granted, ['9991']);
	assert.deepEqual(f0.gifts.map((r) => r.kind), ['start', 'start', 'tier3']);
	assert.deepEqual(f0.gifts[1]!.offered.length, 1, '두 번째 시작은 남은 하나');
	// 3등급 진동 중 g1 은 P1 전용이라 빠진다
	assert.deepEqual(f0.gifts[2]!.offered, ['t3']);
	// 위성계 상점 1 — 1층 들어설 때 1등급 하나
	const f1 = run.steps[1]!;
	assert.equal(f1.granted?.length, 1);
	assert.equal(w.gifts.get(f1.granted![0]!)!.tier, 1);
	// 6층 팩 넷 — 3 + 2(시작의 별 · 완전한 가능성)지만 안 간 것만
	assert.ok(run.steps[6]!.offeredPacks.length >= 3);
	// 은총이 없으면 6층 후보는 최대 3
	assert.ok(simulateRun(w, deck, 1, engineChooser()).steps[6]!.offeredPacks.length <= 3);
});

// ── 실 DB ─────────────────────────────────────────────────

function vib(): Deck {
	const d = buildDeck(world!, ['VIBRATION']);
	assert.ok(!('infeasible' in d));
	return d as Deck;
}

test('런(실 DB): 0–15층 · 후보 ≤ 3 · 팩 안 겹침 · 보상 3회 · 기프트는 결과물도 보유도 아님 · 합성은 재료를 쓴다', DB, () => {
	const deck = vib();
	for (const seed of RULES.seeds) {
		const run = simulateRun(world!, deck, seed, engineChooser());
		assert.equal(run.kind, 'A');
		assert.equal(run.difficulty, 'hard');
		assert.equal(run.createdAt, undefined);
		assert.equal(run.steps.length, 16);
		assert.equal(run.steps[0]!.floor, 0);
		// 시작 기프트 — 진동 시작 풀(2등급 3개)
		const start = run.steps[0]!.gifts[0]!;
		assert.deepEqual(start.offered, world!.startGifts.get('VIBRATION'));
		assert.equal(start.offered.length, 3);
		for (const g of start.offered) {
			assert.equal(world!.gifts.get(g)!.keywordId?.toUpperCase(), 'VIBRATION');
			assert.equal(world!.gifts.get(g)!.tier, 2);
		}
		const visited = new Set<string>();
		const gone = new Set<string>();
		let held: string[] = [];
		for (const s of run.steps) {
			assert.ok(s.offeredPacks.length <= RULES.packOffers, `${s.floor}층 팩 후보`);
			if (s.floor > 0) assert.deepEqual(offerPacks(world!, seed, s.floor, visited), s.offeredPacks);
			if (s.chosenPack !== null) {
				assert.ok(!visited.has(s.chosenPack), `${s.floor}층 팩 재방문`);
				assert.ok(s.offeredPacks.includes(s.chosenPack));
				visited.add(s.chosenPack);
				assert.equal(s.chosenPack, s.packRanking[0]!.packId);
				assert.ok(s.packRanking[0]!.why.length > 0);
				assert.ok(s.gifts.length >= 1 && s.gifts.length <= RULES.giftPicksPerFloor, `${s.floor}층 보상 회`);
			}
			const applyShop = () => {
				for (const x of s.shop ?? []) {
					for (const m of x.consumed) assert.ok(held.includes(m), `${s.floor}층 합성 재료 ${m}`);
					held = [...held.filter((m) => !x.consumed.includes(m)), x.resultId];
					for (const m of x.consumed) gone.add(m);
				}
			};
			let shopped = false;
			for (const r of s.gifts) {
				if (r.kind === 'boss') {
					applyShop();
					shopped = true;
				}
				assert.ok(r.offered.length <= RULES.giftOffers, `${s.floor}층 기프트 후보`);
				for (const g of r.offered) assert.ok(!gone.has(g), `${s.floor}층 쓴 재료 ${g} 재등장`);
				if (r.chosen === null) continue;
				assert.ok(!world!.fusionResults.has(r.chosen), `${s.floor}층 결과물`);
				assert.ok(!held.includes(r.chosen), `${s.floor}층 보유 재선택`);
				assert.ok(r.offered.includes(r.chosen));
				assert.equal(r.chosen, r.ranking[0]!.giftId);
				assert.ok(r.ranking[0]!.why.length > 0);
				held = [...held, r.chosen];
			}
			if (!shopped) applyShop();
			assert.deepEqual(s.heldAfter, held);
		}
	}
});

test('런(실 DB): 같은 입력 두 번이면 JSON 이 같다', DB, () => {
	const deck = vib();
	const a = JSON.stringify(simulateRun(world!, deck, 2, engineChooser()));
	const b = JSON.stringify(simulateRun(world!, deck, 2, engineChooser()));
	assert.equal(a, b);
	// 시드가 다르면 후보가 달라진다
	const c = JSON.stringify(simulateRun(world!, deck, 3, engineChooser()));
	assert.notEqual(a, c);
});
