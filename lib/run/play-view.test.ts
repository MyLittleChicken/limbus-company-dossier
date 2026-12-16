import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GiftCard } from './play-api';
import type { PlayChoice } from './compare';
import {
	appendNote,
	isEmptyStored,
	mismatches,
	keywordTally,
	nextUnplayed,
	packSummary,
	readStored,
	scanStatuses,
	shortText,
	sortPool,
	statusKey,
	statusLabel,
	statusOf,
	storeKey,
	stripMarkup,
	undoLast,
	writeStored,
	type StorageLike,
	type Stored,
} from './play-view';

function memory(init: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
	const map = new Map(Object.entries(init));
	return {
		map,
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k),
	};
}

const card = (id: string, keyword: string, tier: number | null, extra: Partial<GiftCard> = {}): GiftCard => ({
	id,
	name: `기프트${id}`,
	tier,
	keywordId: null,
	keyword,
	label: `${keyword} · ${tier === null ? 'EX' : `${tier}등급`}`,
	...extra,
});

// ── 저장 ─────────────────────────────────────────────────────

test('readStored — 깨진 JSON · 꼴이 틀린 선택은 빈 진행으로 본다(지우지 않는다)', () => {
	const s = memory({
		a: '{not json',
		b: JSON.stringify({ choices: 'x' }),
		c: JSON.stringify({ choices: [{ pack: 5 }] }),
		d: JSON.stringify({ choices: [{ pack: null, gifts: ['g1'] }, { pack: 'P1', gifts: [null, 'g2'], note: '왜' }] }),
	});
	assert.deepEqual(readStored(s, 'a'), { choices: [] });
	assert.deepEqual(readStored(s, 'b'), { choices: [] });
	assert.deepEqual(readStored(s, 'c'), { choices: [] });
	assert.deepEqual(readStored(s, 'missing'), { choices: [] });
	assert.equal(readStored(s, 'd').choices.length, 2);
	assert.equal(s.map.size, 4);
});

test('writeStored — 비면 남아 있던 키를 지운다(1층에서 되돌린 뒤 새로 고쳐도 안 되살아난다)', () => {
	const s = memory();
	const key = storeKey('VIBRATION', 1);
	assert.equal(writeStored(s, key, { choices: [] }), 'none');
	assert.equal(s.map.has(key), false);
	assert.equal(writeStored(s, key, { choices: [{ pack: null, gifts: ['g1'] }] }), 'written');
	assert.ok(s.map.has(key));
	// 되돌려 빈 진행 → 지운다
	const undone: Stored = { choices: undoLast(readStored(s, key).choices) };
	assert.equal(writeStored(s, key, undone), 'removed');
	assert.equal(s.map.has(key), false);
	assert.deepEqual(readStored(s, key), { choices: [] });
	// 고르던 것만 있어도 남긴다
	assert.equal(writeStored(s, key, { choices: [], draft: { gift: 'g1' } }), 'written');
	assert.equal(isEmptyStored({ choices: [], draft: { note: '' } }), true);
});

// ── 상태 ─────────────────────────────────────────────────────

test('statusOf · statusLabel — 미플레이 · 진행 n/15 · 저장됨', () => {
	assert.equal(statusLabel(statusOf(null), 15), '미플레이');
	assert.equal(statusLabel(statusOf({ choices: [] }), 15), '미플레이');
	// 시작 기프트를 짚기만 했다 → 0층 · 시작 기프트를 골랐다 → 1층 팩
	assert.equal(statusLabel(statusOf({ choices: [], draft: { gift: 'g' } }), 15), '진행 0/15');
	assert.equal(statusLabel(statusOf({ choices: [{ pack: null, gifts: ['g'] }] }), 15), '진행 1/15');
	// 2층 팩을 골라 보상 중 → 2층 · 2층이 「후보 없음」으로 끝났다 → 3층
	assert.equal(statusLabel(statusOf({ choices: [{ pack: null, gifts: ['g'] }, { pack: 'P' }, { pack: 'Q', gifts: ['a'] }] }), 15), '진행 2/15');
	assert.equal(statusLabel(statusOf({ choices: [{ pack: null, gifts: ['g'] }, { pack: 'P' }, { pack: null }] }), 15), '진행 3/15');
	const saved = { path: 'x', comparison: {} as never, names: {} };
	assert.equal(statusLabel(statusOf({ choices: [{ pack: null }], saved }), 15), '저장됨');
});

