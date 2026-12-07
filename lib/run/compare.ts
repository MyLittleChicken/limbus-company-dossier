/**
 * 사람 플레이(B) 재생과 A·B 비교.
 *
 * **일치는 「사람이 선 그 자리」에서 센다.** B 가 한 층을 엔진과 다르게 고르면 그 뒤로는 보유와
 * 간 팩이 갈려 후보부터 달라진다. 그래서 A 경로(엔진이 혼자 간 길)와 견주지 않고, B 의 그 층
 * 상태에서 엔진이 1위로 꼽은 것과 견준다. A 경로는 참고 칸으로만 싣는다.
 *
 *   팩 일치    B 선택 === 그 층 B 상태의 엔진 1위. 후보가 없던 층은 분모에서 뺀다
 *   기프트 일치 B 와 엔진이 같은 팩일 때만 센다. 아니면 null(분모에서 뺀다).
 *              기프트 후보가 없던 층도 null 이다
 *
 * 점수와 근거는 여기서 세지 않는다 — 재생은 `simulateRun`(kind B)이고 순위는 그 안의
 * `rank.ts` 가 낸다.
 */
import { offerGifts, offerPacks } from './offers';
import { scriptedChooser, simulateRun, type FloorStep, type GiftPick, type PackPick, type RunRecord } from './run';
import type { Deck } from './deck';
import type { World } from './world';

/**
 * 화면이 보내는 한 층의 선택. 배열의 n 번째가 n+1 층이다.
 * `gift` 가 **없으면**(키 자체가 없으면) 「팩은 골랐고 기프트는 아직」 이다 — `playState` 만 받는다.
 * `gift: null` 은 「기프트를 안 골랐다」(후보가 없던 층 포함)다.
 */
export interface PlayChoice {
	pack: string | null;
	gift?: string | null | undefined;
	/** 사람이 적은 한 줄 이유 */
	note?: string | undefined;
}

/** B 기록의 한 층 — 사람이 적은 이유가 붙는다(`note` 는 시스템 메모라 따로 둔다) */
export type PlayStep = FloorStep & { reason?: string };

export interface FloorCompare {
	floor: number;
	offeredPacks: string[];
	/** 고른 팩의 기프트 후보(B 상태) — 팩을 안 골랐거나 후보가 없으면 [] */
	offeredGifts: string[];
	mine: { pack: string | null; gift: string | null; note?: string };
	engineAtMine: { pack: PackPick | null; gift: GiftPick | null };
	aPath: { pack: string | null; gift: string | null };
	packMatch: boolean;
	giftMatch: boolean | null;
	/** 「후보 없음」 · 「기프트 후보 없음」 … — 그 층 B 기록의 시스템 메모 */
	stepNote?: string;
}

export interface Comparison {
	deckKey: string;
	seed: number;
	floors: FloorCompare[];
	packAgree: number;
	giftAgree: number;
	/** 팩 일치율의 분모 — 후보가 있던 층 수 */
	packCounted: number;
	/** 기프트 일치율의 분모 — `giftMatch !== null` 인 층 수 */
	giftCounted: number;
}

function check(kind: string, floor: number, id: string | null, offered: string[]): void {
	// `simulateRun` 의 검사와 같은 말 — 후보 밖은 조용히 넘기지 않는다
	if (id !== null && !offered.includes(id)) {
		throw new Error(`${floor}층 ${kind} ${id} 는 후보(${offered.join(', ')})에 없다`);
	}
}

/**
 * 사람의 선택을 재생한 B 기록. 층마다 엔진 순위도 **그 B 상태로** 채워진다(`simulateRun` 이 낸다).
 * 비어 있지 않은 이유만 `reason` 으로 붙인다.
 */
export function replayChoices(world: World, deck: Deck, seed: number, choices: ReadonlyArray<PlayChoice>): RunRecord {
	const run = simulateRun(
		world,
		deck,
		seed,
		scriptedChooser(choices.map((c, n) => ({ floor: n + 1, pack: c.pack, gift: c.gift ?? null }))),
		'B',
	);
	run.steps.forEach((s, n) => {
		const note = choices[n]?.note?.trim();
		if (note) (s as PlayStep).reason = note;
	});
	return run;
}

