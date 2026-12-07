import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld } from './world';
import { buildDeck, type Deck } from './deck';
import { engineChooser, simulateRun, type Chooser, type RunRecord } from './run';
import { fakeDeck, fakeWorld } from './fake-world';
import { compareMarkdown, compareRuns, playState, replayChoices, type PlayChoice, type PlayStep } from './compare';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

/** 런 기록의 선택을 층 순서 그대로 — 화면이 보내는 꼴 */
function choicesOf(run: RunRecord): PlayChoice[] {
	return run.steps.map((s) => ({ pack: s.chosenPack, gift: s.chosenGift }));
}

/** 엔진처럼 고르되 `floor` 층에서만 팩 2위를 고른다 */
function offAt(floor: number): Chooser {
	const e = engineChooser();
	return {
		pickPack: (s) => (s.floor === floor ? (s.ranking[1]?.packId ?? null) : e.pickPack(s)),
		pickGift: (s) => e.pickGift(s),
	};
}

// ── 가짜 세계 ────────────────────────────────────────────────

test('A 의 선택을 그대로 재생하면 B 는 A 와 같은 걸음이고 일치율 1 이다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const b = replayChoices(w, deck, 1, choicesOf(a));
	assert.equal(b.kind, 'B');
	assert.deepEqual(b.steps, a.steps);

	const c = compareRuns(b, a);
	assert.equal(c.deckKey, 'VIBRATION');
	assert.equal(c.seed, 1);
	assert.equal(c.floors.length, 6);
	assert.equal(c.packAgree, 1);
	assert.equal(c.giftAgree, 1);
	assert.ok(c.floors.every((f) => f.packMatch));
	// 2층은 후보가 없어 팩 분모에서 빠진다 · 4 · 5층은 기프트 후보가 없어 기프트 분모에서 빠진다
	assert.equal(c.packCounted, 5);
	assert.equal(c.floors[1]!.giftMatch, null);
	assert.equal(c.floors[3]!.giftMatch, null);
	assert.equal(c.floors[4]!.giftMatch, null);
	assert.equal(c.giftCounted, 3);
	// A 경로는 A 의 선택 그대로
	assert.deepEqual(c.floors.map((f) => f.aPath.pack), a.steps.map((s) => s.chosenPack));
});

test('한 층만 다르게 고르면 그 층만 팩 불일치, 이후 층은 B 상태의 엔진 1위로 센다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	// 3층에서만 2위 팩 — 이후는 B 상태에서 엔진처럼
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, offAt(3))));
	const c = compareRuns(b, a);

	const f3 = c.floors[2]!;
	assert.equal(f3.packMatch, false);
	assert.notEqual(f3.mine.pack, f3.engineAtMine.pack?.packId);
	assert.equal(f3.engineAtMine.pack?.packId, a.steps[2]!.chosenPack);
	// 엔진과 다른 팩이면 기프트는 세지 않는다
	assert.equal(f3.giftMatch, null);
	// 그 팩에서 엔진이 고를 기프트는 보여 준다(같은 후보 안의 1위)
	assert.equal(f3.engineAtMine.gift?.giftId, b.steps[2]!.giftRanking[0]!.giftId);

	// 6층 — 후보가 A 와 갈렸고(3층에 간 팩이 다르다), 엔진 1위는 B 상태 기준이다
	const f6 = c.floors[5]!;
	assert.notDeepEqual([...f6.offeredPacks].sort(), [...a.steps[5]!.offeredPacks].sort());
	assert.equal(f6.engineAtMine.pack?.packId, b.steps[5]!.packRanking[0]!.packId);
	assert.equal(f6.packMatch, true);
	assert.equal(f6.aPath.pack, a.steps[5]!.chosenPack);

	for (const f of c.floors) if (f.floor !== 3 && f.offeredPacks.length > 0) assert.ok(f.packMatch, `${f.floor}층`);
	assert.equal(c.packAgree, 4 / 5);
	assert.equal(c.giftAgree, 1);
});

