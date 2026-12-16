/**
 * `/api/lab/play` 몸통 — `app/api/lab/play/route.ts` 가 부른다(route 파일은 HTTP 메서드 외 export 를 못 한다).
 *
 * **개발 전용이다.** `NODE_ENV === 'production'` 이면 라우트가 404 를 낸다(`labEnabled`).
 *
 * **서버는 무상태다.** 클라이언트가 지금까지의 선택을 매번 통째로 보내고, 서버는 그것을 다시 걸어
 * 지금 층의 후보를 낸다. 플레이 중에는 **엔진 순위 · 점수 · 근거를 내보내지 않는다**(사람이 엔진
 * 판단에 끌려가지 않게). 엔진 판단은 끝에 `save` 가 비교로만 낸다.
 *
 *   { op: 'decks' }                                  덱 28(못 짜는 덱은 까닭) · 시드 · 층 수 · 은총 목록
 *   { op: 'next', deckKey, seed, config, choices }   지금 자리 — 시작 기프트 후보 · 팩 후보(+기프트 풀) · 고른 팩의 보상 회 후보
 *   { op: 'save', deckKey, seed, config, choices }   B 재생 · A 경로(같은 설정) · 비교 · meta → var/play/<seed>/<key>-<시각>.json
 *
 * `config` 는 은총 단계(0–3)와 시작 키워드(없으면 엔진이 덱 키워드 중 고른다). 빠지면 은총 없음.
 *
 * 저장은 덮어쓰지 않는다(`wx`). 같은 이름이 있으면 409.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import { compareRuns, playState, replayChoices, type Comparison } from './compare';
import { giftName, keywordKo, tierKo } from './rank';
import { engineChooser, resolveConfig, simulateRun } from './run';
import { GRACE_EFFECTS, KEYWORD_KO, KEYWORDS, NO_GRACE, RULES, configLabel, runShape, type Keyword } from './rules';
import { playMeta } from './play-meta';
import { isDeckKeyword } from './offers';
import type { Deck, DeckResult } from './deck';
import type { World } from './world';

export { labEnabled } from '@/lib/lab-gate';

export interface PlayContext {
	world: World;
	decks: DeckResult[];
	/** 저장 기준 경로. 라우트는 `process.cwd()` */
	root: string;
	now: () => Date;
	/** 엔진 소스 해시(`engineSourceHash`) — 저장 meta 에 싣는다. 없으면 뺀다 */
	engineHash?: string | undefined;
}

const ROLE_KO = { gate: '키워드 담당', free: '자유', backup: '대기' } as const;

const choice = z.object({
	pack: z.string().min(1).nullable(),
	// 0층은 시작 기프트(은총으로 최대 3) + 3등급 고르기(최대 3)
	gifts: z.array(z.string().min(1).nullable()).max(8).optional(),
	// 한 층에 시작 · 보상 3회의 이유가 「 / 」로 이어 붙는다
	note: z.string().max(1000).optional(),
});
const body = z.discriminatedUnion('op', [
	z.object({ op: z.literal('decks') }),
	z.object({
		op: z.enum(['next', 'save']),
		deckKey: z.string(),
		seed: z.number().int(),
		config: z
			.object({
				graces: z.record(z.string(), z.number().int().min(0).max(3)),
				startKeyword: z.enum(KEYWORDS).optional(),
			})
			.optional(),
		choices: z.array(choice).max(64),
	}),
]);

export interface GiftCard {
	id: string;
	name: string;
	tier: number | null;
	keywordId: string | null;
	/** 키워드 한국어 이름 — 「진동」 · 「참격」 · 키워드가 없으면 「범용」 */
	keyword: string;
	/** 「진동 · 3등급」 */
	label: string;
	/** 덱 키워드 기프트(사실 — 엔진 판단이 아니다) */
	deck?: boolean;
	/** 기본(0단계) 효과 글 — 도감 기프트 상세와 같은 글. 없으면 뺀다 */
	effect?: string;
	/** 이미 보유 — 팩에서 다시 안 나온다 */
	held?: boolean;
	/** 합성 결과물 — 팩에서 못 집는다 */
	fusion?: boolean;
}

