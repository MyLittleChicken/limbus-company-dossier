import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDeck, fakeWorld } from './fake-world';
import { handlePlay, labEnabled, type PlayContext } from './play-api';
import type { PlayChoice } from './compare';
import { engineChooser, simulateRun } from './run';
import { playMeta } from './play-meta';
import type { Deck } from './deck';
import { NextRequest } from 'next/server';
import { GET, POST } from '../../app/api/lab/play/route';
import { proxy } from '../../proxy';
import { isLabPath } from '../lab-gate';

function ctx(root = '/nonexistent'): PlayContext {
	const world = fakeWorld();
	return {
		world,
		decks: [fakeDeck(world), { key: 'CHARGE', keywords: ['CHARGE'], label: '「충전」', infeasible: true, reason: '모자라다' }],
		root,
		now: () => new Date('2026-12-07T01:02:03.456Z'),
		engineHash: 'e'.repeat(64),
	};
}

/** 화면처럼 한 걸음씩 — 시작 기프트 · 팩 · 보상 회 모두 첫 후보 */
async function playAll(c: PlayContext, each?: (body: unknown) => void): Promise<PlayChoice[]> {
	const choices: PlayChoice[] = [];
	for (let i = 0; i < 80; i++) {
		const r = (await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices }, c)) as {
			status: number;
			body: { done: boolean; stage?: string; floor: number; offeredPacks?: Array<{ id: string }>; offeredGifts?: Array<{ id: string }> };
		};
		assert.equal(r.status, 200);
		each?.(r.body);
		if (r.body.done) return choices;
		const first = r.body.offeredGifts?.[0]?.id ?? null;
		if (r.body.stage === 'start') {
			choices.push({ pack: null, gifts: [first], note: '시작 이유' });
		} else if (r.body.stage === 'gift') {
			const last = choices.at(-1)!;
			choices[choices.length - 1] = { ...last, gifts: [...(last.gifts ?? []), first], note: `${r.body.floor}층 이유` };
		} else if (r.body.offeredPacks!.length === 0) {
			choices.push({ pack: null });
		} else {
			choices.push({ pack: r.body.offeredPacks![0]!.id });
		}
	}
	throw new Error('끝나지 않았다');
}

test('labEnabled — 프로덕션만 끈다', () => {
	assert.equal(labEnabled({ NODE_ENV: 'production' }), false);
	assert.equal(labEnabled({ NODE_ENV: 'development' }), true);
	assert.equal(labEnabled({}), true);
});

test('isLabPath — 실험실 화면 · API 만', () => {
	for (const p of ['/ko/lab', '/ko/lab/play', '/en/lab/play/x', '/api/lab/play']) assert.equal(isLabPath(p), true, p);
	for (const p of ['/ko', '/ko/labels', '/ko/gifts/lab', '/lab', '/api/preview/gifts/1']) assert.equal(isLabPath(p), false, p);
});

test('proxy — 프로덕션이면 실험실 주소는 상태 404(스트리밍 전에 막는다), 다른 주소는 통과', () => {
	const env = process.env as Record<string, string | undefined>;
	const before = env.NODE_ENV;
	try {
		env.NODE_ENV = 'production';
		assert.equal(proxy(new NextRequest('http://localhost/ko/lab/play')).status, 404);
		assert.equal(proxy(new NextRequest('http://localhost/api/lab/play', { method: 'POST' })).status, 404);
		assert.equal(proxy(new NextRequest('http://localhost/ko/gifts')).status, 200);
		env.NODE_ENV = 'development';
		assert.equal(proxy(new NextRequest('http://localhost/ko/lab/play')).status, 200);
	} finally {
		if (before === undefined) delete env.NODE_ENV;
		else env.NODE_ENV = before;
	}
});