test('같은 팩에서 다른 기프트를 고르면 giftMatch false 다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	// 1층 P1 에서 기프트 2위(g4) — 이후는 B 상태에서 엔진처럼
	const e = engineChooser();
	const giftOff: Chooser = {
		pickPack: (s) => e.pickPack(s),
		pickGift: (s) => (s.floor === 1 ? (s.ranking[1]?.giftId ?? null) : e.pickGift(s)),
	};
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, giftOff)));
	assert.equal(b.steps[0]!.chosenGift, 'g4');
	const c = compareRuns(b, a);
	assert.equal(c.floors[0]!.packMatch, true);
	assert.equal(c.floors[0]!.giftMatch, false);
	assert.equal(c.floors[0]!.engineAtMine.gift?.giftId, 'g1');
});

test('적어 둔 이유는 그 층에 붙고, 비교에 그대로 실린다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const choices: PlayChoice[] = choicesOf(a).map((c, n) => (n === 0 ? { ...c, note: '  전용이라 먼저  ' } : n === 2 ? { ...c, note: '   ' } : c));
	const b = replayChoices(w, deck, 1, choices);
	assert.equal((b.steps[0] as PlayStep).reason, '전용이라 먼저');
	assert.equal('reason' in b.steps[2]!, false, '빈 이유는 적지 않는다');
	const c = compareRuns(b, a);
	assert.equal(c.floors[0]!.mine.note, '전용이라 먼저');
	assert.equal(c.floors[2]!.mine.note, undefined);
	// 시스템 메모(후보 없음)는 따로 실린다
	assert.equal(c.floors[1]!.stepNote, '후보 없음');
});

test('후보 밖 선택은 재생하지 않고 멈춘다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	assert.throws(() => replayChoices(w, deck, 1, [{ pack: 'P2', gift: null }]), /후보/);
	assert.throws(() => playState(w, 1, [{ pack: 'P2', gift: null }]), /후보/);
	assert.throws(() => playState(w, 1, [{ pack: 'P1', gift: 'g5' }]), /후보/);
});

test('playState — 순위를 내지 않고 지금 층의 후보를 낸다. 매 층 simulateRun 과 같다', () => {
	const w = fakeWorld();
	for (const seed of [1, 2, 3]) {
		for (const choose of [engineChooser(), offAt(3), offAt(6)]) {
			const run = simulateRun(w, fakeDeck(w), seed, choose);
			const all = choicesOf(run);
			for (let n = 0; n < run.steps.length; n++) {
				const step = run.steps[n]!;
				const held = n === 0 ? [] : run.steps[n - 1]!.heldAfter;
				// 팩 단계
				const s = playState(w, seed, all.slice(0, n));
				assert.equal(s.done, false);
				assert.equal(s.floor, step.floor);
				assert.deepEqual(s.offeredPacks, step.offeredPacks, `시드 ${seed} ${step.floor}층 팩`);
				assert.deepEqual(s.held, held);
				assert.equal(s.offeredGifts, undefined);
				assert.equal('packRanking' in s, false);
				// 기프트 단계 — 팩만 고르고 기프트는 아직
				if (step.chosenPack !== null) {
					const g = playState(w, seed, [...all.slice(0, n), { pack: step.chosenPack }]);
					assert.equal(g.floor, step.floor);
					assert.equal(g.pack, step.chosenPack);
					assert.deepEqual(g.offeredGifts, step.offeredGifts, `시드 ${seed} ${step.floor}층 기프트`);
				}
			}
			const end = playState(w, seed, all);
			assert.equal(end.done, true);
			assert.deepEqual(end.held, run.steps.at(-1)!.heldAfter);
		}
	}
});

