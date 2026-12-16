/**
 * 사람 플레이(B) 재생과 A·B 비교.
 *
 * **일치는 「사람이 선 그 자리」에서 센다.** B 가 한 층을 엔진과 다르게 고르면 그 뒤로는 보유와
 * 간 팩이 갈려 후보부터 달라진다. 그래서 A 경로(엔진이 혼자 간 길)와 견주지 않고, B 의 그 층
 * 상태에서 엔진이 1위로 꼽은 것과 견준다. A 경로는 참고 칸으로만 싣는다.
 *
 *   팩 일치    B 선택 === 그 층 B 상태의 엔진 1위. 후보가 없던 층(0층 포함)은 null — 분모에서 뺀다
 *   기프트 일치 보상 회마다 센다 — B 와 엔진이 같은 팩일 때만(0층 시작 기프트는 늘). 아니면
 *              null(분모에서 뺀다). 후보가 없던 회도 null 이다
 *
 * 점수와 근거는 여기서 세지 않는다 — 재생은 `simulateRun`(kind B)이고 순위는 그 안의
 * `rank.ts` 가 낸다.
 */
import {
	STOP,
	engineChooser,
	resolveConfig,
	scriptedChooser,
	simulateRun,
	walkFloors,
	type FloorStep,
	type Fusion,
	type GiftPick,
	type PackPick,
	type ResolvedConfig,
	type RoundKind,
	type RunRecord,
} from './run';
import type { Deck } from './deck';
import { NO_GRACE } from './rules';
import type { PlayMeta } from './play-meta';
import { packMatchOf } from './play-view';
import type { World } from './world';

/**
 * 화면이 보내는 한 층의 선택. **배열의 n 번째가 n 층이다** — 0 번째는 시작 기프트(`pack: null`,
 * `gifts: [하나]`)다.
 * `gifts` 는 보상 회 순서다. 지금 층에서 아직 고르지 않은 회는 **비워 둔다**(키가 없거나 짧다) —
 * `playState` 만 받는다. `null` 은 「그 회에 기프트를 안 골랐다」다.
 */
export interface PlayChoice {
	pack: string | null;
	gifts?: Array<string | null> | undefined;
	/** 사람이 적은 한 줄 이유 */
	note?: string | undefined;
}

/** B 기록의 한 층 — 사람이 적은 이유가 붙는다(`note` 는 시스템 메모라 따로 둔다) */
export type PlayStep = FloorStep & { reason?: string };

/** 보상 한 회의 비교 */
export interface RoundCompare {
	round: number;
	/** B 상태의 후보 */
	offered: string[];
	mine: string | null;
	/** 그 회 B 상태에서 엔진 1위 */
	engine: GiftPick | null;
	/** 엔진이 혼자 간 길(A)의 같은 층 · 같은 회 선택 */
	aPath: string | null;
	/** 엔진과 같은 팩일 때만(0층은 늘) 센다. 후보가 없던 회도 null */
	match: boolean | null;
}

export interface FloorCompare {
	floor: number;
	offeredPacks: string[];
	mine: { pack: string | null; note?: string };
	engineAtMine: { pack: PackPick | null };
	aPath: { pack: string | null };
	/** 팩 후보가 없던 층(0층 · 「후보 없음」)은 null — 세지 않는다 */
	packMatch: boolean | null;
	gifts: RoundCompare[];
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
	/** 기프트 일치율의 분모 — `match !== null` 인 회 수 */
	giftCounted: number;
}

/**
 * 사람의 선택을 재생한 B 기록. 층마다 엔진 순위도 **그 B 상태로** 채워진다(`simulateRun` 이 낸다).
 * 비어 있지 않은 이유만 `reason` 으로 붙인다.
 */