test('라우트 — 프로덕션이면 POST · GET 모두 404', async () => {
	const env = process.env as Record<string, string | undefined>;
	const before = env.NODE_ENV;
	env.NODE_ENV = 'production';
	try {
		const res = await POST(new Request('http://localhost/api/lab/play', { method: 'POST', body: JSON.stringify({ op: 'decks' }) }));
		assert.equal(res.status, 404);
		assert.equal(GET().status, 404);
	} finally {
		if (before === undefined) delete env.NODE_ENV;
		else env.NODE_ENV = before;
	}
});

test('decks — 덱 목록(못 짜는 덱은 까닭) · 시드', async () => {
	const r = (await handlePlay({ op: 'decks' }, ctx())) as { status: number; body: { decks: Array<Record<string, unknown>>; seeds: number[] } };
	assert.equal(r.status, 200);
	assert.deepEqual(r.body.seeds, [1, 2, 3]);
	assert.equal(r.body.decks[0]!.key, 'VIBRATION');
	assert.equal((r.body.decks[0]!.slots as unknown[]).length, 12);
	assert.equal(r.body.decks[1]!.infeasible, true);
	assert.equal(r.body.decks[1]!.reason, '모자라다');
	assert.deepEqual(r.body.decks[0]!.keywords, ['진동']);
	assert.deepEqual(r.body.decks[1]!.keywords, ['충전']);
});

test('next — 지금 자리의 후보만 내고 엔진 순위 · 점수 · 근거는 내지 않는다', async () => {
	const c = ctx();
	const next = async (choices: PlayChoice[]) =>
		(await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices }, c)) as { status: number; body: Record<string, unknown> };
	// 0층 — 시작 기프트
	const s0 = await next([]);
	assert.equal(s0.status, 200);
	assert.equal(s0.body.floor, 0);
	assert.equal(s0.body.stage, 'start');
	assert.equal(s0.body.rounds, 3);
	assert.deepEqual((s0.body.offeredGifts as Array<{ id: string }>).map((g) => g.id), ['g4', 's1']);
	assert.equal(s0.body.kind, 'start');

	const start: PlayChoice = { pack: null, gifts: ['g4'] };
	const r = await next([start]);
	assert.equal(r.status, 200);
	assert.equal(r.body.floor, 1);
	assert.equal(r.body.stage, 'pack');
	assert.equal(r.body.done, false);
	const packs = r.body.offeredPacks as Array<{ id: string; name: string; gifts: Array<{ id: string; label: string; held?: boolean }> }>;
	assert.deepEqual(packs.map((p) => p.id), ['P1']);
	assert.equal(packs[0]!.name, '팩1');
	assert.deepEqual(packs[0]!.gifts.map((g) => g.id), ['g1', 'g3', 'g4']);
	assert.equal(packs[0]!.gifts[0]!.label, '진동 · 3등급');
	assert.equal(packs[0]!.gifts[2]!.held, true);

	const g = await next([start, { pack: 'P1' }]);
	assert.equal(g.body.floor, 1);
	assert.equal(g.body.stage, 'gift');
	assert.equal(g.body.round, 0);
	assert.deepEqual((g.body.pack as { id: string }).id, 'P1');
	assert.equal((g.body.offeredGifts as unknown[]).length, 2);
	const g2 = await next([start, { pack: 'P1', gifts: ['g1'] }]);
	assert.equal(g2.body.round, 1);
	assert.deepEqual((g2.body.offeredGifts as Array<{ id: string }>).map((x) => x.id), ['g3']);

	// 카드 — 키워드 이름 · 덱 키워드 표시 · 효과 글(사실)
	const g1 = packs[0]!.gifts[0]! as unknown as Record<string, unknown>;
	assert.equal(g1.keyword, '진동');
	assert.equal(g1.deck, true);
	assert.equal(g1.effect, '진동 위력 +1');
	const g3 = packs[0]!.gifts[1]! as unknown as Record<string, unknown>;
	assert.equal(g3.keyword, '출혈');
	assert.equal('deck' in g3, false);
	assert.equal('effect' in g3, false);
	assert.deepEqual(r.body.fusions, []);

	for (const x of [s0, r, g, g2]) assertNoEngine(x.body);
});

