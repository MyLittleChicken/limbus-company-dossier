import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld, type World, type IdentityInfo } from './world';
import { buildDeck, allDeckSpecs, deckKey, type Deck } from './deck';
import { KEYWORDS, RULES, type Keyword } from './rules';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };
const world = DB.skip === false ? await loadWorld() : null;

/** deck.ts 가 읽는 필드(identities)만 가진 고정 세계 */
function fakeWorld(identities: IdentityInfo[]): World {
	return { identities } as unknown as World;
}
function ident(id: string, sinnerId: number, tag: Keyword[], strength: number, strengthMeasured = true): IdentityInfo {
	return { id, sinnerId, name: `「${id}」`, tag, strength, strengthMeasured };
}

test('덱 사양: 단일 7 + 듀얼 21 = 28, 키 규칙', () => {
	const specs = allDeckSpecs();
	assert.equal(specs.length, 28);
	assert.equal(specs.filter((s) => s.length === 1).length, 7);
	assert.equal(specs.filter((s) => s.length === 2).length, 21);
	assert.equal(new Set(specs.map(deckKey)).size, 28);
	assert.equal(deckKey(['CHARGE', 'VIBRATION']), 'VIBRATION+CHARGE');
	assert.equal(deckKey(['VIBRATION']), 'VIBRATION');
});

test('덱: 게이트 불가 쌍은 infeasible 과 이유', () => {
	// 진동 부여 인격 2 · 충전 부여 인격 1 뿐인 세계 — 12 수감자는 채워진다
	const ids: IdentityInfo[] = [];
	for (let s = 1; s <= 12; s++) {
		const tag: Keyword[] = s <= 2 ? ['VIBRATION'] : s === 3 ? ['CHARGE'] : [];
		ids.push(ident(`I${String(s).padStart(2, '0')}`, s, tag, 50 + s));
	}
	const r = buildDeck(fakeWorld(ids), ['VIBRATION', 'CHARGE']);
	assert.ok('infeasible' in r);
	if ('infeasible' in r) {
		assert.equal(r.key, 'VIBRATION+CHARGE');
		assert.ok(r.reason.length > 0);
	}
});

test('덱: 고정 세계 — 체급 합 최대 · 동점 id 오름차순 · 노트', () => {
	const ids: IdentityInfo[] = [];
	for (let s = 1; s <= 12; s++) {
		// 수감자마다 부여 인격 하나(체급 낮음) · 범용 인격 하나(체급 높음)
		ids.push(ident(`A${String(s).padStart(2, '0')}`, s, ['VIBRATION'], 10 + s));
		ids.push(ident(`B${String(s).padStart(2, '0')}`, s, [], 80, s !== 1));
	}
	const r = buildDeck(fakeWorld(ids), ['VIBRATION']) as Deck;
	assert.equal(r.slots.length, 12);
	const deployed = r.slots.slice(0, 7);
	// 부여 5 는 체급 큰 쪽 5명(A12..A08), 나머지 2 는 범용(동점 → B01, B02)
	assert.deepEqual(deployed.filter((s) => s.role === 'gate').map((s) => s.identityId).sort(), ['A08', 'A09', 'A10', 'A11', 'A12']);
	assert.deepEqual(deployed.filter((s) => s.role === 'free').map((s) => s.identityId).sort(), ['B01', 'B02']);
	assert.equal(r.gate.VIBRATION, 5);
	assert.deepEqual(r.squad.field, deployed.map((s) => s.identityId));
	assert.equal(r.squad.roster.length, 12);
	assert.ok(r.slots.slice(7).every((s) => s.role === 'backup'));
	assert.ok(r.slots[0]!.note.includes('진동 부여') && r.slots[0]!.note.includes('게이트 자리'));
	assert.ok(r.slots.find((s) => s.role === 'free')!.note.includes('자유 슬롯'));
	assert.ok(r.slots.find((s) => s.identityId === 'B01')!.note.includes('체급 미측정(중앙값)'));
	assert.equal(r.label, '「진동」');
});

test('덱: 대기 5 — 덱 키워드 부여 수감자 먼저(체급순), 그다음 범용', () => {
	// 수감자 1–5: 진동 부여(체급 60–64) · 6–12: 범용(체급 90)과 부여(체급 20) 둘씩
	const ids: IdentityInfo[] = [];
	for (let s = 1; s <= 5; s++) ids.push(ident(`V${s}`, s, ['VIBRATION'], 60 + s));
	for (let s = 6; s <= 12; s++) {
		ids.push(ident(`G${String(s).padStart(2, '0')}`, s, [], 90));
		if (s >= 11) ids.push(ident(`K${s}`, s, ['VIBRATION'], 20 + s));
	}
	const r = buildDeck(fakeWorld(ids), ['VIBRATION']) as Deck;
	const backup = r.slots.slice(RULES.fieldSize);
	// 출격 — 부여 V1–V5 + 범용 2(G06 · G07). 남은 수감자 8–12 중 11 · 12 는 부여 인격이 있다
	assert.deepEqual(backup.map((s) => s.identityId), ['K12', 'K11', 'G08', 'G09', 'G10']);
	assert.deepEqual(backup[0]!.grants, ['VIBRATION']);
	assert.ok(backup[0]!.note.includes('진동 부여'), backup[0]!.note);
	assert.deepEqual(backup[2]!.grants, []);
});

test('덱: 전 사양 구조 불변식 (실 DB)', DB, () => {
	for (const spec of allDeckSpecs()) {
		const r = buildDeck(world!, spec);
		assert.equal(r.key, deckKey(spec));
		if ('infeasible' in r) continue;
		assert.equal(r.slots.length, RULES.fieldSize + RULES.backupSize);
		assert.equal(new Set(r.slots.map((s) => s.sinnerId)).size, 12);
		const dep = r.slots.slice(0, RULES.fieldSize);
		const has = (k: Keyword) => dep.filter((s) => s.grants.includes(k)).length;
		if (spec.length === 1) assert.ok(has(spec[0]!) >= RULES.singleGate, r.key);
		else {
			assert.ok(has(spec[0]!) >= RULES.dualEach && has(spec[1]!) >= RULES.dualEach, r.key);
			assert.ok(dep.filter((s) => spec.some((k) => s.grants.includes(k))).length >= RULES.dualUnion, r.key);
		}
		for (const s of r.slots) if (s.role === 'gate') assert.ok(spec.some((k) => s.grants.includes(k)));
		for (const k of spec) assert.equal(r.gate[k], has(k));
	}
});

test('덱: 단일 진동 덱 (실 DB) · 결정성', DB, () => {
	const r = buildDeck(world!, ['VIBRATION']);
	assert.ok(!('infeasible' in r));
	const d = r as Deck;
	assert.equal(d.slots.length, 12);
	assert.equal(new Set(d.slots.map((s) => s.sinnerId)).size, 12);
	assert.ok(d.slots.slice(0, 7).filter((s) => s.grants.includes('VIBRATION')).length >= 5);
	assert.deepEqual(buildDeck(world!, ['VIBRATION']), r);
	assert.ok(KEYWORDS.length === 7);
});
