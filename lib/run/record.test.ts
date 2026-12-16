import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld, type World } from './world';
import { allDeckSpecs, buildDeck, type Deck, type DeckResult } from './deck';
import { engineChooser, simulateRun } from './run';
import { indexMarkdown, runToMarkdown } from './record';
import { fakeDeck, fakeWorld } from './fake-world';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

/** `## 제목` 아래 첫 표의 본문 행(머리 · 구분 행 뺌) */
function tableRows(md: string, heading: string): string[][] {
	const at = md.indexOf(`## ${heading}`);
	assert.ok(at >= 0, `${heading} 절이 없다`);
	const lines = md.slice(at).split('\n');
	const start = lines.findIndex((l) => l.startsWith('|'));
	const rows: string[][] = [];
	for (const l of lines.slice(start + 2)) {
		if (!l.startsWith('|')) break;
		rows.push(l.slice(1, -1).split(' | ').map((c) => c.trim()));
	}
	return rows;
}

function checkRun(w: World, deck: Deck, seed: number): string {
	const run = simulateRun(w, deck, seed, engineChooser());
	const md = runToMarkdown(w, deck, run);
	assert.ok(md.startsWith(`# ${deck.label}`), '머리');
	assert.ok(md.includes(`시드 ${seed}`) && md.includes('hard'));

	const deckRows = tableRows(md, '편성');
	assert.equal(deckRows.length, 12);
	assert.deepEqual(deckRows.map((r) => r[0]), Array.from({ length: 12 }, (_, n) => String(n + 1)));

	assert.ok(md.includes('상점 구매 미모형'), '규칙 가정');
	assert.ok(md.includes('설정: 은총 없음 · 시작 키워드'), '설정');
	const floorRows = tableRows(md, '층별 선택');
	// 0층(시작 기프트) 부터 끝 층까지 빠짐없이
	assert.deepEqual([...new Set(floorRows.map((r) => r[0]))], Array.from({ length: w.floors + 1 }, (_, n) => String(n)));
	assert.equal(floorRows[0]![1], '시작 기프트');
	for (const r of floorRows) {
		assert.equal(r.length, 6, `열 수 ${r.join('|')}`);
		// 「왜」 — 고르지 않은 자리도 까닭을 적는다
		assert.ok(r[4]!.length > 0 && r[4] !== '—', `${r[0]}층 ${r[1]} 왜`);
	}
	// 층마다 팩 한 행(0층 빼고)
	for (let f = 1; f <= w.floors; f++) assert.equal(floorRows.filter((r) => r[0] === String(f) && r[1] === '팩').length, 1, `${f}층 팩 행`);
	// 보유 수는 기록과 같다 — 층의 마지막 행
	for (const s of run.steps) assert.equal(floorRows.filter((r) => r[0] === String(s.floor)).at(-1)![5], String(s.heldAfter.length), `${s.floor}층 보유 수`);
	assert.ok(md.includes('## 끝'), '끝 요약');
	return md;
}

test('기록: 가짜 세계 — 편성 12행 · 층 표 · 빈 「왜」 없음 · 경계 층 · 합성 행', () => {
	const w = fakeWorld();
	const md = checkRun(w, fakeDeck(w), 1);
	const rows = tableRows(md, '층별 선택');
	assert.ok(rows.find((r) => r[0] === '2' && r[1] === '팩')![4]!.includes('후보 없음'));
	assert.ok(rows.find((r) => r[0] === '4' && r[1] === '보상 1')![4]!.includes('기프트 후보 없음'));
	const fused = rows.find((r) => r[1] === '상점 합성')!;
	assert.equal(fused[0], '3');
	assert.equal(fused[3], '진동 결과');
	assert.ok(fused[4]!.includes('진동 재료 + 파열 재료 소모'), fused[4]);
	assert.match(md, /합성 1회/);
	assert.match(md, /\| 진동 결과 \| 진동 \| 4등급 \| 3층 상점 합성 \|/);
});

test('기록: 실 DB 진동 덱 시드 1 — 1–15층', DB, () => {
	const d = buildDeck(world!, ['VIBRATION']);
	assert.ok(!('infeasible' in d));
	checkRun(world!, d as Deck, 1);
});

test('기록: 목차 — 28덱 · 시드별 링크 · 불가 덱은 까닭', DB, () => {
	const results: DeckResult[] = allDeckSpecs().map((k) => buildDeck(world!, k));
	const decks = results.filter((d): d is Deck => !('infeasible' in d)).slice(0, 2);
	const runs = decks.flatMap((d) => [1, 2, 3].map((s) => simulateRun(world!, d, s, engineChooser())));
	const md = indexMarkdown(world!, results, runs);
	const rows = tableRows(md, '덱');
	assert.equal(rows.length, 28);
	assert.ok(md.includes(`](1/${decks[0]!.key}.md)`));
	assert.ok(md.includes(`](3/${decks[1]!.key}.md)`));
	for (const r of results) if ('infeasible' in r) assert.ok(md.includes(r.reason));
});