test('compareMarkdown — 덱별 · 층별 일치율과 어긋난 층 · 이유', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const choices = choicesOf(simulateRun(w, deck, 1, offAt(3)));
	choices[2] = { ...choices[2]!, note: '파열 재료가 보여서' };
	const b = replayChoices(w, deck, 1, choices);
	const md = compareMarkdown([
		{ run: b, comparison: compareRuns(b, a), names: { P2: '팩2', P3: '팩3' } },
		{ run: replayChoices(w, deck, 1, choicesOf(a)), comparison: compareRuns(replayChoices(w, deck, 1, choicesOf(a)), a) },
	]);
	assert.match(md, /^# A·B 비교/m);
	assert.match(md, /## VIBRATION/);
	assert.match(md, /플레이 2/);
	// 팩 9/10 (5 + 4) · 3층은 1/2
	assert.match(md, /팩 9\/10/);
	assert.match(md, /\| 3 \| 1\/2 \|/);
	// 어긋난 층 — 이름 · 엔진 1위 · 이유
	assert.match(md, /시드 1 · 3층 · 팩: 내 선택 팩2 — 엔진 1위 팩3 · 이유: 파열 재료가 보여서/);
	// 같은 입력이면 같은 글자
	assert.equal(md, compareMarkdown([
		{ run: b, comparison: compareRuns(b, a), names: { P2: '팩2', P3: '팩3' } },
		{ run: replayChoices(w, deck, 1, choicesOf(a)), comparison: compareRuns(replayChoices(w, deck, 1, choicesOf(a)), a) },
	]));
});

// ── 실데이터 ─────────────────────────────────────────────────

test('실데이터: 진동 시드 1 — A 재생은 일치율 1, 한 층을 틀면 그 층만 팩 불일치', DB, () => {
	const deck = buildDeck(world!, ['VIBRATION']) as Deck;
	assert.ok(!('infeasible' in deck));
	const a = simulateRun(world!, deck, 1, engineChooser());
	const same = compareRuns(replayChoices(world!, deck, 1, choicesOf(a)), a);
	assert.equal(same.floors.length, 15);
	assert.equal(same.packAgree, 1);
	assert.equal(same.giftAgree, 1);

	const off = compareRuns(replayChoices(world!, deck, 1, choicesOf(simulateRun(world!, deck, 1, offAt(2)))), a);
	assert.equal(off.floors[1]!.packMatch, false);
	assert.equal(off.floors[1]!.giftMatch, null);
	assert.ok(off.floors.filter((f) => f.floor !== 2).every((f) => f.packMatch));
});

test('실데이터: playState 는 매 층 · 매 단계 simulateRun 과 같은 후보다(덱 3 × 시드 3 × 고르는 쪽 2)', DB, () => {
	for (const keys of [['VIBRATION'], ['COMBUSTION'], ['BURST', 'SINKING']] as const) {
		const deck = buildDeck(world!, [...keys]) as Deck;
		assert.ok(!('infeasible' in deck), keys.join('+'));
		for (const seed of [1, 2, 3]) {
			for (const choose of [engineChooser(), offAt(2)]) {
				const run = simulateRun(world!, deck, seed, choose);
				const all = choicesOf(run);
				for (let n = 0; n < run.steps.length; n++) {
					const step = run.steps[n]!;
					const at = `${deck.key} 시드 ${seed} ${step.floor}층`;
					const s = playState(world!, seed, all.slice(0, n));
					assert.equal(s.floor, step.floor, at);
					assert.deepEqual(s.offeredPacks, step.offeredPacks, `${at} 팩`);
					assert.deepEqual(s.held, n === 0 ? [] : run.steps[n - 1]!.heldAfter, `${at} 보유`);
					if (step.chosenPack !== null) {
						const g = playState(world!, seed, [...all.slice(0, n), { pack: step.chosenPack }]);
						assert.deepEqual(g.offeredGifts, step.offeredGifts, `${at} 기프트`);
					}
				}
				assert.equal(playState(world!, seed, all).done, true);
			}
		}
	}
});
