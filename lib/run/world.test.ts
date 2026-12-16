import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld } from './world';
import { GRACE_EFFECTS, KEYWORDS } from './rules';

const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });
const DB = { skip: (await canonicalReachable(prisma)) ? false : NO_DB };

const world = DB.skip === false ? await loadWorld() : null;

test('세계: 15층, 모든 층에 팩', DB, () => {
	assert.equal(world!.floors, 15);
	for (let f = 1; f <= 15; f++) assert.ok(world!.floorPacks.get(f)!.length > 0, `${f}층`);
});

test('세계: 인격 195 · 체급 전부 측정', DB, () => {
	assert.equal(world!.identities.length, 195);
	assert.equal(world!.identities.filter((i) => i.strengthMeasured).length, 195);
});

test('세계: 키워드별 부여 인격 수가 실측과 같다', DB, () => {
	const expected = { COMBUSTION: 28, LACERATION: 53, VIBRATION: 36, BURST: 50, SINKING: 32, BREATH: 41, CHARGE: 25 };
	for (const k of KEYWORDS) {
		assert.equal(world!.identities.filter((i) => i.tag.includes(k)).length, expected[k], k);
	}
});

test('세계: 합성 결과물 · 이름 · 결정성', DB, () => {
	assert.ok(world!.fusionResults.size > 0);
	for (const id of world!.fusionResults) assert.ok(world!.resultNames.get(id), `결과물 ${id} 이름`);
	assert.ok(world!.identities.every((i) => i.name.length > 0));
	assert.ok(world!.identities.some((i) => /^「.+ .+」$/.test(i.name)));
});

test('세계: 기프트 효과 글 — 도감 상세와 같은 0단계 desc, 서식 태그 없음 · 던전 버전', DB, () => {
	const ids = [...world!.gifts.keys(), ...world!.fusionResults];
	const have = ids.filter((id) => world!.giftEffects.has(id));
	// 거의 전부 글이 있다(desc 가 비는 기프트만 빠진다)
	assert.ok(have.length >= ids.length * 0.95, `${have.length}/${ids.length}`);
	for (const id of have) {
		const t = world!.giftEffects.get(id)!;
		assert.ok(t.length > 0 && !/<\/?[a-zA-Z][^<>]*>/.test(t), id);
	}
	// 9066 네뷸라이저 — 한국어 글
	assert.match(world!.giftEffects.get('9066') ?? '', /호흡/);
	assert.match(world!.dungeonVersion, /^MD\d+$/);
});

test('세계: 인격 tag 는 KEYWORDS 순이다', DB, () => {
	for (const i of world!.identities) {
		const idx = i.tag.map((k) => KEYWORDS.indexOf(k));
		assert.deepEqual(idx, [...idx].sort((a, b) => a - b), i.id);
	}
});

test('세계: 두 번 적재하면 같은 구조다', DB, async () => {
	const again = await loadWorld();
	const dump = (w: NonNullable<typeof world>) =>
		JSON.stringify({
			floors: w.floors,
			floorPacks: [...w.floorPacks],
			packGifts: [...w.packGifts],
			gifts: [...w.gifts],
			packNames: [...w.packNames],
			exclusive: [...w.exclusive].sort(),
			fusionResults: [...w.fusionResults].sort(),
			resultKeyword: [...w.resultKeyword],
			resultNames: [...w.resultNames],
			giftEffects: [...w.giftEffects],
			dungeonVersion: w.dungeonVersion,
			identities: w.identities,
			recipes: w.data.recipes,
		});
	assert.equal(dump(again), dump(world!));
});

test('세계: 시작 기프트 풀은 키워드마다 2등급 3개 · 은총 효과 표는 DB 원문과 맞다', DB, async () => {
	for (const k of KEYWORDS) {
		const pool = world!.startGifts.get(k) ?? [];
		assert.equal(pool.length, 3, k);
		for (const id of pool) assert.equal(world!.gifts.get(id)?.tier, 2, `${k} ${id}`);
	}
	const rows = await prisma.$queryRawUnsafe<Array<{ id: string; descs: unknown }>>(
		`select grace_id as id, descs from canonical.grace_text where locale = 'en'`,
	);
	const text = new Map(rows.map((r) => [r.id, JSON.stringify(r.descs)]));
	for (const [id, g] of Object.entries(GRACE_EFFECTS)) {
		const t = text.get(id);
		assert.ok(t, `${id} 가 DB 에 없다`);
		const levels = JSON.parse(t) as unknown[][];
		assert.equal(levels.length, g.levels.length, id);
		g.levels.forEach((e, n) => {
			const line = JSON.stringify(levels[n]);
			if (e.packOffers) assert.ok(line.includes(`Theme Pack Selection +${e.packOffers}`), `${id} ${n + 1} 팩`);
			if (e.startPicks) assert.ok(line.includes(`Starting E.G.O Gift Choice +${e.startPicks}`), `${id} ${n + 1} 시작`);
			if (e.chooseTier3) assert.ok(line.includes(`gain ${e.chooseTier3} Tier 3 E.G.O Gift(s) of your choice`), `${id} ${n + 1} 3등급`);
			for (const gift of e.gifts ?? []) assert.ok(line.includes(`giftname:${gift}`), `${id} ${n + 1} ${gift}`);
			for (const gr of e.grants ?? []) assert.ok(line.includes(`Floor ${gr.floor}`) && line.includes(`Tier ${gr.tier}`), `${id} ${n + 1} ${gr.floor}층`);
		});
	}
	// 범용 키워드 기프트 원천 — 이름이 맞다
	for (const [id, name] of Object.entries({ '9059': '한겨울 밤의 악몽', '9095': '고장난 나침반', '9410': '서릿발 발자국' })) {
		const row = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
			`select name from canonical.gift_stage_text where gift_id = $1 and level = 0 and locale = 'ko'`,
			id,
		);
		assert.equal(row[0]?.name, name, id);
	}
});
