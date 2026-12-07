import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld, type World } from './world';
import { buildDeck, type Deck } from './deck';
import { engineChooser, simulateRun, type Chooser, type RunRecord } from './run';
import { fakeDeck, fakeWorld } from './fake-world';
import { compareMarkdown, compareRuns, playState, replayChoices, type PlayChoice, type PlayStep } from './compare';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

/** 런 기록의 선택을 층 순서 그대로 — 화면이 보내는 꼴(n 번째가 n 층) */
function choicesOf(run: RunRecord): PlayChoice[] {
	return run.steps.map((s) => ({ pack: s.chosenPack, gifts: s.gifts.map((r) => r.chosen) }));
}

/** 엔진처럼 고르되 `floor` 층에서만 팩 2위를 고른다 */
function offAt(floor: number): Chooser {
	const e = engineChooser();
	return {
		pickPack: (s) => (s.floor === floor ? (s.ranking[1]?.packId ?? null) : e.pickPack(s)),
		pickGift: (s) => e.pickGift(s),
	};
}

/** 매 층 · 매 단계(시작 · 팩 · 보상 회)에서 playState 가 simulateRun 과 같은 후보 · 보유를 내는지 */
function checkPlayState(w: World, deck: Deck, seed: number, run: RunRecord, at: string): void {
	const all = choicesOf(run);
	for (let n = 0; n < run.steps.length; n++) {
		const step = run.steps[n]!;
		const where = `${at} 시드 ${seed} ${step.floor}층`;
		const held = n === 0 ? [] : run.steps[n - 1]!.heldAfter;
		const s = playState(w, deck, seed, all.slice(0, n));
		assert.equal(s.done, false);
		assert.equal(s.floor, step.floor, where);
		assert.deepEqual(s.held, held, `${where} 보유`);
		assert.equal('packRanking' in s, false);
		if (step.floor === 0) {
			assert.equal(s.stage, 'start');
			assert.deepEqual(s.offeredGifts, step.gifts[0]!.offered, `${where} 시작`);
			continue;
		}
		assert.equal(s.stage, 'pack');
		assert.deepEqual(s.offeredPacks, step.offeredPacks, `${where} 팩`);
		assert.equal(s.offeredGifts, undefined);
		if (step.chosenPack === null) continue;
		// 보상 회마다 — 팩만 고르고 그 회 앞까지
		step.gifts.forEach((r, k) => {
			if (r.offered.length === 0) return;
			const g = playState(w, deck, seed, [...all.slice(0, n), { pack: step.chosenPack, gifts: all[n]!.gifts!.slice(0, k) }]);
			assert.equal(g.stage, 'gift', `${where} 보상 ${k + 1}`);
			assert.equal(g.round, k);
			assert.equal(g.pack, step.chosenPack);
			assert.deepEqual(g.offeredGifts, r.offered, `${where} 보상 ${k + 1} 후보`);
		});
	}
	const end = playState(w, deck, seed, all);
	assert.equal(end.done, true);
	assert.deepEqual(end.held, run.steps.at(-1)!.heldAfter);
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
	assert.equal(c.floors.length, 7);
	assert.equal(c.packAgree, 1);
	assert.equal(c.giftAgree, 1);
	assert.ok(c.floors.every((f) => f.packMatch));
	// 0 · 2층은 팩 후보가 없어 팩 분모에서 빠진다
	assert.equal(c.packCounted, 5);
	// 0층 시작 기프트는 센다 · 후보가 빈 회(1층 3회 · 4 · 5층)는 null
	assert.equal(c.floors[0]!.gifts[0]!.match, true);
	assert.equal(c.floors[1]!.gifts[2]!.match, null);
	assert.equal(c.floors[4]!.gifts[0]!.match, null);
	assert.deepEqual(c.floors[2]!.gifts, []);
	const counted = a.steps.flatMap((s) => s.gifts).filter((r) => r.offered.length > 0).length;
	assert.equal(c.giftCounted, counted);
	// A 경로는 A 의 선택 그대로
	assert.deepEqual(c.floors.map((f) => f.aPath.pack), a.steps.map((s) => s.chosenPack));
	assert.deepEqual(c.floors.map((f) => f.gifts.map((r) => r.aPath)), a.steps.map((s) => s.gifts.map((r) => r.chosen)));
});