export interface PlayState {
	/** 지금 고를 층. 끝났으면 `world.floors + 1` */
	floor: number;
	done: boolean;
	/** 지금까지 얻은 기프트 — 얻은 순서 */
	held: string[];
	/** 팩 단계 — 이 층의 팩 후보(없으면 []) */
	offeredPacks?: string[];
	/** 기프트 단계 — 이 층에서 고른 팩 */
	pack?: string;
	/** 기프트 단계 — 그 팩의 기프트 후보(없으면 []) */
	offeredGifts?: string[];
}

/**
 * 지금까지의 선택으로 지금 층의 후보를 낸다 — **순위를 세지 않는다**(플레이 중에는 엔진 판단을
 * 숨긴다). 지금 층까지만 걷고 멈춘다.
 *
 * 걸음은 `simulateRun` 과 같다(후보 → 팩 → 기프트 후보 → 기프트). 같은지는 검사가 층마다 견준다.
 */
export function playState(world: World, seed: number, choices: ReadonlyArray<PlayChoice>): PlayState {
	const visited = new Set<string>();
	const held: string[] = [];
	for (let floor = 1; floor <= world.floors; floor++) {
		const offeredPacks = offerPacks(world, seed, floor, visited);
		const c = choices[floor - 1];
		if (!c) return { floor, done: false, held: [...held], offeredPacks };
		check('팩', floor, c.pack, offeredPacks);
		// 후보가 없던 층(「후보 없음」) · 안 고른 층
		if (offeredPacks.length === 0 || c.pack === null) continue;
		visited.add(c.pack);
		const offeredGifts = offerGifts(world, seed, floor, c.pack, new Set(held));
		if (c.gift === undefined) {
			if (floor !== choices.length) throw new Error(`${floor}층 기프트가 비었는데 뒤 층 선택이 있다`);
			return { floor, done: false, held: [...held], pack: c.pack, offeredGifts };
		}
		if (offeredGifts.length === 0) continue;
		check('기프트', floor, c.gift, offeredGifts);
		if (c.gift !== null) held.push(c.gift);
	}
	return { floor: world.floors + 1, done: true, held };
}

const rate = (hit: number, of: number) => (of === 0 ? 0 : hit / of);

export function compareRuns(b: RunRecord, a: RunRecord): Comparison {
	const floors = b.steps.map((s, n): FloorCompare => {
		const aStep = a.steps[n];
		const pack = s.packRanking[0] ?? null;
		const gift = s.giftRanking[0] ?? null;
		const samePack = s.chosenPack !== null && pack?.packId === s.chosenPack;
		const reason = (s as PlayStep).reason;
		const f: FloorCompare = {
			floor: s.floor,
			offeredPacks: s.offeredPacks,
			offeredGifts: s.offeredGifts,
			mine: { pack: s.chosenPack, gift: s.chosenGift, ...(reason ? { note: reason } : {}) },
			engineAtMine: { pack, gift },
			aPath: { pack: aStep?.chosenPack ?? null, gift: aStep?.chosenGift ?? null },
			packMatch: s.chosenPack === (pack?.packId ?? null),
			giftMatch: samePack && s.offeredGifts.length > 0 ? s.chosenGift === (gift?.giftId ?? null) : null,
		};
		if (s.note) f.stepNote = s.note;
		return f;
	});
	const packFloors = floors.filter((f) => f.offeredPacks.length > 0);
	const giftFloors = floors.filter((f) => f.giftMatch !== null);
	return {
		deckKey: b.deckKey,
		seed: b.seed,
		floors,
		packAgree: rate(packFloors.filter((f) => f.packMatch).length, packFloors.length),
		giftAgree: rate(giftFloors.filter((f) => f.giftMatch).length, giftFloors.length),
		packCounted: packFloors.length,
		giftCounted: giftFloors.length,
	};
}

// ── 저장 파일 → var/compare.md ────────────────────────────────

/** `var/play/<seed>/<key>-<시각>.json` 한 벌. `names` 는 id → 이름(없으면 기록의 순위에서 찾는다) */
export interface SavedPlay {
	run: RunRecord;
	comparison: Comparison;
	names?: Record<string, string>;
}