test('scanStatuses — 덱 × 시드 전부, 없는 키는 미플레이', () => {
	const s = memory({
		[storeKey('A', 1)]: JSON.stringify({ choices: [{ pack: null, gifts: ['g'] }, { pack: 'P' }] }),
		[storeKey('B', 2)]: JSON.stringify({ choices: [{ pack: null }], saved: { path: 'p', comparison: {}, names: {} } }),
		'other-key': 'x',
	});
	const st = scanStatuses(s, [{ key: 'A' }, { key: 'B' }], [1, 2]);
	assert.deepEqual(st[statusKey('A', 1)], { kind: 'progress', floor: 1 }); // 1층 팩을 골라 보상 중
	assert.deepEqual(st[statusKey('A', 2)], { kind: 'none' });
	assert.deepEqual(st[statusKey('B', 2)], { kind: 'saved' });
	assert.equal(Object.keys(st).length, 4);
});

test('nextUnplayed — 지금 다음부터 한 바퀴, 짤 수 없는 덱 · 진행 중 · 저장됨은 건너뛴다', () => {
	const decks = [{ key: 'A' }, { key: 'X', infeasible: true }, { key: 'B' }];
	const st = {
		[statusKey('A', 1)]: { kind: 'saved' as const },
		[statusKey('A', 2)]: { kind: 'progress' as const, floor: 3 },
	};
	assert.deepEqual(nextUnplayed(decks, [1, 2], st, null), { deck: 'B', seed: 1 });
	assert.deepEqual(nextUnplayed(decks, [1, 2], st, { deck: 'B', seed: 1 }), { deck: 'B', seed: 2 });
	// 끝에서 처음으로 돈다
	assert.deepEqual(nextUnplayed(decks, [1, 2], { ...st, [statusKey('B', 1)]: { kind: 'saved' } }, { deck: 'B', seed: 2 }), {
		deck: 'B',
		seed: 2,
	});
	const all = { ...st, [statusKey('B', 1)]: { kind: 'saved' as const }, [statusKey('B', 2)]: { kind: 'saved' as const } };
	assert.equal(nextUnplayed(decks, [1, 2], all, { deck: 'A', seed: 1 }), null);
});

// ── 되돌리기 ─────────────────────────────────────────────────

test('undoLast — 0층에 시작 기프트가 여럿이면 하나씩 뺀다', () => {
	assert.deepEqual(undoLast([{ pack: null, gifts: ['a', 'b'] }]), [{ pack: null, gifts: ['a'] }]);
	assert.deepEqual(undoLast([{ pack: null, gifts: ['a'] }]), []);
});

test('undoLast — 보상 회 → 팩 → 앞 층 보상 → … → 시작 기프트, 층을 가리지 않는다', () => {
	let c: PlayChoice[] = [
		{ pack: null, gifts: ['s'] },
		{ pack: 'P1', gifts: ['a', 'b', 'c'], note: '1층' },
		{ pack: null },
		{ pack: 'P3', gifts: ['d'] },
	];
	const trail: string[] = [];
	while (c.length > 0) {
		c = undoLast(c);
		trail.push(c.map((x) => `${x.pack ?? '-'}:${(x.gifts ?? []).join('')}`).join(' '));
	}
	assert.deepEqual(trail, [
		'-:s P1:abc -: P3:',
		'-:s P1:abc -:',
		'-:s P1:abc',
		'-:s P1:ab',
		'-:s P1:a',
		'-:s P1:',
		'-:s',
		'',
	]);
	assert.deepEqual(undoLast([]), []);
	// 이유는 그 층에 남는다
	assert.equal(undoLast([{ pack: null, gifts: ['s'] }, { pack: 'P1', gifts: ['a'], note: '1층' }])[1]!.note, '1층');
});

