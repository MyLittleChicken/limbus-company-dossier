import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld, type World } from './world';
import { buildDeck, type Deck } from './deck';
import { engineChooser, resolveConfig, simulateRun, type Chooser, type RunRecord } from './run';
import { fakeDeck, fakeWorld } from './fake-world';
import {
	choicesOfRun,
	compareMarkdown,
	compareRuns,
	latestPlays,
	packMatchOf,
	playState,
	recomputePlay,
	replayChoices,
	type Comparison,
	type PlayChoice,
	type PlayStep,
	type SavedPlay,
} from './compare';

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
		const s = playState(w, deck, seed, all.slice(0, n), resolveConfig(w, deck));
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
			const g = playState(w, deck, seed, [...all.slice(0, n), { pack: step.chosenPack, gifts: all[n]!.gifts!.slice(0, k) }], resolveConfig(w, deck));
			assert.equal(g.stage, 'gift', `${where} 보상 ${k + 1}`);
			assert.equal(g.round, k);
			assert.equal(g.pack, step.chosenPack);
			assert.deepEqual(g.offeredGifts, r.offered, `${where} 보상 ${k + 1} 후보`);
		});
	}
	const end = playState(w, deck, seed, all, resolveConfig(w, deck));
	assert.equal(end.done, true);
	assert.deepEqual(end.held, run.steps.at(-1)!.heldAfter);
	// 합성 목록 — 기록의 회마다 합성과 같다
	assert.deepEqual(
		end.fusions,
		run.steps.flatMap((s) => (s.shop ?? []).map((f) => ({ floor: s.floor, ...f }))),
		`${at} 시드 ${seed} 합성`,
	);
}

// ── 가짜 세계 ────────────────────────────────────────────────

test('A 의 선택을 그대로 재생하면 B 는 A 와 같은 걸음이고 일치율 1 이다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const b = replayChoices(w, deck, 1, choicesOf(a), resolveConfig(w, deck));
	assert.equal(b.kind, 'B');
	assert.deepEqual(b.steps, a.steps);

	const c = compareRuns(b, a);
	assert.equal(c.deckKey, 'VIBRATION');
	assert.equal(c.seed, 1);
	assert.equal(c.floors.length, 7);
	assert.equal(c.packAgree, 1);
	assert.equal(c.giftAgree, 1);
	// 팩 후보가 없던 층(0 · 2층)은 null — 분모에서 빠진다
	assert.deepEqual(
		c.floors.map((f) => f.packMatch),
		c.floors.map((f) => (f.offeredPacks.length === 0 ? null : true)),
	);
	assert.equal(c.floors[0]!.packMatch, null);
	assert.equal(c.floors[2]!.packMatch, null);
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
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, offAt(3))), resolveConfig(w, deck));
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
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, giftOff)), resolveConfig(w, deck));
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
	const b = replayChoices(w, deck, 1, choices, resolveConfig(w, deck));
	assert.equal((b.steps[1] as PlayStep).reason, '전용이라 먼저');
	assert.equal('reason' in b.steps[3]!, false, '빈 이유는 적지 않는다');
	const c = compareRuns(b, a);
	assert.equal(c.floors[1]!.mine.note, '전용이라 먼저');
	assert.equal(c.floors[3]!.mine.note, undefined);
	// 시스템 메모(시작 기프트 · 후보 없음)는 따로 실린다
	assert.equal(c.floors[0]!.stepNote, '시작');
	assert.equal(c.floors[2]!.stepNote, '후보 없음');
});

