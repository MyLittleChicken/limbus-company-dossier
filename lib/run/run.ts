/**
 * 런 진행 — 하드 거울 던전 0층(시작)부터 끝 층까지. 설정(`RunConfig` — 은총 · 시작 키워드)이 모양을 정한다.
 *
 *   0층       은총 기프트(받음) → 시작 기프트(고른 키워드의 시작 풀에서 `startPicks` 회) → 3등급 고르기(은총)
 *   1–15층    들어설 때 은총 기프트(받음) → 팩 후보 → 팩 → 보상 회(회마다 기프트 후보 3 → 1).
 *             **마지막 회는 보스 보상이고 그 직전에 상점이 있다** — 합성은 상점에서만 한다(되는 대로 전부,
 *             재료 소모). 합성에 쓴 재료는 다시 후보로 안 나온다
 *
 * 순수 함수다. 고르는 일만 `Chooser` 에 맡긴다 — 엔진(A)은 1위를, 사람 기록 재생(B)은
 * 적어 둔 id 를 돌려준다. 후보와 순위는 누가 고르든 같은 길로 낸다.
 */
import { autoFuse, type Fusion } from './craft';
import { grantGifts, offerGifts, offerPacks, offerStartGifts, offerTier3Choice } from './offers';
import { rankGiftOffers, rankPackOffers, type GiftPick, type PackPick } from './rank';
import { NO_GRACE, RULES, runShape, type Keyword, type RunConfig } from './rules';
import type { Deck } from './deck';
import type { World } from './world';

export type { GiftPick, PackPick } from './rank';
export type { Fusion } from './craft';

/** 고르는 자리의 종류 — 시작 기프트 · 3등급 고르기(은총) · 보상 · 보스 보상 */
export type RoundKind = 'start' | 'tier3' | 'reward' | 'boss';

/** 보상 한 회 — 0층은 시작 기프트 한 회다 */
export interface GiftRound {
	offered: string[];
	ranking: GiftPick[];
	chosen: string | null;
	kind: RoundKind;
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
	/** 들어설 때 받은 기프트(은총) */
	granted?: string[];
	/** 보스 직전 상점에서 합성한 것(1층부터, 없으면 []) */
	shop?: Fusion[];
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
	/** 은총 · 시작 키워드(엔진이 골랐으면 그 값) */
	config: ResolvedConfig;
	steps: FloorStep[];
	/** A 기록에는 넣지 않는다 — 바이트 단위 결정성 */
	createdAt?: string;
}

/** 보상 한 회를 고르는 자리. 0층(시작 기프트)은 `packId` 가 null 이다 */
export interface GiftAt {
	floor: number;
	round: number;
	packId: string | null;
	kind: RoundKind;
}

/** 시작 키워드까지 정해진 설정 */
export type ResolvedConfig = RunConfig & { startKeyword: Keyword };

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
	rounds: Array<{ offered: string[]; chosen: string | null; kind: RoundKind; note?: string }>;
	granted: string[];
	/** 상점 합성 — 0층은 null(상점 없음) */
	shop: Fusion[] | null;
	/** 마친 뒤 보유 */
	held: readonly string[];
	note?: string;
}

/**
 * 층을 걷는 쪽이 부르는 고리.
 *
 * `pickPack` 은 **후보가 비어도 부른다** — 멈출 기회를 주려고다. 빈 후보에서 id 를 돌려주면
 * `checkPick` 이 멈춘다. 고르는 쪽(엔진 · 재생)은 빈 후보면 묻지 말고 null 을 준다.
 * `pickGift` 는 **후보가 있을 때만** 부른다. 보상 후보가 비면 그 층 남은 보상 회는 건너뛴다
 * (상점은 그래도 들른다).
 */
export interface WalkHooks {
	pickPack(floor: number, offered: string[], held: readonly string[], gone: ReadonlySet<string>): string | null | typeof STOP;
	pickGift(at: GiftAt, offered: string[], held: readonly string[]): string | null | typeof STOP;
	/** 기프트 하나를 집었다 */
	picked?(at: GiftAt, gift: string): void;
	/** 은총 기프트를 받았다(받은 것이 있을 때만) — 층을 마치기 전에 부른다 */
	granted?(floor: number, gifts: readonly string[]): void;
	/** 상점에서 합성했다(빈 합성도 부른다) */
	shop?(floor: number, fused: readonly Fusion[]): void;
	/** 한 층을 마쳤다(0층 포함) */
	floorDone?(f: WalkedFloor): void;
}