test('한 층만 다르게 고르면 그 층만 팩 불일치, 이후 층은 B 상태의 엔진 1위로 센다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	// 3층에서만 2위 팩 — 이후는 B 상태에서 엔진처럼
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, offAt(3))));
	const c = compareRuns(b, a);

	const f3 = c.floors[3]!;
	assert.equal(f3.floor, 3);
	assert.equal(f3.packMatch, false);
	assert.notEqual(f3.mine.pack, f3.engineAtMine.pack?.packId);
	assert.equal(f3.engineAtMine.pack?.packId, a.steps[3]!.chosenPack);
	// 엔진과 다른 팩이면 기프트는 세지 않는다 — 그 팩에서 엔진이 고를 것은 보여 준다(같은 후보 안의 1위)
	assert.ok(f3.gifts.length > 0);
	for (const [k, r] of f3.gifts.entries()) {
		assert.equal(r.match, null);
		assert.equal(r.engine?.giftId ?? null, b.steps[3]!.gifts[k]!.ranking[0]?.giftId ?? null);
	}

	// 6층 — 후보가 A 와 갈렸고(3층에 간 팩이 다르다), 엔진 1위는 B 상태 기준이다
	const f6 = c.floors[6]!;
	assert.notDeepEqual([...f6.offeredPacks].sort(), [...a.steps[6]!.offeredPacks].sort());
	assert.equal(f6.engineAtMine.pack?.packId, b.steps[6]!.packRanking[0]!.packId);
	assert.equal(f6.packMatch, true);
	assert.equal(f6.aPath.pack, a.steps[6]!.chosenPack);

	for (const f of c.floors) if (f.floor !== 3 && f.offeredPacks.length > 0) assert.ok(f.packMatch, `${f.floor}층`);
	assert.equal(c.packAgree, 4 / 5);
	assert.equal(c.giftAgree, 1);
});

test('같은 팩에서 다른 기프트를 고르면 그 회만 불일치다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	// 1층 P1 보상 1회에서 기프트 2위 — 이후는 B 상태에서 엔진처럼
	const e = engineChooser();
	const giftOff: Chooser = {
		pickPack: (s) => e.pickPack(s),
		pickGift: (s) => (s.floor === 1 && s.round === 0 ? (s.ranking[1]?.giftId ?? null) : e.pickGift(s)),
	};
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, giftOff)));
	const engine1 = a.steps[1]!.gifts[0]!.chosen;
	assert.notEqual(b.steps[1]!.gifts[0]!.chosen, engine1);
	const c = compareRuns(b, a);
	assert.equal(c.floors[1]!.packMatch, true);
	assert.equal(c.floors[1]!.gifts[0]!.match, false);
	assert.equal(c.floors[1]!.gifts[0]!.engine?.giftId, engine1);
	// 2회는 B 상태에서 엔진 1위를 골랐다
	assert.equal(c.floors[1]!.gifts[1]!.match, true);
});

test('적어 둔 이유는 그 층에 붙고, 비교에 그대로 실린다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const choices: PlayChoice[] = choicesOf(a).map((c, n) => (n === 1 ? { ...c, note: '  전용이라 먼저  ' } : n === 3 ? { ...c, note: '   ' } : c));
	const b = replayChoices(w, deck, 1, choices);
	assert.equal((b.steps[1] as PlayStep).reason, '전용이라 먼저');
	assert.equal('reason' in b.steps[3]!, false, '빈 이유는 적지 않는다');
	const c = compareRuns(b, a);
	assert.equal(c.floors[1]!.mine.note, '전용이라 먼저');
	assert.equal(c.floors[3]!.mine.note, undefined);
	// 시스템 메모(시작 기프트 · 후보 없음)는 따로 실린다
	assert.equal(c.floors[0]!.stepNote, '시작 기프트');
	assert.equal(c.floors[2]!.stepNote, '후보 없음');
});