export function replayChoices(world: World, deck: Deck, seed: number, choices: ReadonlyArray<PlayChoice>, config: ResolvedConfig): RunRecord {
	const run = simulateRun(
		world,
		deck,
		seed,
		scriptedChooser(choices.map((c, n) => ({ floor: n, pack: c.pack, gifts: c.gifts ?? [] }))),
		'B',
		config,
	);
	run.steps.forEach((s) => {
		const note = choices[s.floor]?.note?.trim();
		if (note) (s as PlayStep).reason = note;
	});
	return run;
}

export interface PlayState {
	/** 지금 고를 층(0 은 시작 기프트). 끝났으면 `world.floors + 1` */
	floor: number;
	done: boolean;
	/** 지금 단계 — 시작 기프트 · 팩 · 보상. 끝났으면 없다 */
	stage?: 'start' | 'pack' | 'gift';
	/** 보상 단계의 회(0부터) */
	round?: number;
	/** 고르는 자리의 종류 — 시작 기프트 · 3등급 고르기 · 보상 · 보스 보상 */
	kind?: RoundKind;
	/** 지금까지 얻은 기프트 — 얻은 순서(합성 재료는 빠지고 결과물이 붙는다) */
	held: string[];
	/** 팩 단계 — 이 층의 팩 후보(없으면 []) */
	offeredPacks?: string[];
	/** 보상 단계 — 이 층에서 고른 팩 */
	pack?: string;
	/** 시작 기프트 · 보상 단계 — 기프트 후보 */
	offeredGifts?: string[];
	/** 지금까지 상점에서 합성한 것 — 순서대로 */
	fusions: Array<{ floor: number } & Fusion>;
	/** 은총으로 받은 기프트 — 층마다 */
	granted: Array<{ floor: number; gifts: string[] }>;
}

/**
 * 지금까지의 선택으로 지금 자리의 후보를 낸다 — **순위를 세지 않는다**(플레이 중에는 엔진 판단을
 * 숨긴다). 지금 자리까지만 걷고 멈춘다.
 *
 * 걸음은 `simulateRun` 과 같은 `walkFloors` 다 — 순위를 세는 고리만 없다.
 */
export function playState(
	world: World,
	deck: Pick<Deck, 'keywords'>,
	seed: number,
	choices: ReadonlyArray<PlayChoice>,
	config: ResolvedConfig,
): PlayState {
	const fusions: PlayState['fusions'] = [];
	const granted: PlayState['granted'] = [];
	const end = walkFloors(world, deck, seed, {
		shop: (floor, fused) => {
			for (const f of fused) fusions.push({ floor, ...f });
		},
		granted: (floor, gifts) => {
			granted.push({ floor, gifts: [...gifts] });
		},
		// 선택이 다 떨어진 자리에서 멈춘다. 빈 후보는 재생(`simulateRun`)처럼 묻지 않고 null
		pickPack: (floor, offered) => {
			const c = choices[floor];
			if (!c) return STOP;
			return offered.length === 0 ? null : c.pack;
		},
		pickGift: ({ floor, round }) => {
			const c = choices[floor];
			const gift = c?.gifts?.[round];
			if (gift === undefined) {
				if (floor < choices.length - 1) throw new Error(`${floor}층 보상 ${round + 1}회가 비었는데 뒤 층 선택이 있다`);
				return STOP;
			}
			return gift;
		},
	}, config);
	if (!end.stopped) return { floor: world.floors + 1, done: true, held: end.held, fusions, granted };
	if (end.stage === 'pack') {
		return { floor: end.floor, done: false, stage: 'pack', held: end.held, offeredPacks: end.offeredPacks, fusions, granted };
	}
	return {
		floor: end.floor,
		done: false,
		stage: end.packId === null ? 'start' : 'gift',
		round: end.round,
		kind: end.kind,
		held: end.held,
		...(end.packId !== null ? { pack: end.packId } : {}),
		offeredGifts: end.offeredGifts,
		fusions,
		granted,
	};
}

const rate = (hit: number, of: number) => (of === 0 ? 0 : hit / of);

