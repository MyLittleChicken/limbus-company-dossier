/**
 * 런 진행 — 하드 거울 던전 0층(시작 기프트)부터 끝 층까지.
 *
 *   0층       시작 기프트 — 덱 키워드 최저 등급 후보 3 → 1
 *   1–15층    팩 후보 3 → 1, 그 팩에서 보상 `RULES.giftPicksPerFloor` 회(회마다 기프트 후보 3 → 1)
 *   집을 때마다 재료가 다 모인 레시피는 바로 합성한다(재료 소모 · `craft.ts`)
 *
 * 순수 함수다. 고르는 일만 `Chooser` 에 맡긴다 — 엔진(A)은 1위를, 사람 기록 재생(B)은
 * 적어 둔 id 를 돌려준다. 후보와 순위는 누가 고르든 같은 길로 낸다.
 */
import { autoFuse, type Fusion } from './craft';
import { offerGifts, offerPacks, offerStartGifts } from './offers';
import { rankGiftOffers, rankPackOffers, type GiftPick, type PackPick } from './rank';
import { RULES } from './rules';
import type { Deck } from './deck';
import type { World } from './world';

export type { GiftPick, PackPick } from './rank';
export type { Fusion } from './craft';

/** 보상 한 회 — 0층은 시작 기프트 한 회다 */
export interface GiftRound {
	offered: string[];
	ranking: GiftPick[];
	chosen: string | null;
	/** 이 회에 집은 뒤 자동 합성한 것 */
	fused?: Fusion[];
	/** 「기프트 후보 없음」 · 「선택 안 함」 */
	note?: string;
}