/** 플레이 중 응답에 엔진 판단이 없다 — 키를 끝까지 훑는다(효과 글 속 낱말에 걸리지 않게) */
function assertNoEngine(body: unknown): void {
	const banned = new Set(['score', 'why', 'ranking', 'packranking', 'fire', 'value', 'engine', 'engineatmine', 'apath', 'comparison', 'match', 'packmatch', 'fusionshare', 'deckfit']);
	const walk = (v: unknown, path: string): void => {
		if (Array.isArray(v)) v.forEach((x, n) => walk(x, `${path}[${n}]`));
		else if (v && typeof v === 'object') {
			for (const [k, x] of Object.entries(v)) {
				assert.ok(!banned.has(k.toLowerCase()), `${path}.${k} — 엔진 판단이 새어 나갔다`);
				walk(x, `${path}.${k}`);
			}
		}
	};
	walk(body, 'body');
	// 근거 문장 조각도 없다
	const json = JSON.stringify(body);
	for (const word of ['(점수', '덱 키워드 핵심', '기대 최고', '2위 ']) assert.ok(!json.includes(word), `「${word}」 가 새어 나갔다`);
}

test('next — 끝까지 매 걸음 엔진 판단이 없고, 합성은 목록으로 나온다', async () => {
	const c = ctx();
	const choices = await playAll(c, (body) => assertNoEngine(body));
	// 가짜 세계 시드 1 첫 후보만 고르면 — 3층에서 R1(g4 + g5)을 합성한다. 이름 · 재료가 실린다
	const end = (await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices }, c)) as {
		body: { done: boolean; fusions: Array<{ floor: number; round: number; result: { id: string; name: string; fusion?: boolean }; consumed: string[] }> };
	};
	assert.equal(end.body.done, true);
	assert.equal(end.body.fusions.length, 1);
	const f = end.body.fusions[0]!;
	assert.equal(f.result.id, 'R1');
	assert.equal(f.result.name, '진동 결과');
	assert.equal(f.result.fusion, true);
	assert.deepEqual(f.consumed, ['진동 재료', '파열 재료']);
});

test('next · save — 틀린 요청은 400', async () => {
	const c = ctx();
	const call = (b: unknown) => handlePlay(b, c);
	assert.equal((await call({ op: 'nope' })).status, 400);
	assert.equal((await call({ op: 'next', deckKey: 'CHARGE', seed: 1, choices: [] })).status, 400);
	assert.equal((await call({ op: 'next', deckKey: 'VIBRATION', seed: 9, choices: [] })).status, 400);
	assert.equal((await call({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices: [{ pack: null, gifts: ['g4'] }, { pack: 'P2' }] })).status, 400);
	assert.equal((await call({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices: [{ pack: null, gifts: ['g4', 'g1', 'g3', 'g5'] }] })).status, 400);
	assert.equal((await call({ op: 'save', deckKey: 'VIBRATION', seed: 1, choices: [{ pack: null, gifts: ['g4'] }, { pack: 'P1', gifts: ['g1'] }] })).status, 400);
});

