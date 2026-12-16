/**
 * 층마다 보이는 후보 — 시드로 정해진다.
 *
 * 같은 시드 · 같은 층 · 같은 visited(또는 보유)면 같은 후보다. 고른 쪽(엔진이든 사람이든)이
 * 달라 visited 가 갈리면 그 층부터 후보도 갈린다 — 그것이 실제 런과 같다.
 *
 * 기프트 후보는 **덱 키워드 기프트에 무게를 준다**(`RULES.keywordWeight`). 그래서 후보는 덱
 * 키워드에도 달렸다 — 같은 시드라도 덱이 다르면 다른 후보다.
 */
import { RULES, type Keyword } from './rules';
import { rngOf, sample, weightedSample } from './rng';
import type { World } from './world';

/** 그 층의 팩 중 안 간 것에서 최대 `count`(은총 반영, `runShape`) 개. 모자라면 있는 만큼, 없으면 [] */
export function offerPacks(world: World, seed: number, floor: number, visited: ReadonlySet<string>, count: number = RULES.packOffers): string[] {
	const pool = (world.floorPacks.get(floor) ?? []).filter((p) => !visited.has(p));
	return sample(pool, count, rngOf(seed, 'pack', floor));
}

/** 덱 키워드 기프트인가 — 기프트 키워드(`Vibration`)를 대문자로 맞춰 본다 */
export function isDeckKeyword(world: World, keywords: readonly Keyword[], giftId: string): boolean {
	const k = (world.gifts.get(giftId)?.keywordId ?? world.resultKeyword.get(giftId) ?? '').toUpperCase();
	return (keywords as readonly string[]).includes(k);
}

/** 후보 뽑기의 무게 — 덱 키워드 `RULES.keywordWeight`, 나머지 1. 팩 점수(기대 최고)도 이 무게를 쓴다 */
export function giftWeight(world: World, keywords: readonly Keyword[], giftId: string): number {
	return isDeckKeyword(world, keywords, giftId) ? RULES.keywordWeight : 1;
}

/** 그 팩에서 집을 수 있는 기프트 — 보유 · 합성에 써서 사라진 것(`held` 에 같이 넘긴다) · 합성 결과물(팩에서 못 집는다)은 뺀다 */
export function giftPool(world: World, packId: string, held: ReadonlySet<string>): string[] {
	return (world.packGifts.get(packId) ?? []).filter((g) => !held.has(g) && !world.fusionResults.has(g));
}

/**
 * 그 팩의 보상 `round` 회(0부터)의 기프트 후보 — 최대 `RULES.giftOffers` 개, 덱 키워드 가중
 * 비복원 표본. 남는 것이 없으면 [] 다.
 */
export function offerGifts(
	world: World,
	seed: number,
	floor: number,
	packId: string,
	round: number,
	held: ReadonlySet<string>,
	keywords: readonly Keyword[],
): string[] {
	return weightedSample(
		giftPool(world, packId, held),
		(g) => giftWeight(world, keywords, g),
		RULES.giftOffers,
		rngOf(seed, 'gift', floor, packId, round),
	);
}

/**
 * 시작 기프트(0층) 후보 — 고른 키워드의 시작 기프트 풀(`start_gift`) 중 아직 안 고른 것 전부(id 순).
 * 은총으로 여러 개 고르면 회마다 남은 것이 후보다.
 */
export function offerStartGifts(world: World, keyword: Keyword, picked: ReadonlySet<string>): string[] {
	return (world.startGifts.get(keyword) ?? []).filter((g) => !picked.has(g));
}

/** 팩 전용 · 합성 결과물이 아닌 기프트 중 조건에 맞는 것(id 순) — 은총이 주는 기프트의 풀 */
function freePool(world: World, unavailable: ReadonlySet<string>, ok: (g: { keywordId: string | null; tier: number | null }) => boolean): string[] {
	const exclusive = new Set([...world.exclusive].map((k) => k.split('|')[0]));
	return [...world.gifts]
		.filter(([id, g]) => !unavailable.has(id) && !exclusive.has(id) && !world.fusionResults.has(id) && ok(g))
		.map(([id]) => id)
		.sort();
}

const sameKeyword = (keywordId: string | null, k: Keyword) => (keywordId ?? '').toUpperCase() === k;

/** 「완전한 가능성」 — 고른 키워드의 3등급 기프트 중 고른다. 후보는 남은 것 전부 */
export function offerTier3Choice(world: World, keyword: Keyword, unavailable: ReadonlySet<string>): string[] {
	return freePool(world, unavailable, (g) => g.tier === 3 && sameKeyword(g.keywordId, keyword));
}

/** 층에 들어설 때 받는 무작위 기프트(`FloorGrant`) — 시드 · 층 · 몇 번째 받음으로 정해진다 */
export function grantGifts(
	world: World,
	seed: number,
	grant: { floor: number; tier: number; count: number; keyword: boolean },
	index: number,
	keyword: Keyword,
	unavailable: ReadonlySet<string>,
): string[] {
	const pool = freePool(world, unavailable, (g) => g.tier === grant.tier && (!grant.keyword || sameKeyword(g.keywordId, keyword)));
	return sample(pool, grant.count, rngOf(seed, 'grant', grant.floor, index));
}