test('후보 밖 선택은 재생하지 않고 멈춘다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const start: PlayChoice = { pack: null, gifts: ['g4'] };
	assert.throws(() => replayChoices(w, deck, 1, [start, { pack: 'P2', gifts: [] }], resolveConfig(w, deck)), /후보/);
	assert.throws(() => playState(w, deck, 1, [{ pack: null, gifts: ['g9'] }], resolveConfig(w, deck)), /후보/);
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P2' }], resolveConfig(w, deck)), /후보/);
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P1', gifts: ['g5'] }], resolveConfig(w, deck)), /후보/);
	// 앞 층 보상을 비우고 뒤 층으로 가면 멈춘다
	assert.throws(() => playState(w, deck, 1, [start, { pack: 'P1', gifts: [] }, { pack: null }], resolveConfig(w, deck)), /비었는데/);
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
	const b = replayChoices(w, deck, 1, choices, resolveConfig(w, deck));
	b.createdAt = '2026-12-07T02:00:00.000Z';
	const mine = b.steps[3]!.chosenPack!;
	const engine = b.steps[3]!.packRanking[0]!.packId;
	const names = { P2: '팩2', P3: '팩3' };
	const a2 = simulateRun(w, deck, 2, engineChooser());
	const b2 = replayChoices(w, deck, 2, choicesOf(a2), resolveConfig(w, deck));
	b2.createdAt = '2026-12-07T03:00:00.000Z';
	const plays = (): SavedPlay[] => [
		{ run: b, comparison: compareRuns(b, a), names },
		{ run: b2, comparison: compareRuns(b2, a2) },
	];
	const md = compareMarkdown(plays());
	assert.match(md, /^# A·B 비교/m);
	assert.match(md, /## VIBRATION/);
	assert.match(md, /플레이 2/);
	// 팩 — 두 플레이의 합 · 3층은 1/2
	const c1 = compareRuns(b, a);
	const c2 = compareRuns(b2, a2);
	const hit = (c: Comparison) => c.floors.filter((f) => f.packMatch === true).length;
	assert.ok(md.includes(`팩 ${hit(c1) + hit(c2)}/${c1.packCounted + c2.packCounted}`), md);
	assert.match(md, /\| 3 \| 1\/2 \|/);
	// 어긋난 층 — 이름 · 엔진 1위 · 이유
	assert.ok(
		md.includes(`시드 1 · 3층 · 팩: 내 선택 ${names[mine as 'P2']} — 엔진 1위 ${names[engine as 'P3']} · 이유: 파열 재료가 보여서`),
		md,
	);
	// 같은 입력이면 같은 글자 · 순서와 무관
	assert.equal(md, compareMarkdown(plays()));
	assert.equal(md, compareMarkdown(plays().reverse()));
});

test('latestPlays — 같은 덱 · 시드는 마지막 저장만 남긴다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const at = (createdAt: string, seed = 1): SavedPlay => {
		const run = { ...replayChoices(w, deck, 1, choicesOf(a), resolveConfig(w, deck)), createdAt, seed };
		return { run, comparison: { ...compareRuns(run, a), seed } };
	};
	const old = at('2026-12-07T01:00:00.000Z');
	const late = at('2026-12-07T05:00:00.000Z');
	const other = at('2026-12-07T00:00:00.000Z', 2);
	const r = latestPlays([late, other, old]);
	assert.deepEqual(r.latest, [late, other]);
	assert.equal(r.superseded, 1);

	// 옛 저장은 문서에서 빠지고 머리에 수만 남는다
	const oldNote = at('2026-12-07T01:00:00.000Z');
	(oldNote.comparison.floors[1]!.mine as { note?: string }).note = '옛 이유';
	const md = compareMarkdown([oldNote, late]);
	assert.match(md, /플레이 1 · 같은 덱 · 시드의 옛 저장 1 은 뺐다/);
	assert.ok(!md.includes('옛 이유'));
});