export function compareRuns(b: RunRecord, a: RunRecord): Comparison {
	const aBy = new Map(a.steps.map((s) => [s.floor, s]));
	const floors = b.steps.map((s): FloorCompare => {
		const aStep = aBy.get(s.floor);
		const pack = s.packRanking[0] ?? null;
		// 0층(시작 기프트)은 팩이 없다 — 늘 같은 자리다
		const samePack = s.floor === 0 || (s.chosenPack !== null && pack?.packId === s.chosenPack);
		const reason = (s as PlayStep).reason;
		const f: FloorCompare = {
			floor: s.floor,
			offeredPacks: s.offeredPacks,
			mine: { pack: s.chosenPack, ...(reason ? { note: reason } : {}) },
			engineAtMine: { pack },
			aPath: { pack: aStep?.chosenPack ?? null },
			packMatch: s.offeredPacks.length === 0 ? null : s.chosenPack === (pack?.packId ?? null),
			gifts: s.gifts.map((r, n) => {
				const engine = r.ranking[0] ?? null;
				return {
					round: n,
					offered: r.offered,
					mine: r.chosen,
					engine,
					aPath: aStep?.gifts[n]?.chosen ?? null,
					match: samePack && r.offered.length > 0 ? r.chosen === (engine?.giftId ?? null) : null,
				};
			}),
		};
		if (s.note) f.stepNote = s.note;
		return f;
	});
	const packFloors = floors.filter((f) => f.packMatch !== null);
	const rounds = floors.flatMap((f) => f.gifts).filter((r) => r.match !== null);
	return {
		deckKey: b.deckKey,
		seed: b.seed,
		floors,
		packAgree: rate(packFloors.filter((f) => f.packMatch === true).length, packFloors.length),
		giftAgree: rate(rounds.filter((r) => r.match).length, rounds.length),
		packCounted: packFloors.length,
		giftCounted: rounds.length,
	};
}

// ── 저장 파일 → var/compare.md ────────────────────────────────

/**
 * `var/play/<seed>/<key>-<시각>.json` 한 벌. `names` 는 id → 이름(없으면 기록의 순위에서 찾는다).
 * `meta` 는 저장할 때의 세계 · 규칙 · 덱(`play-meta.ts`) — W2 전 저장에는 없다.
 */
export interface SavedPlay {
	run: RunRecord;
	comparison: Comparison;
	names?: Record<string, string>;
	meta?: PlayMeta;
}

export { packMatchOf };

const playKey = (p: SavedPlay) => `${p.comparison.deckKey}:${p.comparison.seed}`;
const createdOf = (p: SavedPlay) => p.run.createdAt ?? '';

/**
 * 덱 · 시드마다 마지막 저장만 — 같은 런을 다시 하면 앞 것은 옛 것이다. 덱 키 · 시드 순.
 * `superseded` 는 뺀 수.
 */
export function latestPlays(plays: ReadonlyArray<SavedPlay>): { latest: SavedPlay[]; superseded: number } {
	const by = new Map<string, SavedPlay>();
	for (const p of plays) {
		const had = by.get(playKey(p));
		if (!had || createdOf(p) > createdOf(had)) by.set(playKey(p), p);
	}
	const latest = [...by.values()].sort(
		(x, y) => x.comparison.deckKey.localeCompare(y.comparison.deckKey) || x.comparison.seed - y.comparison.seed,
	);
	return { latest, superseded: plays.length - latest.length };
}

/** 저장한 B 기록에서 화면이 보냈던 선택을 되살린다 — 이유까지 */
export function choicesOfRun(run: RunRecord): PlayChoice[] {
	return run.steps.map((s) => {
		const reason = (s as PlayStep).reason;
		return { pack: s.chosenPack, gifts: s.gifts.map((r) => r.chosen), ...(reason ? { note: reason } : {}) };
	});
}

/**
 * 지금 세계로 비교를 다시 낸다(`sim:compare --recompute`). 사람의 선택은 그대로 두고 후보 · 엔진
 * 순위 · A 경로를 새로 센다. 선택이 지금 세계에서 후보 밖이면 **던진다**(조용히 넘기지 않는다).
 */