export interface FloorStep {
	/** 0 은 시작 기프트 */
	floor: number;
	offeredPacks: string[];
	packRanking: PackPick[];
	chosenPack: string | null;
	gifts: GiftRound[];
	/** 이 층을 마친 뒤 보유 — 얻은 순서(합성 재료는 빠지고 결과물이 붙는다) */
	heldAfter: string[];
	/** 「시작 기프트」 · 「후보 없음」 · 「선택 안 함」 · 「기프트 후보 없음」 */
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

/** 보상 한 회를 고르는 자리. 0층(시작 기프트)은 `packId` 가 null 이다 */
export interface GiftAt {
	floor: number;
	round: number;
	packId: string | null;
}

/**
 * 고르는 쪽. 각각 후보 중 하나의 id 를 돌려주거나, 고르지 않으면 null.
 * 후보 밖 id 를 돌려주면 `simulateRun` 이 멈춘다(조용히 넘기지 않는다).
 */
export interface Chooser {
	pickPack(step: { floor: number; offered: string[]; ranking: PackPick[] }): string | null;
	pickGift(step: GiftAt & { offered: string[]; ranking: GiftPick[] }): string | null;
}

/** 엔진 — 순위 1위 */
export function engineChooser(): Chooser {
	return {
		pickPack: ({ ranking }) => ranking[0]?.packId ?? null,
		pickGift: ({ ranking }) => ranking[0]?.giftId ?? null,
	};
}

/**
 * 적어 둔 선택을 재생한다(사람 기록 B). 기록에 없는 층 · 회는 고르지 않는다.
 * `gifts[r]` 이 null 이면 「그 회에 기프트를 안 골랐다」다. 0층의 `pack` 은 null 이다.
 */
export function scriptedChooser(
	choices: ReadonlyArray<{ floor: number; pack: string | null; gifts: ReadonlyArray<string | null> }>,
): Chooser {
	const byFloor = new Map(choices.map((c) => [c.floor, c]));
	return {
		pickPack: ({ floor }) => byFloor.get(floor)?.pack ?? null,
		pickGift: ({ floor, round }) => byFloor.get(floor)?.gifts[round] ?? null,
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

/** 걸은 한 층 — 순위 없이 무엇이 보였고 무엇을 골랐나 */
export interface WalkedFloor {
	floor: number;
	offeredPacks: string[];
	pack: string | null;
	rounds: Array<{ offered: string[]; chosen: string | null; fused: Fusion[]; note?: string }>;
	/** 마친 뒤 보유 */
	held: readonly string[];
	note?: string;
}

/**
 * 층을 걷는 쪽이 부르는 고리.
 *
 * `pickPack` 은 **후보가 비어도 부른다** — 멈출 기회를 주려고다. 빈 후보에서 id 를 돌려주면
 * `checkPick` 이 멈춘다. 고르는 쪽(엔진 · 재생)은 빈 후보면 묻지 말고 null 을 준다.
 * `pickGift` 는 **후보가 있을 때만** 부른다 — 후보가 비면 그 회부터 끝 회까지 다 빈다(보유가
 * 안 바뀌어 풀이 그대로다). 그 층은 「기프트 후보 없음」으로 마친다.
 */
export interface WalkHooks {
	pickPack(floor: number, offered: string[], held: readonly string[]): string | null | typeof STOP;
	pickGift(at: GiftAt, offered: string[], held: readonly string[]): string | null | typeof STOP;
	/** 기프트 하나를 집고 자동 합성까지 마쳤다 — 층을 마치기 전에도 부른다(B 화면의 합성 목록) */
	picked?(at: GiftAt, gift: string, fused: readonly Fusion[]): void;
	/** 한 층을 마쳤다(0층 포함) */
	floorDone?(f: WalkedFloor): void;
}

export type WalkEnd =
	| { stopped: false; held: string[] }
	| { stopped: true; stage: 'pack'; floor: number; held: string[]; offeredPacks: string[] }
	| ({ stopped: true; stage: 'gift'; held: string[]; offeredGifts: string[] } & GiftAt);

/**
 * 층 걸음 — **한 곳이다.** 시작 기프트 → (층마다) 팩 후보 → 팩 → (간 팩 기록) → 보상 3회(회마다
 * 후보 → 기프트 → 보유 → 자동 합성). `simulateRun`(순위 · 기록)과 B 플레이의 `playState`(순위 없이
 * 지금 자리까지)가 같이 쓴다.
 */
export function walkFloors(world: World, deck: Pick<Deck, 'keywords'>, seed: number, hooks: WalkHooks): WalkEnd {
	const visited = new Set<string>();
	const held: string[] = [];
	const keywords = deck.keywords;

	/** 보상 한 회. 멈추면 그 자리를 돌려준다 */
	const round = (at: GiftAt, offered: string[], out: WalkedFloor['rounds']): WalkEnd | null => {
		const gift = hooks.pickGift(at, offered, held);
		if (gift === STOP) return { stopped: true, stage: 'gift', ...at, held: [...held], offeredGifts: offered };
		checkPick(at.floor === 0 ? '시작 기프트' : `보상 ${at.round + 1}회 기프트`, at.floor, gift, offered);
		if (gift === null) {
			out.push({ offered, chosen: null, fused: [], note: '선택 안 함' });
			return null;
		}
		held.push(gift);
		const fused = autoFuse(world, held);
		out.push({ offered, chosen: gift, fused });
		hooks.picked?.(at, gift, fused);
		return null;
	};
	const done = (f: Omit<WalkedFloor, 'held'>) => hooks.floorDone?.({ ...f, held: [...held] });

	// 0층 — 시작 기프트
	{
		const offered = offerStartGifts(world, seed, keywords);
		const rounds: WalkedFloor['rounds'] = [];
		if (offered.length === 0) rounds.push({ offered, chosen: null, fused: [], note: '기프트 후보 없음' });
		else {
			const stop = round({ floor: 0, round: 0, packId: null }, offered, rounds);
			if (stop) return stop;
		}
		done({ floor: 0, offeredPacks: [], pack: null, rounds, note: '시작 기프트' });
	}

	for (let floor = 1; floor <= world.floors; floor++) {
		const offeredPacks = offerPacks(world, seed, floor, visited);
		const pack = hooks.pickPack(floor, offeredPacks, held);
		if (pack === STOP) return { stopped: true, stage: 'pack', floor, held: [...held], offeredPacks };
		checkPick('팩', floor, pack, offeredPacks);
		if (offeredPacks.length === 0) {
			// 그 층의 팩을 전부 앞에서 갔다 — 층을 비우고 이어 간다
			done({ floor, offeredPacks, pack: null, rounds: [], note: '후보 없음' });
			continue;
		}
		if (pack === null) {
			done({ floor, offeredPacks, pack: null, rounds: [], note: '선택 안 함' });
			continue;
		}
		visited.add(pack);

		const rounds: WalkedFloor['rounds'] = [];
		let note: string | undefined;
		for (let r = 0; r < RULES.giftPicksPerFloor; r++) {
			const offered = offerGifts(world, seed, floor, pack, r, new Set(held), keywords);
			if (offered.length === 0) {
				// 팩의 기프트가 전부 보유 · 합성 결과물이다 — 남은 회도 같다
				rounds.push({ offered, chosen: null, fused: [], note: '기프트 후보 없음' });
				note = r === 0 ? '기프트 후보 없음' : `보상 ${r + 1}회부터 기프트 후보 없음`;
				break;
			}
			const stop = round({ floor, round: r, packId: pack }, offered, rounds);
			if (stop) return stop;
		}
		done({ floor, offeredPacks, pack, rounds, ...(note ? { note } : {}) });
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
	// 이 층에서 센 순위 — 층을 마칠 때 걸음과 합친다
	let packRanking: PackPick[] = [];
	let giftRankings = new Map<number, GiftPick[]>();

	walkFloors(world, deck, seed, {
		pickPack(floor, offered, held) {
			if (offered.length === 0) return null;
			packRanking = rankPackOffers(world, deck, [...held], offered);
			return choose.pickPack({ floor, offered, ranking: packRanking });
		},
		pickGift(at, offered, held) {
			const ranking = rankGiftOffers(world, deck, [...held], at.packId, offered);
			giftRankings.set(at.round, ranking);
			return choose.pickGift({ ...at, offered, ranking });
		},
		floorDone(f) {
			steps.push({
				floor: f.floor,
				offeredPacks: f.offeredPacks,
				packRanking,
				chosenPack: f.pack,
				gifts: f.rounds.map((r, n) => ({
					offered: r.offered,
					ranking: giftRankings.get(n) ?? [],
					chosen: r.chosen,
					...(r.fused.length > 0 ? { fused: r.fused } : {}),
					...(r.note ? { note: r.note } : {}),
				})),
				heldAfter: [...f.held],
				...(f.note ? { note: f.note } : {}),
			});
			packRanking = [];
			giftRankings = new Map();
		},
	});

	return { kind, deckKey: deck.key, seed, difficulty: RULES.difficulty, steps };
}