test('compareMarkdown — meta 가 지금과 다른 플레이는 따로 적고 비율에 안 섞는다 · 미플레이를 적는다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a1 = simulateRun(w, deck, 1, engineChooser());
	const off = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, offAt(3))), resolveConfig(w, deck));
	off.createdAt = '2026-12-07T01:00:00.000Z';
	const a2 = simulateRun(w, deck, 2, engineChooser());
	const same = replayChoices(w, deck, 2, choicesOf(a2), resolveConfig(w, deck));
	same.createdAt = '2026-12-07T02:00:00.000Z';
	const stale: SavedPlay = { run: off, comparison: compareRuns(off, a1) };
	const fresh: SavedPlay = { run: same, comparison: compareRuns(same, a2) };
	const md = compareMarkdown([stale, fresh], {
		metaDiff: (p) => (p === stale ? ['규칙', '덱 편성'] : []),
		expected: { decks: [{ key: 'VIBRATION' }, { key: 'CHARGE', infeasible: true }, { key: 'BURST' }], seeds: [1, 2, 3] },
	});
	assert.match(md, /## 지금과 meta 가 다른 플레이 — 비율에서 뺐다/);
	assert.match(md, /- VIBRATION 시드 1 · 2026-12-07T01:00:00.000Z — 규칙 · 덱 편성/);
	// 덱 절에는 시드 2 하나만 — 일치율 100%
	assert.match(md, /## VIBRATION\n\n플레이 1 · 팩 \d+\/\d+ \(100%\)/);
	assert.ok(!md.includes('시드 1 · 3층 · 팩'), '뺀 플레이의 어긋난 층은 안 싣는다');
	// 미플레이 — 짤 수 없는 덱은 빼고, 저장이 있으면(meta 가 달라도) 미플레이가 아니다
	assert.match(md, /## 미플레이 4\/6/);
	assert.match(md, /- VIBRATION: 시드 3/);
	assert.match(md, /- BURST: 시드 1 · 2 · 3/);
	assert.ok(!md.includes('CHARGE'));
});

test('recomputePlay — 지금 세계로 비교를 다시 낸다. 후보 밖이 된 선택은 그 플레이만 실패', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const b = replayChoices(w, deck, 1, choicesOf(simulateRun(w, deck, 1, offAt(3))).map((c, n) => (n === 3 ? { ...c, note: '이유' } : c)), resolveConfig(w, deck));
	b.createdAt = '2026-12-07T01:00:00.000Z';
	const play: SavedPlay = { run: b, comparison: compareRuns(b, a), names: { P1: '팩1' } };
	// 저장한 기록에서 선택을 되살린다 — 이유까지
	const choices = choicesOfRun(b);
	assert.equal(choices[3]!.note, '이유');
	assert.deepEqual(replayChoices(w, deck, 1, choices, resolveConfig(w, deck)).steps, b.steps);

	const again = recomputePlay(w, deck, play);
	assert.deepEqual(again.comparison, play.comparison);
	assert.equal(again.run.createdAt, b.createdAt);
	assert.deepEqual(again.names, play.names);

	// 세계가 바뀌어 1층 팩 P1 이 사라졌다 → 1층 선택이 후보 밖
	const changed = fakeWorld();
	changed.floorPacks.set(1, ['P2']);
	assert.throws(() => recomputePlay(changed, deck, play), /1층 팩 P1 는 후보/);

	const md = compareMarkdown([play], {
		recomputed: new Map([[play, { error: '1층 팩 P1 는 후보(P2)에 없다' }]]),
	});
	assert.match(md, /## 다시 셈 실패 — 비율에서 뺐다/);
	assert.match(md, /- VIBRATION 시드 1 · 2026-12-07T01:00:00.000Z — 1층 팩 P1 는 후보\(P2\)에 없다/);
	assert.ok(!md.includes('## VIBRATION'));

	// 다시 센 것은 meta 가 달라도(덱 편성 말고) 비율에 든다
	const md2 = compareMarkdown([play], { metaDiff: () => ['규칙'], recomputed: new Map([[play, again]]) });
	assert.match(md2, /## VIBRATION/);
	assert.match(md2, /- VIBRATION 시드 1 · 2026-12-07T01:00:00.000Z — 규칙 · 다시 셈으로 비율에 넣었다/);
	const md3 = compareMarkdown([play], { metaDiff: () => ['덱 편성'], recomputed: new Map([[play, again]]) });
	assert.ok(!md3.includes('## VIBRATION'));
});

test('옛 저장(packMatch 가 늘 boolean)도 후보 없던 층은 세지 않는다', () => {
	const w = fakeWorld();
	const deck = fakeDeck(w);
	const a = simulateRun(w, deck, 1, engineChooser());
	const b = replayChoices(w, deck, 1, choicesOf(a), resolveConfig(w, deck));
	const c = compareRuns(b, a);
	const legacy = { ...c, floors: c.floors.map((f) => ({ ...f, packMatch: f.packMatch ?? true })) } as Comparison;
	const md = compareMarkdown([{ run: b, comparison: legacy }]);
	assert.ok(md.includes(`팩 ${c.packCounted}/${c.packCounted} (100%)`), md);
	assert.equal(packMatchOf(legacy.floors[0]!), null);
});

// ── 실데이터 ─────────────────────────────────────────────────

test('실데이터: 진동 시드 1 — A 재생은 일치율 1, 한 층을 틀면 그 층만 팩 불일치', DB, () => {
	const deck = buildDeck(world!, ['VIBRATION']) as Deck;
	assert.ok(!('infeasible' in deck));
	const a = simulateRun(world!, deck, 1, engineChooser());
	const same = compareRuns(replayChoices(world!, deck, 1, choicesOf(a), resolveConfig(world!, deck)), a);
	assert.equal(same.floors.length, 16);
	assert.equal(same.packAgree, 1);
	assert.equal(same.giftAgree, 1);
	assert.ok(same.giftCounted >= 15 * 3);

	const off = compareRuns(replayChoices(world!, deck, 1, choicesOf(simulateRun(world!, deck, 1, offAt(2))), resolveConfig(world!, deck)), a);
	assert.equal(off.floors[2]!.packMatch, false);
	assert.ok(off.floors[2]!.gifts.every((r) => r.match === null));
	assert.ok(off.floors.filter((f) => f.floor !== 2).every((f) => f.packMatch === (f.offeredPacks.length === 0 ? null : true)));
	assert.equal(off.floors[0]!.packMatch, null);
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