export function recomputePlay(world: World, deck: Deck, play: SavedPlay): SavedPlay {
	// 은총 전 저장에는 설정이 없다 — 은총 없음 · 시작 키워드는 엔진이 고른다
	const config = resolveConfig(world, deck, play.run.config ?? NO_GRACE);
	const run = replayChoices(world, deck, play.run.seed, choicesOfRun(play.run), config);
	if (play.run.createdAt) run.createdAt = play.run.createdAt;
	const a = simulateRun(world, deck, play.run.seed, engineChooser(), 'A', config);
	return { ...play, run, comparison: compareRuns(run, a) };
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
		for (const r of s.gifts) for (const x of r.ranking) dict.set(x.giftId, x.name);
	}
	for (const [id, name] of Object.entries(p.names ?? {})) dict.set(id, name);
	return (id) => (id === null ? '안 고름' : (dict.get(id) ?? id));
}

/** meta 차이 중 다시 세도 못 메우는 것 — 사람이 다른 편성으로 골랐다 */
export const DECK_DIFF = '덱 편성';

export interface CompareOptions {
	/** 저장 meta 가 지금과 다른 항목(「규칙」 · 「덱 편성」 …). 비면 같다. 없으면 견주지 않는다 */
	metaDiff?: (p: SavedPlay) => string[];
	/** 미플레이를 셀 덱 · 시드 — 짤 수 없는 덱은 뺀다 */
	expected?: { decks: ReadonlyArray<{ key: string; infeasible?: boolean }>; seeds: readonly number[] };
	/** `--recompute` 결과 — 덱 · 시드의 마지막 저장 → 다시 센 것 또는 실패 사유 */
	recomputed?: ReadonlyMap<SavedPlay, SavedPlay | { error: string }>;
}

const where = (p: SavedPlay) => `${p.comparison.deckKey} 시드 ${p.comparison.seed} · ${createdOf(p) || '시각 없음'}`;

/**
 * 플레이 기록 전부를 한 문서로. **덱 · 시드마다 마지막 저장만** 센다.
 *
 *   머리        플레이 수 · 뺀 옛 저장 수 · 일치의 뜻
 *   미플레이     덱 × 시드 중 저장이 없는 것(`expected` 가 있을 때)
 *   meta 다름   지금 세계 · 규칙 · 덱과 다른 때 저장한 것 — 비율에서 뺀다(다시 세면 덱 편성 말고는 넣는다)
 *   다시 셈 실패 `--recompute` 에서 선택이 후보 밖이 된 것 — 비율에서 뺀다
 *   덱마다      전체 일치율 → 층별 일치율 표 → 어긋난 층과 이유
 *
 * 같은 입력이면 같은 글자다(입력 순서와 무관).
 */