export type WalkEnd =
	| { stopped: false; held: string[] }
	| { stopped: true; stage: 'pack'; floor: number; held: string[]; offeredPacks: string[] }
	| ({ stopped: true; stage: 'gift'; held: string[]; offeredGifts: string[] } & GiftAt);

const ROUND_LABEL: Record<RoundKind, string> = { start: '시작 기프트', tier3: '3등급 고르기', reward: '보상', boss: '보스 보상' };

/**
 * 층 걸음 — **한 곳이다.** `simulateRun`(순위 · 기록)과 B 플레이의 `playState`(순위 없이 지금 자리까지)가
 * 같이 쓴다. 설정은 시작 키워드까지 정해져 와야 한다(`resolveConfig`).
 */
export function walkFloors(world: World, deck: Pick<Deck, 'keywords'>, seed: number, hooks: WalkHooks, config: ResolvedConfig): WalkEnd {
	const shape = runShape(config);
	const keyword = config.startKeyword;
	const visited = new Set<string>();
	const held: string[] = [];
	/** 합성에 써서 사라진 것 — 다시 안 나온다 */
	const gone = new Set<string>();
	const unavailable = () => new Set([...held, ...gone]);
	const keywords = deck.keywords;

	/** 고르는 한 회. 멈추면 그 자리를 돌려준다 */
	const round = (at: GiftAt, offered: string[], out: WalkedFloor['rounds']): WalkEnd | null => {
		const gift = hooks.pickGift(at, offered, held);
		if (gift === STOP) return { stopped: true, stage: 'gift', ...at, held: [...held], offeredGifts: offered };
		const label = at.kind === 'reward' ? `보상 ${at.round + 1}회 기프트` : ROUND_LABEL[at.kind];
		checkPick(label, at.floor, gift, offered);
		if (gift === null) {
			out.push({ offered, chosen: null, kind: at.kind, note: '선택 안 함' });
			return null;
		}
		held.push(gift);
		out.push({ offered, chosen: gift, kind: at.kind });
		hooks.picked?.(at, gift);
		return null;
	};
	const shop = (floor: number): Fusion[] => {
		const fused = autoFuse(world, held);
		for (const f of fused) for (const m of f.consumed) gone.add(m);
		hooks.shop?.(floor, fused);
		return fused;
	};
	const grant = (floor: number): string[] => {
		const got: string[] = [];
		shape.grants.forEach((g, i) => {
			if (g.floor !== floor) return;
			for (const id of grantGifts(world, seed, g, i, keyword, unavailable())) {
				held.push(id);
				got.push(id);
			}
		});
		if (got.length > 0) hooks.granted?.(floor, got);
		return got;
	};
	const done = (f: Omit<WalkedFloor, 'held'>) => hooks.floorDone?.({ ...f, held: [...held] });

	// 0층 — 은총 기프트 · 시작 기프트 · 3등급 고르기
	{
		const granted = shape.gifts.filter((id) => !held.includes(id));
		held.push(...granted);
		if (granted.length > 0) hooks.granted?.(0, granted);
		const rounds: WalkedFloor['rounds'] = [];
		let n = 0;
		const picked = new Set<string>();
		for (let r = 0; r < shape.startPicks; r++) {
			const offered = offerStartGifts(world, keyword, picked);
			if (offered.length === 0) {
				// 풀을 다 골랐으면 조용히 끝 — 첫 회부터 비었을 때만 적는다
				if (r === 0) rounds.push({ offered, chosen: null, kind: 'start', note: '기프트 후보 없음' });
				break;
			}
			const stop = round({ floor: 0, round: n++, packId: null, kind: 'start' }, offered, rounds);
			if (stop) return stop;
			const c = rounds.at(-1)?.chosen;
			if (c) picked.add(c);
		}
		for (let r = 0; r < shape.chooseTier3; r++) {
			const offered = offerTier3Choice(world, keyword, unavailable());
			if (offered.length === 0) break;
			const stop = round({ floor: 0, round: n++, packId: null, kind: 'tier3' }, offered, rounds);
			if (stop) return stop;
		}
		done({ floor: 0, offeredPacks: [], pack: null, rounds, granted, shop: null, note: '시작' });
	}

	for (let floor = 1; floor <= world.floors; floor++) {
		const granted = grant(floor);
		const offeredPacks = offerPacks(world, seed, floor, visited, shape.packOffers);
		const pack = hooks.pickPack(floor, offeredPacks, held, gone);
		if (pack === STOP) return { stopped: true, stage: 'pack', floor, held: [...held], offeredPacks };
		checkPick('팩', floor, pack, offeredPacks);
		if (offeredPacks.length === 0 || pack === null) {
			// 팩이 없어도 보스 앞 상점은 들른다
			const fused = shop(floor);
			done({ floor, offeredPacks, pack: null, rounds: [], granted, shop: fused, note: offeredPacks.length === 0 ? '후보 없음' : '선택 안 함' });
			continue;
		}
		visited.add(pack);

		const rounds: WalkedFloor['rounds'] = [];
		let note: string | undefined;
		let fused: Fusion[] | null = null;
		const last = RULES.giftPicksPerFloor - 1;
		for (let r = 0; r <= last; r++) {
			if (r === last) fused = shop(floor);
			const kind: RoundKind = r === last ? 'boss' : 'reward';
			const offered = offerGifts(world, seed, floor, pack, r, unavailable(), keywords);
			if (offered.length === 0) {
				rounds.push({ offered, chosen: null, kind, note: '기프트 후보 없음' });
				note = r === 0 ? '기프트 후보 없음' : `보상 ${r + 1}회부터 기프트 후보 없음`;
				break;
			}
			const stop = round({ floor, round: r, packId: pack, kind }, offered, rounds);
			if (stop) return stop;
		}
		fused ??= shop(floor);
		done({ floor, offeredPacks, pack, rounds, granted, shop: fused, ...(note ? { note } : {}) });
	}
	return { stopped: false, held };
}