test('끝까지 진행 → save 가 B 기록과 비교를 var/play/<seed>/<key>-<시각>.json 에 쓴다', async () => {
	const root = mkdtempSync(join(tmpdir(), 'lab-play-'));
	try {
		const c = ctx(root);
		const choices = await playAll(c);
		assert.equal(choices.length, 7);
		const r = (await handlePlay({ op: 'save', deckKey: 'VIBRATION', seed: 1, choices }, c)) as {
			status: number;
			body: { path: string; comparison: { floors: unknown[]; packAgree: number }; names: Record<string, string> };
		};
		assert.equal(r.status, 200);
		assert.equal(r.body.path, join('var', 'play', '1', 'VIBRATION-2026-12-07T01-02-03.456Z.json'));
		assert.ok(existsSync(join(root, r.body.path)));
		const saved = JSON.parse(readFileSync(join(root, r.body.path), 'utf8'));
		assert.equal(saved.run.kind, 'B');
		assert.equal(saved.run.createdAt, '2026-12-07T01:02:03.456Z');
		assert.equal(saved.run.steps[0].reason, '시작 이유');
		assert.equal(saved.run.steps[1].reason, '1층 이유');
		assert.equal(saved.comparison.floors.length, 7);
		assert.equal(saved.comparison.giftAgree >= 0, true);
		assert.equal(r.body.names.P1, '팩1');
		// A 경로는 같은 덱 · 시드의 엔진 런
		const a = simulateRun(c.world, c.decks[0] as never, 1, engineChooser());
		assert.deepEqual(saved.comparison.floors.map((f: { aPath: { pack: string | null } }) => f.aPath.pack), a.steps.map((s) => s.chosenPack));
		// meta — 저장 꼴 · 던전 버전 · 규칙 · 체급 · 엔진 해시 · 덱 편성
		assert.deepEqual(saved.meta, playMeta(c.world, c.decks[0] as Deck, 'e'.repeat(64)));
		assert.equal(saved.meta.schema, 1);
		assert.equal(saved.meta.dungeonVersion, 'MD-가짜');
		assert.equal(saved.meta.deck.slots.length, 12);
		assert.match(saved.meta.rulesHash, /^[0-9a-f]{64}$/);
		// 같은 시각에 또 저장하면 덮어쓰지 않는다
		const before = readFileSync(join(root, r.body.path), 'utf8');
		const again = await handlePlay({ op: 'save', deckKey: 'VIBRATION', seed: 1, choices: choices.map((x) => ({ ...x, note: '바뀐 이유' })) }, c);
		assert.equal(again.status, 409);
		assert.equal(readFileSync(join(root, r.body.path), 'utf8'), before);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('next · save — 은총 설정이 런에 붙고, A 경로도 같은 설정으로 센다', async () => {
	const root = mkdtempSync(join(tmpdir(), 'play-config-'));
	const c = ctx(root);
	const config = { graces: { 'star-shower': 1 }, startKeyword: 'VIBRATION' };
	const s0 = (await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, config, choices: [] }, c)) as {
		status: number;
		body: { config: { graces: Record<string, number>; startKeyword: string }; configLabel: string; kind: string };
	};
	assert.equal(s0.status, 200);
	assert.equal(s0.body.config.startKeyword, 'VIBRATION');
	assert.match(s0.body.configLabel, /쏟아지는 유성우 1/);
	// 시작 기프트 둘 — 첫째를 고르면 둘째도 시작 기프트(남은 하나)
	const s1 = (await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, config, choices: [{ pack: null, gifts: ['g4'] }] }, c)) as {
		body: { floor: number; kind: string; offeredGifts: Array<{ id: string }> };
	};
	assert.equal(s1.body.floor, 0);
	assert.equal(s1.body.kind, 'start');
	assert.deepEqual(s1.body.offeredGifts.map((g) => g.id), ['s1']);
	// 고를 수 있는 회보다 많으면 400 · 모형에 없는 은총 · 덱 밖 시작 키워드도 400
	const bad = (b: unknown) => handlePlay(b, c).then((r) => r.status);
	assert.equal(await bad({ op: 'next', deckKey: 'VIBRATION', seed: 1, config, choices: [{ pack: null, gifts: ['g4', 's1', 'g1'] }] }), 400);
	assert.equal(await bad({ op: 'next', deckKey: 'VIBRATION', seed: 1, config: { graces: { nope: 1 } }, choices: [] }), 400);
	assert.equal(await bad({ op: 'next', deckKey: 'VIBRATION', seed: 1, config: { graces: {}, startKeyword: 'BURST' }, choices: [] }), 400);
});
