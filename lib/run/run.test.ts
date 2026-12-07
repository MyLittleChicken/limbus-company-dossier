import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld } from './world';
import { buildDeck, type Deck } from './deck';
import { offerGifts, offerPacks } from './offers';
import { rankGiftOffers, rankPackOffers } from './rank';
import { engineChooser, scriptedChooser, simulateRun, type Chooser } from './run';
import { fakeDeck, fakeWorld } from './fake-world';
import { RULES } from './rules';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

// ── 가짜 세계: 경계 ─────────────────────────────────────────

test('가짜 세계: 층 수만큼 걷고, 풀이 바닥나면 「후보 없음」으로 넘어간다', () => {
	const w = fakeWorld();
	const run = simulateRun(w, fakeDeck(w), 1, engineChooser());
	assert.equal(run.steps.length, 6);
	assert.deepEqual(run.steps.map((s) => s.floor), [1, 2, 3, 4, 5, 6]);

	// 1층 P1 → 2층은 P1 뿐이라 후보 0
	assert.equal(run.steps[0]!.chosenPack, 'P1');
	const f2 = run.steps[1]!;
	assert.deepEqual(f2.offeredPacks, []);
	assert.equal(f2.chosenPack, null);
	assert.equal(f2.chosenGift, null);
	assert.equal(f2.note, '후보 없음');
	assert.deepEqual(f2.heldAfter, run.steps[0]!.heldAfter);

	// 3층 후보는 있는 만큼(2)
	assert.deepEqual([...run.steps[2]!.offeredPacks].sort(), ['P2', 'P3']);
});

test('가짜 세계: 고른 팩에 기프트 후보가 0 이면 기프트 선택 없이 넘어간다', () => {
	const w = fakeWorld();
	const run = simulateRun(w, fakeDeck(w), 1, engineChooser());
	// 4층 P4 — 합성 결과물만 있다
	const f4 = run.steps[3]!;
	assert.equal(f4.chosenPack, 'P4');
	assert.deepEqual(f4.offeredGifts, []);
	assert.deepEqual(f4.giftRanking, []);
	assert.equal(f4.chosenGift, null);
	assert.equal(f4.note, '기프트 후보 없음');
	// 1층은 g4(진동 · 덱 키워드라 켜짐 · R1 재료) — 5층 P5 의 g1 은 아직 후보다
	assert.equal(run.steps[0]!.chosenGift, 'g4');
	const f5 = run.steps[4]!;
	assert.equal(f5.chosenPack, 'P5');
	assert.deepEqual(f5.offeredGifts, ['g1']);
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
		assert.ok(Math.abs(g.score - (g.value * weight[g.fire] + g.fusion)) < 1e-12, g.giftId);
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
});

test('고르는 쪽: 기록된 선택을 그대로 재생한다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const run = simulateRun(w, deck, 1, scriptedChooser([
		{ floor: 1, pack: 'P1', gift: 'g4' },
		{ floor: 3, pack: 'P3', gift: null },
	]), 'B');
	assert.equal(run.kind, 'B');
	assert.equal(run.steps[0]!.chosenGift, 'g4');
	assert.equal(run.steps[2]!.chosenPack, 'P3');
	assert.equal(run.steps[2]!.chosenGift, null);
	// 기록에 없는 층은 고르지 않는다
	assert.equal(run.steps[5]!.chosenPack, null);
	assert.equal(run.steps[5]!.note, '선택 안 함');
});

test('후보: 같은 visited 면 같은 결과, 이미 간 팩 · 보유 · 결과물은 빠진다', () => {
	const w = fakeWorld();
	assert.deepEqual(offerPacks(w, 1, 6, new Set(['P2'])), offerPacks(w, 1, 6, new Set(['P2'])));
	assert.ok(!offerPacks(w, 1, 6, new Set(['P2'])).includes('P2'));
	assert.equal(offerPacks(w, 1, 6, new Set()).length, 3);
	assert.deepEqual(offerGifts(w, 1, 4, 'P4', new Set()), []);
	assert.deepEqual(offerGifts(w, 1, 1, 'P1', new Set(['g1', 'g2'])).sort(), ['g3', 'g4']);
});

// ── 실 DB ─────────────────────────────────────────────────

function vib(): Deck {
	const d = buildDeck(world!, ['VIBRATION']);
	assert.ok(!('infeasible' in d));
	return d as Deck;
}

test('런(실 DB): 15층 · 후보 ≤ 3 · 팩 안 겹침 · 기프트는 결과물도 보유도 아님', DB, () => {
	const deck = vib();
	for (const seed of RULES.seeds) {
		const run = simulateRun(world!, deck, seed, engineChooser());
		assert.equal(run.kind, 'A');
		assert.equal(run.difficulty, 'hard');
		assert.equal(run.createdAt, undefined);
		assert.equal(run.steps.length, 15);
		const visited = new Set<string>();
		let held: string[] = [];
		for (const s of run.steps) {
			assert.ok(s.offeredPacks.length <= RULES.packOffers, `${s.floor}층 팩 후보`);
			assert.ok(s.offeredGifts.length <= RULES.giftOffers, `${s.floor}층 기프트 후보`);
			// 같은 visited 로 다시 물으면 같은 후보다
			assert.deepEqual(offerPacks(world!, seed, s.floor, visited), s.offeredPacks);
			if (s.chosenPack !== null) {
				assert.ok(!visited.has(s.chosenPack), `${s.floor}층 팩 재방문`);
				assert.ok(s.offeredPacks.includes(s.chosenPack));
				visited.add(s.chosenPack);
				assert.equal(s.chosenPack, s.packRanking[0]!.packId);
				assert.ok(s.packRanking[0]!.why.length > 0);
			}
			if (s.chosenGift !== null) {
				assert.ok(!world!.fusionResults.has(s.chosenGift), `${s.floor}층 결과물`);
				assert.ok(!held.includes(s.chosenGift), `${s.floor}층 보유 재선택`);
				assert.ok(s.offeredGifts.includes(s.chosenGift));
				assert.equal(s.chosenGift, s.giftRanking[0]!.giftId);
				assert.ok(s.giftRanking[0]!.why.length > 0);
				held = [...held, s.chosenGift];
			}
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

test('팩 순위: 점수 동점이면 빈 팩보다 기프트 있는 팩이 앞선다', () => {
	const w = fakeWorld();
	// 발동 조건이 없는 기프트만 가진 팩 → 발동 0 → 점수 0. 빈 팩도 0 이다
	w.packGifts.set('P0', []);
	w.packGifts.set('P8', ['g2', 'g6']);
	w.packNames.set('P0', '빈팩');
	w.packNames.set('P8', '팩8');
	const r = rankPackOffers(w, fakeDeck(w), [], ['P0', 'P8']);
	assert.equal(r[0]!.score, 0);
	assert.equal(r[1]!.score, 0);
	assert.equal(r[0]!.packId, 'P8');
	assert.ok(r[0]!.why.some((s) => s.startsWith('발동 0')));
	assert.ok(r[1]!.why.includes('집을 기프트 없음'));
	assert.ok(r[0]!.why.at(-1)!.includes('빈팩과 동점'), r[0]!.why.at(-1));
});