function giftCard(world: World, id: string, keywords: readonly Keyword[], held?: ReadonlySet<string>): GiftCard {
	const g = world.gifts.get(id);
	const tier = g?.tier ?? null;
	const keywordId = g?.keywordId ?? world.resultKeyword.get(id) ?? null;
	const keyword = keywordKo(keywordId);
	const card: GiftCard = { id, name: giftName(world, id), tier, keywordId, keyword, label: `${keyword} · ${tierKo(tier)}` };
	if (isDeckKeyword(world, keywords, id)) card.deck = true;
	const effect = world.giftEffects.get(id);
	if (effect) card.effect = effect;
	if (held?.has(id)) card.held = true;
	if (world.fusionResults.has(id)) card.fusion = true;
	return card;
}

/** 비교 표가 쓰는 id → 이름 */
function namesOf(world: World, c: Comparison): Record<string, string> {
	const out: Record<string, string> = {};
	const pack = (id: string | null | undefined) => {
		if (id) out[id] = world.packNames.get(id) ?? id;
	};
	const gift = (id: string | null | undefined) => {
		if (id) out[id] = giftName(world, id);
	};
	for (const f of c.floors) {
		f.offeredPacks.forEach(pack);
		pack(f.mine.pack);
		pack(f.aPath.pack);
		pack(f.engineAtMine.pack?.packId);
		for (const r of f.gifts) {
			r.offered.forEach(gift);
			gift(r.mine);
			gift(r.aPath);
			gift(r.engine?.giftId);
		}
	}
	return out;
}

const bad = (error: string) => ({ status: 400, body: { error } });

/** 은총 한 단계를 한 줄로 */
function graceText(e: (typeof GRACE_EFFECTS)[string]['levels'][number]): string {
	const out: string[] = [];
	if (e.packOffers) out.push(`팩 후보 +${e.packOffers}`);
	if (e.startPicks) out.push(`시작 기프트 선택 +${e.startPicks}`);
	if (e.chooseTier3) out.push(`시작 키워드 3등급 ${e.chooseTier3}개 골라 받음`);
	if (e.gifts?.length) out.push(`기프트 ${e.gifts.length}개 받음`);
	for (const g of e.grants ?? []) out.push(`${g.floor}층 진입 시 ${g.tier}등급${g.keyword ? '(시작 키워드)' : ''} ${g.count}개 받음`);
	return out.join(' · ');
}