test('후보 밖 선택은 재생하지 않고 멈춘다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const start: PlayChoice = { pack: null, gifts: ['g4'] };
	assert.throws(() => replayChoices(w, deck, 1, [start, { pack: 'P2', gifts: [] }]), /후보/);
	assert.throws(() => playState(w, deck, 1, [{ pack: null, gifts: ['g9'] }]), /후보/);
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P2' }]), /후보/);
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P1', gifts: ['g5'] }]), /후보/);
	// 앞 층 보상을 비우고 뒤 층으로 가면 멈춘다
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P1', gifts: [] }, { pack: null }]), /비었는데/);
});

test('playState — 순위를 내지 않고 지금 자리의 후보를 낸다. 매 층 · 매 회 simulateRun 과 같다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	for (const seed of [1, 2, 3]) {
		for (const [name, choose] of [['엔진', engineChooser()], ['3층 2위', offAt(3)], ['6층 2위', offAt(6)]] as const) {
			checkPlayState(w, deck, seed, simulateRun(w, deck, seed, choose), name);
		}
	}
});

test('compareMarkdown — 덱별 · 층별 일치율과 어긋난 층 · 이유', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const choices = choicesOf(simulateRun(w, deck, 1, offAt(3)));
	choices[3] = { ...choices[3]!, note: '파열 재료가 보여서' };
	const b = replayChoices(w, deck, 1, choices);
	const mine = b.steps[3]!.chosenPack!;
	const engine = b.steps[3]!.packRanking[0]!.packId;
	const names = { P2: '팩2', P3: '팩3' };
	const plays = () => [
		{ run: b, comparison: compareRuns(b, a), names },
		{ run: replayChoices(w, deck, 1, choicesOf(a)), comparison: compareRuns(replayChoices(w, deck, 1, choicesOf(a)), a) },
	];
	const md = compareMarkdown(plays());
	assert.match(md, /^# A·B 비교/m);
	assert.match(md, /## VIBRATION/);
	assert.match(md, /플레이 2/);
	// 팩 9/10 (5 + 4) · 3층은 1/2
	assert.match(md, /팩 9\/10/);
	assert.match(md, /\| 3 \| 1\/2 \|/);
	// 어긋난 층 — 이름 · 엔진 1위 · 이유
	assert.ok(
		md.includes(`시드 1 · 3층 · 팩: 내 선택 ${names[mine as 'P2']} — 엔진 1위 ${names[engine as 'P3']} · 이유: 파열 재료가 보여서`),
		md,
	);
	// 같은 입력이면 같은 글자
	assert.equal(md, compareMarkdown(plays()));
});

// ── 실데이터 ─────────────────────────────────────────────────

test('실데이터: 진동 시드 1 — A 재생은 일치율 1, 한 층을 틀면 그 층만 팩 불일치', DB, () => {
	const deck = buildDeck(world!, ['VIBRATION']) as Deck;
	assert.ok(!('infeasible' in deck));
	const a = simulateRun(world!, deck, 1, engineChooser());
	const same = compareRuns(replayChoices(world!, deck, 1, choicesOf(a)), a);
	assert.equal(same.floors.length, 16);
	assert.equal(same.packAgree, 1);
	assert.equal(same.giftAgree, 1);
	assert.ok(same.giftCounted >= 15 * 3);

	const off = compareRuns(replayChoices(world!, deck, 1, choicesOf(simulateRun(world!, deck, 1, offAt(2)))), a);
	assert.equal(off.floors[2]!.packMatch, false);
	assert.ok(off.floors[2]!.gifts.every((r) => r.match === null));
	assert.ok(off.floors.filter((f) => f.floor !== 2).every((f) => f.packMatch));
});

test('실데이터: playState 는 매 층 · 매 단계 simulateRun 과 같은 후보다(덱 3 × 시드 3 × 고르는 쪽 2)', DB, () => {
	for (const keys of [['VIBRATION'], ['COMBUSTION'], ['BURST', 'SINKING']] as const) {
		const deck = buildDeck(world!, [...keys]) as Deck;
		assert.ok(!('infeasible' in deck), keys.join('+'));
		for (const seed of [1, 2, 3]) {
			for (const [name, choose] of [['엔진', engineChooser()], ['2층 2위', offAt(2)]] as const) {
				checkPlayState(world!, deck, seed, simulateRun(world!, deck, seed, choose), `${deck.key} ${name}`);
			}
		}
	}
});