/**
 * 시작 키워드가 없으면 엔진이 고른다 — 덱 키워드마다 그 시작 풀의 1위 점수, 높은 쪽(같으면 덱 키워드 순).
 * 시작 풀이 빈 키워드는 건너뛴다.
 */
export function resolveConfig(world: World, deck: Deck, config: RunConfig = NO_GRACE): ResolvedConfig {
	if (config.startKeyword) return { ...config, startKeyword: config.startKeyword };
	let best: { k: Keyword; score: number } | null = null;
	for (const k of deck.keywords) {
		const pool = world.startGifts.get(k) ?? [];
		if (pool.length === 0) continue;
		const top = rankGiftOffers(world, deck, [], null, pool)[0]?.score ?? 0;
		if (!best || top > best.score) best = { k, score: top };
	}
	return { ...config, startKeyword: best?.k ?? deck.keywords[0]! };
}

export function simulateRun(
	world: World,
	deck: Deck,
	seed: number,
	choose: Chooser,
	kind: RunRecord['kind'] = 'A',
	configIn: RunConfig = NO_GRACE,
): RunRecord {
	const config = resolveConfig(world, deck, configIn);
	const steps: FloorStep[] = [];
	// 이 층에서 센 순위 — 층을 마칠 때 걸음과 합친다
	let packRanking: PackPick[] = [];
	let giftRankings = new Map<number, GiftPick[]>();

	walkFloors(
		world,
		deck,
		seed,
		{
			pickPack(floor, offered, held, gone) {
				if (offered.length === 0) return null;
				packRanking = rankPackOffers(world, deck, [...held], offered, gone);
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
						kind: r.kind,
						...(r.note ? { note: r.note } : {}),
					})),
					...(f.granted.length > 0 ? { granted: f.granted } : {}),
					...(f.shop !== null ? { shop: f.shop } : {}),
					heldAfter: [...f.held],
					...(f.note ? { note: f.note } : {}),
				});
				packRanking = [];
				giftRankings = new Map();
			},
		},
		config,
	);

	return { kind, deckKey: deck.key, seed, difficulty: RULES.difficulty, config, steps };
}