export async function handlePlay(raw: unknown, ctx: PlayContext): Promise<{ status: number; body: unknown }> {
	const parsed = body.safeParse(raw);
	if (!parsed.success) return bad('요청 꼴이 맞지 않다');
	const req = parsed.data;
	const { world } = ctx;

	if (req.op === 'decks') {
		return {
			status: 200,
			body: {
				floors: world.floors,
				seeds: RULES.seeds,
				graces: Object.entries(GRACE_EFFECTS).map(([id, g]) => ({
					id,
					name: g.name,
					levels: g.levels.length,
					effects: g.levels.map(graceText),
					...(g.unmodeled ? { unmodeled: g.unmodeled } : {}),
				})),
				decks: ctx.decks.map((d) =>
					'infeasible' in d
						? { key: d.key, label: d.label, keywords: d.keywords.map((k) => KEYWORD_KO[k]), infeasible: true, reason: d.reason }
						: {
								key: d.key,
								label: d.label,
								keywords: d.keywords.map((k) => KEYWORD_KO[k]),
								keywordIds: d.keywords,
								gate: d.keywords.map((k) => `${KEYWORD_KO[k]} ${d.gate[k] ?? 0}/${RULES.fieldSize}`).join(' · '),
								slots: d.slots.map((s) => ({
									name: s.name,
									role: ROLE_KO[s.role],
									grants: s.grants.map((k) => KEYWORD_KO[k]),
									strength: s.strength,
								})),
							},
				),
			},
		};
	}

	const deck = ctx.decks.find((d): d is Deck => d.key === req.deckKey && !('infeasible' in d));
	if (!deck) return bad(`덱 ${req.deckKey} 가 없거나 짤 수 없다`);
	if (!(RULES.seeds as readonly number[]).includes(req.seed)) return bad(`시드 ${req.seed} 는 ${RULES.seeds.join(', ')} 밖이다`);
	// 0층(시작 기프트) + 층 수
	if (req.choices.length > world.floors + 1) return bad(`선택이 층 수(0–${world.floors})보다 많다`);

	for (const id of Object.keys(req.config?.graces ?? {})) if (!(id in GRACE_EFFECTS)) return bad(`은총 ${id} 는 모형에 없다`);
	if (req.config?.startKeyword && !deck.keywords.includes(req.config.startKeyword)) return bad('시작 키워드는 덱 키워드 중 하나다');
	const config = resolveConfig(world, deck, req.config ?? NO_GRACE);
	// 층마다 고를 수 있는 회 수를 넘는 선택은 받지 않는다(재생이 조용히 버리지 않게)
	const shape = runShape(config);
	const over = req.choices.findIndex((c, n) => (c.gifts?.length ?? 0) > (n === 0 ? shape.startPicks + shape.chooseTier3 : RULES.giftPicksPerFloor));
	if (over >= 0) return bad(`${over}층 기프트 선택이 고를 수 있는 회 수보다 많다`);

	let s;
	try {
		s = playState(world, deck, req.seed, req.choices, config);
	} catch (e) {
		return bad((e as Error).message);
	}

	if (req.op === 'next') {
		const held = new Set(s.held);
		const card = (id: string, h?: ReadonlySet<string>) => giftCard(world, id, deck.keywords, h);
		return {
			status: 200,
			body: {
				floor: s.floor,
				floors: world.floors,
				done: s.done,
				...(s.stage ? { stage: s.stage } : {}),
				...(s.round !== undefined ? { round: s.round } : {}),
				...(s.kind ? { kind: s.kind } : {}),
				rounds: RULES.giftPicksPerFloor,
				config,
				configLabel: configLabel(config),
				held: s.held.map((id) => card(id)),
				fusions: s.fusions.map((f) => ({
					floor: f.floor,
					result: card(f.resultId),
					consumed: f.consumed.map((id) => giftName(world, id)),
				})),
				granted: s.granted.map((g) => ({ floor: g.floor, gifts: g.gifts.map((id) => card(id)) })),
				...(s.offeredPacks
					? {
							offeredPacks: s.offeredPacks.map((id) => ({
								id,
								name: world.packNames.get(id) ?? id,
								gifts: (world.packGifts.get(id) ?? []).map((g) => card(g, held)),
							})),
						}
					: {}),
				...(s.pack !== undefined ? { pack: { id: s.pack, name: world.packNames.get(s.pack) ?? s.pack } } : {}),
				...(s.offeredGifts ? { offeredGifts: s.offeredGifts.map((g) => card(g)) } : {}),
			},
		};
	}

	// save — 끝 층까지 다 골랐어야 한다
	if (!s.done) return bad(`${world.floors}층을 다 고른 뒤에 저장한다`);
	let run;
	try {
		run = replayChoices(world, deck, req.seed, req.choices, config);
	} catch (e) {
		return bad((e as Error).message);
	}
	const at = ctx.now().toISOString();
	run.createdAt = at;
	// A 경로도 같은 설정(은총 · 시작 키워드)으로 — 그래야 견줄 수 있다
	const a = simulateRun(world, deck, req.seed, engineChooser(), 'A', config);
	const comparison = compareRuns(run, a);
	const names = namesOf(world, comparison);
	const meta = playMeta(world, deck, ctx.engineHash);
	const rel = join('var', 'play', String(req.seed), `${deck.key}-${at.replace(/:/g, '-')}.json`);
	const abs = join(ctx.root, rel);
	mkdirSync(dirname(abs), { recursive: true });
	try {
		// 덮어쓰지 않는다 — 같은 시각 두 번 누름 · 시계 되감김
		writeFileSync(abs, `${JSON.stringify({ meta, run, comparison, names }, null, 2)}\n`, { flag: 'wx' });
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'EEXIST') return { status: 409, body: { error: `${rel} 가 이미 있다 — 덮어쓰지 않는다` } };
		throw e;
	}
	return { status: 200, body: { path: rel, comparison, names } };
}
