import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	answersPath,
	emptyAnswers,
	emptyPacks,
	evidenceLines,
	gatePairs,
	gateSettled,
	playRows,
	readAnswers,
	readSimRun,
	writeAnswers,
} from './review';
import type { DeckResult } from './deck';
import { resolveTokens } from './review-source';

const slot = (identityId: string, role: 'gate' | 'free' | 'backup', grants: string[]) => ({
	identityId,
	name: `「${identityId}」`,
	sinnerId: Number(identityId),
	role,
	grants,
	strength: 50,
	note: '',
});

describe('review', () => {
	it('근거 줄은 키워드 낱말이 든 것만, 같은 줄은 한 번', () => {
		const lines = [
			{ where: '스킬 1', text: '적중 시 충전 횟수 +2' },
			{ where: '스킬 1', text: '적중 시 충전 횟수 +2' },
			{ where: '스킬 2', text: '화상 3 부여' },
		];
		assert.deepEqual(evidenceLines(lines, 'CHARGE'), [{ where: '스킬 1', text: '적중 시 충전 횟수 +2' }]);
		assert.deepEqual(evidenceLines(lines, 'SINKING'), []);
	});

	it('게이트 쌍은 출격 7 안에서 덱 키워드를 거는 인격만 — 대기 · 덱 밖 키워드는 뺀다', () => {
		const slots = [
			slot('1', 'gate', ['CHARGE']),
			slot('2', 'gate', ['CHARGE', 'BURST']),
			slot('3', 'free', []),
			slot('4', 'free', []),
			slot('5', 'free', []),
			slot('6', 'free', []),
			slot('7', 'free', []),
			slot('8', 'backup', ['CHARGE']),
		];
		const decks = [
			{ key: 'CHARGE', keywords: ['CHARGE'], label: '「충전」', slots, gate: {}, squad: {} },
			{ key: 'BURST', keywords: ['BURST'], label: '「파열」', infeasible: true, reason: 'x' },
		] as unknown as DeckResult[];
		const pairs = gatePairs(decks);
		assert.deepEqual(
			pairs.map((p) => `${p.identityId}|${p.keyword}|${p.decks.join(',')}`),
			['1|CHARGE|CHARGE', '2|CHARGE|CHARGE'],
		);
	});

	it('빈 팩은 층을 모아 한 줄', () => {
		const world = {
			floorPacks: new Map([
				[1, ['10', '11']],
				[2, ['11']],
			]),
			packGifts: new Map([
				['10', ['9001']],
				['11', []],
			]),
			packNames: new Map([['11', '빈 팩']]),
		};
		assert.deepEqual(emptyPacks(world), [{ id: '11', name: '빈 팩', floors: [1, 2] }]);
	});

	it('답은 임시 파일을 거쳐 쓰고 다시 읽힌다 · 없으면 빈 답', () => {
		const root = mkdtempSync(join(tmpdir(), 'review-'));
		assert.deepEqual(readAnswers(root), emptyAnswers());
		const a = emptyAnswers();
		a.rules.shop = { verdict: 'wrong', actual: '상점 있음' };
		a.runs['CHARGE:1'] = { deck: 'ok', floors: { '3': '팩 이상' } };
		writeAnswers(root, a, new Date('2026-12-16T00:00:00Z'));
		const raw = JSON.parse(readFileSync(answersPath(root), 'utf8')) as { savedAt: string };
		assert.equal(raw.savedAt, '2026-12-16T00:00:00.000Z');
		assert.deepEqual(readAnswers(root), a);
	});

	it('A 기록 읽기는 덱 키 모양을 막는다', () => {
		const root = mkdtempSync(join(tmpdir(), 'review-'));
		mkdirSync(join(root, 'var', 'sim', '1'), { recursive: true });
		writeFileSync(join(root, 'var', 'sim', '1', 'CHARGE.json'), '{"kind":"A"}');
		assert.deepEqual(readSimRun(root, 'CHARGE', 1), { kind: 'A' });
		assert.equal(readSimRun(root, '../x', 1), null);
		assert.equal(readSimRun(root, 'BURST', 1), null);
	});

	it('B 현황은 마지막 저장의 일치를 싣고 깨진 파일은 수만 센다', () => {
		const root = mkdtempSync(join(tmpdir(), 'review-'));
		const dir = join(root, 'var', 'play', '1');
		mkdirSync(dir, { recursive: true });
		const comparison = { packAgree: 10, packCounted: 15, giftAgree: 20, giftCounted: 46 };
		writeFileSync(join(dir, 'CHARGE-2026-12-01.json'), JSON.stringify({ comparison: { ...comparison, packAgree: 1 } }));
		writeFileSync(join(dir, 'CHARGE-2026-12-02.json'), JSON.stringify({ comparison }));
		writeFileSync(join(dir, 'BURST-2026-12-02.json'), '{깨짐');
		const rows = playRows(root, [{ key: 'CHARGE' }, { key: 'BURST' }, { key: 'BREATH' }], [1]);
		assert.deepEqual(rows, [
			{ deckKey: 'CHARGE', seed: 1, saved: 2, ...comparison },
			{ deckKey: 'BURST', seed: 1, saved: 1 },
			{ deckKey: 'BREATH', seed: 1, saved: 0 },
		]);
	});
});

it('resolveTokens — 상태 토큰은 한국어 이름으로, 모르는 토큰은 그대로', () => {
	const names = new Map([['Burst', '파열'], ['Laceration', '출혈']]);
	assert.equal(resolveTokens('[OnSucceedAttack] [Burst] 1 부여 // [Laceration] 2 부여', names), '[OnSucceedAttack] 파열 1 부여 // 출혈 2 부여');
});

it('evidenceLines · gateSettled — 거는 문장을 위로, 목록과 거는 문장이 다 있어야 묻지 않는다', () => {
	const lines = [
		{ where: '스킬 3', text: '대상의 파열 횟수 3당 피해량 +10%' },
		{ where: '스킬 1 · 코인 1', text: '[OnSucceedAttack] 파열 1 부여' },
	];
	const ev = evidenceLines(lines, 'BURST');
	assert.equal(ev[0]!.where, '스킬 1 · 코인 1');
	assert.equal(gateSettled({ gameList: true, evidence: ev, keyword: 'BURST' }), true);
	assert.equal(gateSettled({ gameList: false, evidence: ev, keyword: 'BURST' }), false);
	assert.equal(gateSettled({ gameList: true, evidence: ev.slice(1), keyword: 'BURST' }), false);
});
