import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../../src/v2/generated/client.js';
import { NO_DB, canonicalReachable } from '../../src/v2/canonical/db-available.js';
import { loadWorld } from './world';
import { KEYWORDS } from './rules';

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
			identities: w.identities,
			recipes: w.data.recipes,
		});
	assert.equal(dump(again), dump(world!));
});
