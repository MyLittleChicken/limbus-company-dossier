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

	const floorRows = tableRows(md, '층별 선택');
	assert.equal(floorRows.length, w.floors);
	assert.deepEqual(floorRows.map((r) => r[0]), Array.from({ length: w.floors }, (_, n) => String(n + 1)));
	for (const r of floorRows) {
		assert.equal(r.length, 8, `열 수 ${r.join('|')}`);
		// 팩 「왜」 · 기프트 「왜」 — 고르지 않은 층도 까닭을 적는다
		assert.ok(r[3]!.length > 0, `${r[0]}층 팩 왜`);
		assert.ok(r[6]!.length > 0, `${r[0]}층 기프트 왜`);
	}
	assert.ok(md.includes('## 끝'), '끝 요약');
	return md;
}

test('기록: 가짜 세계 — 편성 12행 · 층 표 · 빈 「왜」 없음 · 경계 층 표기', () => {
	const w = fakeWorld();
	const md = checkRun(w, fakeDeck(w), 1);
	const rows = tableRows(md, '층별 선택');
	assert.ok(rows[1]![3]!.includes('후보 없음'));
	assert.ok(rows[3]![6]!.includes('기프트 후보 없음'));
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
	const md = indexMarkdown(results, runs);
	const rows = tableRows(md, '덱');
	assert.equal(rows.length, 28);
	assert.ok(md.includes(`](1/${decks[0]!.key}.md)`));
	assert.ok(md.includes(`](3/${decks[1]!.key}.md)`));
	for (const r of results) if ('infeasible' in r) assert.ok(md.includes(r.reason));
});
