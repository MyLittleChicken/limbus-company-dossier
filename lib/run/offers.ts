/**
 * 층마다 보이는 후보 — 시드로 정해진다.
 *
 * 같은 시드 · 같은 층 · 같은 visited(또는 보유)면 같은 후보다. 고른 쪽(엔진이든 사람이든)이
 * 달라 visited 가 갈리면 그 층부터 후보도 갈린다 — 그것이 실제 런과 같다.
 */
import { RULES } from './rules';
import { rngOf, sample } from './rng';
import type { World } from './world';

/** 그 층의 팩 중 안 간 것에서 최대 `RULES.packOffers` 개. 모자라면 있는 만큼, 없으면 [] */
export function offerPacks(world: World, seed: number, floor: number, visited: ReadonlySet<string>): string[] {
	const pool = (world.floorPacks.get(floor) ?? []).filter((p) => !visited.has(p));
	return sample(pool, RULES.packOffers, rngOf(seed, 'pack', floor));
}

/**
 * 그 팩의 기프트 중 최대 `RULES.giftOffers` 개.
 * 보유한 것과 합성 결과물(팩에서 못 집는다)은 뺀다. 남는 것이 없으면 [] 다.
 */
export function offerGifts(
	world: World,
	seed: number,
	floor: number,
	packId: string,
	held: ReadonlySet<string>,
): string[] {
	const pool = (world.packGifts.get(packId) ?? []).filter((g) => !held.has(g) && !world.fusionResults.has(g));
	return sample(pool, RULES.giftOffers, rngOf(seed, 'gift', floor, packId));
}