function cell(s: string): string {
	return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function row(cells: string[]): string {
	return `| ${cells.map(cell).join(' | ')} |`;
}

const pct = (hit: number, of: number) => (of === 0 ? '—' : `${hit}/${of} (${Math.round((hit / of) * 100)}%)`);

/** 기록 하나의 이름 사전 — 저장된 `names` 가 먼저, 없으면 순위 항목의 이름 */
function namer(p: SavedPlay): (id: string | null) => string {
	const dict = new Map<string, string>();
	for (const s of p.run.steps) {
		for (const x of s.packRanking) dict.set(x.packId, x.name);
		for (const x of s.giftRanking) dict.set(x.giftId, x.name);
	}
	for (const [id, name] of Object.entries(p.names ?? {})) dict.set(id, name);
	return (id) => (id === null ? '안 고름' : (dict.get(id) ?? id));
}

/**
 * 플레이 기록 전부를 덱별로 묶는다. 덱마다 전체 일치율 → 층별 일치율 표 → 어긋난 층과 이유.
 * 같은 입력이면 같은 글자다(덱 키 · 시드 · 저장 시각 순).
 */
export function compareMarkdown(plays: ReadonlyArray<SavedPlay>): string {
	const out: string[] = [];
	out.push('# A·B 비교');
	out.push('');
	out.push(
		`플레이 ${plays.length}. 일치는 사람이 고른 그 층 상태에서 엔진 1위와 같은가다. ` +
			'기프트는 엔진과 같은 팩을 골랐을 때만 센다.',
	);
	out.push('');
	const byDeck = new Map<string, SavedPlay[]>();
	for (const p of plays) {
		const list = byDeck.get(p.comparison.deckKey) ?? [];
		list.push(p);
		byDeck.set(p.comparison.deckKey, list);
	}
	const keys = [...byDeck.keys()].sort();
	for (const key of keys) {
		const list = byDeck
			.get(key)!
			.slice()
			.sort((x, y) => x.comparison.seed - y.comparison.seed || (x.run.createdAt ?? '').localeCompare(y.run.createdAt ?? ''));
		const all = list.flatMap((p) => p.comparison.floors);
		const packOf = all.filter((f) => f.offeredPacks.length > 0);
		const giftOf = all.filter((f) => f.giftMatch !== null);
		out.push(`## ${key}`);
		out.push('');
		out.push(
			`플레이 ${list.length} · 팩 ${pct(packOf.filter((f) => f.packMatch).length, packOf.length)} · ` +
				`기프트 ${pct(giftOf.filter((f) => f.giftMatch).length, giftOf.length)}`,
		);
		out.push('');
		out.push(row(['층', '팩 일치', '기프트 일치']));
		out.push(row(['---', '---', '---']));
		const floorNos = [...new Set(all.map((f) => f.floor))].sort((x, y) => x - y);
		for (const n of floorNos) {
			const at = all.filter((f) => f.floor === n);
			const p = at.filter((f) => f.offeredPacks.length > 0);
			const g = at.filter((f) => f.giftMatch !== null);
			out.push(
				row([
					String(n),
					p.length === 0 ? '—' : `${p.filter((f) => f.packMatch).length}/${p.length}`,
					g.length === 0 ? '—' : `${g.filter((f) => f.giftMatch).length}/${g.length}`,
				]),
			);
		}
		out.push('');
		out.push('### 어긋난 층');
		out.push('');
		const lines: string[] = [];
		for (const p of list) {
			const name = namer(p);
			for (const f of p.comparison.floors) {
				const why = f.mine.note ? ` · 이유: ${f.mine.note}` : ' · 이유 없음';
				if (f.offeredPacks.length > 0 && !f.packMatch) {
					lines.push(
						`- 시드 ${p.comparison.seed} · ${f.floor}층 · 팩: 내 선택 ${name(f.mine.pack)} — 엔진 1위 ${name(f.engineAtMine.pack?.packId ?? null)}${why}`,
					);
				}
				if (f.giftMatch === false) {
					lines.push(
						`- 시드 ${p.comparison.seed} · ${f.floor}층 · 기프트: 내 선택 ${name(f.mine.gift)} — 엔진 1위 ${name(f.engineAtMine.gift?.giftId ?? null)}${why}`,
					);
				}
			}
		}
		out.push(...(lines.length > 0 ? lines : ['없음']));
		out.push('');
	}
	return out.join('\n');
}
