import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDeck, fakeWorld } from './fake-world';
import { handlePlay, labEnabled, type PlayContext } from './play-api';
import type { PlayChoice } from './compare';
import { engineChooser, simulateRun } from './run';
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
	};
}

/** 화면처럼 한 걸음씩 — 시작 기프트 · 팩 · 보상 회 모두 첫 후보 */
async function playAll(c: PlayContext): Promise<PlayChoice[]> {
	const choices: PlayChoice[] = [];
	for (let i = 0; i < 80; i++) {
		const r = (await handlePlay({ op: 'next', deckKey: 'VIBRATION', seed: 1, choices }, c)) as {
			status: number;
			body: { done: boolean; stage?: string; floor: number; offeredPacks?: Array<{ id: string }>; offeredGifts?: Array<{ id: string }> };
		};
		assert.equal(r.status, 200);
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
	assert.deepEqual((s0.body.offeredGifts as Array<{ id: string }>).map((g) => g.id), ['g4']);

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

	for (const x of [s0, r, g, g2]) {
		const json = JSON.stringify(x.body);
		for (const word of ['score', 'why', 'Ranking', 'fire', 'value']) assert.ok(!json.includes(`"${word}`), `${word} 가 새어 나갔다`);
	}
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
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