// ── 글 ───────────────────────────────────────────────────────

test('stripMarkup · shortText — 서식 태그를 걷고 120자에서 자른다', () => {
	assert.equal(stripMarkup('<color=#ff0000>화상</color> 위력 <b>+2</b>  \n\n\n\n끝'), '화상 위력 +2\n\n끝');
	assert.equal(stripMarkup('피해량 +(5 + [속박 수치x2.5])%'), '피해량 +(5 + [속박 수치x2.5])%');
	assert.equal(stripMarkup('a < b 이고 c > d'), 'a < b 이고 c > d');
	assert.deepEqual(shortText('짧다\n줄'), { text: '짧다 줄', cut: false });
	const long = '가'.repeat(130);
	const s = shortText(long);
	assert.equal(s.cut, true);
	assert.equal(s.text, `${'가'.repeat(120)}…`);
});

// ── 팩 요약 ──────────────────────────────────────────────────

test('packSummary — 집을 수 있는 것만, 덱 키워드 먼저 · 많은 순, 등급은 낮은 것부터 EX 끝', () => {
	const gifts = [
		card('1', '화상', 1),
		card('2', '화상', 2),
		card('3', '범용', 3),
		card('4', '진동', 2, { deck: true }),
		card('5', '진동', 4, { deck: true, held: true }),
		card('6', '진동', null, { deck: true, fusion: true }),
		card('7', '범용', null),
		card('8', '화상', 3),
	];
	const s = packSummary(gifts);
	assert.equal(s.pickable, 6);
	assert.equal(s.total, 8);
	assert.deepEqual(s.keywords, [
		{ name: '진동', count: 1, deck: true },
		{ name: '화상', count: 3, deck: false },
		{ name: '범용', count: 2, deck: false },
	]);
	assert.deepEqual(s.tiers, [
		{ label: '1등급', count: 1 },
		{ label: '2등급', count: 2 },
		{ label: '3등급', count: 2 },
		{ label: 'EX', count: 1 },
	]);
	assert.deepEqual(
		sortPool(gifts).map((g) => g.id),
		// 진동 → 화상(3 · 2 · 1) → 범용(EX · 3) → 못 집는 것(진동 4 보유 · EX 결과물)
		['4', '8', '2', '1', '7', '3', '6', '5'],
	);
});

test('keywordTally — 덱 키워드마다 보유 수, 0 도 낸다', () => {
	const held = [card('1', '진동', 1, { deck: true }), card('2', '진동', 2, { deck: true }), card('3', '화상', 1)];
	assert.deepEqual(keywordTally(held, ['진동', '파열']), [
		{ name: '진동', count: 2 },
		{ name: '파열', count: 0 },
	]);
});

test('appendNote — 한 층의 이유는 「 / 」로 이어 붙는다(앞 회 이유를 덮지 않는다)', () => {
	assert.equal(appendNote(undefined, '  '), undefined);
	assert.equal(appendNote(undefined, ' 전용 '), '전용');
	assert.equal(appendNote('전용', ''), '전용');
	assert.equal(appendNote('전용', '합성 재료'), '전용 / 합성 재료');
});

test('mismatches — 어긋난 층 · 회 한 줄 목록(옛 저장의 0층 packMatch 는 안 센다)', () => {
	const floor = (n: number, packMatch: boolean | null, offeredPacks: string[], gifts: Array<boolean | null>) => ({
		floor: n,
		offeredPacks,
		mine: { pack: null },
		engineAtMine: { pack: null },
		aPath: { pack: null },
		packMatch,
		gifts: gifts.map((match, round) => ({ round, offered: ['x'], mine: null, engine: null, aPath: null, match })),
	});
	const c = {
		floors: [
			floor(0, false, [], [false]),
			floor(1, true, ['P'], [true, false, null]),
			floor(2, null, [], []),
			floor(3, false, ['P', 'Q'], [null, null, null]),
		],
	};
	assert.deepEqual(mismatches(c as never), ['시작 기프트', '1층 보상 2', '3층 팩']);
});
