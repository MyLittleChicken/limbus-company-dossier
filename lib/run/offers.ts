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

/** 그 층의 팩 중 안 간 것에서 최대 `RULES.packOffers` 개. 모자라면 있는 만큼, 없으면 [] */
export function offerPacks(world: World, seed: number, floor: number, visited: ReadonlySet<string>): string[] {
	const pool = (world.floorPacks.get(floor) ?? []).filter((p) => !visited.has(p));
	return sample(pool, RULES.packOffers, rngOf(seed, 'pack', floor));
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

/** 그 팩에서 집을 수 있는 기프트 — 보유 · 합성 결과물(팩에서 못 집는다)은 뺀다 */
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
 * 시작 기프트(0층) 후보 — 덱 키워드 · 어느 팩 전용도 아님 · 합성 결과물 아님 · 등급이 있는 것 중
 * **가장 낮은 등급**에서 `RULES.startGiftOffers` 개. 보유와 무관하다(런의 첫 걸음).
 */
export function offerStartGifts(world: World, seed: number, keywords: readonly Keyword[]): string[] {
	const exclusive = new Set([...world.exclusive].map((k) => k.split('|')[0]));
	const pool = [...world.gifts]
		.filter(
			([id, g]) =>
				g.tier !== null && !exclusive.has(id) && !world.fusionResults.has(id) && isDeckKeyword(world, keywords, id),
		)
		.map(([id, g]) => ({ id, tier: g.tier! }));
	if (pool.length === 0) return [];
	const low = Math.min(...pool.map((g) => g.tier));
	return sample(
		pool.filter((g) => g.tier === low).map((g) => g.id),
		RULES.startGiftOffers,
		rngOf(seed, 'start'),
	);
}