export function compareMarkdown(plays: ReadonlyArray<SavedPlay>, opts: CompareOptions = {}): string {
	const { latest, superseded } = latestPlays(plays);
	const counted: SavedPlay[] = [];
	const stale: string[] = [];
	const failed: string[] = [];
	for (const p of latest) {
		const re = opts.recomputed?.get(p);
		if (re && 'error' in re) {
			failed.push(`- ${where(p)} — ${re.error}`);
			continue;
		}
		const diff = opts.metaDiff?.(p) ?? [];
		if (diff.length === 0) {
			counted.push(re ?? p);
			continue;
		}
		const rescued = re !== undefined && !diff.includes(DECK_DIFF);
		stale.push(`- ${where(p)} — ${diff.join(' · ')}${rescued ? ' · 다시 셈으로 비율에 넣었다' : ''}`);
		if (rescued) counted.push(re);
	}

	const out: string[] = [];
	out.push('# A·B 비교');
	out.push('');
	out.push(
		`플레이 ${latest.length}${superseded > 0 ? ` · 같은 덱 · 시드의 옛 저장 ${superseded} 은 뺐다` : ''}` +
			`${counted.length !== latest.length ? ` · 비율에 센 것 ${counted.length}` : ''}` +
			`${opts.recomputed ? ' · 지금 세계로 다시 셈' : ''}. ` +
			'일치는 사람이 고른 그 층 상태에서 엔진 1위와 같은가다. 기프트는 엔진과 같은 팩을 골랐을 때만 센다.',
	);
	out.push('');

	if (opts.expected) {
		const has = new Set(latest.map(playKey));
		const decks = opts.expected.decks.filter((d) => !d.infeasible);
		const missing = decks
			.map((d) => ({ key: d.key, seeds: opts.expected!.seeds.filter((s) => !has.has(`${d.key}:${s}`)) }))
			.filter((d) => d.seeds.length > 0);
		const total = decks.length * opts.expected.seeds.length;
		out.push(`## 미플레이 ${missing.reduce((n, d) => n + d.seeds.length, 0)}/${total}`);
		out.push('');
		out.push(...(missing.length > 0 ? missing.map((d) => `- ${d.key}: 시드 ${d.seeds.join(' · ')}`) : ['없음']));
		out.push('');
	}
	if (stale.length > 0) {
		out.push('## 지금과 meta 가 다른 플레이 — 비율에서 뺐다');
		out.push('');
		out.push(...stale);
		out.push('');
	}
	if (failed.length > 0) {
		out.push('## 다시 셈 실패 — 비율에서 뺐다');
		out.push('');
		out.push(...failed);
		out.push('');
	}

	const byDeck = new Map<string, SavedPlay[]>();
	for (const p of counted) {
		const list = byDeck.get(p.comparison.deckKey) ?? [];
		list.push(p);
		byDeck.set(p.comparison.deckKey, list);
	}
	const keys = [...byDeck.keys()].sort();
	for (const key of keys) {
		const list = byDeck.get(key)!.slice().sort((x, y) => x.comparison.seed - y.comparison.seed);
		const all = list.flatMap((p) => p.comparison.floors);
		const packOf = all.filter((f) => packMatchOf(f) !== null);
		const giftOf = all.flatMap((f) => f.gifts).filter((r) => r.match !== null);
		out.push(`## ${key}`);
		out.push('');
		out.push(
			`플레이 ${list.length} · 팩 ${pct(packOf.filter((f) => packMatchOf(f) === true).length, packOf.length)} · ` +
				`기프트 ${pct(giftOf.filter((r) => r.match).length, giftOf.length)}`,
		);
		out.push('');
		out.push(row(['층', '팩 일치', '기프트 일치']));
		out.push(row(['---', '---', '---']));
		const floorNos = [...new Set(all.map((f) => f.floor))].sort((x, y) => x - y);
		for (const n of floorNos) {
			const at = all.filter((f) => f.floor === n);
			const p = at.filter((f) => packMatchOf(f) !== null);
			const g = at.flatMap((f) => f.gifts).filter((r) => r.match !== null);
			out.push(
				row([
					String(n),
					p.length === 0 ? '—' : `${p.filter((f) => packMatchOf(f) === true).length}/${p.length}`,
					g.length === 0 ? '—' : `${g.filter((r) => r.match).length}/${g.length}`,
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
				if (packMatchOf(f) === false) {
					lines.push(
						`- 시드 ${p.comparison.seed} · ${f.floor}층 · 팩: 내 선택 ${name(f.mine.pack)} — 엔진 1위 ${name(f.engineAtMine.pack?.packId ?? null)}${why}`,
					);
				}
				for (const r of f.gifts) {
					if (r.match !== false) continue;
					const at = f.floor === 0 ? '시작 기프트' : `보상 ${r.round + 1}회`;
					lines.push(
						`- 시드 ${p.comparison.seed} · ${f.floor}층 ${at} · 기프트: 내 선택 ${name(r.mine)} — 엔진 1위 ${name(r.engine?.giftId ?? null)}${why}`,
					);
				}
			}
		}
		out.push(...(lines.length > 0 ? lines : ['없음']));
		out.push('');
	}
	return out.join('\n');
}
