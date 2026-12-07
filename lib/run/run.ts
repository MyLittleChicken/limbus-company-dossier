/**
 * 런 진행 — 하드 거울 던전 1층부터 끝 층까지, 층마다 팩 하나 · 기프트 하나를 고른다.
 *
 * 순수 함수다. 고르는 일만 `Chooser` 에 맡긴다 — 엔진(A)은 1위를, 사람 기록 재생(B)은
 * 적어 둔 id 를 돌려준다. 후보와 순위는 누가 고르든 같은 길로 낸다.
 *
 * 합성은 일어나지 않는다 — 보유는 고른 기프트뿐이고, 합성은 「재료가 얼마나 모였나」로만
 * 점수와 근거에 들어간다.
 */
import { offerGifts, offerPacks } from './offers';
import { rankGiftOffers, rankPackOffers, type GiftPick, type PackPick } from './rank';
import { RULES } from './rules';
import type { Deck } from './deck';
import type { World } from './world';

export type { GiftPick, PackPick } from './rank';

export interface FloorStep {
	floor: number;
	offeredPacks: string[];
	packRanking: PackPick[];
	chosenPack: string | null;
	offeredGifts: string[];
	giftRanking: GiftPick[];
	chosenGift: string | null;
	/** 이 층을 마친 뒤 보유 — 얻은 순서 */
	heldAfter: string[];
	/** 「후보 없음」 · 「기프트 후보 없음」 · 「선택 안 함」 */
	note?: string;
}

export interface RunRecord {
	kind: 'A' | 'B';
	deckKey: string;
	seed: number;
	difficulty: 'hard';
	steps: FloorStep[];
	/** A 기록에는 넣지 않는다 — 바이트 단위 결정성 */
	createdAt?: string;
}

/**
 * 고르는 쪽. 각각 후보 중 하나의 id 를 돌려주거나, 고르지 않으면 null.
 * 후보 밖 id 를 돌려주면 `simulateRun` 이 멈춘다(조용히 넘기지 않는다).
 */
export interface Chooser {
	pickPack(step: { floor: number; offered: string[]; ranking: PackPick[] }): string | null;
	pickGift(step: { floor: number; packId: string; offered: string[]; ranking: GiftPick[] }): string | null;
}

/** 엔진 — 순위 1위 */
export function engineChooser(): Chooser {
	return {
		pickPack: ({ ranking }) => ranking[0]?.packId ?? null,
		pickGift: ({ ranking }) => ranking[0]?.giftId ?? null,
	};
}

/**
 * 적어 둔 선택을 재생한다(사람 기록 B). 기록에 없는 층은 고르지 않는다.
 * `gift: null` 은 「그 층에서 기프트를 안 골랐다」다.
 */
export function scriptedChooser(choices: ReadonlyArray<{ floor: number; pack: string | null; gift: string | null }>): Chooser {
	const byFloor = new Map(choices.map((c) => [c.floor, c]));
	return {
		pickPack: ({ floor }) => byFloor.get(floor)?.pack ?? null,
		pickGift: ({ floor }) => byFloor.get(floor)?.gift ?? null,
	};
}

/** 후보 밖 id 는 조용히 넘기지 않는다 */
export function checkPick(kind: string, floor: number, id: string | null, offered: readonly string[]): void {
	if (id !== null && !offered.includes(id)) {
		throw new Error(`${floor}층 ${kind} ${id} 는 후보(${offered.join(', ')})에 없다`);
	}
}

/** 걸음을 여기서 멈춘다 — 그 층의 지금 단계 후보를 돌려받는다(B 플레이가 지금 층을 물을 때) */
export const STOP: unique symbol = Symbol('멈춤');

/**
 * 층을 걷는 쪽이 부르는 고리. **후보가 비어도 부른다** — 멈출 기회를 주려고다. 빈 후보에서
 * id 를 돌려주면 `checkPick` 이 멈춘다. 고르는 쪽(엔진 · 재생)은 빈 후보면 묻지 말고 null 을 준다.
 */
export interface WalkHooks {
	pickPack(floor: number, offered: string[], held: readonly string[]): string | null | typeof STOP;
	pickGift(floor: number, packId: string, offered: string[], held: readonly string[]): string | null | typeof STOP;
	/** 한 층을 마쳤다. `held` 는 마친 뒤 보유. `note` 는 「후보 없음」 · 「선택 안 함」 · 「기프트 후보 없음」 · 「기프트 선택 안 함」 */
	floorDone?(f: { floor: number; pack: string | null; gift: string | null; held: readonly string[]; note?: string }): void;
}

export type WalkEnd =
	| { stopped: false; held: string[] }
	| { stopped: true; stage: 'pack'; floor: number; held: string[]; offeredPacks: string[] }
	| { stopped: true; stage: 'gift'; floor: number; held: string[]; packId: string; offeredGifts: string[] };

/**
 * 층 걸음 — **한 곳이다.** 후보 → 팩 → (간 팩 기록) → 기프트 후보(보유 · 합성 결과물 밖) → 기프트
 * → 보유. `simulateRun`(순위 · 기록)과 B 플레이의 `playState`(순위 없이 지금 층까지)가 같이 쓴다.
 */
export function walkFloors(world: World, seed: number, hooks: WalkHooks): WalkEnd {
	const visited = new Set<string>();
	const held: string[] = [];
	const done = (floor: number, pack: string | null, gift: string | null, note?: string) =>
		hooks.floorDone?.({ floor, pack, gift, held, ...(note ? { note } : {}) });

	for (let floor = 1; floor <= world.floors; floor++) {
		const offeredPacks = offerPacks(world, seed, floor, visited);
		const pack = hooks.pickPack(floor, offeredPacks, held);
		if (pack === STOP) return { stopped: true, stage: 'pack', floor, held: [...held], offeredPacks };
		checkPick('팩', floor, pack, offeredPacks);
		if (offeredPacks.length === 0) {
			// 그 층의 팩을 전부 앞에서 갔다 — 층을 비우고 이어 간다
			done(floor, null, null, '후보 없음');
			continue;
		}
		if (pack === null) {
			done(floor, null, null, '선택 안 함');
			continue;
		}
		visited.add(pack);

		const offeredGifts = offerGifts(world, seed, floor, pack, new Set(held));
		const gift = hooks.pickGift(floor, pack, offeredGifts, held);
		if (gift === STOP) return { stopped: true, stage: 'gift', floor, held: [...held], packId: pack, offeredGifts };
		checkPick('기프트', floor, gift, offeredGifts);
		if (offeredGifts.length === 0) {
			// 팩의 기프트가 전부 보유 · 합성 결과물이다
			done(floor, pack, null, '기프트 후보 없음');
			continue;
		}
		if (gift === null) {
			done(floor, pack, null, '기프트 선택 안 함');
			continue;
		}
		held.push(gift);
		done(floor, pack, gift);
	}
	return { stopped: false, held };
}

export function simulateRun(
	world: World,
	deck: Deck,
	seed: number,
	choose: Chooser,
	kind: RunRecord['kind'] = 'A',
): RunRecord {
	const steps: FloorStep[] = [];
	let step!: FloorStep;

	walkFloors(world, seed, {
		pickPack(floor, offeredPacks, held) {
			step = {
				floor,
				offeredPacks,
				packRanking: [],
				chosenPack: null,
				offeredGifts: [],
				giftRanking: [],
				chosenGift: null,
				heldAfter: [],
			};
			steps.push(step);
			if (offeredPacks.length === 0) return null;
			step.packRanking = rankPackOffers(world, deck, [...held], offeredPacks);
			return choose.pickPack({ floor, offered: offeredPacks, ranking: step.packRanking });
		},
		pickGift(floor, packId, offeredGifts, held) {
			step.offeredGifts = offeredGifts;
			if (offeredGifts.length === 0) return null;
			step.giftRanking = rankGiftOffers(world, deck, [...held], packId, offeredGifts);
			return choose.pickGift({ floor, packId, offered: offeredGifts, ranking: step.giftRanking });
		},
		floorDone({ pack, gift, held, note }) {
			step.chosenPack = pack;
			step.chosenGift = gift;
			step.heldAfter = [...held];
			if (note) step.note = note;
		},
	});

	return { kind, deckKey: deck.key, seed, difficulty: RULES.difficulty, steps };
}
